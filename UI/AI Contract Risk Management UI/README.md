# LegalSense UI

React 18 + Vite. Plain CSS in `src/styles.css`, no UI framework. Colours,
radii and fonts come from the brand tokens in
[`docs/brand/tokens/tokens.css`](../../docs/brand/tokens/tokens.css); see the
[brand guide](../../docs/brand/README.md) for the Council glow look.

```bash
npm install
npm run dev          # http://localhost:3000
npm run typecheck
npm run build        # static files in build/
```

Live mode calls the backend at `http://localhost:8000` in development and at
`/api` on the same domain in production builds (the Vercel setup in the root
README). Set `VITE_API_BASE_URL` at build time to point somewhere else. Demo
mode works without a backend.

## Screens

- **Home**: watch a sample (a replay of a real run, speed 1x, 2x or 4x, skip at
  any time) or check your own contract. Markdown is recommended because it gives
  the cleanest clause split.
- **Setup**: keys as connections (OpenAI, Anthropic and Google first, then Grok,
  OpenRouter, Groq, Mistral and custom addresses), Test connection to list
  models, reviewers per model up to three, a note when one model reviews twice,
  the judge, a clause check before any key is used, and a section picker for
  long contracts.
- **Live run**: the Read, Council, Judge, Report stages; a card per reviewer with
  a face, its provider and model, batch chips and a speech bubble; an agreement
  board of thumbs grouped by batch; the council's score changes; the judge. The
  run stays on screen when it ends, with "Open the full report".
- **Report**: gauge, fix these first, a pinned clause list with H, M and L
  letters, each clause's original and suggested wording side by side with Accept
  and Skip, and each reviewer's reaction.
- **Error screens**: too many requests, wrong model name, out of credit, refused
  key, slow batch, connection lost with Try again, leaving mid-run, long
  contracts and scanned PDFs (`src/components/ErrorScreens.tsx`).
- **Downloads**, all built in the browser: risk report (print to PDF), redlined
  contract as a Word file with real tracked changes, clean revised Word file, JSON.
- **Static pages**: `faq.html` and `how-the-council-works.html`, built as extra
  Vite entries so search engines can read them without JavaScript.

## Privacy

Files are read in the browser (`pdfjs-dist`, `mammoth`, and a small Markdown
converter); only the extracted text is sent, and only in live mode. API keys
are kept in React state for the current tab, never in storage, and go out only
with the request, to the LegalSense API, which uses them to call the chosen
provider. Stop aborts the request, and the backend then stops its model calls.
Leaving mid-run asks first.

## Layout

```
src/
  App.tsx                 views and run state
  components/             Home, Setup, LiveRun, ReportView, ErrorScreens, DownloadMenu, PrintReport, common
  pages/                  styles for the static FAQ and council pages
  lib/api.ts              SSE client for POST /analyze/stream, /split and /test-connection
  lib/providers.ts        the providers the setup screen offers
  lib/demo.ts             loads and replays recordings from public/demo/
  lib/live.ts             folds pipeline events into the live view (batches, notes, moods)
  lib/extract.ts          Markdown / PDF / DOCX / text extraction
  lib/markdown.ts         Markdown to plain numbered text
  lib/exports.ts          Word (tracked changes) and JSON downloads
  lib/offsets.ts          maps the backend's code point offsets to JS string offsets
public/demo/              recorded runs and their index
```
