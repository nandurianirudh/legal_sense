"""Record real runs for the demo's replay mode.

Record every example document in one go (from llm_council/):

    python -m scripts.record_demo

Keys come from environment variables or the .env file at the repo root
(OPENAI_API_KEY, ANTHROPIC_API_KEY, GOOGLE_API_KEY). Every key that is set joins
the panel; set all three to show the council. Keys are never written to a
recording. A recording keeps every event in full, including each reviewer's
risks and reasons per clause, so the sample's Clause notes show real words.

Other options:

    python -m scripts.record_demo --check              # keys and documents only, no model calls
    python -m scripts.record_demo --only nda,saas-terms # just these examples
    python -m scripts.record_demo --file my.txt --id my-doc --title "My doc" --ruleset nda

The example documents and their rule sets are listed in examples/manifest.json.
Each recording goes to the frontend's public/demo/<id>.json, and
public/demo/index.json lists the samples in manifest order. A run that fails
is reported and the rest carry on; an older recording for it is kept.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import time
from pathlib import Path

from dotenv import load_dotenv

from pipeline import check_document, models_from_env, open_backends
from pipeline.providers import PROVIDERS
from pipeline.rulesets import DEFAULT_RULESET, UnknownRuleSet, load_ruleset
from scripts.demo_format import update_index, write_demo

ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = ROOT / "llm_council" / "examples"
DEMO_DIR = ROOT / "UI" / "AI Contract Risk Management UI" / "public" / "demo"


def load_manifest() -> list[dict]:
    return json.loads((EXAMPLES / "manifest.json").read_text(encoding="utf-8"))


async def record(text: str, ruleset: str) -> list[dict]:
    models = models_from_env()
    events, start = [], time.monotonic()
    async with open_backends(models) as backends:
        async for ev in check_document(text, backends, ruleset_id=ruleset):
            events.append({"t": round(time.monotonic() - start, 2), "event": ev.model_dump()})
            took = f"  (call took {ev.data['secs']:.1f}s)" if ev.data and "secs" in ev.data else ""
            print(f"{events[-1]['t']:7.2f}s  {ev.type:8} {ev.message}{took}", flush=True)
    if not events or events[-1]["event"]["type"] != "result":
        raise RuntimeError(events[-1]["event"]["message"] if events else "the run did not start")
    with_words = {cid for e in events for cid in ((e["event"].get("data") or {}).get("reasoning") or {})}
    print(f"  Reasoning saved for {len(with_words)} clauses (shown in Clause notes when the sample plays).")
    return events


def record_one(item: dict, text: str) -> None:
    events = asyncio.run(record(text, item["ruleset"]))
    meta = {"id": item["id"], "title": item["title"], "subtitle": item.get("subtitle", ""),
            "icon": item.get("icon", "file"), "filename": item.get("filename") or item["id"],
            "ruleset": item["ruleset"], "recorded": time.strftime("%Y-%m-%d")}
    write_demo(DEMO_DIR / f"{item['id']}.json", meta, text, events)
    update_index(DEMO_DIR / "index.json", meta)


def sort_index(order: list[str]) -> None:
    path = DEMO_DIR / "index.json"
    if not path.exists():
        return
    items = json.loads(path.read_text(encoding="utf-8"))
    rank = {i: n for n, i in enumerate(order)}
    items.sort(key=lambda i: rank.get(i["id"], len(order)))
    path.write_text(json.dumps(items, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> None:
    load_dotenv(ROOT / ".env")
    load_dotenv()
    ap = argparse.ArgumentParser(description="Record demo runs for replay mode.")
    ap.add_argument("--only", help="comma-separated example ids from examples/manifest.json")
    ap.add_argument("--check", action="store_true", help="check keys and documents, make no model calls")
    ap.add_argument("--file", type=Path, help="record one text file that is not in the manifest")
    ap.add_argument("--id")
    ap.add_argument("--title")
    ap.add_argument("--subtitle", default="")
    ap.add_argument("--icon", default="file")
    ap.add_argument("--filename", default=None, help="file name shown in the UI")
    ap.add_argument("--ruleset", default=DEFAULT_RULESET)
    args = ap.parse_args()

    manifest = load_manifest()
    if args.file:
        if not (args.id and args.title):
            ap.error("--file needs --id and --title")
        items = [{"id": args.id, "title": args.title, "subtitle": args.subtitle, "icon": args.icon,
                  "filename": args.filename or args.file.name, "ruleset": args.ruleset, "path": args.file}]
    else:
        items = [{**m, "path": EXAMPLES / m["file"]} for m in manifest]
        if args.only:
            wanted = {s.strip() for s in args.only.split(",") if s.strip()}
            unknown = wanted - {m["id"] for m in items}
            if unknown:
                ap.error(f"unknown example ids: {', '.join(sorted(unknown))}")
            items = [m for m in items if m["id"] in wanted]

    models = models_from_env()
    print("Models:", ", ".join(f"{m.provider.value} ({m.model or PROVIDERS[m.provider].default_model})" for m in models) or "none")
    problems = [] if models else ["No keys found. Put OPENAI_API_KEY, ANTHROPIC_API_KEY and/or GOOGLE_API_KEY in .env at the repo root."]
    if len(models) == 1:
        print("Only one key is set, so the recordings will not show the council. Set all three for the full demo.")
    texts: dict[str, str] = {}
    for it in items:
        try:
            load_ruleset(it["ruleset"])
            texts[it["id"]] = Path(it["path"]).read_text(encoding="utf-8")
        except (UnknownRuleSet, OSError) as e:
            problems.append(f"{it['id']}: {e}")
    for it in items:
        if it["id"] in texts:
            print(f"  {it['id']:24} {it['ruleset']:18} {len(texts[it['id']]):>7,} chars")
    if problems:
        raise SystemExit("\n".join(problems))
    if args.check:
        print("Check passed. Run again without --check to record.")
        return

    done, failed = [], []
    for n, it in enumerate(items, 1):
        print(f"\n[{n}/{len(items)}] {it['title']} ({it['ruleset']})", flush=True)
        try:
            record_one(it, texts[it["id"]])
            done.append(it["id"])
        except KeyboardInterrupt:
            raise
        except Exception as e:  # noqa: BLE001 - report and carry on with the next document
            print(f"  FAILED: {e}. Nothing was saved for {it['id']}.")
            failed.append(it["id"])
    sort_index([m["id"] for m in manifest])

    print(f"\nRecorded {len(done)} of {len(items)}: {', '.join(done) or 'none'}")
    if failed:
        print(f"Failed: {', '.join(failed)}. Retry with: python -m scripts.record_demo --only {','.join(failed)}")
        raise SystemExit(1)
    print(f"Saved to {DEMO_DIR}. Commit the new files in public/demo/ to publish them.")


if __name__ == "__main__":
    main()
