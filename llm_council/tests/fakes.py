"""A scripted stand-in for an LLM endpoint. No network, no keys."""
from __future__ import annotations

import json
from typing import Callable

from pipeline.llm import FatalError


class FakeBackend:
    def __init__(self, label: str, handler: Callable[[str, dict, list[dict]], dict | str]):
        self.label = label
        self.handler = handler
        self.calls: list[dict] = []

    async def complete(self, messages, response_format, timeout):
        schema = response_format["json_schema"]["name"]
        payload = json.loads(messages[1]["content"])
        self.calls.append({"schema": schema, "payload": payload, "messages": messages})
        out = self.handler(schema, payload, messages)
        return out if isinstance(out, str) else json.dumps(out)

    def calls_for(self, schema: str) -> list[dict]:
        return [c for c in self.calls if c["schema"] == schema]


def assessment(clause_id, clause_type, score, confidence=0.9, **extra):
    return {
        "clause_id": clause_id, "clause_type": clause_type, "risk_score": score, "balanced": score < 5,
        "confidence": confidence, "key_risks": ["example risk"] if score >= 4 else [],
        "rationale": f"Scored {score}.",
        "business_risk_if_ignored": "Exposure." if score >= 4 else None,
        "suggested_correction": "Redrafted clause." if score >= 4 else None,
        **extra,
    }


def failing(label: str, exc: Exception) -> FakeBackend:
    def handler(*_):
        raise exc
    return FakeBackend(label, handler)


__all__ = ["FakeBackend", "FatalError", "assessment", "failing"]
