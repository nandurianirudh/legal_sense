import pytest
from pydantic import SecretStr

from pipeline.providers import PROVIDERS, BaseUrlError, ModelConfig, Provider, validate_base_url


@pytest.mark.parametrize("provider", list(Provider))
def test_default_base_url(provider):
    assert validate_base_url(provider, None) == PROVIDERS[provider].base_url


@pytest.mark.parametrize("url", [
    "http://api.openai.com/v1",                 # not https
    "https://evil.example.com/v1",              # not the provider's host
    "https://api.openai.com.evil.com/v1",       # look-alike host
    "https://10.0.0.5/v1",                      # private IP
    "https://127.0.0.1/v1",
    "https://user:pw@api.openai.com/v1",        # credentials
    "https://api.openai.com:8443/v1",           # custom port
    "https://api.anthropic.com/v1",             # another provider's host
])
def test_rejects_unsafe_base_urls(url):
    with pytest.raises(BaseUrlError):
        validate_base_url(Provider.OPENAI, url)


def test_accepts_provider_host_with_custom_path():
    assert validate_base_url(Provider.GEMINI, "https://generativelanguage.googleapis.com/v1beta/openai") \
        == "https://generativelanguage.googleapis.com/v1beta/openai/"


def test_key_never_appears_in_repr():
    cfg = ModelConfig(provider=Provider.ANTHROPIC, api_key=SecretStr("sk-ant-very-secret"))
    assert "very-secret" not in repr(cfg) and "very-secret" not in str(cfg)
    assert "very-secret" not in cfg.model_dump_json()
    assert cfg.label == f"anthropic:{PROVIDERS[Provider.ANTHROPIC].default_model}"


def test_only_three_providers():
    assert {p.value for p in Provider} == {"openai", "anthropic", "gemini"}
    with pytest.raises(ValueError):
        ModelConfig(provider="mistral", api_key=SecretStr("x"))
