import { useEffect, useRef, useState } from 'react';
import type { DemoMeta } from '../lib/types';
import { loadDemoIndex, REPLAY_SPEEDS } from '../lib/demo';
import { ExtractError, extractText } from '../lib/extract';
import { Disclaimer, Face, Speeds } from './common';
import { ScannedPdf } from './ErrorScreens';

const ICONS: Record<string, string> = {
  laptop: '\u{1F4BB}', home: '\u{1F3E0}', nda: '\u{1F910}', handshake: '\u{1F91D}', briefcase: '\u{1F4BC}', chart: '\u{1F4CA}',
  letter: '\u{1F4DD}', cloud: '☁', file: '\u{1F4C4}',
};

export type Doc = { text: string; filename: string };

export interface HomeProps {
  speed: number;
  setSpeed: (s: number) => void;
  onDemo: (id: string) => void;
  onDoc: (doc: Doc) => void;
}

export function Home({ speed, setSpeed, onDemo, onDoc }: HomeProps) {
  return (
    <main className="wrap home">
      <section className="hero">
        <div className="hero-faces" aria-hidden>
          <Face who={0} mood="thinking" size={64} />
          <Face who={1} mood="worried" size={64} />
          <Face who={2} mood="happy" size={64} />
          <Face who="judge" mood="thinking" size={56} />
        </div>
        <h1>Contract review by an <span className="grad">AI council</span>.</h1>
        <p className="lead">
          Upload a rental agreement, NDA, offer letter or service agreement. One to three AI reviewers score every clause,
          talk it out where they disagree, and a judge settles the rest. You get the clauses to fix first and safer wording, side by side.
        </p>
      </section>
      <div className="starts">
        <OwnCard onDoc={onDoc} />
        <SampleCard speed={speed} setSpeed={setSpeed} onDemo={onDemo} />
      </div>
      <div className="priv">
        <b>Private by design.</b> Your file is read in this browser. Your key stays in this tab and passes through
        the LegalSense server only for the review you start. Nothing is stored or logged.
      </div>
      <Disclaimer />
    </main>
  );
}

function SampleCard({ speed, setSpeed, onDemo }: { speed: number; setSpeed: (s: number) => void; onDemo: (id: string) => void }) {
  const [samples, setSamples] = useState<DemoMeta[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    loadDemoIndex().then(s => { setSamples(s); setPicked(s[0]?.id ?? null); }).catch(() => setSamples([]));
  }, []);
  const sel = samples?.find(s => s.id === picked);
  return (
    <section className="card glass start samples">
      <div className="kicker">No key needed</div>
      <h2>Watch a sample</h2>
      <p className="mut">A replay of a real run with three reviewers, council and judge included. The documents are fictional, written for these samples.</p>
      {samples && !samples.length ? <p className="err">No samples are available right now.</p> : (
        <div className="chips">
          {(samples || []).map(s => (
            <button key={s.id} className={`chip ${s.id === picked ? 'on' : ''}`} aria-pressed={s.id === picked} onClick={() => setPicked(s.id)}>
              <span className="ic" aria-hidden>{ICONS[s.icon] || ICONS.file}</span>
              <span><b>{s.title}</b><span>{s.subtitle}</span></span>
            </button>
          ))}
        </div>
      )}
      <div className="watchrow">
        <span className="small mut">Replay speed</span>
        <Speeds speeds={REPLAY_SPEEDS} value={speed} onChange={setSpeed} />
        <button className="btn pri" disabled={!sel} onClick={() => sel && onDemo(sel.id)}>
          Watch the council review it
        </button>
      </div>
      <div className="small mut center">You can change the speed or skip to the results at any time.</div>
    </section>
  );
}

function OwnCard({ onDoc }: { onDoc: (doc: Doc) => void }) {
  const [reading, setReading] = useState(false);
  const [paste, setPaste] = useState(false);
  const [pasted, setPasted] = useState('');
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanned, setScanned] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const read = async (file: File) => {
    setError(null); setScanned(null); setReading(true);
    try {
      const text = await extractText(file);
      onDoc({ text, filename: file.name });
    } catch (e) {
      if (e instanceof ExtractError && e.kind === 'scanned') setScanned(file.name);
      else setError((e as Error).message);
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <section className="card glass start own">
      <div className="ownleft">
        <div className="kicker">Your own key</div>
        <h2>Check your own contract</h2>
        <p className="mut">Bring a key from OpenAI, Anthropic or Google, or any OpenAI-compatible service. One key can run a full council.</p>
      </div>
      <div className="ownfoot">
        <div className="tip"><b>Tip:</b> Markdown (.md) gives the fewest errors, because its headings mark where each clause starts.</div>
        {!scanned && <button className="link small" onClick={() => setPaste(p => !p)}>{paste ? 'Upload a file instead' : 'Or paste the text'}</button>}
      </div>
      <div className="ownright">
      {scanned ? <ScannedPdf filename={scanned} onPaste={() => { setScanned(null); setPaste(true); }} onOther={() => setScanned(null)} />
        : !paste ? (
          <label
            className={`drop ${over ? 'over' : ''}`}
            onDragOver={e => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) read(f); }}
          >
            <input ref={fileRef} type="file" className="sr" accept=".md,.markdown,.pdf,.docx,.txt" onChange={e => { const f = e.target.files?.[0]; if (f) read(f); }} />
            {reading ? <b>Reading the file in your browser...</b> : <>
              <b>Drop a file, or click to choose</b>
              <span className="small mut">Markdown, PDF, Word or text. Up to 5 MB.</span>
            </>}
          </label>
        ) : (
          <>
            <textarea className="in" aria-label="Contract text" placeholder="Paste the contract text here" value={pasted} onChange={e => setPasted(e.target.value)} />
            <button className="btn pri wide" disabled={!pasted.trim()} onClick={() => onDoc({ text: pasted.trim(), filename: 'Pasted text' })}>Next: set up reviewers</button>
          </>
        )}
        {error && <div className="err">{error}</div>}
      </div>
    </section>
  );
}
