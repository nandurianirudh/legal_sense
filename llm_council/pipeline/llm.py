"""Structured LLM calls with retries, timeouts and Pydantic validation.

``structured_call`` is the only way the pipeline talks to a model. It:
- sends the Pydantic model's JSON schema as a strict ``response_format``,
- validates the reply with the same Pydantic model,
- gives a failed validation one "repair" attempt that shows the model the error,
- retries only recoverable failures (429, 5xx, timeouts, dropped connections)
  up to ``MAX_RETRIES`` times with exponential backoff, jitter and Retry-After,
- fails fast on bad keys and bad requests,
- respects a per-call timeout and a whole-run time budget,
- limits concurrency with a shared semaphore.
"""
from __future__ import annotations

import asyncio
import copy
import json
import logging
import random
import re
import time
from typing import Any, Protocol, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from . import config
from .providers import ModelConfig

log = logging.getLogger("legalsense.llm")

T = TypeVar("T", bound=BaseModel)


# ── Errors ───────────────────────────────────────────────────────────────────

class LLMError(Exception):
    """Base class. Messages never include API keys or prompt text."""


class RetryableError(LLMError):
    def __init__(self, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.retry_after = retry_after


class FatalError(LLMError):
    """Bad key, bad request, unknown model: retrying will not help.

    ``stops_backend`` is True when every later call to the same model would
    fail too (bad key, no access, unknown model). A 400 is about one request,
    so the model keeps working on the other batches.
    """

    def __init__(self, message: str, stops_backend: bool = True):
        super().__init__(message)
        self.stops_backend = stops_backend


# Anything that looks like a credential is cut out of provider error text:
# known key prefixes, bearer tokens, key=... query parameters, and any long
# unbroken run of key-like characters (24 or more) that a provider might echo.
_SECRET_RE = re.compile(
    r"(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,}|xai-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}"
    r"|Bearer\s+\S+|(?:api[_-]?)?key=[^\s&\"']+|[A-Za-z0-9_\-]{24,})")


def provider_detail(e: Any, limit: int = 200) -> str:
    """A short, credential-free reason from a provider error, or ''."""
    msg = ""
    body = getattr(e, "body", None)
    if isinstance(body, dict):
        inner = body.get("error", body)
        if isinstance(inner, dict):
            msg = str(inner.get("message") or "")
        elif isinstance(inner, str):
            msg = inner
    elif isinstance(body, list) and body and isinstance(body[0], dict):
        inner = body[0].get("error", body[0])
        msg = str(inner.get("message") or "") if isinstance(inner, dict) else ""
    msg = _SECRET_RE.sub("[hidden]", " ".join(msg.split()))
    return msg[:limit].rstrip() + ("..." if len(msg) > limit else "")


class ValidationFailed(LLMError):
    pass


class BudgetExceeded(LLMError):
    pass


# ── Budget and call accounting ───────────────────────────────────────────────

class RunContext:
    """Shared per-run state: time budget, concurrency limit and call counter."""

    def __init__(
        self,
        budget_secs: float = config.TOTAL_BUDGET_SECS,
        max_concurrency: int = config.MAX_CONCURRENCY,
        sleep=asyncio.sleep,
    ):
        self.deadline = time.monotonic() + budget_secs
        self.semaphore = asyncio.Semaphore(max_concurrency)
        self.calls = 0
        self.sleep = sleep

    def remaining(self) -> float:
        return self.deadline - time.monotonic()


# ── Backends ─────────────────────────────────────────────────────────────────

class ChatBackend(Protocol):
    """Anything that can turn chat messages into a JSON string."""

    label: str

    async def complete(self, messages: list[dict], response_format: dict, timeout: float) -> str: ...


class OpenAICompatBackend:
    """One model behind an OpenAI-compatible endpoint (OpenAI, Anthropic or Gemini).

    A new client is created per run and closed afterwards; nothing is cached
    by key. SDK retries are disabled because ``structured_call`` owns retries.
    """

    def __init__(self, cfg: ModelConfig):
        from openai import AsyncOpenAI

        self.cfg = cfg
        self.label = cfg.label
        self._client = AsyncOpenAI(
            api_key=cfg.api_key.get_secret_value(),
            base_url=cfg.resolved_base_url,
            max_retries=0,
            timeout=httpx.Timeout(config.CALL_TIMEOUT_SECS, connect=config.CONNECT_TIMEOUT_SECS),
        )

    async def aclose(self) -> None:
        await self._client.close()

    async def complete(self, messages: list[dict], response_format: dict, timeout: float) -> str:
        import openai

        kwargs: dict[str, Any] = dict(
            model=self.cfg.model_id,
            messages=messages,
            response_format=response_format,
            max_completion_tokens=config.MAX_OUTPUT_TOKENS,
            timeout=httpx.Timeout(timeout, connect=min(config.CONNECT_TIMEOUT_SECS, timeout)),
        )
        try:
            resp = await self._client.chat.completions.create(**kwargs)
        except openai.RateLimitError as e:
            raise RetryableError("rate limited (429)", _retry_after(e)) from None
        except openai.InternalServerError as e:
            raise RetryableError(f"server error ({e.status_code})", _retry_after(e)) from None
        except (openai.APITimeoutError, openai.APIConnectionError) as e:
            raise RetryableError(type(e).__name__) from None
        except openai.APIStatusError as e:
            # 400, 401, 403, 404, 422 and friends
            detail = provider_detail(e)
            message = f"{type(e).__name__} ({e.status_code})" + (f": {detail}" if detail else "")
            raise FatalError(message, stops_backend=e.status_code in (401, 403, 404)) from None
        choice = resp.choices[0] if resp.choices else None
        content = choice.message.content if choice else None
        if not content:
            raise RetryableError("empty response")
        return content


def _retry_after(e: Any) -> float | None:
    try:
        value = e.response.headers.get("retry-after")
        return float(value) if value is not None else None
    except (AttributeError, TypeError, ValueError):
        return None


# ── JSON schema helpers ─────────────────────────────────────────────────────

# Keywords that not every provider's strict mode accepts. Pydantic still
# enforces them when it validates the reply.
_DROP_KEYS = {"title", "default", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum",
              "minLength", "maxLength", "pattern", "format", "minItems", "maxItems", "examples"}


def strict_json_schema(model: type[BaseModel]) -> dict:
    """A portable strict schema: refs inlined, every property required, no extras."""
    raw = model.model_json_schema()
    defs = raw.pop("$defs", {})

    def walk(node: Any) -> Any:
        if isinstance(node, dict):
            if "$ref" in node:
                return walk(copy.deepcopy(defs[node["$ref"].split("/")[-1]]))
            out = {k: walk(v) for k, v in node.items() if k not in _DROP_KEYS}
            if out.get("type") == "object" and "properties" in out:
                out["required"] = list(out["properties"].keys())
                out["additionalProperties"] = False
            return out
        if isinstance(node, list):
            return [walk(v) for v in node]
        return node

    return walk(raw)


def response_format_for(model: type[BaseModel]) -> dict:
    return {
        "type": "json_schema",
        "json_schema": {"name": model.__name__, "schema": strict_json_schema(model), "strict": True},
    }


def _strip_fences(text: str) -> str:
    t = text.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else t[3:]
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3]
    return t.strip()


def _short_errors(err: ValidationError, limit: int = 8) -> str:
    lines = []
    for e in err.errors()[:limit]:
        loc = ".".join(str(p) for p in e["loc"]) or "(root)"
        lines.append(f"- {loc}: {e['msg']}")
    return "\n".join(lines)


# ── The call ─────────────────────────────────────────────────────────────────

async def structured_call(
    backend: ChatBackend,
    *,
    system: str,
    payload: dict,
    schema: type[T],
    ctx: RunContext,
    validation_context: dict | None = None,
) -> T:
    """Call ``backend`` and return a validated ``schema`` instance."""
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
    ]
    fmt = response_format_for(schema)
    repaired = False

    while True:
        raw = await _call_with_retries(backend, messages, fmt, ctx)
        try:
            return schema.model_validate_json(_strip_fences(raw), context=validation_context)
        except ValidationError as err:
            if repaired:
                raise ValidationFailed(f"{backend.label}: output failed validation after repair") from None
            repaired = True
            log.info("%s: output failed validation, asking for a repair", backend.label)
            messages = messages + [
                {"role": "assistant", "content": raw},
                {"role": "user", "content": (
                    "Your previous output failed validation with these errors:\n"
                    f"{_short_errors(err)}\n"
                    "Return the corrected JSON only, matching the schema exactly."
                )},
            ]


async def _call_with_retries(backend: ChatBackend, messages: list[dict], fmt: dict, ctx: RunContext) -> str:
    attempt = 0
    while True:
        remaining = ctx.remaining()
        if remaining <= 1:
            raise BudgetExceeded("time budget for this document ran out")
        timeout = min(config.CALL_TIMEOUT_SECS, remaining)
        try:
            async with ctx.semaphore:
                ctx.calls += 1
                return await asyncio.wait_for(backend.complete(messages, fmt, timeout), timeout + 1)
        except asyncio.TimeoutError:
            error: RetryableError = RetryableError("timed out")
        except RetryableError as e:
            error = e
        # FatalError and anything unexpected propagate immediately.

        if attempt >= config.MAX_RETRIES:
            raise RetryableError(f"{backend.label}: gave up after {attempt + 1} attempts ({error})")
        wait = config.BACKOFF_BASE_SECS * (2 ** attempt) + random.uniform(0, 0.5)
        if error.retry_after is not None:
            wait = max(wait, error.retry_after)
        wait = min(wait, config.BACKOFF_MAX_SECS)
        if wait >= ctx.remaining() - 1:
            raise BudgetExceeded("time budget for this document ran out")
        log.info("%s: %s, retrying in %.1fs (attempt %d)", backend.label, error, wait, attempt + 2)
        attempt += 1
        await ctx.sleep(wait)
