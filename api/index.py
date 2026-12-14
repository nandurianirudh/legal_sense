"""Vercel entry point. The UI and the API ship as one project, so the browser
calls /api/... on its own origin: no CORS preflight, no second domain.

The FastAPI app in llm_council/ keeps its own routes (/analyze/stream, ...);
here it is mounted under /api.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "llm_council"))

from fastapi import FastAPI  # noqa: E402

from app import app as legalsense  # noqa: E402

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/api", legalsense)
