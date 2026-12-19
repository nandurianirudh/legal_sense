import { useEffect, useRef, useState } from 'react';

export function DownloadMenu({ onPdf, onRedline, onClean, onJson, hasFixes }: {
  onPdf: () => void; onRedline: () => Promise<void>; onClean: () => Promise<void>; onJson: () => void; hasFixes: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const run = async (key: string, f: () => void | Promise<void>) => {
    setBusy(key);
    try { await f(); setOpen(false); } finally { setBusy(null); }
  };
  const items = [
    { key: 'pdf', icon: 'PDF', title: 'Risk report (PDF)', text: 'Summary and every clause with score, reasons and suggested wording. Opens the print dialog: choose Save as PDF.', f: onPdf, on: true },
    { key: 'redline', icon: 'DOC', title: 'Redlined contract (Word)', text: 'Your contract with the suggested changes as tracked changes, ready to send back.', f: onRedline, on: hasFixes },
    { key: 'clean', icon: 'DOC', title: 'Clean revised text (Word)', text: 'The contract with the changes applied, no markup. Skipped changes are left out.', f: onClean, on: hasFixes },
    { key: 'json', icon: '{ }', title: 'Raw data (JSON)', text: 'The full report, for developers.', f: onJson, on: true },
  ].filter(i => i.on);
  return (
    <span ref={ref} style={{ position: 'relative' }}>
      <button className="btn sm pri" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>Download &#9662;</button>
      {open && (
        <div className="menu" role="menu">
          {items.map(i => (
            <button role="menuitem" key={i.key} className="mi" onClick={() => run(i.key, i.f)} disabled={!!busy}>
              <div className="ic" aria-hidden>{busy === i.key ? <span className="spin" style={{ display: 'inline-block' }} /> : i.icon}</div>
              <div><b>{i.title}</b><p>{i.text}</p></div>
            </button>
          ))}
          <div className="priv" style={{ margin: '6px 4px 4px' }}><span aria-hidden>&#128274;</span><div>Files are built in your browser. Nothing is uploaded or kept.</div></div>
        </div>
      )}
    </span>
  );
}
