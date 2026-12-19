"""Analysis, council review, arbitration and the code-side merge.

Every stage is batched: one call per model per chunk of clauses, never one
call per clause.
"""
from __future__ import annotations

import asyncio
import logging
from collections import Counter
from statistics import mean
from typing import Awaitable, Callable, Iterable, TypeVar

from . import config
from .llm import ChatBackend, FatalError, LLMError, RunContext, structured_call
from .prompts import analysis_system, arbitration_system, council_system
from .rulesets import RuleSet
from .schemas import (AnalysisOutput, ArbitrationOutput, ArbitrationVerdict, ClauseAssessment,
                      CouncilOutput, Segment)

log = logging.getLogger("legalsense.stages")
T = TypeVar("T")

# assessments[clause_id][backend_label]
Assessments = dict[str, dict[str, ClauseAssessment]]


def chunks(items: list[T], size: int = config.CHUNK_SIZE) -> list[list[T]]:
    return [items[i:i + size] for i in range(0, len(items), size)] or []


def clause_payload(seg: Segment, text: str) -> dict:
    return {"clause_id": seg.id, "number": seg.number, "heading": seg.heading, "text": seg.text(text)}


async def run_jobs(
    jobs: list[tuple[str, Callable[[], Awaitable[T]]]],
    on_done: Callable[[str, T | None, Exception | None], None],
) -> None:
    """Run (backend_label, job) pairs concurrently.

    A FatalError that marks the whole backend as unusable (bad key, unknown
    model) stops its further jobs; a rejected single request does not.
    """
    dead: set[str] = set()

    async def one(label: str, job: Callable[[], Awaitable[T]]):
        if label in dead:
            on_done(label, None, FatalError(f"{label}: skipped after an earlier fatal error"))
            return
        try:
            on_done(label, await job(), None)
        except FatalError as e:
            if e.stops_backend:
                dead.add(label)
            on_done(label, None, e)
        except LLMError as e:
            on_done(label, None, e)
        except Exception as e:  # noqa: BLE001
            # An unexpected bug in one job must not leave the others running
            # unwatched (and spending the user's key): report it like any
            # other failed batch. Only the type is kept, never the text.
            log.error("%s: unexpected %s", label, type(e).__name__)
            on_done(label, None, LLMError(f"unexpected error ({type(e).__name__})"))

    await asyncio.gather(*(one(label, job) for label, job in jobs))


# ── Stage 2: batched analysis ───────────────────────────────────────────────

def analysis_jobs(backends: Iterable[ChatBackend], clauses: list[Segment], text: str,
                  rs: RuleSet, ctx: RunContext):
    system = analysis_system(rs)
    for backend in backends:
        for chunk in chunks(clauses):
            payload = {"clauses": [clause_payload(c, text) for c in chunk]}
            vctx = {"allowed_types": rs.type_names, "expected_ids": [c.id for c in chunk]}
            yield backend.label, (lambda b=backend, p=payload, v=vctx: structured_call(
                b, system=system, payload=p, schema=AnalysisOutput, ctx=ctx, validation_context=v))


# ── Disagreement and merge ───────────────────────────────────────────────────

def disagreement(items: list[ClauseAssessment], include_confidence: bool = True) -> str | None:
    if len(items) < 2:
        return None
    types = {a.clause_type for a in items}
    if types == {None}:
        return None                    # nobody thinks a rule set type applies
    scores = [a.risk_score for a in items]
    if max(scores) - min(scores) > config.SCORE_GAP_THRESHOLD:
        return "score_gap"
    if include_confidence and any(a.confidence < config.LOW_CONFIDENCE for a in items):
        return "low_confidence"
    # Reviewers that agree on the risk but file the clause under different
    # kinds are not sent to the council: merge() takes the majority kind. A
    # council round and a judge's ruling over a label alone cost two calls and
    # read as a dispute that is not there.
    return None


def merge(items: list[ClauseAssessment]) -> ClauseAssessment:
    """Combine agreeing assessments in code: majority type, mean score."""
    counts = Counter(a.clause_type for a in items)
    top = max(counts.values())
    tied = {t for t, n in counts.items() if n == top}
    ctype = max((a for a in items if a.clause_type in tied), key=lambda a: a.confidence).clause_type
    same = [a for a in items if a.clause_type == ctype]
    score = round(mean(a.risk_score for a in same), 1)
    rep = min(same, key=lambda a: (abs(a.risk_score - score), -a.confidence))
    balanced = Counter(a.balanced for a in same).most_common(1)[0][0]
    return rep.model_copy(update={
        "clause_type": ctype,
        "risk_score": score,
        "confidence": round(mean(a.confidence for a in same), 2),
        "balanced": balanced,
    })


# ── Stage 3: council review ─────────────────────────────────────────────────

def council_jobs(backends: list[ChatBackend], flagged: list[Segment], text: str,
                 assessments: Assessments, rs: RuleSet, ctx: RunContext):
    system = council_system(rs)
    letters = {b.label: chr(ord("A") + i) for i, b in enumerate(backends)}
    for backend in backends:
        mine = [c for c in flagged if backend.label in assessments[c.id]]
        for chunk in chunks(mine):
            items = []
            for c in chunk:
                others = {
                    f"Analysis {letters[label]}": a.model_dump(exclude={"clause_id"})
                    for label, a in assessments[c.id].items()
                }
                items.append({**clause_payload(c, text), "your_label": f"Analysis {letters[backend.label]}",
                              "analyses": others})
            vctx = {"allowed_types": rs.type_names, "expected_ids": [c.id for c in chunk]}
            yield backend.label, (lambda b=backend, p={"clauses": items}, v=vctx: structured_call(
                b, system=system, payload=p, schema=CouncilOutput, ctx=ctx, validation_context=v))


# ── Stage 4: arbitration ────────────────────────────────────────────────────

def arbitration_jobs(arbitrator: ChatBackend, clauses: list[Segment], text: str,
                     assessments: Assessments, rs: RuleSet, ctx: RunContext):
    system = arbitration_system(rs)
    for chunk in chunks(clauses):
        items = []
        for c in chunk:
            anon = {f"Assessment {chr(ord('A') + i)}": a.model_dump(exclude={"clause_id"})
                    for i, a in enumerate(assessments[c.id].values())}
            items.append({**clause_payload(c, text), "assessments": anon})
        vctx = {"allowed_types": rs.type_names, "expected_ids": [c.id for c in chunk]}
        yield arbitrator.label, (lambda p={"clauses": items}, v=vctx: structured_call(
            arbitrator, system=system, payload=p, schema=ArbitrationOutput, ctx=ctx, validation_context=v))


def majority_type(items: Iterable[ClauseAssessment]) -> str | None:
    """The clause type most reviewers named, ignoring reviewers that named none."""
    counts = Counter(a.clause_type for a in items if a.clause_type)
    return counts.most_common(1)[0][0] if counts else None


def verdict_to_assessment(v: ArbitrationVerdict, balanced: bool) -> ClauseAssessment:
    return ClauseAssessment(balanced=balanced, **v.model_dump())
