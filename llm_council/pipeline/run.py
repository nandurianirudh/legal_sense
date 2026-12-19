"""The document check, as an async generator of progress events.

    split -> batched analysis -> council (only on disagreement)
          -> arbitration (only if still disagreeing) -> report

Nothing is written to disk. The last event has type "result" and carries the
full ``Report``; a fatal problem yields one "error" event instead.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from statistics import mean
from typing import AsyncIterator

from . import config
from .llm import ChatBackend, LLMError, OpenAICompatBackend, RunContext, make_client, structured_call
from .providers import ModelConfig
from .rulesets import DEFAULT_RULESET, load_ruleset
from .schemas import (BoundaryOutput, ClauseAssessment, ClauseResult, PipelineEvent, Report,
                      ReportSummary, SegmentationResult, risk_level_for)
from .segmentation import (SEGMENTATION_SYSTEM, numbered_lines, segment_by_rules,
                           segment_from_boundaries)
from .stages import (Assessments, analysis_jobs, arbitration_jobs, council_jobs, disagreement,
                     majority_type, merge, run_jobs, verdict_to_assessment)

log = logging.getLogger("legalsense.pipeline")


class PipelineError(Exception):
    pass


@contextlib.asynccontextmanager
async def open_backends(configs: list[ModelConfig]):
    """Create the clients for this run and always close them.

    Reviewers on the same key share one client and one limit on calls at once
    (``PER_KEY_CONCURRENCY``), so three reviewers on one key do not triple the
    pressure on that key's rate limit. Nothing is cached between runs.
    """
    shared: dict[tuple, tuple] = {}
    backends = []
    try:
        for c in configs:
            key = c.connection_key
            if key not in shared:
                shared[key] = (make_client(c), asyncio.Semaphore(config.PER_KEY_CONCURRENCY))
            client, sem = shared[key]
            backends.append(OpenAICompatBackend(c, client=client, key_semaphore=sem))
        yield backends
    finally:
        for client, _ in shared.values():
            with contextlib.suppress(Exception):
                await client.close()


def _n(count: int, word: str) -> str:
    """'1 clause', '3 clauses'."""
    return f"{count} {word}" + ("" if count == 1 else "s")


def _pick(backends: list[ChatBackend], prefix: str, usable: set[str] | None = None) -> ChatBackend:
    """The backend whose label starts with ``prefix``, else the first one.

    With ``usable``, only backends in that set are considered (for example the
    models that actually answered), so a model whose key failed is not picked.
    """
    pool = [b for b in backends if usable is None or b.label in usable] or backends
    return next((b for b in pool if b.label.startswith(prefix)), pool[0])


def _note(text: str | None, limit: int = 140) -> str | None:
    """A short line for the live view: the first sentence, cut to ``limit``."""
    if not text:
        return None
    first = text.strip().split("\n")[0]
    for stop in (". ", "; "):
        if stop in first:
            first = first.split(stop)[0] + ("." if stop == ". " else "")
            break
    return first if len(first) <= limit else first[: limit - 1].rstrip() + "…"


def _reason(a, note: str | None = None) -> dict:
    """Everything a reviewer said about one clause, for the live Clause notes.

    Sent in full (no cutting), so the live view can show what each reviewer
    found risky and why while the run goes. ``note`` is the council's line on
    what changed after reading the others, or the judge's ruling.
    """
    out = {"score": a.risk_score, "risks": list(a.key_risks or []), "why": a.rationale or "",
           "balanced": getattr(a, "balanced", None), "type": a.clause_type}
    if note:
        out["note"] = note
    return out


def _error_kind(error: Exception) -> str:
    return getattr(error, "kind", "other")


async def _stream_jobs(jobs, on_done, ctx: RunContext | None = None, stage: str | None = None) -> AsyncIterator[PipelineEvent]:
    """Run jobs concurrently and yield the events ``on_done`` returns, as they happen.

    With ``ctx``, a retry after a rate limit or a slow answer is reported as a
    progress event, so the live view can say "waiting 20 s, try 2 of 4".
    """
    queue: asyncio.Queue = asyncio.Queue()
    previous_notify = ctx.notify if ctx else None
    if ctx is not None:
        def notify(label, kind, wait, attempt, max_attempts):
            queue.put_nowait(PipelineEvent(
                type="progress", stage=stage, message=f"{label} is waiting before trying again",
                data={"model": label, "retry": {"kind": kind, "wait": wait, "attempt": attempt, "max": max_attempts}}))
        ctx.notify = notify
    # Wall-clock time of each model call (retries and a repair included), so the
    # live view and the recorded demo can show how long every call really took.
    started: dict[int, float] = {}

    def timed(job):
        async def run():
            started[id(asyncio.current_task())] = time.monotonic()
            return await job()
        return run

    def done(label, result, error):
        t0 = started.pop(id(asyncio.current_task()), None)
        secs = round(time.monotonic() - t0, 2) if t0 is not None else None
        for ev in on_done(label, result, error) or []:
            if secs is not None:
                ev.data = {**(ev.data or {}), "secs": secs}
            queue.put_nowait(ev)

    task = asyncio.create_task(run_jobs([(label, timed(job)) for label, job in jobs], done))
    getter: asyncio.Task | None = None
    try:
        while not (task.done() and queue.empty()):
            getter = asyncio.create_task(queue.get())
            finished, _ = await asyncio.wait({getter, task}, return_when=asyncio.FIRST_COMPLETED)
            if getter in finished:
                yield getter.result()
            else:
                getter.cancel()
        await task
    finally:
        # The caller stopped early (cancel button, closed tab, error): stop the
        # model calls still in flight so they do not keep spending the user's key.
        for t in (getter, task):
            if t is not None and not t.done():
                t.cancel()
        if not task.done():
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        if ctx is not None:
            ctx.notify = previous_notify


async def check_document(
    text: str,
    backends: list[ChatBackend],
    *,
    ruleset_id: str = DEFAULT_RULESET,
    ctx: RunContext | None = None,
    judge: str | None = None,
) -> AsyncIterator[PipelineEvent]:
    """Check ``text``. ``judge`` is the label of the reviewer the user picked to
    settle what the council cannot; without it (or if it did not answer) the
    first Gemini reviewer that answered is used, else the first that answered."""
    started = time.monotonic()
    ctx = ctx or RunContext()
    warnings: list[str] = []

    def warn(msg: str, data: dict | None = None) -> PipelineEvent:
        warnings.append(msg)
        # The message can carry a provider's own error text. The server log
        # gets only the kind of problem, never that text.
        log.warning("warning: %s", (data or {}).get("kind", "general"))
        return PipelineEvent(type="warning", message=msg, data=data)

    if not backends:
        yield PipelineEvent(type="error", message="No models configured.")
        return
    if not text.strip():
        yield PipelineEvent(type="error", message="The document is empty.")
        return
    if len(text) > config.MAX_DOCUMENT_CHARS:
        yield PipelineEvent(type="error", message=(
            f"This document is {len(text):,} characters; the limit is {config.MAX_DOCUMENT_CHARS:,}. "
            "Please split it into smaller parts."))
        return
    rs = load_ruleset(ruleset_id)

    # ── 1. Split into clauses ────────────────────────────────────────────────
    yield PipelineEvent(type="stage", stage="segment", message="Splitting the document into clauses")
    seg: SegmentationResult = segment_by_rules(text)
    if not seg.passed:
        segmenter = _pick(backends, "openai:")
        yield PipelineEvent(type="progress", stage="segment",
                            message="Numbering is unclear, asking a model for clause boundaries",
                            data={"reasons": seg.reasons})
        lines_text, n_lines = numbered_lines(text)
        try:
            out = await structured_call(segmenter, system=SEGMENTATION_SYSTEM, payload={"document": lines_text},
                                        schema=BoundaryOutput, ctx=ctx, validation_context={"max_line": n_lines})
            llm_seg = segment_from_boundaries(text, out)
            llm_seg.reasons = seg.reasons + llm_seg.reasons
            seg = llm_seg
            if seg.checks.oversize_clauses:
                yield warn(f"Could not split {_n(len(seg.checks.oversize_clauses), 'clause')} longer than "
                           f"{config.MAX_CLAUSE_CHARS} characters.")
        except LLMError as e:
            yield warn(f"Boundary detection failed ({e}); using the rule-based split.")
            seg = seg.model_copy(update={"method": "rules_unverified"})
    clauses = seg.clauses
    if not clauses:
        yield PipelineEvent(type="error", message="No clauses were found in this document.")
        return
    if len(clauses) > config.MAX_CLAUSES:
        yield PipelineEvent(type="error", message=(
            f"This document has {len(clauses)} clauses; the limit is {config.MAX_CLAUSES}. "
            "Please split it into smaller parts."))
        return
    yield PipelineEvent(type="progress", stage="segment", message=f"Found {len(clauses)} clauses",
                        data={"method": seg.method, "clauses": len(clauses), "coverage": seg.checks.coverage,
                              "outline": [{"id": c.id, "number": c.number, "heading": c.heading, "part": c.part} for c in clauses]})

    # ── 2. Batched analysis ─────────────────────────────────────────────────
    labels = [b.label for b in backends]
    batches = [[c.id for c in clauses[i:i + config.CHUNK_SIZE]] for i in range(0, len(clauses), config.CHUNK_SIZE)]
    yield PipelineEvent(type="stage", stage="analyze", message=(f"{len(backends)} models are reviewing the clauses" if len(backends) > 1
                                                   else "1 model is reviewing the clauses"),
                        data={"models": labels, "batches": batches, "judge": judge})
    assessments: Assessments = {c.id: {} for c in clauses}

    def on_analysis(label, result, error):
        if error:
            return [warn(f"{label} could not finish part of the analysis: {error}",
                         {"model": label, "kind": _error_kind(error), "stage": "analyze"})]
        for a in result.assessments:
            assessments[a.clause_id][label] = a
        return [PipelineEvent(type="progress", stage="analyze", message=f"{label} finished a batch",
                              data={"model": label, "clauses": [a.clause_id for a in result.assessments],
                                    "scores": {a.clause_id: a.risk_score for a in result.assessments},
                                    "notes": {a.clause_id: _note(a.key_risks[0] if a.key_risks else a.rationale)
                                              for a in result.assessments},
                                    "reasoning": {a.clause_id: _reason(a) for a in result.assessments}})]

    async for ev in _stream_jobs(analysis_jobs(backends, clauses, text, rs, ctx), on_analysis, ctx, "analyze"):
        yield ev

    if not any(assessments.values()):
        yield PipelineEvent(type="error", message="Every reviewer failed. Check the keys and model names, then try again.")
        return

    resolution: dict[str, str] = {}
    final: dict[str, ClauseAssessment] = {}
    multi = len(backends) > 1
    flagged = []
    for c in clauses:
        got = list(assessments[c.id].values())
        if not got:
            resolution[c.id] = "failed"
        elif not multi:
            final[c.id], resolution[c.id] = got[0], "single_model"
        elif len(got) == 1:
            final[c.id], resolution[c.id] = got[0], "fallback"
        elif disagreement(got):
            flagged.append(c)
        else:
            final[c.id], resolution[c.id] = merge(got), "consensus"

    settled = [cid for cid in final]
    if multi and settled:
        yield PipelineEvent(type="progress", stage="analyze",
                            message=f"The models agree on {_n(len(settled), 'clause')}",
                            data={"final": _final_scores(final, settled)})

    # ── 3. Council review (only on real disagreement) ────────────────────────
    if flagged:
        yield PipelineEvent(type="stage", stage="council",
                            message=f"Models disagree on {_n(len(flagged), 'clause')}; the council is convening",
                            data={"clauses": [c.id for c in flagged],
                                  "reasons": {c.id: disagreement(list(assessments[c.id].values())) for c in flagged}})
        revised: Assessments = {c.id: dict(assessments[c.id]) for c in flagged}

        def on_council(label, result, error):
            if error:
                return [warn(f"{label} could not finish the council review: {error}",
                             {"model": label, "kind": _error_kind(error), "stage": "council"})]
            for r in result.revisions:
                revised[r.clause_id][label] = ClauseAssessment(**r.model_dump(exclude={"review_note"}))
            return [PipelineEvent(type="progress", stage="council", message=f"{label} revised its view",
                                  data={"model": label, "clauses": [r.clause_id for r in result.revisions],
                                        "scores": {r.clause_id: r.risk_score for r in result.revisions},
                                        "notes": {r.clause_id: _note(r.review_note) for r in result.revisions},
                                        "reasoning": {r.clause_id: _reason(r, r.review_note) for r in result.revisions}})]

        async for ev in _stream_jobs(council_jobs(backends, flagged, text, assessments, rs, ctx), on_council,
                                     ctx, "council"):
            yield ev

        still = []
        for c in flagged:
            assessments[c.id] = revised[c.id]
            got = list(revised[c.id].values())
            if disagreement(got, include_confidence=False):
                still.append(c)
            else:
                final[c.id], resolution[c.id] = merge(got), "council"

        council_settled = [c.id for c in flagged if c not in still]
        if council_settled:
            yield PipelineEvent(type="progress", stage="council",
                                message=f"The council settled {_n(len(council_settled), 'clause')}",
                                data={"final": _final_scores(final, council_settled)})

        # ── 4. Arbitration (only if the council still disagrees) ─────────────
        if still:
            answered = {label for c in still for label in assessments[c.id]}
            chosen = next((b for b in backends if b.label == judge), None) if judge else None
            if chosen is not None and chosen.label in answered:
                arbitrator = chosen
            else:
                arbitrator = _pick(backends, "gemini:", answered)
                if chosen is not None:
                    yield warn(f"{judge} could not act as judge because it did not answer; "
                               f"{arbitrator.label} judged instead.",
                               {"model": judge, "kind": "judge_replaced", "stage": "arbitrate"})
            yield PipelineEvent(type="stage", stage="arbitrate",
                                message=f"Arbitrating {_n(len(still), 'clause')} the council could not settle",
                                data={"clauses": [c.id for c in still], "arbitrator": arbitrator.label})
            pending = {c.id for c in still}

            def on_arbitration(label, result, error):
                if error:
                    return [warn(f"Arbitration failed for part of the document ({error}); "
                                 "using the council's average instead.",
                                 {"model": label, "kind": _error_kind(error), "stage": "arbitrate"})]
                for v in result.verdicts:
                    merged = merge(list(assessments[v.clause_id].values()))
                    a = verdict_to_assessment(v, merged.balanced)
                    if a.clause_type is None:
                        # An arbitrator that names no type would turn a scored
                        # clause into "not covered". Keep the reviewers' type.
                        a = a.model_copy(update={"clause_type": majority_type(assessments[v.clause_id].values())})
                    final[v.clause_id], resolution[v.clause_id] = a, "arbitration"
                    pending.discard(v.clause_id)
                return [PipelineEvent(type="progress", stage="arbitrate", message="Arbitrator ruled on a batch",
                                      data={"model": label, "clauses": [v.clause_id for v in result.verdicts],
                                            "final": _final_scores(final, [v.clause_id for v in result.verdicts]),
                                            "notes": {v.clause_id: _note(final[v.clause_id].rationale)
                                                      for v in result.verdicts},
                                            "reasoning": {v.clause_id: _reason(final[v.clause_id])
                                                          for v in result.verdicts}})]

            async for ev in _stream_jobs(arbitration_jobs(arbitrator, still, text, assessments, rs, ctx),
                                         on_arbitration, ctx, "arbitrate"):
                yield ev
            for cid in pending:
                final[cid], resolution[cid] = merge(list(assessments[cid].values())), "fallback"

    # ── 5. Report ────────────────────────────────────────────────────────────
    yield PipelineEvent(type="stage", stage="finalize", message="Building the report")
    results = []
    for c in clauses:
        a = final.get(c.id)
        scores = {label: (assessments[c.id][label].risk_score if label in assessments[c.id] else None)
                  for label in labels}
        results.append(ClauseResult(
            clause_id=c.id, number=c.number, heading=c.heading, start=c.start, end=c.end,
            text=c.text(text), in_annex=c.kind == "annex",
            clause_type=a.clause_type if a else None,
            risk_score=a.risk_score if a else None,
            risk_level=risk_level_for(a.risk_score if a else None, a.clause_type if a else None),
            confidence=a.confidence if a else None,
            balanced=a.balanced if a else None,
            key_risks=a.key_risks if a else [],
            rationale=a.rationale if a else None,
            business_risk_if_ignored=a.business_risk_if_ignored if a else None,
            suggested_correction=a.suggested_correction if a else None,
            resolution=resolution[c.id],
            model_scores=scores,
            error=None if a else "No model returned an assessment for this clause.",
        ))
    report = Report(
        ruleset_id=rs.id, models=labels, judge=judge if multi else None, segmentation=seg, clauses=results,
        summary=summarize(results), warnings=warnings, llm_calls=ctx.calls,
        duration_secs=round(time.monotonic() - started, 2),
    )
    yield PipelineEvent(type="result", stage="finalize", message="Done", data=report.model_dump())


def _final_scores(final: dict[str, ClauseAssessment], ids: list[str]) -> dict[str, float]:
    return {cid: final[cid].risk_score for cid in ids if cid in final}


def summarize(results: list[ClauseResult]) -> ReportSummary:
    by_level = {k: 0 for k in ("high", "medium", "low", "none", "unknown")}
    for r in results:
        by_level[r.risk_level] += 1
    typed = [r.risk_score for r in results if r.risk_level in ("low", "medium", "high") and r.risk_score is not None]
    # Failed clauses ("unknown") never make a report look clear: the UI reports
    # them separately, and a report with nothing scored is "unknown", not "none".
    checked = len(results) - by_level["unknown"]
    overall = next((k for k in ("high", "medium", "low") if by_level[k]), "none" if checked else "unknown")
    return ReportSummary(clauses=len(results), by_level=by_level,
                         average_score=round(mean(typed), 2) if typed else None, overall_level=overall)


async def check_document_report(text: str, backends: list[ChatBackend], **kwargs) -> Report:
    """Run the check and return only the final report."""
    async for ev in check_document(text, backends, **kwargs):
        if ev.type == "error":
            raise PipelineError(ev.message)
        if ev.type == "result":
            return Report.model_validate(ev.data)
    raise PipelineError("The pipeline ended without a result.")
