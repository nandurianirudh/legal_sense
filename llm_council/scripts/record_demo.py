"""Record a real run for the demo's replay mode.

Usage (from llm_council/, with OPENAI_API_KEY, ANTHROPIC_API_KEY and GOOGLE_API_KEY set):

    python -m scripts.record_demo path/to/contract.txt --id it-service-agreement \\
        --title "IT service agreement" --subtitle "17 clauses" --icon laptop

The text file should hold the document text as the browser would extract it.
The recording (events with timings and the final report) is written to the
frontend's public/demo/ folder and listed in public/demo/index.json. API keys
are read from the environment and never written to the recording.
"""
from __future__ import annotations

import argparse
import asyncio
import time
from pathlib import Path

from dotenv import load_dotenv

from pipeline import check_document, models_from_env, open_backends
from pipeline.rulesets import DEFAULT_RULESET
from scripts.demo_format import update_index, write_demo

DEMO_DIR = Path(__file__).resolve().parents[2] / "UI" / "AI Contract Risk Management UI" / "public" / "demo"


async def record(text: str, ruleset: str) -> list[dict]:
    models = models_from_env()
    if not models:
        raise SystemExit("Set at least one of OPENAI_API_KEY, ANTHROPIC_API_KEY, GOOGLE_API_KEY.")
    events, start = [], time.monotonic()
    async with open_backends(models) as backends:
        async for ev in check_document(text, backends, ruleset_id=ruleset):
            events.append({"t": round(time.monotonic() - start, 2), "event": ev.model_dump()})
            print(f"{events[-1]['t']:7.2f}s  {ev.type:8} {ev.message}")
    if events[-1]["event"]["type"] != "result":
        raise SystemExit("The run did not finish; nothing was saved.")
    return events


def main() -> None:
    load_dotenv()
    ap = argparse.ArgumentParser()
    ap.add_argument("text_file", type=Path)
    ap.add_argument("--id", required=True)
    ap.add_argument("--title", required=True)
    ap.add_argument("--subtitle", default="")
    ap.add_argument("--icon", default="file")
    ap.add_argument("--filename", default=None, help="file name shown in the UI")
    ap.add_argument("--ruleset", default=DEFAULT_RULESET)
    args = ap.parse_args()

    text = args.text_file.read_text(encoding="utf-8")
    events = asyncio.run(record(text, args.ruleset))
    meta = {"id": args.id, "title": args.title, "subtitle": args.subtitle, "icon": args.icon,
            "filename": args.filename or args.text_file.name, "recorded": time.strftime("%Y-%m-%d"),
            "legacy": False}
    write_demo(DEMO_DIR / f"{args.id}.json", meta, text, events)
    update_index(DEMO_DIR / "index.json", meta)
    print(f"Saved {DEMO_DIR / (args.id + '.json')}")


if __name__ == "__main__":
    main()
