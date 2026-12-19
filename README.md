# LegalSense

[![Tests](https://github.com/nandurianirudh/legal_sense/actions/workflows/tests.yml/badge.svg)](https://github.com/nandurianirudh/legal_sense/actions/workflows/tests.yml)
[![Live site](https://img.shields.io/badge/live-legalsense.nandurianirudh.com-7C5CFF)](https://legalsense.nandurianirudh.com)
[![License: all rights reserved](https://img.shields.io/badge/license-all%20rights%20reserved-lightgrey)](LICENSE)
![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-3776AB)
![React and TypeScript](https://img.shields.io/badge/React%2018-TypeScript-3178C6)

Contract review by an AI council. LegalSense splits a contract into clauses,
has one to three AI reviewers score each one against a checklist of fair
terms, sends only the clauses they disagree on to a council, and lets a judge
settle what is left. You get a risk gauge, the clauses to fix first, and
suggested wording side by side with the original, which you can download as a
Word file with tracked changes.

It covers rental agreements, NDAs, freelance contracts, offer letters, SaaS
terms and B2B service agreements, each with its own rule set based on Indian
law and market practice.

Not legal advice.

![The report: risk gauge, the clauses to fix first, and each clause with safer wording](docs/screenshots/report.png)

| Home | Live review | On a phone |
|---|---|---|
| ![Home page with your own key and the samples](docs/screenshots/home.png) | ![Three reviewers in the council round, with the agreement board](docs/screenshots/live-council.png) | ![The report on a phone](docs/screenshots/mobile-report.png) |

## Two ways to try it

- **Demo (default)**: replays a real recorded run in the browser, live
  progress included. No key and no backend needed. Every demo document is a
  fictional sample written for this project; the parties, places and
  amounts are made up, and none is a real contract or template.
- **Bring your own key**: upload a Markdown, PDF, Word or text file (Markdown
  gives the fewest errors), add a key from OpenAI, Anthropic or Google, or any
  OpenAI-compatible service (Grok, OpenRouter, Groq, Mistral or your own
  address), choose up to three reviewers, even on one key, pick the judge, and
  watch the review run live.

## Privacy

- The file is read in your browser. Only the extracted text is sent, and only
  in live mode.
- The text and your key go over HTTPS to the LegalSense API, which uses the key
  only to call the provider you picked, for that one check. Nothing is stored
  or logged, and the key is kept only in the browser tab, never in storage.
- Known providers stay on their own host. A custom address must be https on a
  public host name, and the server connects only to checked public IP
  addresses, so a request can never be pointed at a private network.
- Reports and downloads (PDF, Word redline, clean Word, JSON) are built in the
  browser.
- The page loads nothing from other sites (the font is self-hosted), and its
  security headers stop other sites from embedding it in a frame.

## How it works

![How LegalSense reviews a contract](docs/how-it-works.svg)

| Step | What happens |
|---|---|
| Split | Python splits on numbered headings, checked for coverage, numbering and size. A model finds clause boundaries only if those checks fail. |
| Analyze | Each model scores every clause in batches of 8 against the rule set. |
| Council | Only where the models disagree on the risk (score gap over 2 or low confidence), they read each other's reasoning and revise. Different clause types with agreeing scores are settled by majority. |
| Judge | Only if the council still disagrees, the reviewer the user picked as judge rules. |
| Report | One risk scale everywhere: under 4 low, under 8 medium, 8 and up high. |

Progress streams to the browser as Server-Sent Events. Details, limits and
guardrails are in [llm_council/README.md](llm_council/README.md). The idea and
its limits are explained on the site's
[How the council works](https://legalsense.nandurianirudh.com/how-the-council-works) page.

Working on the code? Start with [AGENTS.md](AGENTS.md) for the rules and the
reasons behind past decisions, and see [CHANGELOG.md](CHANGELOG.md) and the
brand guide in [docs/brand](docs/brand/README.md).

## Repository

```
api/index.py        Vercel entry point: mounts the FastAPI app under /api
llm_council/        FastAPI app and the pipeline (see its README)
UI/AI Contract Risk Management UI/   React + Vite app (see its README)
vercel.json         build, function and cache settings for Vercel
requirements.txt    Python packages for the Vercel function
.env.example        local settings
docs/screenshots/   screenshots of the UI used in this README
docs/brand/         logo, colours, type, reviewer characters and design tokens
AGENTS.md           rules, decisions and open work, for people and coding agents
CHANGELOG.md        what changed
```

## Run locally

You need Python 3.11 or later and Node 20 or later.

```bash
# Backend: http://localhost:8000
cd llm_council
pip install -r requirements-dev.txt
pytest                         # no API keys needed; models are scripted
uvicorn app:app --reload

# UI: http://localhost:3000 (in a second terminal)
cd "UI/AI Contract Risk Management UI"
npm install
npm run dev
```

Live mode in the UI always uses the keys typed into it. The `.env` file is
only for scripts and direct API calls: copy `.env.example` to `.env` at the
repo root and fill in the keys. With `ALLOW_SERVER_KEYS=1`, a request to
`POST /analyze/stream` that sends no keys uses the ones in `.env`. Never commit
`.env`, and never set `ALLOW_SERVER_KEYS` on a public deployment.

## Record the demo runs

The demo replays recorded runs from `UI/AI Contract Risk Management UI/public/demo/`.
One command records every example document, each against its own rule set:

```bash
cp .env.example .env          # once; fill in OPENAI_API_KEY, ANTHROPIC_API_KEY, GOOGLE_API_KEY
cd llm_council
pip install -r requirements.txt
python -m scripts.record_demo --check   # optional: checks keys and documents, no model calls
python -m scripts.record_demo           # records every example
```

A recording keeps the real time of every event and how long each model call
took (retries included), and the replay plays it back at the same pace, with
each call's duration shown in the activity feed. Set all three keys so the
replays show the council. A full run makes one or
two dozen model calls per document and takes a few minutes in total. If one
document fails, the others still record and the script prints the command to
retry only the failed ones (`--only nda,saas-terms`). Keys are read from
environment variables or `.env` and never written to a recording. Each
recording also keeps every reviewer's risks and reasons per clause, which the
sample's Clause notes panel shows. Then commit the files in `public/demo/`.

| Example | File in `llm_council/examples/` | Rule set |
|---|---|---|
| Rental agreement | `residential-lease.txt` | `residential_lease` |
| NDA | `nda.txt` | `nda` |
| Mutual NDA (balanced, expected low risk) | `mutual-nda.txt` | `nda` |
| Freelance contract | `freelance-agreement.txt` | `freelance` |
| Consulting agreement (mostly fair, expected medium risk) | `consulting-agreement.txt` | `freelance` |
| Job offer letter | `offer-letter.txt` | `employment_offer` |
| SaaS terms of service | `saas-terms.txt` | `saas_terms` |
| IT service agreement | `it-service-agreement.txt` | `b2b_services` |

All eight are fictional Indian samples written for this demo (rupee amounts,
Indian cities, made-up parties). Six mix fair and one-sided clauses; the
mutual NDA is balanced throughout and the consulting agreement is mostly
fair with a few weak points, so the demo shows the full range of results. `examples/manifest.json` sets their titles and
order. To record a document of your own:
`python -m scripts.record_demo --file my.txt --id my-doc --title "My doc" --ruleset nda`.

## Deploy to Vercel

The UI and the API ship as one Vercel project from the repo root, so the
browser calls `/api/...` on its own domain.

1. In Vercel, import the GitHub repo. Leave the root directory as the repo
   root and the framework as "Other"; `vercel.json` sets the build.
2. Add no API keys. Every live run on the public site uses the visitor's own
   key. Optional settings: `RATE_LIMIT_RUNS`, `RATE_LIMIT_WINDOW_SECS`,
   `MAX_CONCURRENT_RUNS` (see `.env.example`).
3. Deploy, then check `https://<your-domain>/api/health` returns
   `{"status": "ok"}` and that the demo plays.
4. Custom domain (optional). The live site uses legalsense.nandurianirudh.com:
   add the name under the project's Domains in Vercel, then add the DNS record
   Vercel shows (here a CNAME on Cloudflare, set to DNS only so Vercel can
   issue the certificate). If you fork this, change the host names in
   `vercel.json`, the canonical links in the HTML pages, `public/sitemap.xml`
   and `public/robots.txt`.

What `vercel.json` does:

- Builds the UI into `UI/AI Contract Risk Management UI/build` and serves it
  as static files. Hashed assets are cached for a year, demo files for an hour.
- Runs `api/index.py` as one Python function with a 250 second limit (Hobby
  allows 300), behind the 4 minute budget per document. Tests, scripts,
  screenshots and docs are left out of the function bundle.
- Skips a build when a push changes nothing the site uses (docs, tests,
  scripts).
- Sends anyone who opens the old address, legalsense-navy.vercel.app, to the
  same page on legalsense.nandurianirudh.com with a permanent redirect. Calls
  under `/api` are not redirected.

Limits worth knowing:

- A document can be up to 60,000 characters (about 25 pages) and 60 clauses,
  which three models can finish inside the 4 minute budget. The browser
  refuses files over 5 MB or 40 PDF pages before reading them.
- The rate limit (5 live runs per 10 minutes per visitor, 4 at once) is kept
  in memory, so each server instance counts on its own. It is a soft limit
  that stops casual overuse.
- No CORS headers are sent on Vercel, so other websites cannot call the API
  from a visitor's browser.

## Background

LegalSense is designed and led by Nanduri VPS Anirudh (Anirudh Nanduri,
[nandurianirudh.com](https://nandurianirudh.com),
[LinkedIn](https://www.linkedin.com/in/anirudh-nanduri)). It grew out of a team
project with Ragini Bhayana, who built the original front end,
[AI-Powered Contract Risk Management](https://github.com/rrb-ragini/AIAP_15_AI-Powered-Contract-Risk-Management),
where Anirudh built the AI side: the multi-model review and council pipeline.
This repository is his own continued version, forked from that project and
taken further.

### How it compares with the original

**Run time.** The only timing recorded for the original pipeline is in its
`llm_council/validate_system.ipynb` notebook (February 2026, commit
`87c6498`): **212 seconds for 5 clauses, about 42 seconds per clause**. That
test sent every clause through analysis, review and arbitration. The six demo
runs recorded for this version in December 2026 took **29 to 68 seconds for a
whole document of 13 to 17 clauses**, about 2 to 4.5 seconds per clause.

These numbers are not a like-for-like benchmark. The models are different
(the original used gpt-4o, claude-3-haiku and gemini-2.5-flash), and so are
the documents and the test setup. At the original's measured rate, a
15-clause document would take roughly 10 minutes, but that is an
extrapolation, not a measurement.

**Why it is faster.** Most of the difference comes from making fewer calls
and running them at the same time.

| | Original team project | This version |
|---|---|---|
| Splitting | One model call to split the document | Python rules with coverage, numbering and size checks; a model only if the checks fail |
| Analysis | One clause at a time, one model after another | 8 clauses per call, all models in parallel (up to 6 calls at once) |
| Model calls for a 15-clause document | About 3 to 7 per clause, so roughly 45 to 105 | 6 to 10 for the whole document in the demo runs |
| Review between models | On disagreement (score spread, clause type or balance), one clause at a time | On disagreement (score gap over 2 or low confidence), all disputed clauses in one round |
| Arbitration | On every clause any model flagged as a standard term, even when all models agreed | Only if the council still disagrees |
| Output checking | JSON parsed as returned | Strict JSON schema, Pydantic validation, one repair attempt, up to 3 retries with backoff |
| Time limits | None | 5 s to connect, 75 s per call, 4 minutes per document |

**What else is new**

- live progress in the browser over Server-Sent Events, with the real time
  of every model call
- a replay demo that needs no key, with speed and skip controls
- bring your own key for OpenAI, Anthropic, Gemini or any OpenAI-compatible
  service, kept only in the browser tab, with reviewers per model, a council
  on one key and your choice of judge
- rule sets for six everyday document types, based on Indian law and market
  practice
- privacy by design: text is extracted in the browser, and nothing is stored
  or logged
- tracked-changes Word redlines, plus PDF and JSON downloads
- deployment as a single Vercel project

Thanks to the original team for the shared starting point, including the
"10 Golden Clauses" rule set (`Golden Clause/10 Golden Clauses.pdf`), which
the `b2b_services` rule set is based on.

## License

All rights reserved. You may view the code, but copying, changing, reusing or
deploying it needs written permission from Nanduri VPS Anirudh. See
[LICENSE](LICENSE).
