"""Turn a report saved by the first version of the pipeline into a demo recording.

The old reports keep only the final verdict for each clause: no per-model
scores, no council history and no timings. So the recording made here shows
the split, the review and the final scores, and is marked ``legacy`` so the
UI can say so. Replace it with ``record_demo.py`` once keys are at hand.

    python -m scripts.legacy_to_demo reports/1772387429_sample_contract.pdf.json \\
        --id it-service-agreement --title "IT service agreement" --subtitle "Service level agreement"
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from pipeline.run import summarize
from pipeline.schemas import ClauseResult, PipelineEvent, Report, SegmentationChecks, SegmentationResult, Segment, risk_level_for
from pipeline.rulesets import DEFAULT_RULESET
from scripts.demo_format import update_index, write_demo
from scripts.record_demo import DEMO_DIR

HEADING = re.compile(r"^\s*(\d+(?:\.\d+)*)\s+(.{2,80}?)\s*$")


def locate(text: str, clause: str, from_pos: int) -> tuple[int, int, str | None, str | None]:
    """Find the clause in the document, allowing for whitespace differences."""
    words = clause.split()
    pattern = re.compile(r"\s+".join(re.escape(w) for w in words))
    m = pattern.search(text, from_pos) or pattern.search(text)
    if not m:
        probe = re.compile(r"\s+".join(re.escape(w) for w in words[:12]))
        m = probe.search(text, from_pos) or probe.search(text)
    if not m:
        return -1, -1, None, None
    start, end = m.start(), m.end()
    before = text[:start].rstrip().split("\n")
    h = HEADING.match(before[-1]) if before else None
    return start, end, (h.group(1) if h else None), (h.group(2) if h else None)


def first_sentences(s: str | None, n: int) -> str | None:
    if not s:
        return None
    parts = re.split(r"(?<=[.!?])\s+", s.strip())
    return " ".join(parts[:n])


def convert(data: dict) -> tuple[str, list[dict]]:
    text = data["contract_text"]
    clauses, segments, pos = [], [], 0
    for r in data["results"]:
        start, end, number, heading = locate(text, r["clause_text"], pos)
        pos = max(pos, end)
        ctype = r.get("golden_clause_type")
        ctype = None if ctype in (None, "None") else ctype
        score = r.get("final_risk_score")
        cid = str(r["clause_id"])
        clauses.append(ClauseResult(
            clause_id=cid, number=number, heading=heading, start=start, end=end, text=r["clause_text"],
            clause_type=ctype, risk_score=score, risk_level=risk_level_for(score, ctype),
            confidence=r.get("confidence"), key_risks=[],
            rationale=first_sentences(r.get("justification"), 3),
            business_risk_if_ignored=first_sentences(r.get("business_risk_if_ignored"), 2) if (score or 0) >= 4 else None,
            suggested_correction=r.get("suggested_correction") if (score or 0) >= 4 else None,
            resolution="consensus", model_scores={},
        ))
        segments.append(Segment(id=cid, kind="clause", start=max(start, 0), end=max(end, 0), number=number, heading=heading))
    seg = SegmentationResult(method="llm", passed=True, reasons=["recorded with the first pipeline"],
                             checks=SegmentationChecks(coverage=1.0, numbered_headings=0, numbering_ok=False, rejoin_ok=False),
                             segments=segments)
    report = Report(ruleset_id=DEFAULT_RULESET, models=[], segmentation=seg, clauses=clauses,
                    summary=summarize(clauses), warnings=[], llm_calls=0, duration_secs=0)

    outline = [{"id": c.clause_id, "number": c.number, "heading": c.heading} for c in clauses]
    half = len(clauses) // 2
    ev = lambda t, **kw: {"t": t, "event": PipelineEvent(**kw).model_dump()}
    events = [
        ev(0.0, type="stage", stage="segment", message="Splitting the document into clauses"),
        ev(1.2, type="progress", stage="segment", message=f"Found {len(clauses)} clauses",
           data={"method": "llm", "clauses": len(clauses), "coverage": 1.0, "outline": outline}),
        ev(1.6, type="stage", stage="analyze", message="Reviewing the clauses", data={"models": []}),
        ev(7.5, type="progress", stage="analyze", message=f"Clauses 1 to {half} reviewed",
           data={"final": {c.clause_id: c.risk_score for c in clauses[:half]}}),
        ev(13.0, type="progress", stage="analyze", message=f"Clauses {half + 1} to {len(clauses)} reviewed",
           data={"final": {c.clause_id: c.risk_score for c in clauses[half:]}}),
        ev(13.6, type="stage", stage="finalize", message="Building the report"),
        ev(14.0, type="result", stage="finalize", message="Done", data=report.model_dump()),
    ]
    return text, events


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("report", type=Path)
    ap.add_argument("--id", required=True)
    ap.add_argument("--title", required=True)
    ap.add_argument("--subtitle", default="")
    ap.add_argument("--icon", default="file")
    args = ap.parse_args()
    data = json.loads(args.report.read_text(encoding="utf-8"))
    text, events = convert(data)
    meta = {"id": args.id, "title": args.title, "subtitle": args.subtitle, "icon": args.icon,
            "filename": data.get("filename") or args.report.name, "recorded": "2026-02", "legacy": True}
    write_demo(DEMO_DIR / f"{args.id}.json", meta, text, events)
    update_index(DEMO_DIR / "index.json", meta)
    print(f"Saved {DEMO_DIR / (args.id + '.json')}")


if __name__ == "__main__":
    main()
