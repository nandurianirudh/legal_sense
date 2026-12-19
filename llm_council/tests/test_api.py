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
        assessment(c["clause_id"], "Payment Terms" if c["number"] == "2" else None,
                   7.0 if c["number"] == "2" else 2.0)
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
    assert set(batch["data"]["scores"].values()) == {7.0, 2.0}
    report = events[-1]
    assert report["type"] == "result"
    assert report["data"]["summary"]["by_level"]["medium"] == 1
    assert report["data"]["summary"]["by_level"]["none"] == len(report["data"]["clauses"]) - 1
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
    ({"provider": "nope", "api_key": KEY}, 422),
    ({"provider": "mistral", "api_key": KEY}, 400),  # needs a model name
    ({"provider": "custom", "api_key": KEY, "model": "m"}, 400),  # needs an address
    ({"provider": "custom", "api_key": KEY, "model": "m", "base_url": "https://10.0.0.5/v1"}, 400),
    ({"provider": "custom", "api_key": KEY, "model": "m", "base_url": "https://router.internal/v1"}, 400),
    ({"provider": "xai", "api_key": KEY, "model": "grok-4", "base_url": "https://evil.example.com/v1"}, 400),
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


def test_no_cors_headers_on_vercel(monkeypatch):
    """Same origin on Vercel: other websites get no CORS permission."""
    import importlib
    import app as app_module
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("FRONTEND_URL", raising=False)
    mod = importlib.reload(app_module)
    try:
        r = TestClient(mod.app).get("/health", headers={"Origin": "https://evil.example"})
        assert "access-control-allow-origin" not in r.headers
    finally:
        monkeypatch.delenv("VERCEL")
        importlib.reload(app_module)


def test_local_dev_allows_the_vite_origin_only(monkeypatch):
    import importlib
    import app as app_module
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("FRONTEND_URL", raising=False)
    mod = importlib.reload(app_module)
    c = TestClient(mod.app)
    assert c.get("/health", headers={"Origin": "http://localhost:3000"}).headers["access-control-allow-origin"] == "http://localhost:3000"
    assert "access-control-allow-origin" not in c.get("/health", headers={"Origin": "https://evil.example"}).headers


def test_client_id_ignores_spoofable_forwarded_for(monkeypatch):
    from starlette.requests import Request
    import app as app_module

    def req(headers):
        return Request({"type": "http", "headers": [(k.encode(), v.encode()) for k, v in headers.items()],
                        "client": ("10.0.0.9", 1234)})

    monkeypatch.setattr(app_module, "ON_VERCEL", False)
    assert app_module.client_id(req({"x-forwarded-for": "1.2.3.4"})) == "10.0.0.9"
    assert app_module.client_id(req({"x-vercel-forwarded-for": "1.2.3.4"})) == "10.0.0.9"
    monkeypatch.setattr(app_module, "ON_VERCEL", True)
    assert app_module.client_id(req({"x-vercel-forwarded-for": "5.6.7.8", "x-forwarded-for": "1.2.3.4"})) == "5.6.7.8"


def test_split_preview_needs_no_key_and_returns_offsets(simple_text):
    client = TestClient(api.app)
    r = client.post("/split", json={"text": simple_text})
    assert r.status_code == 200
    body = r.json()
    assert body["passed"] and body["clauses"]
    first = body["clauses"][0]
    assert simple_text[first["start"]:first["end"]].strip()


def test_new_request_shape_sends_reviewers_and_judge(fake_backends, simple_text):
    client = TestClient(api.app)
    r = client.post("/analyze/stream", json={
        "text": simple_text,
        "connections": [{"id": "k1", "provider": "openai", "api_key": KEY}],
        "reviewers": [{"connection": "k1", "model": "gpt-x"}, {"connection": "k1", "model": "gpt-x"},
                      {"connection": "k1", "model": "gpt-y"}],
        "judge": 2,
    })
    assert r.status_code == 200, r.text
    labels = [m.label for m in fake_backends["models"]]
    assert labels == ["openai:gpt-x", "openai:gpt-x#2", "openai:gpt-y"]
    assert KEY not in r.text


@pytest.mark.parametrize("body", [
    {"connections": [{"id": "k1", "provider": "openai", "api_key": KEY}], "reviewers": []},
    {"connections": [{"id": "k1", "provider": "openai", "api_key": KEY}], "reviewers": [{"connection": "k2", "model": "m"}]},
    {"connections": [{"id": "k1", "provider": "openai", "api_key": KEY}], "reviewers": [{"connection": "k1", "model": "m"}] * 4},
    {"connections": [{"id": "k1", "provider": "openai", "api_key": KEY}], "reviewers": [{"connection": "k1", "model": "m"}],
     "models": [{"provider": "openai", "api_key": KEY}]},
])
def test_new_request_shape_rejects_bad_reviewers(body, simple_text):
    r = TestClient(api.app).post("/analyze/stream", json={"text": simple_text, **body})
    assert r.status_code in (400, 422)
    assert KEY not in r.text
