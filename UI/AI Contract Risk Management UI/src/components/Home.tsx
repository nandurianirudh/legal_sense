import { useEffect, useRef, useState } from 'react';
import type { DemoMeta, ModelInput, Provider } from '../lib/types';
import { loadDemoIndex } from '../lib/demo';
import { extractText } from '../lib/extract';
import { MAX_DOCUMENT_CHARS } from '../lib/api';
import { PROVIDER_NAME } from '../lib/format';
import { Disclaimer, HowItWorks } from './common';
import { DEFAULT_RULESET, FALLBACK_RULESETS, guessRuleset, loadRulesets, type RuleSetInfo } from '../lib/rulesets';

const ICONS: Record<string, string> = {
  laptop: '\u{1F4BB}', home: '\u{1F3E0}', nda: '\u{1F910}', briefcase: '\u{1F4BC}', letter: '\u{1F4DD}', cloud: '☁', file: '\u{1F4C4}',
};
const DEFAULT_MODELS: Record<Provider, string> = { openai: 'gpt-6-luna', anthropic: 'claude-haiku-5-5', gemini: 'gemini-3.8-flash' };
const BASE_URLS: Record<Provider, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
};
const PROVIDERS: Provider[] = ['openai', 'anthropic', 'gemini'];

type Doc = { text: string; filename: string };

export interface HomeProps {
  mode: 'demo' | 'byok';
  setMode: (m: 'demo' | 'byok') => void;
  onDemo: (id: string) => void;
  onLive: (doc: Doc, ruleset: string, models: ModelInput[]) => void;
}

export function Home({ mode, setMode, onDemo, onLive }: HomeProps) {
  return (
    <main className="wrap">
      <div className="hero">
        <div>
          <span className="pill" style={{ background: 'var(--acc2)', color: 'var(--acc)' }}>Contract risk reviewer, built by Anirudh</span>
          <h1 style={{ marginTop: 14 }}>Find the risky clauses<br />before you sign.</h1>
          <p style={{ fontSize: 16, color: 'var(--ink2)', marginTop: 14, maxWidth: 520 }}>
            Upload a lease, NDA, offer letter or service agreement. Up to three AI models score every clause, argue it out
            where they disagree, and give you a plain-English summary.
          </p>
          <div className="card" style={{ padding: 20, marginTop: 22 }}>
            <div className="seg" role="group" aria-label="How to try it">
              <button type="button" aria-pressed={mode === 'demo'} className={mode === 'demo' ? 'on' : ''} onClick={() => setMode('demo')}><span aria-hidden>&#9654; </span>Demo (no key)</button>
              <button type="button" aria-pressed={mode === 'byok'} className={mode === 'byok' ? 'on' : ''} onClick={() => setMode('byok')}><span aria-hidden>&#128273; </span>Use my own key</button>
            </div>
            {mode === 'demo' ? <DemoStart onDemo={onDemo} /> : <LiveStart onLive={onLive} />}
            <div className="priv" style={{ marginTop: 14 }}>
              <span aria-hidden>&#128274;</span>
              <div>
                Your document is processed in memory and never saved. Your API key is kept only in this browser tab, never in storage.
                {mode === 'byok' && ' When you start a check, the text and key go over HTTPS to the LegalSense server, which uses the key only to call the provider you pick during this one check. It is never stored or logged.'}
              </div>
            </div>
          </div>
          <div style={{ marginTop: 14 }}><Disclaimer /></div>
        </div>
        <div><HowItWorks /></div>
      </div>
    </main>
  );
}

function DemoStart({ onDemo }: { onDemo: (id: string) => void }) {
  const [samples, setSamples] = useState<DemoMeta[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    loadDemoIndex().then(s => { setSamples(s); setPicked(s[0]?.id ?? null); }).catch(() => setSamples([]));
  }, []);
  const sel = samples?.find(s => s.id === picked);
  if (samples && !samples.length) return <p className="err" style={{ marginTop: 16 }}>No samples are available right now.</p>;
  return (
    <>
      <div className="lbl" style={{ marginTop: 16 }}>Pick an example</div>
      <div className="chips" style={{ marginTop: 8 }}>
        {(samples || []).map(s => (
          <button key={s.id} className={`chip ${s.id === picked ? 'on' : ''}`} onClick={() => setPicked(s.id)}>
            <div className="ic" aria-hidden>{ICONS[s.icon] || ICONS.file}</div>
            <div><b>{s.title}</b><span>{s.subtitle}</span></div>
          </button>
        ))}
      </div>
      <p className="small mut" style={{ marginTop: 10 }}>
        Demo mode replays a real saved run, live progress included. No key needed, nothing is sent to an AI. The example documents are fictional samples written for this demo; the people, companies and addresses in them are made up.
              </p>
      <button className="btn pri" style={{ width: '100%', justifyContent: 'center', marginTop: 14 }} disabled={!sel} onClick={() => sel && onDemo(sel.id)}>
        Watch it review: {sel ? sel.title : 'sample'} &#8594;
      </button>
    </>
  );
}

function LiveStart({ onLive }: { onLive: (doc: Doc, ruleset: string, models: ModelInput[]) => void }) {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [reading, setReading] = useState(false);
  const [paste, setPaste] = useState(false);
  const [pasted, setPasted] = useState('');
  const [over, setOver] = useState(false);
  const [panel, setPanel] = useState<1 | 3>(1);
  const [single, setSingle] = useState<Provider>('openai');
  const [advanced, setAdvanced] = useState(false);
  const [keys, setKeys] = useState<Record<Provider, ModelInput>>(() =>
    Object.fromEntries(PROVIDERS.map(p => [p, { provider: p, api_key: '', model: '', base_url: '' }])) as any);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [rulesets, setRulesets] = useState<RuleSetInfo[]>(FALLBACK_RULESETS);
  const [ruleset, setRuleset] = useState(DEFAULT_RULESET);
  const [guessed, setGuessed] = useState(false);
  const picked = useRef(false);   // once the user picks a type, stop guessing
  useEffect(() => { loadRulesets().then(setRulesets); }, []);
  const guess = (text: string) => {
    if (picked.current) return;
    const g = guessRuleset(text, rulesets);
    if (g) { setRuleset(g); setGuessed(true); }
  };

  const read = async (file: File) => {
    setError(null); setReading(true); setDoc(null);
    try {
      const text = await extractText(file);
      if (text.length > MAX_DOCUMENT_CHARS) throw new Error(`This document has ${text.length.toLocaleString()} characters; the limit is ${MAX_DOCUMENT_CHARS.toLocaleString()} (about 25 pages). Try a shorter document or paste the clauses you care about.`);
      setDoc({ text, filename: file.name });
      guess(text);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const used = panel === 1 ? [single] : PROVIDERS;
  const set = (p: Provider, patch: Partial<ModelInput>) => setKeys(k => ({ ...k, [p]: { ...k[p], ...patch } }));

  const submit = () => {
    setError(null);
    const d = paste ? (pasted.trim() ? { text: pasted.trim(), filename: 'Pasted text' } : null) : doc;
    if (!d) return setError('Add a document first.');
    if (d.text.length > MAX_DOCUMENT_CHARS) return setError(`The text has ${d.text.length.toLocaleString()} characters; the limit is ${MAX_DOCUMENT_CHARS.toLocaleString()} (about 25 pages).`);
    const models = used.map(p => keys[p]).filter(m => m.api_key.trim());
    if (panel === 1 && !models.length) return setError(`Add your ${PROVIDER_NAME[single]} API key.`);
    if (panel === 3 && models.length < 2) return setError('The council needs keys for at least two providers.');
    for (const m of models) {
      if (m.base_url.trim() && !m.base_url.trim().startsWith('https://')) return setError('Base URLs must start with https://');
    }
    onLive(d, ruleset, models);
  };

  return (
    <>
      {!paste ? (
        <label
          className={`drop ${over ? 'over' : ''} ${doc ? 'has' : ''}`}
          style={{ marginTop: 16 }}
          onDragOver={e => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) read(f); }}
        >
          <input ref={fileRef} type="file" className="sr" accept=".pdf,.docx,.txt,.md" onChange={e => { const f = e.target.files?.[0]; if (f) read(f); }} />
          <div style={{ fontSize: 26 }} aria-hidden>{doc ? '✅' : '\u{1F4C4}'}</div>
          {reading ? <b>Reading the file in your browser...</b>
            : doc ? <><b>{doc.filename}</b><div className="small mut">{doc.text.length.toLocaleString()} characters read. Click to choose another file.</div></>
            : <><b>Drop a PDF or Word file, or click to choose</b><div className="small mut">Text is extracted in your browser. Up to 5 MB and about 25 pages.</div></>}
        </label>
      ) : (
        <>
          <textarea className="in" style={{ marginTop: 16 }} aria-label="Contract text" placeholder="Paste the contract text here" value={pasted} onChange={e => setPasted(e.target.value)} onBlur={() => pasted.trim() && guess(pasted)} />
          <div className={`small ${pasted.length > MAX_DOCUMENT_CHARS ? 'errtext' : 'mut'}`} style={{ marginTop: 4 }}>{pasted.length.toLocaleString()} of {MAX_DOCUMENT_CHARS.toLocaleString()} characters</div>
        </>
      )}
      <button className="link small" style={{ marginTop: 6 }} onClick={() => setPaste(p => !p)}>{paste ? 'Upload a file instead' : 'Or paste text'}</button>

      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="doctype">Document type{guessed && <span className="mut" style={{ fontWeight: 400 }}> (detected, change it if wrong)</span>}</label>
        <select id="doctype" className="in" value={ruleset} onChange={e => { picked.current = true; setGuessed(false); setRuleset(e.target.value); }}>
          {rulesets.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        {(() => {
          const r = rulesets.find(x => x.id === ruleset);
          return r?.reviewing_party ? <div className="small mut" style={{ marginTop: 4 }}>Scored from the side of {r.reviewing_party}, against terms that are fair to both sides{r.jurisdiction === 'India' ? ' under Indian law and practice' : ''}.</div> : null;
        })()}
      </div>

      <div className="field" style={{ marginTop: 12 }}>
        <span className="flabel" id="panel-label">Review panel</span>
        <div className="seg" role="group" aria-labelledby="panel-label">
          <button type="button" aria-pressed={panel === 1} className={panel === 1 ? 'on' : ''} onClick={() => setPanel(1)}>1 model (faster, cheaper)</button>
          <button type="button" aria-pressed={panel === 3} className={panel === 3 ? 'on' : ''} onClick={() => setPanel(3)}>3 models (council)</button>
        </div>
      </div>

      {panel === 1 && (
        <div className="field" style={{ marginTop: 10 }}>
          <label htmlFor="prov">Provider</label>
          <select id="prov" className="in" value={single} onChange={e => setSingle(e.target.value as Provider)}>
            {PROVIDERS.map(p => <option key={p} value={p}>{PROVIDER_NAME[p]}</option>)}
          </select>
        </div>
      )}
      {used.map(p => (
        <div key={p} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)', gap: 10, marginTop: 10 }}>
          <div className="field">
            <label htmlFor={`key-${p}`}>{PROVIDER_NAME[p]} API key{panel === 3 && <span className="mut" style={{ fontWeight: 400 }}> (optional if two others are set)</span>}</label>
            <input id={`key-${p}`} className="in" type="password" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true"
              placeholder={p === 'openai' ? 'sk-...' : p === 'anthropic' ? 'sk-ant-...' : 'AIza...'}
              value={keys[p].api_key} onChange={e => set(p, { api_key: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor={`model-${p}`}>Model</label>
            <input id={`model-${p}`} className="in" placeholder={DEFAULT_MODELS[p]} value={keys[p].model} onChange={e => set(p, { model: e.target.value })} />
          </div>
          {advanced && (
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor={`url-${p}`}>{PROVIDER_NAME[p]} base URL <span className="mut" style={{ fontWeight: 400 }}>(optional, https and the provider's own host only)</span></label>
              <input id={`url-${p}`} className="in" placeholder={BASE_URLS[p]} value={keys[p].base_url} onChange={e => set(p, { base_url: e.target.value })} />
            </div>
          )}
        </div>
      ))}
      <button className="link small" style={{ marginTop: 8 }} onClick={() => setAdvanced(a => !a)}>{advanced ? 'Hide advanced' : 'Advanced: base URL'}</button>

      {error && <div className="err" style={{ marginTop: 12 }}>{error}</div>}
      <button className="btn pri" style={{ width: '100%', justifyContent: 'center', marginTop: 14 }} onClick={submit} disabled={reading}>
        Analyze my contract &#8594;
      </button>
    </>
  );
}
