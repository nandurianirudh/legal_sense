import asyncio
import contextlib
import json

import pytest
from fastapi.testclient import TestClient

import app as api
from tests.fakes import FakeBackend, assessment

KEY = "sk-test-0123456789"


def parse_sse(body: str) -> list[dict]:
    events = []
    for block in body.split("\n\n"):
        lines = [l for l in block.split("\n") if l and not l.startswith(":")]
        data = next((l[len("data: "):] for l in lines if l.startswith("data: ")), None)
        if data:
            events.append(json.loads(data))
    return events


@pytest.fixture
def fake_backends(monkeypatch):
    seen = {}
    fake = FakeBackend("openai:m", lambda schema, payload, _: {"assessments": [
        assessment(c["clause_id"], "Payment Terms" if c["number"] == "2" else None, 7.0)
        for c in payload["clauses"]]})

    @contextlib.asynccontextmanager
    async def fake_open(models):
        seen["models"] = models
        yield [fake]

    monkeypatch.setattr(api, "open_backends", fake_open)
    return seen


def test_stream_returns_events_and_report(fake_backends, monkeypatch, tmp_path, simple_text):
    monkeypatch.chdir(tmp_path)
    client = TestClient(api.app)
    r = client.post("/analyze/stream", json={"text": simple_text, "models": [{"provider": "openai", "api_key": KEY}]})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(r.text)
    assert events[0]["stage"] == "segment"
    found = next(e for e in events if e["message"].startswith("Found"))
    assert [o["number"] for o in found["data"]["outline"]][:2] == ["1", "2"]
    batch = next(e for e in events if e["stage"] == "analyze" and e["type"] == "progress")
    assert set(batch["data"]["scores"].values()) == {7.0}
    report = events[-1]
    assert report["type"] == "result"
    assert report["data"]["summary"]["by_level"]["medium"] == 1
    assert fake_backends["models"][0].api_key.get_secret_value() == KEY
    assert KEY not in r.text
    assert list(tmp_path.iterdir()) == []


def test_requires_a_key_unless_server_keys_allowed(monkeypatch, simple_text):
    client = TestClient(api.app)
    monkeypatch.setattr(api, "ALLOW_SERVER_KEYS", False)
    assert client.post("/analyze/stream", json={"text": simple_text}).status_code == 400


@pytest.mark.parametrize("model, status", [
    ({"provider": "openai", "api_key": KEY, "base_url": "http://api.openai.com/v1"}, 400),
    ({"provider": "openai", "api_key": KEY, "base_url": "https://169.254.169.254/v1"}, 400),
    ({"provider": "openai", "api_key": KEY, "base_url": "https://localhost/v1"}, 400),
    ({"provider": "openai", "api_key": KEY, "base_url": "https://api.openai.com:8443/v1"}, 400),
    ({"provider": "mistral", "api_key": KEY}, 422),
    ({"provider": "openai", "api_key": "short"}, 422),
])
def test_rejects_unsafe_models(model, status, simple_text):
    client = TestClient(api.app)
    r = client.post("/analyze/stream", json={"text": simple_text, "models": [model]})
    assert r.status_code == status
    assert KEY not in r.text


def test_rejects_bad_input(simple_text):
    client = TestClient(api.app)
    m = [{"provider": "openai", "api_key": KEY}]
    assert client.post("/analyze/stream", json={"text": "", "models": m}).status_code == 422
    assert client.post("/analyze/stream", json={"text": "   ", "models": m}).status_code == 400
    big = "a" * (api.limits.MAX_DOCUMENT_CHARS + 1)
    assert client.post("/analyze/stream", json={"text": big, "models": m}).status_code == 422
    assert client.post("/analyze/stream", json={"text": simple_text, "models": m, "ruleset": "../x"}).status_code == 400
    assert client.post("/analyze/stream", json={"text": simple_text, "models": m * 2}).status_code == 400


def test_validation_errors_never_echo_the_key():
    client = TestClient(api.app)
    r = client.post("/analyze/stream", json={"text": "x", "models": [{"provider": "nope", "api_key": KEY}]})
    assert r.status_code == 422
    assert KEY not in r.text


def test_old_storage_endpoints_are_gone():
    client = TestClient(api.app)
    for path in ("/reports", "/dashboard-stats"):
        assert client.get(path).status_code == 404


def test_keepalive_does_not_cancel_slow_steps():
    async def slow():
        await asyncio.sleep(0.05)
        yield "a"
        yield "b"

    async def collect():
        return [x async for x in api.with_keepalive(slow(), every=0.01)]

    out = asyncio.run(collect())
    assert out[-2:] == ["a", "b"]
    assert ": keepalive\n\n" in out


def test_rate_limiter_caps_runs_per_client_and_at_once():
    now = [0.0]
    rl = api.RateLimiter(per_window=2, window_secs=100, max_concurrent=3, clock=lambda: now[0])
    t1, err = rl.acquire("a")
    assert t1 and err is None
    t2, _ = rl.acquire("a")
    rl.release(t1)
    rl.release(t2)
    tok, err = rl.acquire("a")
    assert tok is None and "Too many" in err
    assert rl.acquire("b")[0] is not None          # other clients are unaffected
    now[0] = 101
    assert rl.acquire("a")[0] is not None           # window slides
    # concurrency: b and a still hold runs; one more fills it, the next is refused
    assert rl.acquire("c")[0] is not None
    tok, err = rl.acquire("d")
    assert tok is None and "busy" in err
    now[0] = 101 + api.STALE_RUN_SECS + 1           # runs that never released expire
    assert rl.acquire("d")[0] is not None


def test_stream_returns_429_when_rate_limited(fake_backends, monkeypatch, simple_text):
    monkeypatch.setattr(api, "limiter", api.RateLimiter(per_window=1, window_secs=600, max_concurrent=4))
    client = TestClient(api.app)
    body = {"text": simple_text, "models": [{"provider": "openai", "api_key": KEY}]}
    assert client.post("/analyze/stream", json=body).status_code == 200
    assert api.limiter.active == {}                 # released when the stream ended
    r = client.post("/analyze/stream", json=body)
    assert r.status_code == 429 and KEY not in r.text
