# LegalSense UI

React 18 + Vite. Plain CSS in `src/styles.css`, no UI framework.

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

- **Home**: demo samples or bring your own key (one model, or up to three for the
  council), privacy note, "not legal advice" note and how it works.
- **Live run**: activity feed, a status per model, the split, analyze, council,
  arbitrate steps, and clause cards that fill in as scores arrive. Fed by the
  backend's Server-Sent Events, or by a recorded run in demo mode.
- **Report**: summary, clause counts by risk, and each clause's original text
  beside its score, reasons, per-model scores and suggested wording.
- **Compare**: the whole contract as tracked changes, side by side or clean;
  accept or skip each change.
- **Downloads**, all built in the browser: risk report (print to PDF), redlined
  contract as a Word file with real tracked changes, clean revised Word file, JSON.

## Privacy

Files are read in the browser (`pdfjs-dist`, `mammoth`); only the extracted
text is sent, and only in live mode. API keys are kept in React state for the
current tab, never in storage, and go out only with the analyze request, to
the LegalSense API, which uses them to call the chosen provider. Cancel
aborts the request, and the backend then stops its model calls.

## Layout

```
src/
  App.tsx                 views and run state
  components/             Home, LiveRun, ReportView (+ DownloadMenu), CompareView, PrintReport
  lib/api.ts              SSE client for POST /analyze/stream
  lib/demo.ts             loads and replays recordings from public/demo/
  lib/live.ts             folds pipeline events into the live view
  lib/extract.ts          PDF / DOCX / text extraction
  lib/exports.ts          Word (tracked changes) and JSON downloads
  lib/offsets.ts          maps the backend's code point offsets to JS string offsets
public/demo/              recorded runs and their index
```
