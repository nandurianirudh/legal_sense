# Changelog

All notable changes to LegalSense. Newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and dates are UTC.

## [Unreleased]

### Added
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
- `AGENTS.md` with the project's rules and decisions, and this changelog.

### Changed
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
