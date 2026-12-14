import json

import pytest

from pipeline.prompts import analysis_system
from pipeline.rulesets import available_rulesets, load_ruleset
from pipeline.segmentation import segment_by_rules
from scripts import record_demo

EXPECTED = {"b2b_services", "residential_lease", "nda", "freelance", "employment_offer", "saas_terms"}
MANIFEST = record_demo.load_manifest()


def test_every_everyday_rule_set_loads():
    assert EXPECTED <= set(available_rulesets())
    for rid in available_rulesets():
        rs = load_ruleset(rid)
        assert 8 <= len(rs.clause_types) <= 12
        assert rs.keywords, f"{rid} needs keywords for the UI's type guess"
        assert all(c.example for c in rs.clause_types)


def test_prompt_names_the_reviewer_and_flags_jurisdiction():
    prompt = analysis_system(load_ruleset("residential_lease"))
    assert "the tenant" in prompt
    assert "under the law of India" in prompt and "check state law" in prompt
    assert "jurisdiction_note" in prompt
    # empty notes are left out of the prompt
    assert '"jurisdiction_note": ""' not in prompt


def test_no_em_dashes_in_rule_sets_or_examples():
    files = [p for p in (record_demo.EXAMPLES.parent / "rulesets").glob("*.json")]
    files += [record_demo.EXAMPLES / m["file"] for m in MANIFEST if m["id"] != "it-service-agreement"]
    for p in files:
        assert "—" not in p.read_text(encoding="utf-8"), p.name


@pytest.mark.parametrize("item", MANIFEST, ids=lambda m: m["id"])
def test_manifest_examples_are_valid(item):
    load_ruleset(item["ruleset"])
    text = (record_demo.EXAMPLES / item["file"]).read_text(encoding="utf-8")
    assert len(text) < 150_000
    if item["id"] != "it-service-agreement":  # the real SLA needs LLM boundaries, covered elsewhere
        assert "SAMPLE DOCUMENT" in text
        assert segment_by_rules(text).passed


def test_record_all_writes_every_example_in_manifest_order(tmp_path, monkeypatch, capsys):
    calls = []

    async def fake_record(text, ruleset):
        calls.append(ruleset)
        return [{"t": 0.0, "event": {"type": "result", "stage": None, "message": "done", "data": {}}}]

    monkeypatch.setattr(record_demo, "DEMO_DIR", tmp_path)
    monkeypatch.setattr(record_demo, "record", fake_record)
    monkeypatch.setattr(record_demo, "load_dotenv", lambda *a, **k: False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr("sys.argv", ["record_demo"])
    record_demo.main()

    assert calls == [m["ruleset"] for m in MANIFEST]
    index = json.loads((tmp_path / "index.json").read_text())
    assert [i["id"] for i in index] == [m["id"] for m in MANIFEST]
    assert all(i["ruleset"] and not i["legacy"] for i in index)
    saved = json.loads((tmp_path / "nda.json").read_text())
    assert "sk-test" not in json.dumps(saved)


def test_record_all_carries_on_after_a_failure(tmp_path, monkeypatch):
    async def flaky(text, ruleset):
        if ruleset == "nda":
            raise RuntimeError("provider down")
        return [{"t": 0.0, "event": {"type": "result", "stage": None, "message": "done", "data": {}}}]

    monkeypatch.setattr(record_demo, "DEMO_DIR", tmp_path)
    monkeypatch.setattr(record_demo, "record", flaky)
    monkeypatch.setattr(record_demo, "load_dotenv", lambda *a, **k: False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr("sys.argv", ["record_demo"])
    with pytest.raises(SystemExit):
        record_demo.main()
    assert not (tmp_path / "nda.json").exists()
    assert (tmp_path / "saas-terms.json").exists()
