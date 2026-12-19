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
from pipeline.providers import PROVIDERS, BaseUrlError, validate_base_url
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
    model_config = ConfigDict(extra="forbid")

    provider: Provider
    api_key: SecretStr = Field(min_length=8, max_length=400)
    model: str = Field(default="", max_length=100)
    base_url: str | None = Field(default=None, max_length=200)


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1, max_length=limits.MAX_DOCUMENT_CHARS)
    filename: str | None = Field(default=None, max_length=200)
    ruleset: str = Field(default=DEFAULT_RULESET, max_length=64)
    models: list[ModelIn] = Field(default_factory=list, max_length=len(Provider))


@app.exception_handler(RequestValidationError)
async def _validation_error(_: Request, exc: RequestValidationError):
    # FastAPI's default body echoes the input, which could include an API key.
    errors = [{"loc": [str(p) for p in e.get("loc", [])], "msg": e.get("msg", "invalid")} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": errors})


def build_models(req: AnalyzeRequest) -> list[ModelConfig]:
    if not req.models:
        if ALLOW_SERVER_KEYS and (env := models_from_env()):
            return env
        raise HTTPException(400, "Add at least one API key.")
    providers = [m.provider for m in req.models]
    if len(set(providers)) != len(providers):
        raise HTTPException(400, "Use each provider at most once.")
    out = []
    for m in req.models:
        try:
            validate_base_url(m.provider, m.base_url)
        except BaseUrlError as e:
            raise HTTPException(400, str(e))
        out.append(ModelConfig(provider=m.provider, api_key=m.api_key, model=m.model, base_url=m.base_url or None))
    return out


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


async def run_stream(text: str, models: list[ModelConfig], ruleset: str) -> AsyncIterator[str]:
    try:
        async with open_backends(models) as backends:
            async for ev in check_document(text, backends, ruleset_id=ruleset):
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
        "server_keys": ALLOW_SERVER_KEYS and bool(models_from_env()),
        "providers": {p.value: {"default_model": s.default_model, "base_url": s.base_url}
                      for p, s in PROVIDERS.items()},
    }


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
    models = build_models(req)
    token, busy = limiter.acquire(client_id(request))
    if busy:
        raise HTTPException(429, busy)
    return StreamingResponse(
        released_at_end(with_keepalive(run_stream(req.text, models, req.ruleset)), token),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"},
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", 8000)))
