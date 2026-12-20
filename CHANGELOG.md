# Changelog

All notable changes to LegalSense. Newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and dates are UTC.

## [Unreleased]

### Added: link preview card
- Shared links to any LegalSense page now show a picture card with the
  wordmark, the reviewer faces and the judge. The terms page also gets its
  sharing description.

### Changed: own address
- LegalSense now lives at legalsense.nandurianirudh.com. The old
  legalsense-navy.vercel.app address redirects there, page by page. Canonical
  links, social cards, the sitemap, robots.txt, the terms and the README point
  to the new address. README deploy notes explain the domain and redirect.

### Changed: final consistency pass
- One set of risk words everywhere: High risk, Medium risk, Looks fine. The
  gauge, filters, clause picker, bubbles, tallies, council results and PDF no
  longer use "worth a look", "push back", "low risk" or H, M and L letters.
  Clauses with no answer are "Not checked" everywhere, the PDF included.
- The gauge says why when the level is above the average, for example "Because
  2 clauses are high risk".
- A reviewer that stops gets a warning card and a Change model button that goes
  back to setup with the same keys and models; its face is the same everywhere.
- The header tag reads Finished or Stopped when the run ends. Download moved
  into the report title row. The judge step is greyed, not struck through,
  when no judge was needed, and the judge tag hides then.
- Clause notes says which clause it shows and scrolls the clause strip to it.
- Report: Accept is the main button and Skip a text link; the redline bar says
  how many suggested changes the file will hold. Clause headings read
  "Clause 1, Term". The clause list shows scores instead of letters.
- Live run: one place for the time and Stop on every screen; the report button
  is full width on phones. One time estimate on screen. Times read "11
  seconds".
- Phone: one-row header with a menu, main buttons full width, tap targets at
  least 40px, no dangling dots in the footer, the drop area before the tip,
  fix-first rows on two lines, the board fades at its right edge.
- Look and feel: five button styles, one shade per risk level, coral for the
  council and navy for the judge, one corner size, one message box shape,
  hover looks on buttons, focus rings that keep their shape and one on the key
  box. The header lines up with the page on laptops; one reviewer gets a full
  width card; the board fills its card.
- Info pages share the app's footer and header menu and one pair of end
  buttons.
- Wording: rental agreement, checklist, sample and clauses each named one way;
  plainer setup words ("Works best", "Shared speed limit", "found without
  using your key"); sentence case on status tags; board legend and FAQ match
  half scores; a rejected setting is explained in plain words.
- Fixed a class name clash that made board cells in the council oversized.
- Mutual NDA and the consulting sample have their own icons.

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
- LICENSE: all rights reserved; the code may be viewed, and reuse needs
  written permission. README badges (tests, live site, licence) and new
  screenshots, and a GitHub Actions workflow that runs the tests and the UI
  build.
- A Terms and privacy page at /terms, linked from every footer and from the
  Start review line.

### Changed
- Home: your own key comes first as one wide card, and the samples sit below
  it, four to a row, with the speed picker and Watch button on one centred
  row. The offer letter is the first and default sample, because it shows the
  council and the judge.
- Reviewer and judge bubbles have back and forward arrows and a pause button,
  and keep one height while they cycle a batch, so the tally below stays put.
- Report: the three "Fix these first" clauses sit beside the gauge. Low
  clauses and routine clauses outside the checklist (once "Not covered") are
  one group, "Looks fine".
- The FAQ credits only Nanduri VPS Anirudh and drops "Is the code open?". The
  site no longer links the repository.
- Reviewers that agree on a clause's risk but file it under different kinds no
  longer go to the council or the judge: the majority kind is used. This saves
  two AI calls on such clauses. Samples recorded before this change still show
  those council rounds until they are recorded again.
- Reviewer cards: a one-line guide above them, and a speech bubble that steps
  through the reviewer's latest batch riskiest first every 4 seconds, with a
  First read, Council or Ruling tag, "Clause 13, Handing over" names, a score
  line ("Changed 2 → 3 of 10 · looks fine", "Kept 3 of 10"), and the
  reviewer's own words. Hover pauses it; a tap opens the clause in Clause notes.
  The tally reads "So far: 12 look fine · 2 worth a look · 1 push back".
- The council panel shows one card per clause in plain words: why it came to
  the council, who changed what and why, the result, and the judge's ruling.
- Reviewers' notes say "another reviewer" instead of "Analysis A".
- Clause headings in capitals show in sentence case.
- The report's High, Medium, Low and Not covered counts filter the clause list.
- Credits: the footer and the site's search data name only Nanduri VPS
  Anirudh; the FAQ keeps a small line that it started as a team project.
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
- The sample list on the home page stays two columns with even rows; a style
  added for Clause notes had put all samples in one row and pushed the upload
  card off screen.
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
