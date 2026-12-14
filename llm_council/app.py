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
from typing import AsyncIterator

from dotenv import load_dotenv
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
logger = logging.getLogger("legalsense.api")

app = FastAPI(title="LegalSense API")

FRONTEND_URL = os.getenv("FRONTEND_URL", "*")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_URL] if FRONTEND_URL != "*" else ["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

# Server-side keys are for local development only. A public deployment leaves
# this off so that every live run uses the caller's own key.
ALLOW_SERVER_KEYS = os.getenv("ALLOW_SERVER_KEYS", "").lower() in ("1", "true", "yes")
KEEPALIVE_SECS = 15.0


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
    return [{"id": rs.id, "name": rs.name, "description": rs.description,
             "clause_types": rs.type_names} for rs in map(load_ruleset, available_rulesets())]


@app.post("/analyze/stream")
async def analyze_stream(req: AnalyzeRequest):
    try:
        load_ruleset(req.ruleset)
    except UnknownRuleSet as e:
        raise HTTPException(400, str(e))
    if not req.text.strip():
        raise HTTPException(400, "The document is empty.")
    models = build_models(req)
    return StreamingResponse(
        with_keepalive(run_stream(req.text, models, req.ruleset)),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", 8000)))
