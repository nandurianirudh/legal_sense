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
from .providers import ModelConfig, PrivateAddressError, Provider, public_only_transport

log = logging.getLogger("legalsense.llm")

T = TypeVar("T", bound=BaseModel)


# ── Errors ───────────────────────────────────────────────────────────────────

class LLMError(Exception):
    """Base class. Messages never include API keys or prompt text.

    ``kind`` names the problem for the interface: key_refused,
    model_not_found, out_of_credit, rate_limited, server_error, timed_out,
    connection, bad_request, bad_output, budget or other.
    """

    kind = "other"


class RetryableError(LLMError):
    def __init__(self, message: str, retry_after: float | None = None, kind: str = "other"):
        super().__init__(message)
        self.retry_after = retry_after
        self.kind = kind


class FatalError(LLMError):
    """Bad key, bad request, unknown model: retrying will not help.

    ``stops_backend`` is True when every later call to the same model would
    fail too (bad key, no access, unknown model). A 400 is about one request,
    so the model keeps working on the other batches.
    """

    def __init__(self, message: str, stops_backend: bool = True, kind: str = "other"):
        super().__init__(message)
        self.stops_backend = stops_backend
        self.kind = kind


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
    kind = "bad_output"


class BudgetExceeded(LLMError):
    kind = "budget"


_CREDIT_WORDS = ("insufficient_quota", "insufficient quota", "credit balance", "out of credit", "billing",
                 "exceeded your current quota", "payment required", "insufficient credits", "quota exceeded")


def _is_out_of_credit(e: Any, detail: str) -> bool:
    code = ""
    body = getattr(e, "body", None)
    if isinstance(body, dict):
        inner = body.get("error", body)
        if isinstance(inner, dict):
            code = f"{inner.get('code', '')} {inner.get('type', '')}"
    text = f"{code} {detail}".lower()
    return getattr(e, "status_code", None) == 402 or any(w in text for w in _CREDIT_WORDS)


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
        # Called as notify(label, kind, wait_secs, attempt, max_attempts) before a
        # retry, so the interface can show that a reviewer is waiting.
        self.notify = None

    def remaining(self) -> float:
        return self.deadline - time.monotonic()


# ── Backends ─────────────────────────────────────────────────────────────────

class ChatBackend(Protocol):
    """Anything that can turn chat messages into a JSON string."""

    label: str

    async def complete(self, messages: list[dict], response_format: dict, timeout: float) -> str: ...


class OpenAICompatBackend:
    """One reviewer behind an OpenAI-compatible endpoint.

    Reviewers on the same key share one client (``client``) and one per-key
    limit on calls at once (``key_semaphore``). Clients are created per run and
    closed afterwards; nothing is cached by key. SDK retries are disabled
    because ``structured_call`` owns retries.

    Some OpenAI-compatible services reject the strict ``json_schema`` response
    format. Then the reviewer falls back to ``json_object``, and after that to
    no response format, with the schema in the instructions instead.
    """

    _FORMATS = ("schema", "object", "plain")

    def __init__(self, cfg: ModelConfig, client=None, key_semaphore: asyncio.Semaphore | None = None):
        self.cfg = cfg
        self.label = cfg.label
        self._owns_client = client is None
        self._client = client or make_client(cfg)
        self._key_semaphore = key_semaphore
        self._format = "schema"

    async def aclose(self) -> None:
        if self._owns_client:
            await self._client.close()

    def _request(self, messages: list[dict], response_format: dict) -> tuple[list[dict], dict | None]:
        if self._format == "schema":
            return messages, response_format
        schema = response_format.get("json_schema", {}).get("schema")
        note = ("Reply with one JSON object only, no other text. It must match this JSON schema:\n"
                + json.dumps(schema, ensure_ascii=False)) if schema else "Reply with one JSON object only."
        msgs = [{"role": "system", "content": note}] + messages
        return msgs, ({"type": "json_object"} if self._format == "object" else None)

    async def complete(self, messages: list[dict], response_format: dict, timeout: float) -> str:
        if self._key_semaphore is None:
            return await self._complete(messages, response_format, timeout)
        async with self._key_semaphore:
            return await self._complete(messages, response_format, timeout)

    async def _complete(self, messages: list[dict], response_format: dict, timeout: float) -> str:
        import openai

        while True:
            msgs, fmt = self._request(messages, response_format)
            kwargs: dict[str, Any] = dict(
                model=self.cfg.model_id,
                messages=msgs,
                max_completion_tokens=config.MAX_OUTPUT_TOKENS,
                timeout=httpx.Timeout(timeout, connect=min(config.CONNECT_TIMEOUT_SECS, timeout)),
            )
            if fmt is not None:
                kwargs["response_format"] = fmt
            try:
                resp = await self._client.chat.completions.create(**kwargs)
            except openai.RateLimitError as e:
                detail = provider_detail(e)
                if _is_out_of_credit(e, detail):
                    raise FatalError("out of credit" + (f": {detail}" if detail else ""), kind="out_of_credit") from None
                raise RetryableError("rate limited (429)", _retry_after(e), kind="rate_limited") from None
            except openai.InternalServerError as e:
                raise RetryableError(f"server error ({e.status_code})", _retry_after(e), kind="server_error") from None
            except openai.APITimeoutError:
                raise RetryableError("APITimeoutError", kind="timed_out") from None
            except openai.APIConnectionError as e:
                if _caused_by(e, PrivateAddressError):
                    raise FatalError("That address points to a private or internal network.", kind="bad_request") from None
                raise RetryableError("APIConnectionError", kind="connection") from None
            except openai.APIStatusError as e:
                # 400, 401, 402, 403, 404, 422 and friends
                detail = provider_detail(e)
                if e.status_code in (400, 422) and self._format != "plain" and _format_rejected(detail):
                    self._format = self._FORMATS[self._FORMATS.index(self._format) + 1]
                    log.info("%s: response format not supported, trying %s", self.label, self._format)
                    continue
                if _is_out_of_credit(e, detail):
                    raise FatalError("out of credit" + (f": {detail}" if detail else ""), kind="out_of_credit") from None
                message = f"{type(e).__name__} ({e.status_code})" + (f": {detail}" if detail else "")
                kind = {401: "key_refused", 403: "key_refused", 404: "model_not_found"}.get(e.status_code, "bad_request")
                raise FatalError(message, stops_backend=e.status_code in (401, 403, 404), kind=kind) from None
            choice = resp.choices[0] if resp.choices else None
            content = choice.message.content if choice else None
            if not content:
                raise RetryableError("empty response", kind="server_error")
            return content


def _caused_by(e: BaseException, cls: type) -> bool:
    seen: set[int] = set()
    x: BaseException | None = e
    while x is not None and id(x) not in seen:
        if isinstance(x, cls):
            return True
        seen.add(id(x))
        x = x.__cause__ or x.__context__
    return False


def _format_rejected(detail: str) -> bool:
    d = detail.lower()
    return any(w in d for w in ("response_format", "json_schema", "json schema", "structured output",
                                 "response format", "json_object"))


def make_client(cfg: ModelConfig):
    """One OpenAI SDK client for a connection. Custom addresses get the public-only transport."""
    from openai import AsyncOpenAI

    http_client = None
    if cfg.provider is Provider.CUSTOM:
        http_client = httpx.AsyncClient(
            transport=public_only_transport(), follow_redirects=False,
            timeout=httpx.Timeout(config.CALL_TIMEOUT_SECS, connect=config.CONNECT_TIMEOUT_SECS))
    return AsyncOpenAI(
        api_key=cfg.api_key.get_secret_value(),
        base_url=cfg.resolved_base_url,
        max_retries=0,
        timeout=httpx.Timeout(config.CALL_TIMEOUT_SECS, connect=config.CONNECT_TIMEOUT_SECS),
        http_client=http_client,
    )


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
            error: RetryableError = RetryableError("timed out", kind="timed_out")
        except RetryableError as e:
            error = e
        # FatalError and anything unexpected propagate immediately.

        if attempt >= config.MAX_RETRIES:
            raise RetryableError(f"{backend.label}: gave up after {attempt + 1} attempts ({error})", kind=error.kind)
        wait = config.BACKOFF_BASE_SECS * (2 ** attempt) + random.uniform(0, 0.5)
        if error.retry_after is not None:
            wait = max(wait, error.retry_after)
        wait = min(wait, config.BACKOFF_MAX_SECS)
        if wait >= ctx.remaining() - 1:
            raise BudgetExceeded("time budget for this document ran out")
        log.info("%s: %s, retrying in %.1fs (attempt %d)", backend.label, error.kind, wait, attempt + 2)
        if ctx.notify is not None:
            ctx.notify(backend.label, error.kind, round(wait, 1), attempt + 2, config.MAX_RETRIES + 1)
        attempt += 1
        await ctx.sleep(wait)
