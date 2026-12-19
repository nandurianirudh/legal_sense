# Changelog

All notable changes to LegalSense. Newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and dates are UTC.

## [Unreleased]

### Added
- Council glow redesign: new home, setup, live run and report screens, the
  marked-up page logo, Plus Jakarta Sans and JetBrains Mono, and a brand guide
  in `docs/brand`.
- Live run: reviewer faces with moods, provider and model on two lines, a line
  on each reviewer card explaining that clauses are read in groups of up to 8
  at the same time, speech bubbles with each reviewer's first risk in full, an agreement board of
  thumbs (up 0 to 3, sideways 4 to 7, down 8 to 10), the council's score
  changes and the judge. The run stays on screen when it ends.
- Report: gauge, fix these first, pinned clause list with H, M and L letters,
  side-by-side suggestions with Accept and Skip, reviewer reactions per clause.
- Error screens for too many requests, wrong model name, out of credit,
  refused key, slow batch, connection lost with Try again, leaving mid-run,
  long contracts (pick sections) and scanned PDFs.
- Markdown uploads, recommended for the fewest errors.
- FAQ page with who built it, and a page on how the council works; JSON-LD,
  robots.txt and sitemap.xml.
- Reviewers per model: pick up to three reviewers across one or more keys,
  including the same model more than once. A council now works with one key.
- Any OpenAI-compatible service: xAI Grok, OpenRouter, Groq, Mistral and a
  custom address, beside the preferred OpenAI, Anthropic and Gemini.
- Judge choice: with two or three reviewers you pick which one settles what the
  council cannot. If it fails, another reviewer judges and the run says so.
- `POST /api/split` previews the clause split before any key is used.
- `POST /api/test-connection` checks a key and lists the models it can use.
- Error kinds on every warning and retry, so the UI can show the right screen
  (too many requests, wrong model name, out of credit, slow batch and more).
- Short per-clause notes in live progress events for the reviewers' speech
  bubbles.
- Full per-reviewer reasoning in live progress events (`data.reasoning`): for
  each clause the score, every key risk, the whole rationale and whether it is
  balanced; council events add the reviewer's note on what changed, and judge
  events carry the ruling. No prompt or schema change, so no extra cost.
- Clause notes under the agreement board: one clause at a time, a card per
  reviewer with what it found risky and why, the council change, and the
  judge's ruling. It follows the run live, stepping through each batch
  riskiest clause first, and stops when you pick a clause (chips, arrows, or a
  clause number on the board) until you press Follow live.
- Recorded samples now keep that reasoning, so a re-recording shows each
  reviewer's own words.
- `AGENTS.md` with the project's rules and decisions, and this changelog.

### Changed
- "How it works" and the GitHub link left the header; the Demo/Live pill
  shows only during a run or on a report.
- The separate Compare screen is now part of the report.
- The agreement board drops its batch row and pins a "Clause" corner, so the
  clause numbers slide under the reviewer column when it scrolls instead of
  showing above R1 to R3.
- The judge wears a curled white court wig and holds a gavel.
- FAQ: "Nanduri VPS Anirudh (Anirudh Nanduri)" in the credit sentence, a
  "Find Nanduri Anirudh on" link line, and Ragini Bhayana's name in plain text.
- Services that do not accept a strict JSON schema fall back to JSON mode, then
  to plain JSON.

### Fixed
- A judge that names no clause type no longer turns a scored clause into
  "not covered"; the reviewers' type is kept.

### Security
- Custom addresses must be https on a public DNS name, and connections are made
  only to checked public IP addresses, with redirects off.
- Reviewers on one key share one client and at most three calls at once.
- The secret scrubber also hides xAI, Groq and long bearer-style tokens.
- HTTP client libraries log at WARNING only, and warnings log only their kind,
  never provider text.

## 2026-12-14

### Added
- Live bring-your-own-key runs on Vercel, demo replays of recorded real runs,
  Word redline, PDF and JSON downloads, six rule sets.
