"""Providers, connections and model configuration.

Every provider is reached through an OpenAI-compatible endpoint with the
official OpenAI SDK.

- The three preferred providers (OpenAI, Anthropic, Google) and a few
  well-known OpenAI-compatible services (xAI Grok, OpenRouter, Groq, Mistral)
  have a fixed address. A custom base URL for them must stay on that host.
- ``custom`` takes any https address the user types. It must be a plain DNS
  name (no IP literal, no credentials, no custom port), and at connection
  time every address the name resolves to must be public: see
  ``public_only_transport``. A request can therefore never be pointed at a
  private or internal network.

API keys are held in ``SecretStr`` so they never show up in reprs, logs or
error messages, and they are never cached or written anywhere.
"""
from __future__ import annotations

import asyncio
import ipaddress
import os
import socket
from dataclasses import dataclass
from enum import Enum
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator


class Provider(str, Enum):
    OPENAI = "openai"
    ANTHROPIC = "anthropic"
    GEMINI = "gemini"
    XAI = "xai"
    OPENROUTER = "openrouter"
    GROQ = "groq"
    MISTRAL = "mistral"
    CUSTOM = "custom"


@dataclass(frozen=True)
class ProviderSpec:
    name: str
    base_url: str | None          # None: the user supplies the address (custom)
    default_model: str            # "" when the user must pick a model
    env_key: str | None
    preferred: bool = False


# Default models checked against each provider's model list in December 2026.
# No temperature is ever sent: every model runs at its own default. OpenAI's
# reasoning models and current Claude models reject temperature=0, and Google
# asks that Gemini 3 models stay at 1.0 because lower values can make them loop.
PROVIDERS: dict[Provider, ProviderSpec] = {
    Provider.OPENAI: ProviderSpec("OpenAI", "https://api.openai.com/v1/", "gpt-6-luna", "OPENAI_API_KEY", True),
    Provider.ANTHROPIC: ProviderSpec("Anthropic", "https://api.anthropic.com/v1/", "claude-haiku-5-5",
                                     "ANTHROPIC_API_KEY", True),
    Provider.GEMINI: ProviderSpec("Google", "https://generativelanguage.googleapis.com/v1beta/openai/",
                                  "gemini-3.8-flash", "GOOGLE_API_KEY", True),
    Provider.XAI: ProviderSpec("xAI Grok", "https://api.x.ai/v1/", "", None),
    Provider.OPENROUTER: ProviderSpec("OpenRouter", "https://openrouter.ai/api/v1/", "", None),
    Provider.GROQ: ProviderSpec("Groq", "https://api.groq.com/openai/v1/", "", None),
    Provider.MISTRAL: ProviderSpec("Mistral", "https://api.mistral.ai/v1/", "", None),
    Provider.CUSTOM: ProviderSpec("Custom", None, "", None),
}

PREFERRED = [p for p, s in PROVIDERS.items() if s.preferred]


class BaseUrlError(ValueError):
    pass


_BLOCKED_SUFFIXES = (".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".intranet")


def _check_shape(base_url: str) -> str:
    """Shared rules: https, no credentials, default port. Returns the host."""
    parts = urlsplit(base_url.strip())
    if parts.scheme != "https":
        raise BaseUrlError("The address must start with https://.")
    if parts.username or parts.password:
        raise BaseUrlError("The address must not contain a user name or password.")
    try:
        port = parts.port
    except ValueError:
        raise BaseUrlError("The address has an invalid port.") from None
    if port not in (None, 443):
        raise BaseUrlError("The address must not use a custom port.")
    host = (parts.hostname or "").lower().rstrip(".")
    if not host:
        raise BaseUrlError("The address has no host name.")
    return host


def _is_ip_literal(host: str) -> bool:
    try:
        ipaddress.ip_address(host.strip("[]"))
        return True
    except ValueError:
        return False


def validate_base_url(provider: Provider, base_url: str | None) -> str:
    """Return a safe base URL for ``provider``.

    Fixed providers accept a custom base URL only on their own host. A custom
    provider must give a public DNS name; where it resolves to is checked again
    when the connection is made.
    """
    spec = PROVIDERS[provider]
    if provider is not Provider.CUSTOM:
        if not base_url:
            return spec.base_url  # type: ignore[return-value]
        host = _check_shape(base_url)
        allowed_host = urlsplit(spec.base_url).hostname
        if host != allowed_host:
            raise BaseUrlError(f"The address for {spec.name} must be on {allowed_host}.")
    else:
        if not base_url:
            raise BaseUrlError("Add the address of your OpenAI-compatible service.")
        host = _check_shape(base_url)
        if _is_ip_literal(host):
            raise BaseUrlError("Use the service's host name, not an IP address.")
        if "." not in host or host == "localhost" or host.endswith(_BLOCKED_SUFFIXES):
            raise BaseUrlError("The address must be a public host name.")
    url = base_url.strip()
    return url if url.endswith("/") else url + "/"


# ── Public-only connections ─────────────────────────────────────────────────

class PrivateAddressError(ConnectionError):
    pass


def is_public_ip(value: str) -> bool:
    try:
        return ipaddress.ip_address(value).is_global
    except ValueError:
        return False


async def resolve_public(host: str, port: int) -> list[str]:
    """Every address ``host`` resolves to, or PrivateAddressError if any is not public."""
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    ips = list(dict.fromkeys(info[4][0] for info in infos))
    if not ips or not all(is_public_ip(ip) for ip in ips):
        raise PrivateAddressError("That address points to a private or internal network.")
    return ips


def public_only_transport():
    """An httpx transport that connects only to public IP addresses.

    The host name is resolved here, every address is checked, and the socket
    is opened to a checked address. TLS still verifies the certificate against
    the host name, so this pins the connection without weakening HTTPS. A DNS
    answer that changes between the check and the connection cannot reach a
    private address, because the checked address is the one connected to.
    """
    import httpcore
    import httpx

    class PublicOnlyBackend(httpcore.AsyncNetworkBackend):
        def __init__(self) -> None:
            self._inner = httpcore.AnyIOBackend()

        async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
            ips = await resolve_public(host, port)
            return await self._inner.connect_tcp(ips[0], port, timeout=timeout, local_address=local_address,
                                                 socket_options=socket_options)

        async def connect_unix_socket(self, *args, **kwargs):  # pragma: no cover
            raise PrivateAddressError("Unix sockets are not allowed.")

        async def sleep(self, seconds: float) -> None:
            await self._inner.sleep(seconds)

    transport = httpx.AsyncHTTPTransport(trust_env=False)
    ssl_context = transport._pool._ssl_context  # noqa: SLF001 - reuse httpx's verified TLS settings
    transport._pool = httpcore.AsyncConnectionPool(  # noqa: SLF001
        ssl_context=ssl_context, max_connections=20, network_backend=PublicOnlyBackend())
    return transport


# ── Models and connections ──────────────────────────────────────────────────

class ModelConfig(BaseModel):
    """One reviewer taking part in a run.

    Several reviewers can share a connection (one key and address); they then
    share one HTTP client and one per-key concurrency limit.
    """

    model_config = ConfigDict(frozen=True)

    provider: Provider
    model: str = Field(default="", max_length=100)
    api_key: SecretStr
    base_url: str | None = None
    connection: str = ""          # reviewers with the same id share a key
    name: str | None = None       # unique label within the run, e.g. "openai:gpt-6-luna#2"

    @field_validator("model")
    @classmethod
    def _strip(cls, v: str) -> str:
        return v.strip()

    @property
    def model_id(self) -> str:
        return self.model or PROVIDERS[self.provider].default_model

    @property
    def resolved_base_url(self) -> str:
        return validate_base_url(self.provider, self.base_url)

    @property
    def label(self) -> str:
        return self.name or f"{self.provider.value}:{self.model_id}"

    @property
    def connection_key(self) -> tuple:
        return (self.connection or self.provider.value, self.provider, self.base_url or "",
                self.api_key.get_secret_value())


def unique_labels(configs: list[ModelConfig]) -> list[ModelConfig]:
    """Give each reviewer a unique label: the second copy of a model gets '#2'."""
    seen: dict[str, int] = {}
    out = []
    for c in configs:
        base = f"{c.provider.value}:{c.model_id}"
        seen[base] = seen.get(base, 0) + 1
        out.append(c.model_copy(update={"name": base if seen[base] == 1 else f"{base}#{seen[base]}"}))
    return out


def models_from_env(providers: list[Provider] | None = None) -> list[ModelConfig]:
    """Build model configs from server-side environment keys (used by the CLI and tests)."""
    out: list[ModelConfig] = []
    for p in providers or PREFERRED:
        env = PROVIDERS[p].env_key
        key = os.getenv(env) if env else None
        if key:
            out.append(ModelConfig(provider=p, api_key=SecretStr(key)))
    return out
