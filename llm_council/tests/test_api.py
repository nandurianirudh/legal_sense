import contextlib

from fastapi.testclient import TestClient
from pydantic import SecretStr

import app as api
from pipeline.providers import ModelConfig, Provider
from tests.fakes import FakeBackend, assessment


def test_analyze_is_stateless_and_returns_report(monkeypatch, tmp_path, simple_text):
    monkeypatch.chdir(tmp_path)
    fake = FakeBackend("openai:m", lambda schema, payload, _: {"assessments": [
        assessment(c["clause_id"], "Payment Terms" if c["number"] == "2" else None, 7.0)
        for c in payload["clauses"]]})

    @contextlib.asynccontextmanager
    async def fake_open(models):
        yield [fake]

    monkeypatch.setattr(api, "models_from_env", lambda: [ModelConfig(provider=Provider.OPENAI, api_key=SecretStr("k"))])
    monkeypatch.setattr(api, "open_backends", fake_open)
    client = TestClient(api.app)
    r = client.post("/analyze", files={"file": ("c.txt", simple_text.encode(), "text/plain")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["report"]["summary"]["by_level"]["medium"] == 1
    assert [x["risk_level"] for x in body["results"]] == ["None", "Medium", "None", "None"]
    assert list(tmp_path.iterdir()) == []


def test_rejects_bad_input():
    client = TestClient(api.app)
    assert client.post("/analyze", files={"file": ("c.exe", b"x", "application/octet-stream")}).status_code == 400
    big = b"a" * (api.MAX_FILE_SIZE_BYTES + 1)
    assert client.post("/analyze", files={"file": ("c.txt", big, "text/plain")}).status_code == 413
    r = client.post("/analyze", files={"file": ("c.txt", b"1. A\nhello", "text/plain")}, data={"ruleset": "../x"})
    assert r.status_code == 400


def test_sample_reports_are_read_only_and_safe():
    client = TestClient(api.app)
    reports = client.get("/reports").json()
    assert len(reports) == 4
    assert client.get(f"/reports/{reports[0]['id']}").status_code == 200
    assert client.get("/reports/..%2Fapp").status_code == 404
    assert client.delete(f"/reports/{reports[0]['id']}").status_code == 405
