import asyncio
import json

import httpx
import openai
import pytest
from pydantic import SecretStr

from pipeline import config
from pipeline.llm import (BudgetExceeded, FatalError, OpenAICompatBackend, RetryableError, RunContext,
                          ValidationFailed, strict_json_schema, structured_call)
from pipeline.providers import ModelConfig, Provider
from pipeline.schemas import AnalysisOutput, ArbitrationOutput, CouncilOutput
from tests.fakes import FakeBackend, assessment

GOOD = {"assessments": [assessment("C1", "Payment Terms", 6.0)]}
VCTX = {"allowed_types": ["Payment Terms"], "expected_ids": ["C1"]}


def make_ctx():
    sleeps = []

    async def fake_sleep(secs):
        sleeps.append(secs)

    ctx = RunContext(sleep=fake_sleep)
    return ctx, sleeps


def scripted(*steps):
    """Backend that plays the steps in order: an Exception is raised, anything else returned."""
    it = iter(steps)

    def handler(*_):
        step = next(it)
        if isinstance(step, Exception):
            raise step
        return step
    return FakeBackend("fake:model", handler)


async def call(backend, ctx):
    return await structured_call(backend, system="s", payload={"clauses": []}, schema=AnalysisOutput,
                                 ctx=ctx, validation_context=VCTX)


async def test_retries_recoverable_errors_with_backoff_and_retry_after():
    ctx, sleeps = make_ctx()
    b = scripted(RetryableError("429", retry_after=7), RetryableError("503"), GOOD)
    out = await call(b, ctx)
    assert out.assessments[0].risk_score == 6.0
    assert ctx.calls == 3
    assert sleeps[0] >= 7                      # Retry-After honoured
    assert 2 <= sleeps[1] <= 2.5               # second backoff step, with jitter


async def test_gives_up_after_max_retries():
    ctx, sleeps = make_ctx()
    b = scripted(*[RetryableError("503")] * (config.MAX_RETRIES + 1))
    with pytest.raises(RetryableError, match="gave up"):
        await call(b, ctx)
    assert ctx.calls == config.MAX_RETRIES + 1
    assert len(sleeps) == config.MAX_RETRIES


async def test_fatal_errors_fail_fast():
    ctx, sleeps = make_ctx()
    with pytest.raises(FatalError):
        await call(scripted(FatalError("AuthenticationError (401)")), ctx)
    assert ctx.calls == 1 and sleeps == []


async def test_one_repair_attempt_on_validation_error():
    ctx, _ = make_ctx()
    bad = {"assessments": [assessment("C1", "Made Up Type", 6.0)]}
    b = scripted(bad, GOOD)
    out = await call(b, ctx)
    assert out.assessments[0].clause_type == "Payment Terms"
    repair = b.calls[1]["messages"][-1]["content"]
    assert "failed validation" in repair and "clause_type" in repair


async def test_second_validation_failure_raises():
    ctx, _ = make_ctx()
    with pytest.raises(ValidationFailed):
        await call(scripted("not json", {"assessments": []}), ctx)


async def test_markdown_fences_are_tolerated():
    ctx, _ = make_ctx()
    out = await call(scripted("```json\n" + json.dumps(GOOD) + "\n```"), ctx)
    assert out.assessments[0].clause_id == "C1"


async def test_timeouts_are_retried(monkeypatch):
    monkeypatch.setattr(config, "CALL_TIMEOUT_SECS", 0.05)
    ctx, _ = make_ctx()
    n = {"calls": 0}

    class Slow:
        label = "slow:model"

        async def complete(self, messages, response_format, timeout):
            n["calls"] += 1
            if n["calls"] == 1:
                await asyncio.sleep(5)
            return json.dumps(GOOD)

    out = await call(Slow(), ctx)
    assert out.assessments and n["calls"] == 2


async def test_budget_exhausted():
    ctx, _ = make_ctx()
    ctx.deadline = 0
    with pytest.raises(BudgetExceeded):
        await call(scripted(GOOD), ctx)


async def test_semaphore_limits_concurrency():
    ctx = RunContext(max_concurrency=2)
    active = {"now": 0, "max": 0}

    class Busy:
        label = "busy:model"

        async def complete(self, messages, response_format, timeout):
            active["now"] += 1
            active["max"] = max(active["max"], active["now"])
            await asyncio.sleep(0.01)
            active["now"] -= 1
            return json.dumps({"assessments": []})

    await asyncio.gather(*(structured_call(Busy(), system="s", payload={}, schema=AnalysisOutput, ctx=ctx)
                           for _ in range(6)))
    assert active["max"] == 2


@pytest.mark.parametrize("model", [AnalysisOutput, CouncilOutput, ArbitrationOutput])
def test_strict_schema_is_portable(model):
    schema = strict_json_schema(model)
    text = json.dumps(schema)
    assert "$ref" not in text and "minimum" not in text and '"title"' not in text

    def walk(node):
        if isinstance(node, dict):
            if node.get("type") == "object":
                assert node["additionalProperties"] is False
                assert set(node["required"]) == set(node["properties"])
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)
    walk(schema)


# ── The real OpenAI-compatible backend, with the HTTP call stubbed out ──────

def _backend(provider):
    return OpenAICompatBackend(ModelConfig(provider=provider, api_key=SecretStr("sk-test-secret")))


def _resp(status, headers=None):
    return httpx.Response(status, headers=headers or {}, request=httpx.Request("POST", "https://x/v1/chat"))


@pytest.mark.parametrize("provider", [Provider.OPENAI, Provider.ANTHROPIC, Provider.GEMINI])
async def test_backend_request_shape(provider):
    b = _backend(provider)
    seen = {}

    async def create(**kwargs):
        seen.update(kwargs)
        msg = type("M", (), {"content": "{}"})
        return type("R", (), {"choices": [type("C", (), {"message": msg})]})

    b._client.chat.completions.create = create
    assert await b.complete([{"role": "user", "content": "x"}], {"type": "json_schema"}, 30) == "{}"
    assert "temperature" not in seen and "top_p" not in seen
    assert seen["response_format"] == {"type": "json_schema"}
    assert seen["model"] == b.cfg.model_id
    await b.aclose()


@pytest.mark.parametrize("exc,expected", [
    (openai.RateLimitError("rate", response=_resp(429, {"retry-after": "3"}), body=None), RetryableError),
    (openai.InternalServerError("boom", response=_resp(503), body=None), RetryableError),
    (openai.AuthenticationError("bad key", response=_resp(401), body=None), FatalError),
    (openai.BadRequestError("bad", response=_resp(400), body=None), FatalError),
])
async def test_backend_error_mapping(exc, expected):
    b = _backend(Provider.OPENAI)

    async def create(**kwargs):
        raise exc

    b._client.chat.completions.create = create
    with pytest.raises(expected) as info:
        await b.complete([], {}, 30)
    assert "sk-test-secret" not in str(info.value)
    if isinstance(exc, openai.RateLimitError):
        assert info.value.retry_after == 3
    await b.aclose()


async def test_bad_request_keeps_the_provider_reason_without_secrets():
    b = _backend(Provider.GEMINI)
    body = [{"error": {"code": 400, "status": "INVALID_ARGUMENT",
                       "message": "Request contains an invalid argument. key=AIzaSyFAKEFAKEFAKEFAKE1234 sk-test-secret"}}]

    async def create(**kwargs):
        raise openai.BadRequestError("bad", response=_resp(400), body=body)

    b._client.chat.completions.create = create
    with pytest.raises(FatalError) as info:
        await b.complete([], {}, 30)
    text = str(info.value)
    assert "invalid argument" in text
    assert "AIza" not in text and "sk-test-secret" not in text
    assert info.value.stops_backend is False
    await b.aclose()


async def test_auth_error_stops_the_provider():
    b = _backend(Provider.OPENAI)

    async def create(**kwargs):
        raise openai.AuthenticationError("bad key", response=_resp(401), body={"error": {"message": "Incorrect API key"}})

    b._client.chat.completions.create = create
    with pytest.raises(FatalError) as info:
        await b.complete([], {}, 30)
    assert info.value.stops_backend is True
    await b.aclose()


def test_scrubber_hides_long_tokens_and_other_key_styles():
    from pipeline.llm import _SECRET_RE
    for secret in ["xai-ABCDEFGH12345678", "gsk_ABCDEFGH12345678", "api_key=abc123",
                   "a1b2c3d4e5f6g7h8i9j0k1l2m3n4", "Bearer eyJhbGciOi"]:
        assert secret not in _SECRET_RE.sub("[hidden]", f"error near {secret} here"), secret
    assert _SECRET_RE.sub("[hidden]", "model gemini-3.8-flash not found") == "model gemini-3.8-flash not found"


async def test_out_of_credit_stops_the_reviewer():
    b = _backend(Provider.OPENAI)

    async def create(**kwargs):
        raise openai.RateLimitError("quota", response=_resp(429),
                                    body={"error": {"message": "You exceeded your current quota", "code": "insufficient_quota"}})

    b._client.chat.completions.create = create
    with pytest.raises(FatalError) as info:
        await b.complete([], {}, 30)
    assert info.value.kind == "out_of_credit" and info.value.stops_backend is True
    await b.aclose()


async def test_wrong_model_name_has_its_own_kind():
    b = _backend(Provider.OPENAI)

    async def create(**kwargs):
        raise openai.NotFoundError("missing", response=_resp(404), body={"error": {"message": "model not found"}})

    b._client.chat.completions.create = create
    with pytest.raises(FatalError) as info:
        await b.complete([], {}, 30)
    assert info.value.kind == "model_not_found" and info.value.stops_backend is True
    await b.aclose()


async def test_rate_limit_kind_and_retry_notice():
    from pipeline.llm import RunContext, structured_call
    from pydantic import BaseModel

    class Out(BaseModel):
        ok: bool

    notices = []
    attempts = {"n": 0}

    class Flaky:
        label = "openai:m"

        async def complete(self, messages, response_format, timeout):
            attempts["n"] += 1
            if attempts["n"] == 1:
                raise RetryableError("slow down", retry_after=0, kind="rate_limited")
            return '{"ok": true}'

    ctx = RunContext()
    ctx.notify = lambda *a: notices.append(a)
    out = await structured_call(Flaky(), system="s", payload={}, schema=Out, ctx=ctx)
    assert out.ok and notices and notices[0][0] == "openai:m" and notices[0][1] == "rate_limited"


async def test_falls_back_when_a_service_rejects_json_schema():
    b = OpenAICompatBackend(ModelConfig(provider=Provider.CUSTOM, api_key=SecretStr("sk-test-secret"),
                                        model="m", base_url="https://api.example.com/v1"))
    seen = []

    async def create(**kwargs):
        seen.append(kwargs.get("response_format"))
        if kwargs.get("response_format", {}).get("type") == "json_schema":
            raise openai.BadRequestError("bad", response=_resp(400),
                                         body={"error": {"message": "response_format json_schema is not supported"}})
        msg = type("M", (), {"content": "{}"})
        return type("R", (), {"choices": [type("C", (), {"message": msg})]})

    b._client.chat.completions.create = create
    fmt = {"type": "json_schema", "json_schema": {"name": "Out", "schema": {"type": "object"}}}
    assert await b.complete([{"role": "user", "content": "x"}], fmt, 30) == "{}"
    assert seen[0]["type"] == "json_schema" and seen[-1] in ({"type": "json_object"}, None)
    await b.aclose()


async def test_custom_service_refuses_private_addresses(monkeypatch):
    import socket
    from pipeline.llm import make_client

    def fake_getaddrinfo(host, port, *a, **k):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.7", port))]

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)
    b = OpenAICompatBackend(ModelConfig(provider=Provider.CUSTOM, api_key=SecretStr("sk-test-secret"),
                                        model="m", base_url="https://looks-public.example.com/v1"))
    with pytest.raises(FatalError) as info:
        await b.complete([{"role": "user", "content": "x"}], {"type": "json_object"}, 5)
    assert "private" in str(info.value).lower()
    await b.aclose()
