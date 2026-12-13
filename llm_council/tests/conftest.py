import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
REPORTS = sorted((ROOT / "reports").glob("*.json"))


@pytest.fixture
def saved_report() -> dict:
    """The most recent report produced by the old pipeline (17 clauses)."""
    return json.loads(REPORTS[-1].read_text(encoding="utf-8"))


@pytest.fixture
def sla_text(saved_report) -> str:
    """A real-world SLA as extracted from PDF: TOC, bullets, squashed tables, numbering gaps."""
    return saved_report["contract_text"]


@pytest.fixture
def simple_text() -> str:
    return (ROOT / "sample_contract.txt").read_text(encoding="utf-8")
