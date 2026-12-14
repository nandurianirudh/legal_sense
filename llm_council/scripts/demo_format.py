"""Shared format for demo recordings replayed by the browser.

    {"meta": {...}, "text": "<document text>", "events": [{"t": 0.0, "event": PipelineEvent}, ...]}

``t`` is seconds since the start of the run. The last event is the "result"
event carrying the full Report.
"""
from __future__ import annotations

import json
from pathlib import Path


def write_demo(path: Path, meta: dict, text: str, events: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"meta": meta, "text": text, "events": events}, ensure_ascii=False), encoding="utf-8")


def update_index(index_path: Path, entry: dict) -> None:
    items = json.loads(index_path.read_text(encoding="utf-8")) if index_path.exists() else []
    items = [i for i in items if i["id"] != entry["id"]] + [entry]
    index_path.write_text(json.dumps(items, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
