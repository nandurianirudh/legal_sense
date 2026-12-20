# AGENTS.md

Notes for anyone, person or coding agent, who picks up work on LegalSense.
Read this first. It says what the project is, where things live, the rules
that must keep holding, and why the big decisions were made. Add a dated line
under "Decisions" whenever you make a choice someone could later undo by
accident.

## What LegalSense is

A contract risk reviewer. The browser reads a contract, the server splits it
into clauses, one to three AI reviewers score every clause against a rule set,
a council settles the clauses they disagree on, and a judge rules on what the
council cannot settle. The report shows a risk gauge, the clauses to fix
first, and suggested wording side by side with the original, which you can
download as a Word redline.

- Live site: https://legalsense.nandurianirudh.com (Vercel project `legalsense`).
  The old address, legalsense-navy.vercel.app, redirects there (`redirects` in
  `vercel.json`; `/api` is left alone). DNS: a DNS-only CNAME on Cloudflare.
- Built by Nanduri VPS Anirudh (also known as Anirudh Nanduri). Public credit
  on the site names only him: the footer says "LegalSense by Nanduri VPS
  Anirudh", and the FAQ's "Who built this" credits him, with one small line
  that it started as a team project.
- Visitors bring their own API keys. The site owner pays nothing for model
  calls, and no key is ever stored.

## Where things live

```
api/index.py                          Vercel entry point, mounts the FastAPI app under /api
llm_council/app.py                    HTTP API: request shapes, limits, SSE stream, /split, /test-connection
llm_council/pipeline/providers.py     Providers, address rules, public-only connections, reviewer labels
llm_council/pipeline/llm.py           Calls to models: retries, error kinds, JSON format fallback, secret scrubber
llm_council/pipeline/run.py           The check itself: split, analyze, council, judge, report
llm_council/pipeline/stages.py        Batches, disagreement test, merge
llm_council/pipeline/segmentation.py  Rule-based clause split (model fallback only if checks fail)
llm_council/rulesets/                 One rule set per document type
llm_council/tests/                    Pytest suite; models are scripted, no network, no keys
UI/AI Contract Risk Management UI/    React + Vite front end
  src/App.tsx                         Views and navigation
  src/lib/                            API client, event reducer, demo replay, file extraction
  public/demo/                        Recorded real runs that the demo replays
docs/brand/                           Brand guide: logo, colours, type, characters, voice
CHANGELOG.md                          What changed, newest first
vercel.json                           Build, headers (CSP), function settings
```

## Run and test

```bash
cd llm_council && pip install -r requirements-dev.txt && pytest     # backend, no keys needed
uvicorn app:app --reload                                            # API on :8000
cd "UI/AI Contract Risk Management UI" && npm ci && npm run dev     # UI on :3000
npm run build && npm run typecheck                                  # before every push
```

## Rules that must keep holding

1. **Keys are never stored, cached or logged.** They live in `SecretStr` for
   one request, in a React ref in the browser tab, and nowhere else: no
   localStorage, no cookies, no server log, no error message. The secret
   scrubber in `llm.py` cleans provider error text before it reaches the user.
2. **The server log never holds document text or provider text.** Warnings log
   only their kind. The HTTP client libraries are kept at WARNING.
3. **Calls only go to public addresses.** Known providers stay on their own
   host. A custom service must be https on a public DNS name, and the socket
   is opened only to an IP that was checked as public (see
   `public_only_transport`). Redirects are not followed.
4. **The page loads nothing from other sites.** The CSP is `default-src
   'self'`. Fonts are self-hosted with `@fontsource`. Do not add CDNs, analytics
   or remote images.
5. **Tests never touch the network.** Use `tests/fakes.py` or stub the client.
6. **Not legal advice** stays on every report and download.
7. **The demo replays real runs only.** Never hand-write or edit the numbers in
   `public/demo/*.json`; record them with `scripts/record_demo`.
8. **Nothing merges to main or deploys to production without Anirudh's review
   of a preview.**

## Decisions (newest first)

- **2026-12-20 Link preview card.** Every page sets `og:image` to
  `/og-image.jpg` (1200 by 630) with `twitter:card` summary_large_image, so a
  shared link shows the card. The card is drawn from
  `docs/brand/social/link-preview-card.html`; redraw it there and replace
  `UI/AI Contract Risk Management UI/public/og-image.jpg`.
- **2026-12-19 Own address.** The site is legalsense.nandurianirudh.com, the
  same pattern as saarathi.nandurianirudh.com. DNS is a DNS-only (grey cloud)
  CNAME on Cloudflare to the target Vercel shows for the project, so Vercel
  issues the certificate. The old legalsense-navy.vercel.app address stays on
  the project and redirects page by page through `redirects` in `vercel.json`
  (kept in code, so it is reviewed and versioned with the site). `/api` is not redirected. Canonical links, JSON-LD, the sitemap,
  robots.txt and the terms use the new address; keep them in step if it
  changes.
- **2026-12-19 One set of risk words.** Every screen says High risk, Medium
  risk or Looks fine (`LEVEL_NAME`, `BAND_WORD`, `levelWord` in `lib/`). No
  "worth a look", "push back", "low risk" or single letters. Clauses with no
  answer are "Not checked". Why: the same clause read four ways in one run.
- **2026-12-19 One look per kind of thing.** Buttons: main (`.btn.pri`),
  secondary (`.btn`), small (`.btn.sm`), round icon (`.iconbtn`), text link
  (`.link`). Colours come only from `docs/brand/tokens/tokens.css`, including
  the ink shades for words on a risk background, coral for the council and navy
  for the judge. Inner corners use `--ls-radius`, small ones `--ls-radius-sm`.
  Message boxes share one shape. Don't add hard-coded hex colours.
- **2026-12-19 Screen widths live in two blocks.** One tablet block and one
  phone block (`max-width: 860px`) at the end of `styles.css`, phone last, so
  no later rule overrides the phone layout. On phones the header is one row
  with a menu, main buttons fill the width and tap targets are at least 40px.
- **2026-12-19 Change model keeps the settings.** When a reviewer stops, its
  card and notice offer Change model, which goes back to setup with the same
  keys and models filled in, from memory only (like Try again). Nothing is
  stored.
- **2026-12-19 One-key council and reviewers per model.** A council no longer
  needs three providers. A request sends `connections` (one per key) and
  `reviewers` (a model on a connection), up to three reviewers in total. The
  same model can be picked twice; labels get `#2`, `#3`. Why: most people have
  one key, and some want two different models from one provider. The UI warns
  that the same model twice gives less variety, shares one rate limit, and
  costs the same per reviewer.
- **2026-12-19 Reviewers on one key share a client and three calls at once.**
  Why: three reviewers on one key would otherwise triple the load on that
  key's rate limit and hit 429s.
- **2026-12-19 Any OpenAI-compatible service.** OpenAI, Anthropic and Gemini
  are preferred and listed first; xAI Grok, OpenRouter, Groq, Mistral and a
  custom address also work. Services that reject strict `json_schema` fall
  back to `json_object`, then to plain JSON with the schema in the prompt.
- **2026-12-19 The user picks the judge.** With two or three reviewers the user
  chooses which one rules on what the council cannot settle. If that reviewer
  failed, another one judges and a warning says so. Without a choice, the first
  Gemini reviewer that answered judges, else the first that answered. Caveat
  shown on the council page: the judge is also on the panel.
- **2026-12-19 Errors carry a kind.** `rate_limited`, `out_of_credit`,
  `model_not_found`, `key_refused`, `timed_out`, `connection`, `server_error`,
  `bad_request`, `bad_output`, `budget`, `judge_replaced`. The UI maps each
  kind to one of the error screens. Retries stream as progress events with the
  wait and the attempt number.
- **2026-12-19 A judge that names no clause type keeps the reviewers' type.**
  Why: it used to turn a scored clause into "not covered".
- **2026-12-19 Council glow redesign.** Soft violet, coral and peach on a near
  white background, frosted cards, Plus Jakarta Sans and JetBrains Mono.
  Reviewers are friendly faces labelled with provider and model (never provider
  logos). The run shows Read, Council, Judge, Report; with one reviewer the
  council and judge steps are struck out. Why: earlier plain designs looked
  dull; Anirudh liked the playful look. Details in `docs/brand/`.
- **2026-12-19 Logo: a marked-up page.** A page with one highlighted line,
  next to the wordmark "Legal" in ink and "Sense" in the gradient.
- **2026-12-19 Batches stay parallel.** Clauses are reviewed 8 per call, all
  batches at once. Each reviewer card says so in one line ("groups of up to 8
  clauses at the same time") with a count of groups back. The board has no
  batch row. Why: Anirudh found the batch chips and row hard to read.
- **2026-12-19 Full reasoning streams live.** Progress events carry
  `data.reasoning[clause_id] = {score, risks, why, balanced, type, note?}` in
  full, next to the short `data.notes`. Clause notes (`ClauseNotes.tsx`) shows
  it per reviewer; following live it steps through each arrival riskiest first
  every 4 s (divided by the replay speed) and jumps ahead if more than 16
  clauses are waiting. There is no "Fine" line because the schema has no field
  for what is fair, and we chose not to add one. Older recordings without
  `reasoning` fall back to the short note.
- **2026-12-19 Majority settles the kind of clause.** `disagreement()` no
  longer flags a type conflict on its own. If the scores agree (gap 2 or less,
  confidence fine), `merge()` takes the majority type. Why: in the rental
  sample the council and the judge ran only over the label while all three
  reviewers agreed the risk was low. Older recordings still carry
  `type_conflict` reasons, and the UI still words them.
- **2026-12-19 Plain wording on the live run.** Clauses are named "Clause 13,
  Handing over" (capitals turned to sentence case). Bubbles carry a First
  read, Council or Ruling tag and a score line ("Changed 2 → 3 of 10", "Kept 3
  of 10"); they cycle the latest batch riskiest first every 4 s. The council
  panel is one card per clause: why it came, what happened, the result, the
  judge's ruling. "Analysis A" in model notes is shown as "another reviewer".
  Why: Anirudh could not read "Revised 13 HANDING OVER to 3" or tell the
  council apart from the reviewers.
- **2026-12-19 CSS names must not collide.** Stage and status classes use
  prefixes (`st-council`, `cs-done`, `notechips`), because plain names like
  `.council`, `.judge`, `.chips` and `.done` are already layout classes. The
  council panel is `.councilpanel` and a board cell in the council is
  `.fin.incouncil`; `.menu` is the download menu and the site menu is
  `.sitemenu`.
- **2026-12-19 Licence and links.** The repo is public with a LICENSE that
  reserves all rights (view only; reuse needs Anirudh's written permission).
  The site does not link the repo. Public credit names only him.
- **2026-12-19 "Looks fine" replaces "Not covered".** The report data still has
  `risk_level: "none"` for low clauses outside the checklist; the UI shows them
  with low ones via `shownLevel()` and `shownCounts()` in `lib/format.ts`.
- **2026-12-19 Default sample.** The offer letter is first in
  `examples/manifest.json` and `public/demo/index.json`, because it shows the
  council and the judge under the majority rule.
- **2026-12-19 Terms and privacy.** One combined page at /terms: who runs it,
  not legal advice, own key and costs, upload rules, privacy (browser, server,
  IP rate limit, AI providers, Vercel logs), security at the user's own risk,
  no warranty, limit of liability, contact via LinkedIn. No governing-law or
  courts clause and no email, by Anirudh's choice. It is a template, not
  reviewed by a lawyer.
- **2026-12-19 Board corner is pinned.** The top-left "Clause" cell and the
  reviewer column are sticky with a solid background. Why: clause numbers used
  to scroll over the R1 to R3 labels on phones.
- **2026-12-19 Thumbs by score.** Each reviewer's reaction to a clause: thumbs
  up under 4, sideways 4 to under 8, down 8 and up (half scores such as 7.5
  occur), drawn as SVG.
- **2026-12-19 Markdown first.** `.md` uploads are recommended because they give
  the cleanest clause split. Markdown is turned into plain numbered text in the
  browser before it is sent, so clause offsets match what the UI shows.
- **2026-12-19 No auto-jump to the report.** The run stays on screen when it
  finishes, with "Open the full report". Why: the jump hid the council and judge.
- **2026-12-19 Header and pages.** "How it works" and the GitHub link left the
  header. A FAQ page carries "Who built this" with the full name and other
  names people search for, and a "How the council works" page explains the idea
  (multiagent debate, Du et al. 2023, arXiv 2305.14325; and karpathy/llm-council).
  The Demo/Live pill shows only during a run or on a report.
- **2026-12-14 Bring your own key.** No server keys on the public site, so the
  owner pays nothing.
- **2026-12 Speed.** Rule-based splitting, 8 clauses per call, parallel calls,
  council only on disagreement, judge only if the council still disagrees.
  A whole document now takes about 30 to 70 seconds instead of about
  40 seconds per clause.

## Limits

- 60,000 characters and 60 clauses per document; 5 MB and 40 PDF pages per file.
- 75 seconds per call, 3 retries, 4 minutes per document (Vercel limit 250 s).
- 5 live runs per 10 minutes per visitor, 4 at once (in memory, per instance).
- Up to 3 reviewers per run.

## Open work

- A front-end test runner (vitest) for the pure functions in `src/lib`.
