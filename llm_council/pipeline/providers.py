"""Provider allowlist and model configuration.

All three providers are reached through their OpenAI-compatible endpoints with
the official OpenAI SDK. Only these three hosts are allowed, which also means
a bring-your-own-key request can never be pointed at an arbitrary or private
address.

API keys are held in ``SecretStr`` so they never show up in reprs, logs or
error messages, and they are never cached or written anywhere.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from enum import Enum
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator


class Provider(str, Enum):
    OPENAI = "openai"
    ANTHROPIC = "anthropic"
    GEMINI = "gemini"


@dataclass(frozen=True)
class ProviderSpec:
    base_url: str
    default_model: str
    env_key: str
    # Reasoning models from OpenAI, and Claude 4.7 and later, reject a
    # temperature below 1. Google asks that Gemini 3 models stay at their
    # default of 1.0, because lower values can make them loop. So none of the
    # current defaults get temperature=0; the flag stays for older models.
    send_temperature: bool


# Default models checked against each provider's model list in December 2026.
PROVIDERS: dict[Provider, ProviderSpec] = {
    Provider.OPENAI: ProviderSpec(
        base_url="https://api.openai.com/v1/",
        default_model="gpt-6-luna",
        env_key="OPENAI_API_KEY",
        send_temperature=False,
    ),
    Provider.ANTHROPIC: ProviderSpec(
        base_url="https://api.anthropic.com/v1/",
        default_model="claude-haiku-5-5",
        env_key="ANTHROPIC_API_KEY",
        send_temperature=False,
    ),
    Provider.GEMINI: ProviderSpec(
        base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        default_model="gemini-3.8-flash",
        env_key="GOOGLE_API_KEY",
        send_temperature=False,
    ),
}


class BaseUrlError(ValueError):
    pass


def validate_base_url(provider: Provider, base_url: str | None) -> str:
    """Return a safe base URL for ``provider``.

    A custom base URL is accepted only when it is https, carries no
    credentials or custom port, and points at the provider's own host.
    """
    spec = PROVIDERS[provider]
    if not base_url:
        return spec.base_url
    parts = urlsplit(base_url.strip())
    allowed_host = urlsplit(spec.base_url).hostname
    if parts.scheme != "https":
        raise BaseUrlError("Base URL must use https.")
    if parts.username or parts.password:
        raise BaseUrlError("Base URL must not contain credentials.")
    if parts.port not in (None, 443):
        raise BaseUrlError("Base URL must not use a custom port.")
    if (parts.hostname or "").lower() != allowed_host:
        raise BaseUrlError(f"Base URL host for {provider.value} must be {allowed_host}.")
    url = base_url.strip()
    return url if url.endswith("/") else url + "/"


class ModelConfig(BaseModel):
    """One model taking part in a run."""

    model_config = ConfigDict(frozen=True)

    provider: Provider
    model: str = Field(default="", max_length=100)
    api_key: SecretStr
    base_url: str | None = None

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
        return f"{self.provider.value}:{self.model_id}"


def models_from_env(providers: list[Provider] | None = None) -> list[ModelConfig]:
    """Build model configs from server-side environment keys (used by the CLI and tests)."""
    out: list[ModelConfig] = []
    for p in providers or list(Provider):
        key = os.getenv(PROVIDERS[p].env_key)
        if key:
            out.append(ModelConfig(provider=p, api_key=SecretStr(key)))
    return out
