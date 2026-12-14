import importlib.util
from pathlib import Path

from fastapi.testclient import TestClient

ENTRY = Path(__file__).resolve().parents[2] / "api" / "index.py"


def test_vercel_entry_serves_api_under_prefix():
    spec = importlib.util.spec_from_file_location("vercel_entry", ENTRY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    client = TestClient(mod.app)
    assert client.get("/api/health").json() == {"status": "ok"}
    assert client.get("/health").status_code == 404
    assert client.get("/docs").status_code == 404
