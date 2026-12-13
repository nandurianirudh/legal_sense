# LegalSense backend

FastAPI service and the document check pipeline. A contract is split into
clauses, reviewed by up to three models against a rule set, and disagreements
go to a council and, if needed, an arbitrator. Nothing is written to disk.

## Pipeline

| Step | What happens | LLM calls |
|---|---|---|
| 1. Split | Python splits on numbered headings and stores offsets only. The result is used only if every guardrail passes (below). Otherwise one model returns clause boundaries as line numbers, never rewritten text. | 0 or 1 |
| 2. Analyze | Each model gets the rule set once plus a batch of 12 clauses and returns a list of `ClauseAssessment`. | 1 per model per batch |
| 3. Council | Only for clauses with a real disagreement: a risk score gap over 2, a clause type conflict, or confidence under 0.6. Each model sees all three anonymised analyses and revises its own. | 0 or 1 per model per batch |
| 4. Arbitrate | Only for clauses the council still disagrees on. One batched call with the rule set included; returns verdicts by clause id. Agreeing clauses are merged in code (majority type, mean score). | 0 or 1 per batch |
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
- 5 second connect timeout, 45 seconds per call, 4 minute budget per document,
  and at most 4 calls in flight.
- If one model fails, the run continues with the others and the report lists
  a warning.
- `temperature=0` is sent where the model accepts it (Gemini). OpenAI's
  reasoning models and current Claude models reject it.

## Providers

One OpenAI SDK client per model, per run, pointed at the provider's
OpenAI-compatible endpoint. Only these three are allowed:

| Provider | Default model | Env key |
|---|---|---|
| OpenAI | `gpt-6-luna` | `OPENAI_API_KEY` |
| Anthropic | `claude-haiku-5-5` | `ANTHROPIC_API_KEY` |
| Gemini | `gemini-3.8-flash` | `GOOGLE_API_KEY` |

A custom base URL is accepted only if it is https, has no credentials or
custom port, and uses the provider's own host. Keys are `SecretStr`, never
cached, logged or stored.

## Rule sets

Rule sets are JSON files in `rulesets/`, loaded by id (`b2b_services` today).
A new document type is a new file, with no code changes.

## Run

```bash
cd llm_council
pip install -r requirements-dev.txt
pytest                       # no API keys needed; models are scripted
uvicorn app:app --reload     # needs at least one key in .env
```

## Layout

```
llm_council/
  app.py              FastAPI app (stateless)
  extract.py          PDF / DOCX / text extraction
  pipeline/
    config.py         limits and thresholds
    providers.py      provider allowlist, ModelConfig, base URL checks
    llm.py            structured calls: schema, validation, retries, timeouts
    segmentation.py   rules-based split, guardrails, LLM boundary fallback
    stages.py         batched analysis, council, arbitration, merge
    run.py            the pipeline as an async generator of progress events
    schemas.py        Pydantic models for every step and the report
    prompts.py        system prompts
    rulesets.py       rule set loader
  rulesets/           rule set JSON files
  reports/            bundled sample reports (replay mode and test fixtures)
  tests/
```
