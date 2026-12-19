# LegalSense backend

FastAPI service and the document check pipeline. A contract is split into
clauses, reviewed by one to three reviewers against a rule set, and
disagreements go to a council and, if needed, a judge (called the arbitrator
in the code). Nothing is written to disk.

## Pipeline

| Step | What happens | LLM calls |
|---|---|---|
| 1. Split | Python splits on numbered headings and stores offsets only. The result is used only if every guardrail passes (below). Otherwise one model returns clause boundaries as line numbers, never rewritten text. | 0 or 1 |
| 2. Analyze | Each model gets the rule set once plus a batch of 8 clauses and returns a list of `ClauseAssessment`. | 1 per model per batch |
| 3. Council | Only for clauses with a real disagreement: a risk score gap over 2, or confidence under 0.6. When the scores agree but the clause types differ, the majority type is used and the council is skipped. Each model sees every model's anonymised analysis and revises its own. | 0 or 1 per model per batch |
| 4. Arbitrate | Only for clauses the council still disagrees on. The judge the user picked (else the first Gemini reviewer that answered, else the first that answered) gets one batched call with the rule set; returns verdicts by clause id. A verdict with no clause type keeps the reviewers' majority type. Agreeing clauses are merged in code (majority type, mean score). | 0 or 1 per batch |
| 5. Report | A validated `Report` with one risk level mapping everywhere: under 4 low, under 8 medium, 8 and up high, `none` when no rule set type applies. | 0 |

A 17-clause contract takes about 3 to 7 calls (2 to 3 with a single model),
down from about 80 to 110.

### Split guardrails

The rules-based split is trusted only when all of these hold:

- **Coverage**: clauses cover at least 85% of the main body. The table of
  contents and annexes (Annex, Schedule, Exhibit, Appendix, Attachment
  headings) are left out of the count. Tables count and are attached to the
  clause they sit in.
- **Numbering**: at least 2 numbered headings, running in order (1, 2, 3 or
  4.1, 4.2) with no gaps or jumps. List items such as "1." inside a "1.0"-style
  document are not mistaken for headings.
- **Size**: no clause over 1,500 characters (tables not counted). Long clauses
  are first split on paragraphs, then subheadings, bullets and sentence ends.
  Pieces under 40 characters are merged into a neighbour.
- **Exact rejoin**: the segments rejoin to exactly the original text.

All limits live in `pipeline/config.py`.

### Reliability

- Pydantic models for every step. Their JSON schema is sent as a strict
  `response_format` and every reply is validated with the same model. A reply
  that fails validation gets one repair attempt that shows the model the errors.
- Up to 3 retries, only for 429, 5xx, timeouts and dropped connections, with
  exponential backoff (1s, 2s, 4s), jitter and `Retry-After`. Bad keys and bad
  requests fail fast.
- 5 second connect timeout, 75 seconds per call, 4 minute budget per document,
  and at most 6 calls in flight.
- Documents up to 60,000 characters (about 25 pages) and 60 clauses, which
  three models can finish inside the budget. The browser also refuses files
  over 5 MB or 40 PDF pages before reading them.
- If one model fails, the run continues with the others and the report lists
  a warning.
- No `temperature` is sent to the default models. OpenAI's reasoning models
  and current Claude models reject `temperature=0`, and Google asks that
  Gemini 3 models stay at the default of 1.0 because lower values can make
  them loop.

## Providers

Every reviewer talks to an OpenAI-compatible endpoint through the OpenAI SDK.
Reviewers on the same key share one client and at most three calls at once
(`PER_KEY_CONCURRENCY`); clients are created per run and closed after it.

| Provider | Default model | Env key |
|---|---|---|
| OpenAI (preferred) | `gpt-6-luna` | `OPENAI_API_KEY` |
| Anthropic (preferred) | `claude-haiku-5-5` | `ANTHROPIC_API_KEY` |
| Gemini (preferred) | `gemini-3.8-flash` | `GOOGLE_API_KEY` |
| xAI Grok, OpenRouter, Groq, Mistral | none, the user picks | none |
| Custom | none, the user picks | none |

Known providers stay on their own host: a base URL must be https, have no
credentials or custom port, and use that host. A custom address must be https
on a public DNS name (no IP literals, no `localhost`, no `.local`, `.internal`
and similar). Its connection is opened only to IP addresses that were resolved
and checked as public at connect time, and redirects are not followed, so a
name that points inside a private network is refused.

Services that reject the strict `json_schema` response format fall back to
`json_object`, then to plain JSON with the schema in the instructions.

Every failure carries a kind the UI maps to a screen: `rate_limited`,
`out_of_credit`, `model_not_found`, `key_refused`, `timed_out`, `connection`,
`server_error`, `bad_request`, `bad_output`, `budget`, `judge_replaced`.
Keys are `SecretStr`, never cached, logged or stored, and provider error text
is scrubbed of anything that looks like a key before it reaches the user.

## Rule sets

Rule sets are JSON files in `rulesets/`, loaded by id. A new document type is
a new file, with no code changes.

All rule sets follow Indian law and market practice (`"jurisdiction": "India"`).

| Id | Document type | Scored from the side of |
|---|---|---|
| `residential_lease` | Rental or leave and licence agreement | the tenant |
| `nda` | Non-disclosure agreement | the recipient |
| `freelance` | Freelance or contractor agreement | the freelancer |
| `employment_offer` | Offer or appointment letter | the candidate |
| `saas_terms` | SaaS terms of service | the customer in India |
| `b2b_services` | B2B service agreement (the original 10 Golden Clauses) | the reviewer |

Each clause type has a definition that describes the fair, balanced version
of the term, so a score measures how far a clause is from terms that are fair
to both sides. Each file also sets `reviewing_party` (whose risk is scored)
and `keywords` (the UI uses them to preselect the document type).

Where a statute decides what is fair, the clause type carries a
`jurisdiction_note` naming it, for example the Model Tenancy Act, 2021
(deposit cap, entry notice), section 27 of the Indian Contract Act (post-exit
non-competes are void), section 74 (penalties and bonds), the Copyright Act,
1957 (freelance assignment), the MSMED Act (45-day payment), the labour codes
in force since November 2025, and the DPDP Act, 2023. The prompt tells the
models to treat a clause a statute makes void as a risk to explain, and to
add "check state law" where rules differ by state (rent, stamp duty). The
notes were checked in December 2026; review them when the law changes.
A rule set for another country is a new file with its own `jurisdiction`.

## API

| Route | What it does |
|---|---|
| `POST /analyze/stream` | Body: `{"text", "filename", "ruleset", "connections": [{"id", "provider", "api_key", "base_url"}], "reviewers": [{"connection", "model"}], "judge"}` with one to three reviewers; `judge` is a reviewer index. The same model may appear twice (labels get `#2`, `#3`). The older `"models": [{"provider", "api_key", "model", "base_url"}]` shape still works. Streams pipeline events as Server-Sent Events (`event: stage|progress|warning|result|error`); the last one is `result` with the full report. Progress events carry short per-clause `notes`; retries arrive as progress events with `retry: {kind, wait, attempt, max}`; warnings carry `kind` and `model`. A comment line is sent every 15 seconds while a model is thinking. |
| `POST /split` | Body: `{"text"}`. The rule-based clause split with offsets, so the UI can show the clause count and let the user pick sections of a long contract. No key, no model call. |
| `POST /test-connection` | Body: `{"provider", "api_key", "base_url"}`. One cheap call that lists the models the key can use, or returns an error kind. Nothing is kept. |
| `GET /config` | Limits and the providers with their default models. |
| `GET /rulesets` | Available rule sets. |
| `GET /health` | Health check. |

The browser extracts the document text and sends only the text. Keys come
with each request and live only for that request. Validation errors never
echo the request body. Server keys from `.env` are used only when
`ALLOW_SERVER_KEYS=1` and the request sends no keys (local development and
scripts; never on a public deployment).

If the caller disconnects (Cancel button, closed tab), the model calls still
in flight are cancelled, so they stop spending the caller's key.

## Settings

All optional. Locally they go in `.env` at the repo root (see
`.env.example`); on Vercel in the project's environment variables.

| Variable | Default | What it does |
|---|---|---|
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY` | unset | Server-side keys, used only with `ALLOW_SERVER_KEYS=1` and by `scripts.record_demo`. |
| `ALLOW_SERVER_KEYS` | off | Lets a request without keys use the server-side keys. Local only. |
| `RATE_LIMIT_RUNS` / `RATE_LIMIT_WINDOW_SECS` | 5 / 600 | Live runs allowed per client in the window. `0` turns it off. |
| `MAX_CONCURRENT_RUNS` | 4 | Live runs at once. `0` turns it off. |
| `FRONTEND_URL` | `http://localhost:3000` locally, unset on Vercel | Comma separated origins allowed by CORS. |

The rate limit is in memory, so on a serverless host each instance keeps its
own count (a soft limit). The client is identified by Vercel's
`x-vercel-forwarded-for` / `x-real-ip` headers on Vercel and by the socket
address elsewhere; `x-forwarded-for` is never trusted because any caller can
set it.

On Vercel (`VERCEL` is set by the platform) the UI and the API share one
origin, so no CORS headers are sent and other websites cannot call the API
from a visitor's browser. Locally the Vite dev server on port 3000 is
allowed.

## Demo recordings

The demo mode replays a recorded run from `UI/.../public/demo/`, so it needs
no backend and no key. `python -m scripts.record_demo` records every document
in `examples/manifest.json` with the keys in `.env` at the repo root (see the
main README). Recordings go to `public/demo/<id>.json`, listed in
`public/demo/index.json` in manifest order. Keys are never written to them.

## Run

```bash
cd llm_council
pip install -r requirements-dev.txt
pytest                                # no API keys needed; models are scripted
uvicorn app:app --reload               # http://localhost:8000
```

## Layout

```
llm_council/
  app.py              FastAPI app (stateless)
  pipeline/
    config.py         limits and thresholds
    providers.py      providers, ModelConfig, address rules, public-only connections, reviewer labels
    llm.py            structured calls: schema, validation, retries, timeouts
    segmentation.py   rules-based split, guardrails, LLM boundary fallback
    stages.py         batched analysis, council, arbitration, merge
    run.py            the pipeline as an async generator of progress events
    schemas.py        Pydantic models for every step and the report
    prompts.py        system prompts
    rulesets.py       rule set loader
  rulesets/           rule set JSON files
  examples/           fictional sample documents and manifest.json for the demo
  scripts/            record_demo.py (records the demo runs)
  reports/            a saved first-pipeline report (test fixture)
  tests/
```
