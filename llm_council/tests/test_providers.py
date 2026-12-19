import pytest
from pydantic import SecretStr

from pipeline.providers import PROVIDERS, BaseUrlError, ModelConfig, Provider, validate_base_url


@pytest.mark.parametrize("provider", [p for p in Provider if p != Provider.CUSTOM])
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


def test_known_providers():
    assert {p.value for p in Provider} == {"openai", "anthropic", "gemini", "xai", "openrouter", "groq",
                                           "mistral", "custom"}
    assert [p.value for p in Provider if PROVIDERS[p].preferred] == ["openai", "anthropic", "gemini"]


@pytest.mark.parametrize("url", [
    None,                                        # a custom service needs an address
    "https://10.0.0.5/v1",                       # IP literals
    "https://[::1]/v1",
    "https://localhost/v1",
    "https://intranet/v1",                       # no dot
    "https://ollama.local/v1",                   # private suffixes
    "https://gateway.internal/v1",
    "http://api.example.com/v1",                 # not https
    "https://api.example.com:8080/v1",           # custom port
])
def test_custom_rejects_private_or_unsafe(url):
    with pytest.raises(BaseUrlError):
        validate_base_url(Provider.CUSTOM, url)


def test_custom_accepts_public_dns_name():
    assert validate_base_url(Provider.CUSTOM, "https://api.together.xyz/v1") == "https://api.together.xyz/v1/"


def test_fixed_providers_stay_on_their_host():
    with pytest.raises(BaseUrlError):
        validate_base_url(Provider.XAI, "https://api.openai.com/v1")
    assert validate_base_url(Provider.XAI, None) == "https://api.x.ai/v1/"


async def test_resolve_public_rejects_names_that_point_inside(monkeypatch):
    import socket
    from pipeline import providers

    def fake_getaddrinfo(host, port, *a, **k):
        ip = {"good.example.com": "93.184.216.34", "sneaky.example.com": "10.1.2.3"}[host]
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port))]

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)
    assert await providers.resolve_public("good.example.com", 443) == ["93.184.216.34"]
    with pytest.raises(providers.PrivateAddressError):
        await providers.resolve_public("sneaky.example.com", 443)


def test_same_model_twice_gets_numbered_labels():
    from pipeline.providers import unique_labels
    cfgs = [ModelConfig(provider=Provider.OPENAI, api_key=SecretStr("sk-aaaaaaaaaaaa"), model="gpt-x", connection="k1")
            for _ in range(3)]
    assert [c.label for c in unique_labels(cfgs)] == ["openai:gpt-x", "openai:gpt-x#2", "openai:gpt-x#3"]


def test_unknown_provider_is_rejected():
    with pytest.raises(ValueError):
        ModelConfig(provider="nope", api_key=SecretStr("x"))
