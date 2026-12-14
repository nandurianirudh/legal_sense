"""LegalSense API. Stateless: uploads are read in memory and nothing is written to disk.

The bundled reports in ``reports/`` are read-only samples used for the demo's
replay mode and the dashboard.
"""
import json
import logging
import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from extract import extract_text_from_file
from pipeline import PipelineError, Report, check_document_report, models_from_env, open_backends
from pipeline.rulesets import DEFAULT_RULESET, UnknownRuleSet, available_rulesets, load_ruleset

load_dotenv()
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("legalsense.api")

app = FastAPI(title="LegalSense API")

FRONTEND_URL = os.getenv("FRONTEND_URL", "*")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_URL] if FRONTEND_URL != "*" else ["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

REPORTS_DIR = Path(__file__).resolve().parent / "reports"
ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt"}
MAX_FILE_SIZE_BYTES = 4 * 1024 * 1024   # Vercel caps request bodies at 4.5 MB


# ── Legacy response shape, kept until the UI moves to the new report ────────

def legacy_results(report: Report) -> list[dict]:
    out = []
    for c in report.clauses:
        out.append({
            "clause_id": c.clause_id,
            "clause_text": c.text,
            "golden_clause_detected": c.clause_type is not None,
            "golden_clause_type": c.clause_type,
            "final_risk_score": c.risk_score,
            "risk_level": c.risk_level.title(),
            "business_risk_if_ignored": c.business_risk_if_ignored,
            "suggested_correction": c.suggested_correction,
            "justification": c.rationale,
            "confidence": c.confidence,
        })
    return out


# ── Bundled sample reports (read-only) ──────────────────────────────────────

@lru_cache(maxsize=1)
def sample_reports() -> dict[str, dict]:
    reports = {}
    for path in sorted(REPORTS_DIR.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            reports[data["id"]] = data
        except (OSError, ValueError, KeyError) as e:
            logger.warning("Skipping malformed sample report %s: %s", path.name, e)
    return reports


def _level(r: dict) -> str:
    level = (r.get("risk_level") or "none").lower()
    return "medium" if level == "moderate" else level


def _overall(results: list[dict]) -> str:
    levels = {_level(r) for r in results}
    return "High" if "high" in levels else "Medium" if "medium" in levels else "Low"


@app.get("/health")
async def health_check():
    return {"status": "ok"}


@app.get("/rulesets")
async def list_rulesets():
    return [{"id": rs.id, "name": rs.name, "description": rs.description,
             "clause_types": rs.type_names} for rs in map(load_ruleset, available_rulesets())]


@app.post("/analyze")
async def analyze_contract(file: UploadFile = File(...), ruleset: str = Form(DEFAULT_RULESET)):
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(400, f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}")
    content = await file.read(MAX_FILE_SIZE_BYTES + 1)
    if len(content) > MAX_FILE_SIZE_BYTES:
        raise HTTPException(413, "File too large. The maximum is 4 MB.")
    try:
        load_ruleset(ruleset)
    except UnknownRuleSet as e:
        raise HTTPException(400, str(e))

    contract_text = extract_text_from_file(content, file.filename)
    if not contract_text.strip():
        raise HTTPException(400, "Could not extract text from file.")

    models = models_from_env()
    if not models:
        raise HTTPException(503, "No model API keys are configured on the server.")
    try:
        async with open_backends(models) as backends:
            report = await check_document_report(contract_text, backends, ruleset_id=ruleset)
    except PipelineError as e:
        raise HTTPException(422, str(e))

    return {
        "filename": file.filename,
        "report": report.model_dump(),
        "results": legacy_results(report),
        "contract_text": contract_text,
    }


@app.get("/dashboard-stats")
async def get_stats():
    reports = list(sample_reports().values())
    results = [r for rep in reports for r in rep.get("results", [])]
    dist: dict[str, int] = {}
    for r in results:
        key = _level(r).title()
        dist[key] = dist.get(key, 0) + 1
    scores = [r.get("final_risk_score") or 0 for r in results]
    return {
        "total_contracts": len(reports),
        "total_clauses": len(results),
        "total_risky_clauses": sum(1 for r in results if _level(r) != "none"),
        "high_risk_contracts": sum(1 for rep in reports if _overall(rep.get("results", [])) == "High"),
        "risk_distribution": dist,
        "avg_risk_score": round(sum(scores) / len(scores), 2) if scores else 0,
    }


@app.get("/reports")
async def get_reports():
    out = []
    for data in sample_reports().values():
        results = data.get("results", [])
        out.append({
            "id": data["id"],
            "filename": data.get("filename"),
            "timestamp": data.get("timestamp"),
            "status": "completed",
            "risk_level": _overall(results),
            "flagged_count": sum(1 for r in results if _level(r) != "none"),
        })
    return sorted(out, key=lambda x: x.get("timestamp") or "", reverse=True)


@app.get("/reports/{report_id}")
async def get_report(report_id: str):
    report = sample_reports().get(report_id)    # looked up by id, never joined into a path
    if report is None:
        raise HTTPException(404, "Report not found")
    return report


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", 8000)))
