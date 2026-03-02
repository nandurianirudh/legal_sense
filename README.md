# AI-Powered Contract Risk Management

---

## Overview

This project is a **full-stack, production-ready application** that uses a multi-LLM council architecture to automatically analyse B2B legal contracts. It segments a contract into clauses, identifies **Golden Clauses** (high-stakes clause types), assesses their legal and commercial risk, and produces a structured JSON verdict — all driven by three AI models working in parallel, critiquing each other, and arbitrated by a designated judge model.

The system is composed of:
- **`llm_council/`** — FastAPI backend that runs the AI pipeline and exposes a REST API
- **`UI/`** — React + Vite frontend with an interactive dashboard, risk reports, and business analytics

---

## The 10 Golden Clauses

The system detects and analyses the following clause types only. Any clause that does not match one of these is skipped (risk = 0).

| # | Clause Type |
|---|---|
| 1 | Payment Terms |
| 2 | Term and Termination |
| 3 | Scope of Services |
| 4 | Confidentiality |
| 5 | Limitation of Liability |
| 6 | Indemnity |
| 7 | Intellectual Property |
| 8 | Service Levels |
| 9 | Governing Law & Jurisdiction |
| 10 | Force Majeure |

A reference PDF for all golden clauses is in `Golden Clause/10 Golden Clauses.pdf`.

---

## Pipeline Architecture

The core pipeline lives in `llm_council/` and runs these steps for each clause:

```
Contract File Upload (PDF / DOCX / TXT)
     │
     ▼
1. Text Extraction        (core/utils.py)
     │
     ▼
2. Segmentation           (configurable model, default: OpenAI gpt-4o)
     │
     ▼
3. Initial Analysis       (all 3 models in parallel → AnalysisOutput per model)
     │
     ├─ No golden clause detected → skip (risk = 0)
     │
     ▼
4. Disagreement Check     (risk score variance / type / balance mismatch)
     │
     ├─ Consensus      → skip Council Review
     ├─ Disagreement   → Council Review (all 3 models peer-critique each other)
     │
     ▼
5. Arbitration            (configurable model, default: Gemini gemini-2.5-flash)
     │
     ▼
6. Structured Output      (ArbitrationOutput JSON per clause)
     │
     ▼
7. REST API Response      (FastAPI app.py → React UI)
```

**Risk levels:** **Low** (0–3) · **Moderate** (4–6) · **High** (7–10)

---

## Project Structure

```
AIAP_15_AI-Powered-Contract-Risk-Management/
│
├── llm_council/                        # Backend — FastAPI app + AI pipeline
│   ├── app.py                          # FastAPI server (REST API, stats, reports)
│   ├── main.py                         # Pipeline entry point (run_pipeline)
│   ├── Procfile                        # Gunicorn/Uvicorn start command (Railway)
│   ├── railway.toml                    # Backend healthcheck config (Railway)
│   ├── requirements.txt                # Backend Python dependencies
│   ├── sample_contract.txt             # Sample contract for local testing
│   ├── stats.json                      # Persistent dashboard metrics (auto-generated)
│   ├── validate_system.ipynb           # Interactive component validation notebook
│   │
│   ├── config/
│   │   ├── settings.py                 # All pipeline config (models, batching, retries)
│   │   ├── golden_clauses.py           # Golden Clause definitions and examples
│   │   └── prompts.py                  # LLM prompts (segmentation, analysis, review, arb.)
│   │
│   ├── core/
│   │   ├── segmentation.py             # Splits contract into clauses
│   │   ├── analysis.py                 # Parallel initial analysis by all active models
│   │   ├── disagreement.py             # Detects disagreement, returns named reason
│   │   ├── review.py                   # Council peer-review round (conditional)
│   │   ├── arbitration.py              # Final verdict (uses ARBITRATOR_MODEL)
│   │   ├── schemas.py                  # Pydantic output schemas
│   │   └── utils.py                    # File text extraction (PDF, DOCX, TXT)
│   │
│   ├── models/
│   │   ├── openai_model.py             # OpenAI API wrapper
│   │   ├── claude_model.py             # Anthropic Claude API wrapper
│   │   ├── gemini_model.py             # Google Gemini API wrapper
│   │   ├── registry.py                 # MODEL_REGISTRY + get_active_models()
│   │   └── utils.py                    # safe_llm_call (retry + exponential backoff)
│   │
│   ├── notebooks/
│   │   └── run_pipeline.ipynb          # Notebook runner for the pipeline
│   │
│   ├── reports/                        # Auto-generated JSON analysis reports (gitignored)
│   └── uploads/                        # Uploaded contract files (gitignored)
│
├── UI/
│   └── AI Contract Risk Management UI/ # Frontend — React 18 + Vite + TypeScript
│       ├── index.html                  # App entry point
│       ├── package.json                # Frontend dependencies & scripts
│       ├── vite.config.ts              # Vite build configuration
│       ├── railway.toml                # Frontend build/start config (Railway)
│       ├── .node-version               # Pins Node.js to v20 (required by pdfjs-dist)
│       ├── public/                     # Static assets
│       └── src/
│           ├── App.tsx                 # Root app component & routing
│           ├── main.tsx                # React entry point
│           ├── index.css               # Global styles
│           ├── components/             # All UI components (dashboard, reports, etc.)
│           ├── config/                 # Frontend configuration
│           ├── data/                   # Static data & constants
│           ├── guidelines/             # UI/UX guidelines
│           ├── styles/                 # Component-level styles
│           ├── types/                  # TypeScript type definitions
│           └── utils/                  # Frontend utility functions
│
├── Golden Clause/
│   └── 10 Golden Clauses.pdf           # Reference document for all golden clause types
│
├── LLM_Investigation.ipynb             # Early-stage LLM provider exploration notebook
├── requirements.txt                    # Top-level / shared Python dependencies
├── .env.example                        # Template for environment variables
├── .gitignore
├── RAILWAY_DEPLOYMENT.md               # Step-by-step Railway deployment guide
└── README.md                           # This file
```

---

## Configuration (`llm_council/config/settings.py`)

All operational parameters are controlled from a single file:

```python
# Which models participate in analysis & council review
AVAILABLE_MODELS = {"openai": True, "claude": True, "gemini": True}

# Role assignments — change string to "openai", "claude", or "gemini"
SEGMENTATION_MODEL = "openai"
ARBITRATOR_MODEL   = "gemini"

# Specific model versions — update here to upgrade without touching core files
OPENAI_MODEL  = "gpt-4o"
CLAUDE_MODEL  = "claude-3-haiku-20240307"
GEMINI_MODEL  = "gemini-2.5-flash"

# Retry behaviour
MAX_RETRIES      = 2
RETRY_BASE_DELAY = 1.0   # wait = RETRY_BASE_DELAY × 2^attempt (exponential backoff)

# Batching — process N clauses in parallel per batch
BATCH_SIZE             = 6
INTER_BATCH_DELAY_SECS = 0   # increase to ~1.0 if you hit 429 rate-limit errors

# Disagreement threshold
VARIANCE_THRESHOLD = 1.0   # std-dev of risk scores above this triggers council review
```

---

## Setup — Local Development

### Prerequisites
- Python 3.8+
- Node.js 20+
- API keys for OpenAI, Anthropic, and Google Gemini

### 1. Clone & create virtual environment

```bash
git clone <repository-url>
cd AIAP_15_AI-Powered-Contract-Risk-Management

# Windows
python -m venv ailpenv
ailpenv\Scripts\activate

# macOS / Linux
python3 -m venv ailpenv
source ailpenv/bin/activate
```

### 2. Install backend dependencies

```bash
pip install -r requirements.txt
pip install -r llm_council/requirements.txt
```

### 3. Configure API keys

Copy `.env.example` to `llm_council/.env` and fill in your keys:

```env
# LLM API Keys
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=...
GOOGLE_API_KEY=...

# For local dev — leave FRONTEND_URL and VITE_API_BASE_URL unset
```

> **Never commit `.env` to version control.**

### 4. Run the backend

```bash
cd llm_council
python app.py
# API available at http://localhost:8000
# Interactive docs at http://localhost:8000/docs
```

### 5. Run the frontend

```bash
cd "UI/AI Contract Risk Management UI"
npm install
npm run dev
# UI available at http://localhost:5173
```

---

## Usage

### Programmatic pipeline execution

```python
import asyncio
from llm_council.main import run_pipeline

results = asyncio.run(run_pipeline(contract_text))
```

### Validate pipeline components interactively

```bash
cd llm_council
jupyter notebook validate_system.ipynb
```

### Notebook runner

```bash
cd llm_council/notebooks
jupyter notebook run_pipeline.ipynb
```

---

## REST API Reference

The FastAPI backend exposes the following endpoints (base URL: `http://localhost:8000`):

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Health check — returns `{"status": "ok"}` |
| `POST` | `/analyze` | Upload a contract file (PDF/DOCX/TXT, max 20 MB) and run the full pipeline |
| `GET` | `/dashboard-stats` | Fetch aggregated metrics (contracts, risk distribution, business impact) |
| `GET` | `/reports` | List all past analysis reports (id, filename, timestamp, risk level) |
| `GET` | `/reports/{report_id}` | Fetch full JSON for a specific report |
| `GET` | `/reports/{report_id}/file` | Download the original uploaded contract file |
| `DELETE` | `/reports/{report_id}` | Delete a specific report and its uploaded file |
| `DELETE` | `/reports` | Delete all reports and reset stats |

Interactive API docs available at `/docs` (Swagger UI) when running locally.

---

## Output Schema

Each clause in the returned list follows this structure:

```json
{
  "clause_id": 1,
  "clause_text": "...",
  "golden_clause_detected": true,
  "golden_clause_type": "Limitation of Liability",
  "final_risk_score": 7.5,
  "risk_level": "High",
  "business_risk_if_ignored": "...",
  "suggested_correction": "...",
  "justification": "...",
  "confidence": 0.87
}
```

Clauses where no golden clause was detected are returned with `final_risk_score: 0.0` and `risk_level: "None"`.

---

## Deployment — Railway

This app deploys as **two separate Railway services** (backend + frontend) from the same repository.  
See **[RAILWAY_DEPLOYMENT.md](./RAILWAY_DEPLOYMENT.md)** for the full step-by-step guide.

### Quick summary

| Service | Root Directory | Key Environment Variables |
|---|---|---|
| Backend | `llm_council` | `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, `FRONTEND_URL` |
| Frontend | `UI/AI Contract Risk Management UI` | `VITE_API_BASE_URL` *(must be set **before** deploy — baked into JS bundle)* |

> ⚠️ **Ephemeral storage:** Reports and uploaded files are stored on the local filesystem. On Railway (and similar platforms), **these are lost on redeploy**. For production persistence, use Railway Volumes or an object store like S3.

---

## Tech Stack

| Layer | Technology |
|---|---|
| AI Models | OpenAI GPT-4o · Anthropic Claude 3 Haiku · Google Gemini 2.5 Flash |
| Backend | Python 3.8+ · FastAPI · Uvicorn · Pydantic |
| File Parsing | PyMuPDF (PDF) · python-docx (DOCX) |
| Frontend | React 18 · TypeScript · Vite · Radix UI · Recharts · Tailwind Merge |
| Deployment | Railway (two-service setup) |

---
