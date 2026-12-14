from pipeline.schemas import Report
from scripts.legacy_to_demo import convert


def test_legacy_report_converts_to_a_valid_replay(saved_report):
    text, events = convert(saved_report)
    assert text == saved_report["contract_text"]
    times = [e["t"] for e in events]
    assert times == sorted(times)
    assert events[-1]["event"]["type"] == "result"
    report = Report.model_validate(events[-1]["event"]["data"])
    assert len(report.clauses) == 17
    assert all(c.start >= 0 for c in report.clauses)
    assert all(text[c.start:].split()[:8] == c.text.split()[:8] for c in report.clauses)
