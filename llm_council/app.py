"""LegalSense API. Stateless: nothing is written to disk, nothing is kept between requests.

The browser extracts the text of the document and sends it here together with
the caller's own API keys. The check streams its progress back as
Server-Sent Events. Keys live only for the length of the request: they are
held in ``SecretStr``, never logged and never echoed in error messages.

The demo mode needs no backend at all: the browser replays a recorded run
from a static file.
"""
import asyncio
import logging
import os
import time
from collections import deque
from typing import AsyncIterator

try:  # local development only; not installed in the Vercel deployment
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover
    def load_dotenv() -> bool:
        return False
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from pipeline import ModelConfig, PipelineEvent, Provider, check_document, models_from_env, open_backends
from pipeline import config as limits
from pipeline.llm import FatalError, LLMError, RetryableError, make_client
from pipeline.providers import PROVIDERS, BaseUrlError, PrivateAddressError, unique_labels, validate_base_url
from pipeline.segmentation import segment_by_rules
from pipeline.rulesets import DEFAULT_RULESET, UnknownRuleSet, available_rulesets, load_ruleset

load_dotenv()
logging.basicConfig(level=logging.INFO)
# The HTTP client libraries log every request URL at INFO. Nothing sensitive is
# in those lines today, but keep them quiet so a library change cannot start
# writing request details into the server log.
for _noisy in ("httpx", "httpcore", "openai"):
    logging.getLogger(_noisy).setLevel(logging.WARNING)
logger = logging.getLogger("legalsense.api")

app = FastAPI(title="LegalSense API")

# On Vercel the UI and the API share one origin, so no CORS is needed and none
# is sent: other websites cannot drive this API from a visitor's browser.
# Locally the Vite dev server (port 3000) is allowed by default; FRONTEND_URL
# (comma separated origins) overrides that.
ON_VERCEL = bool(os.getenv("VERCEL"))
LOCAL_ORIGINS = "http://localhost:3000,http://127.0.0.1:3000"
FRONTEND_URL = os.getenv("FRONTEND_URL", "" if ON_VERCEL else LOCAL_ORIGINS).strip()
if FRONTEND_URL:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[o.strip() for o in FRONTEND_URL.split(",") if o.strip()],
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type", "Accept"],
    )

# Server-side keys are for local development only. A public deployment leaves
# this off so that every live run uses the caller's own key.
ALLOW_SERVER_KEYS = os.getenv("ALLOW_SERVER_KEYS", "").lower() in ("1", "true", "yes")
KEEPALIVE_SECS = 15.0


# ── Rate limit ───────────────────────────────────────────────────────────────

STALE_RUN_SECS = limits.TOTAL_BUDGET_SECS + 60

class RateLimiter:
    """Caps live runs per client and at once, so one visitor cannot use up the
    hosting quota. In memory only: nothing is logged or written anywhere, and
    on a serverless host each warm instance keeps its own count (a soft limit).
    """

    def __init__(self, per_window: int, window_secs: float, max_concurrent: int, clock=time.monotonic):
        self.per_window = per_window
        self.window_secs = window_secs
        self.max_concurrent = max_concurrent
        self.clock = clock
        self.hits: dict[str, deque[float]] = {}
        self.active: dict[object, float] = {}  # run token -> start time

    def acquire(self, client: str) -> tuple[object | None, str | None]:
        """Reserve a run. Returns (token, None), or (None, error message) when over a limit."""
        now = self.clock()
        cutoff = now - self.window_secs
        for key in [k for k, q in self.hits.items() if not q or q[-1] <= cutoff]:
            del self.hits[key]
        # A run that never released (client gone before streaming began) expires.
        stale = now - STALE_RUN_SECS
        for tok in [t for t, started in self.active.items() if started <= stale]:
            del self.active[tok]
        if self.max_concurrent and len(self.active) >= self.max_concurrent:
            return None, "The live check is busy right now. Please try again in a minute."
        q = self.hits.setdefault(client, deque())
        while q and q[0] <= cutoff:
            q.popleft()
        if self.per_window and len(q) >= self.per_window:
            wait = int(q[0] + self.window_secs - now) + 1
            return None, f"Too many live checks from this connection. Please try again in {max(1, -(-wait // 60))} min."
        q.append(now)
        token = object()
        self.active[token] = now
        return token, None

    def release(self, token: object) -> None:
        self.active.pop(token, None)


limiter = RateLimiter(
    per_window=int(os.getenv("RATE_LIMIT_RUNS", "5")),
    window_secs=float(os.getenv("RATE_LIMIT_WINDOW_SECS", "600")),
    max_concurrent=int(os.getenv("MAX_CONCURRENT_RUNS", "4")),
)


def client_id(request: Request) -> str:
    # On Vercel, x-vercel-forwarded-for and x-real-ip are set by the platform
    # and cannot be supplied by the caller. Elsewhere fall back to the socket
    # address; x-forwarded-for is not trusted because any client can send it.
    for header in ("x-vercel-forwarded-for", "x-real-ip"):
        value = request.headers.get(header, "").split(",")[0].strip()
        if value and ON_VERCEL:
            return value
    return request.client.host if request.client else "unknown"


async def released_at_end(events: AsyncIterator[str], token: object) -> AsyncIterator[str]:
    try:
        async for item in events:
            yield item
    finally:
        limiter.release(token)


# ── Request models ───────────────────────────────────────────────────────────

class ModelIn(BaseModel):
    """Older request shape: one reviewer per provider. Still accepted."""
    model_config = ConfigDict(extra="forbid")

    provider: Provider
    api_key: SecretStr = Field(min_length=8, max_length=400)
    model: str = Field(default="", max_length=100)
    base_url: str | None = Field(default=None, max_length=200)


class ConnectionIn(BaseModel):
    """One key: a provider, its key and, for a custom service, its address."""
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=20, pattern=r"^[A-Za-z0-9_-]+$")
    provider: Provider
    api_key: SecretStr = Field(min_length=8, max_length=400)
    base_url: str | None = Field(default=None, max_length=200)


class ReviewerIn(BaseModel):
    """One reviewer: a model on one of the connections."""
    model_config = ConfigDict(extra="forbid")

    connection: str = Field(min_length=1, max_length=20)
    model: str = Field(default="", max_length=100)


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1, max_length=limits.MAX_DOCUMENT_CHARS)
    filename: str | None = Field(default=None, max_length=200)
    ruleset: str = Field(default=DEFAULT_RULESET, max_length=64)
    models: list[ModelIn] = Field(default_factory=list, max_length=limits.MAX_REVIEWERS)
    connections: list[ConnectionIn] = Field(default_factory=list, max_length=limits.MAX_REVIEWERS)
    reviewers: list[ReviewerIn] = Field(default_factory=list, max_length=limits.MAX_REVIEWERS)
    judge: int | None = Field(default=None, ge=0, lt=limits.MAX_REVIEWERS)


@app.exception_handler(RequestValidationError)
async def _validation_error(_: Request, exc: RequestValidationError):
    # FastAPI's default body echoes the input, which could include an API key.
    errors = [{"loc": [str(p) for p in e.get("loc", [])], "msg": e.get("msg", "invalid")} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": errors})


def _config(provider: Provider, api_key: SecretStr, model: str, base_url: str | None, connection: str) -> ModelConfig:
    spec = PROVIDERS[provider]
    try:
        validate_base_url(provider, base_url)
    except BaseUrlError as e:
        raise HTTPException(400, str(e))
    if not model.strip() and not spec.default_model:
        raise HTTPException(400, f"Pick a model for your {spec.name} key.")
    return ModelConfig(provider=provider, api_key=api_key, model=model, base_url=base_url or None,
                       connection=connection)


def build_models(req: AnalyzeRequest) -> tuple[list[ModelConfig], str | None]:
    """The reviewers for this run, with unique labels, and the label of the judge they picked."""
    if req.models and (req.connections or req.reviewers):
        raise HTTPException(400, "Send either models or connections with reviewers, not both.")
    if req.connections or req.reviewers:
        conns = {c.id: c for c in req.connections}
        if len(conns) != len(req.connections):
            raise HTTPException(400, "Each key needs its own id.")
        if not req.reviewers:
            raise HTTPException(400, "Add at least one reviewer.")
        out = []
        for r in req.reviewers:
            c = conns.get(r.connection)
            if c is None:
                raise HTTPException(400, "A reviewer points to a key that was not sent.")
            out.append(_config(c.provider, c.api_key, r.model, c.base_url, c.id))
    elif req.models:
        providers = [m.provider for m in req.models]
        if len(set(providers)) != len(providers):
            raise HTTPException(400, "Use each provider at most once.")
        out = [_config(m.provider, m.api_key, m.model, m.base_url, m.provider.value) for m in req.models]
    elif ALLOW_SERVER_KEYS and (env := models_from_env()):
        out = env
    else:
        raise HTTPException(400, "Add at least one API key.")
    out = unique_labels(out)
    judge = None
    if req.judge is not None and len(out) > 1:
        if req.judge >= len(out):
            raise HTTPException(400, "The judge must be one of the reviewers.")
        judge = out[req.judge].label
    return out, judge


# ── Server-Sent Events ───────────────────────────────────────────────────────

def sse(event: PipelineEvent) -> str:
    return f"event: {event.type}\ndata: {event.model_dump_json()}\n\n"


async def with_keepalive(events: AsyncIterator[str], every: float = KEEPALIVE_SECS) -> AsyncIterator[str]:
    """Pass events through, sending an SSE comment when the pipeline is quiet.

    A long model call can take tens of seconds; the comment keeps proxies from
    closing an idle connection. The pending step is never cancelled.
    """
    it = events.__aiter__()
    step = asyncio.ensure_future(it.__anext__())
    try:
        while True:
            done, _ = await asyncio.wait({step}, timeout=every)
            if not done:
                yield ": keepalive\n\n"
                continue
            try:
                item = step.result()
            except StopAsyncIteration:
                return
            yield item
            step = asyncio.ensure_future(it.__anext__())
    finally:
        if not step.done():
            step.cancel()


async def run_stream(text: str, models: list[ModelConfig], ruleset: str, judge: str | None = None) -> AsyncIterator[str]:
    try:
        async with open_backends(models) as backends:
            async for ev in check_document(text, backends, ruleset_id=ruleset, judge=judge):
                yield sse(ev)
    except asyncio.CancelledError:
        raise
    except Exception as e:  # never let a key or prompt text reach the log
        logger.error("Run failed: %s", type(e).__name__)
        yield sse(PipelineEvent(type="error", message="The check stopped unexpectedly. Please try again."))


# ── Routes ───────────────────────────────────────────────────────────────────

@app.get("/health")
async def health_check():
    return {"status": "ok"}


@app.get("/config")
async def get_config():
    return {
        "max_document_chars": limits.MAX_DOCUMENT_CHARS,
        "max_reviewers": limits.MAX_REVIEWERS,
        "server_keys": ALLOW_SERVER_KEYS and bool(models_from_env()),
        "providers": {p.value: {"name": s.name, "default_model": s.default_model, "base_url": s.base_url,
                                "preferred": s.preferred} for p, s in PROVIDERS.items()},
    }


# Light, key-free helpers for the setup screen. They have their own, looser
# limit so the setup screen cannot be used to hammer providers or the server.
helper_limiter = RateLimiter(per_window=int(os.getenv("HELPER_LIMIT", "40")), window_secs=600, max_concurrent=0)


def _helper_allowed(request: Request) -> None:
    token, busy = helper_limiter.acquire(client_id(request))
    if busy:
        raise HTTPException(429, "Too many checks from this connection. Please wait a few minutes.")
    helper_limiter.release(token)


class SplitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Longer than a review allows, so the setup screen can offer to pick sections of a long contract.
    text: str = Field(min_length=1, max_length=limits.MAX_DOCUMENT_CHARS * 4)


@app.post("/split")
async def split_preview(req: SplitRequest, request: Request):
    """How the rules split the document, before any key is used. No model is called."""
    _helper_allowed(request)
    seg = segment_by_rules(req.text)
    return {"passed": seg.passed, "method": seg.method, "reasons": seg.reasons,
            "coverage": seg.checks.coverage,
            "max_chars": limits.MAX_DOCUMENT_CHARS, "max_clauses": limits.MAX_CLAUSES,
            "clauses": [{"id": c.id, "number": c.number, "heading": c.heading, "part": c.part,
                         "start": c.start, "end": c.end} for c in seg.clauses]}


class TestConnectionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider: Provider
    api_key: SecretStr = Field(min_length=8, max_length=400)
    base_url: str | None = Field(default=None, max_length=200)


@app.post("/test-connection")
async def test_connection(req: TestConnectionIn, request: Request):
    """Check a key with one cheap call and list the models it can use. Nothing is kept."""
    _helper_allowed(request)
    try:
        cfg = ModelConfig(provider=req.provider, api_key=req.api_key, base_url=req.base_url or None,
                          model=PROVIDERS[req.provider].default_model or "x")
        cfg.resolved_base_url
    except BaseUrlError as e:
        return {"ok": False, "kind": "bad_address", "message": str(e)}
    import openai
    client = make_client(cfg)
    try:
        page = await asyncio.wait_for(client.models.list(), timeout=12)
        ids = sorted({m.id for m in page.data if getattr(m, "id", None)})[:400]
        return {"ok": True, "models": ids}
    except asyncio.TimeoutError:
        return {"ok": False, "kind": "timed_out", "message": "The service did not answer in time."}
    except openai.AuthenticationError:
        return {"ok": False, "kind": "key_refused", "message": "The key was refused."}
    except openai.PermissionDeniedError:
        return {"ok": False, "kind": "key_refused", "message": "This key is not allowed to use the service."}
    except openai.NotFoundError:
        # Some compatible services do not list models; the key may still work.
        return {"ok": True, "models": [], "note": "This service does not list its models. Type the model name."}
    except openai.APIConnectionError as e:
        cause = e.__cause__ or e.__context__
        if isinstance(cause, PrivateAddressError) or "private or internal" in str(cause or ""):
            return {"ok": False, "kind": "bad_address", "message": "That address points to a private or internal network."}
        hint = " Check the address." if req.provider == Provider.CUSTOM else " Try again in a moment."
        return {"ok": False, "kind": "connection", "message": "Could not reach the service." + hint}
    except openai.APIStatusError as e:
        return {"ok": False, "kind": "other", "message": f"The service answered with an error ({e.status_code})."}
    except Exception as e:  # never let a key reach the log
        logger.error("Test connection failed: %s", type(e).__name__)
        return {"ok": False, "kind": "other", "message": "The check failed. Please try again."}
    finally:
        await client.close()


@app.get("/rulesets")
async def list_rulesets():
    return [{"id": rs.id, "name": rs.name, "description": rs.description, "jurisdiction": rs.jurisdiction,
             "reviewing_party": rs.reviewing_party, "keywords": rs.keywords,
             "clause_types": rs.type_names} for rs in map(load_ruleset, available_rulesets())]


@app.post("/analyze/stream")
async def analyze_stream(req: AnalyzeRequest, request: Request):
    try:
        load_ruleset(req.ruleset)
    except UnknownRuleSet as e:
        raise HTTPException(400, str(e))
    if not req.text.strip():
        raise HTTPException(400, "The document is empty.")
    models, judge = build_models(req)
    token, busy = limiter.acquire(client_id(request))
    if busy:
        raise HTTPException(429, busy)
    return StreamingResponse(
        released_at_end(with_keepalive(run_stream(req.text, models, req.ruleset, judge)), token),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"},
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", 8000)))
