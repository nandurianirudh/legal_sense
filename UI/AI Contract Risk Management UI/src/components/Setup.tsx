import { useEffect, useMemo, useRef, useState } from 'react';
import type { Connection, LiveRequest, Provider } from '../lib/types';
import { MAX_DOCUMENT_CHARS, splitPreview, testConnection, type SplitPreview } from '../lib/api';
import { MAX_REVIEWERS, PROVIDERS, providerInfo } from '../lib/providers';
import { DEFAULT_RULESET, FALLBACK_RULESETS, guessRuleset, loadRulesets, type RuleSetInfo } from '../lib/rulesets';
import { Face } from './common';
import { ProblemCard } from './ErrorScreens';
import type { Doc } from './Home';

const MAX_CLAUSES = 60;
let nextId = 1;

function newConnection(provider: Provider): Connection {
  const info = providerInfo(provider);
  return {
    id: `k${nextId++}`, provider, api_key: '', base_url: provider === 'custom' ? '' : '', found: null,
    status: 'untested', statusText: '', models: [{ model: info.defaultModel, count: 1 }],
  };
}

/** The keys and models of the run just left, so "Change model" keeps them. In memory only. */
function fromRequest(req: LiveRequest): Connection[] {
  return req.connections.map(c => {
    const counts = new Map<string, number>();
    for (const r of req.reviewers) if (r.connection === c.id) counts.set(r.model, (counts.get(r.model) || 0) + 1);
    return { ...newConnection(c.provider), api_key: c.api_key, base_url: c.base_url ?? '', models: [...counts].map(([model, count]) => ({ model, count })) };
  });
}

export interface SetupProps {
  doc: Doc;
  /** The settings of the run just left, when coming back to change a model. */
  initial?: { ruleset: string; req: LiveRequest } | null;
  onBack: () => void;
  onStart: (doc: Doc, ruleset: string, req: LiveRequest) => void;
}

export function Setup({ doc, initial, onBack, onStart }: SetupProps) {
  const [split, setSplit] = useState<SplitPreview | null | 'loading'>('loading');
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [rulesets, setRulesets] = useState<RuleSetInfo[]>(FALLBACK_RULESETS);
  const [ruleset, setRuleset] = useState(initial?.ruleset ?? DEFAULT_RULESET);
  const [guessed, setGuessed] = useState(false);
  const [conns, setConns] = useState<Connection[]>(() => (initial ? fromRequest(initial.req) : [newConnection('openai')]));
  const [judge, setJudge] = useState<number | null>(initial?.req.judge ?? null);
  const [error, setError] = useState<string | null>(null);
  const userPickedType = useRef(!!initial);

  useEffect(() => {
    splitPreview(doc.text).then(setSplit);
    loadRulesets().then(list => {
      setRulesets(list);
      const g = guessRuleset(doc.text, list);
      if (g && !userPickedType.current) { setRuleset(g); setGuessed(true); }
    });
  }, [doc]);

  const sp = split === 'loading' ? null : split;
  const tooLong = doc.text.length > MAX_DOCUMENT_CHARS || (!!sp && sp.clauses.length > MAX_CLAUSES);
  // The text that will be sent: the whole document, or the sections picked from a long one.
  const text = useMemo(() => {
    if (!tooLong || !sp || !picked) return doc.text;
    return sp.clauses.filter(c => picked.has(c.id)).map(c => doc.text.slice(c.start, c.end).trim()).join('\n\n');
  }, [tooLong, sp, picked, doc.text]);

  const reviewers = conns.flatMap(c => c.models.flatMap(m => Array.from({ length: m.count }, () => ({ conn: c, model: m.model }))));
  const total = reviewers.length;
  const left = MAX_REVIEWERS - total;
  const same = conns.flatMap(c => c.models.filter(m => m.count > 1).map(m => ({ conn: c, model: m.model || providerInfo(c.provider).defaultModel || 'the same model', count: m.count })));

  useEffect(() => {
    if (total < 2) setJudge(null);
    else if (judge == null || judge >= total) setJudge(Math.max(0, reviewers.findIndex(r => r.conn.provider === 'gemini')));
  }, [total]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (id: string, patch: Partial<Connection>) => setConns(cs => cs.map(c => (c.id === id ? { ...c, ...patch } : c)));
  const addConn = (p: Provider) => { if (left > 0) setConns(cs => [...cs, newConnection(p)]); };

  const test = async (c: Connection) => {
    if (!c.api_key.trim()) return update(c.id, { status: 'failed', statusText: 'Add the key first.' });
    update(c.id, { status: 'testing', statusText: 'Checking the key...' });
    const r = await testConnection(c.provider, c.api_key, c.base_url);
    if (r.ok) {
      const found = r.models || [];
      update(c.id, {
        status: 'ok', found,
        statusText: found.length ? `Connected · ${found.length} model${found.length === 1 ? '' : 's'} found` : (r.note || 'Connected'),
      });
    } else {
      update(c.id, { status: 'failed', statusText: r.message || 'The check failed.' });
    }
  };

  const missingKey = conns.some(c => c.models.some(m => m.count > 0) && !c.api_key.trim());

  const start = () => {
    setError(null);
    if (!text.trim()) return setError(tooLong ? 'Pick at least one clause to review.' : 'The document is empty.');
    if (text.length > MAX_DOCUMENT_CHARS) return setError(`The selected text has ${text.length.toLocaleString()} characters; the limit is ${MAX_DOCUMENT_CHARS.toLocaleString()}. Untick a few clauses.`);
    if (!total) return setError('Add at least one reviewer.');
    for (const c of conns) {
      const name = providerInfo(c.provider).name;
      if (!c.api_key.trim()) return setError(`Add your ${name} key, or remove that connection.`);
      if (c.provider === 'custom' && !c.base_url.trim().startsWith('https://')) return setError('A custom service needs an https:// address.');
      for (const m of c.models) if (m.count && !m.model.trim() && !providerInfo(c.provider).defaultModel) return setError(`Pick a model for your ${name} key. Test connection lists the ones it can use.`);
    }
    const used = conns.filter(c => c.models.some(m => m.count > 0));
    onStart({ text, filename: doc.filename }, ruleset, {
      connections: used.map(c => ({ id: c.id, provider: c.provider, api_key: c.api_key, base_url: c.base_url.trim() || null })),
      reviewers: reviewers.map(r => ({ connection: r.conn.id, model: r.model.trim() })),
      judge: total > 1 ? judge : null,
    });
  };

  return (
    <main className="wrap setup">
      <button className="link small" onClick={onBack}>&#8592; Choose another document</button>
      <div className="card glass filechip">
        <span className="ext">{doc.filename.includes('.') ? doc.filename.split('.').pop()!.slice(0, 4) : 'txt'}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <b className="ellip">{doc.filename}</b>
          <div className="small mut">
            {split === 'loading' ? 'Checking the clauses...'
              : !sp ? `${doc.text.length.toLocaleString()} characters`
              : sp.passed ? `${sp.clauses.length} numbered clauses found without using your key`
              : 'The numbering is unclear. The first reviewer will find the clauses before the review starts.'}
          </div>
        </div>
      </div>

      {sp && !sp.passed && !tooLong && (
        <ProblemCard tone="info" who={2} title="The clause numbers are hard to follow">
          A reviewer will read the whole document once to find where each clause starts. That is one extra call on your key and
          about 10 more seconds. For the cleanest result, save the contract as Markdown with a heading for each clause.
        </ProblemCard>
      )}
      {tooLong && sp && <LongPicker doc={doc} sp={sp} picked={picked} setPicked={setPicked} />}
      {tooLong && !sp && split !== 'loading' && (
        <ProblemCard tone="stop" title="This contract is longer than one review allows">
          It has {doc.text.length.toLocaleString()} characters; one review takes up to {MAX_DOCUMENT_CHARS.toLocaleString()} (about 25 pages).
          Paste the part you care about most and start again.
        </ProblemCard>
      )}

      <section className="card glass panel">
        <div className="panel-head">
          <div>
            <h1>Set up your reviewers</h1>
            <p className="mut">Add one or more keys, pick models, and choose how many reviewers each model gets. Up to {MAX_REVIEWERS} reviewers in all.</p>
          </div>
          <div className="count"><b>{total}</b> <span className="mut">of {MAX_REVIEWERS} reviewers</span>
            <div className="small mut">{conns.length} key{conns.length === 1 ? '' : 's'}</div></div>
        </div>

        <div className="field">
          <label htmlFor="doctype">Document type{guessed && <span className="mut"> (detected, change it if wrong)</span>}</label>
          <select id="doctype" className="in" value={ruleset} onChange={e => { userPickedType.current = true; setGuessed(false); setRuleset(e.target.value); }}>
            {rulesets.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>

        <div className="conns">
          {conns.map(c => (
            <ConnectionCard key={c.id} c={c} left={left} canRemove={conns.length > 1}
              onChange={patch => update(c.id, patch)} onTest={() => test(c)} onRemove={() => setConns(cs => cs.filter(x => x.id !== c.id))} />
          ))}
          {same.map(s => <SameModelNote key={s.conn.id + s.model} model={s.model} count={s.count} />)}
        </div>

        {left > 0 && (
          <div className="addkey">
            <b>+ Add a key</b>
            <div className="small mut">OpenAI, Anthropic and Google work best. Any service with an OpenAI-compatible address works too.</div>
            <div className="presets">
              {PROVIDERS.map(p => <button key={p.id} className={`preset ${p.preferred ? 'pref' : ''}`} onClick={() => addConn(p.id)}>{p.name}</button>)}
            </div>
          </div>
        )}

        {total === 1 && <p className="small mut onenote">With one reviewer there is no council or judge: that reviewer's scores are final. Add a second reviewer, even on the same key, to have them check each other.</p>}
        {total > 1 && (
          <>
            <h2>Who is the judge?</h2>
            <p className="small mut">The judge only steps in when the council still disagrees. It reads every view without names. It is also one of the reviewers, so it is not fully independent.</p>
            <div className="judges" role="radiogroup" aria-label="Judge">
              {reviewers.map((r, i) => (
                <button key={i} role="radio" aria-checked={judge === i} className={`judge ${judge === i ? 'on' : ''}`} onClick={() => setJudge(i)}>
                  <span className="radio" aria-hidden />
                  <Face who={i} mood="happy" size={30} />
                  <span><b>Reviewer {i + 1}</b><span className="mono small ellip">{r.model || providerInfo(r.conn.provider).defaultModel || 'model not picked'}</span></span>
                </button>
              ))}
            </div>
          </>
        )}

        {error && <div className="err">{error}</div>}
        <div className="startrow">
          <button className="btn pri" onClick={start} disabled={split === 'loading' || missingKey}>Start review</button>
          <span className="small mut">{missingKey && <><b className="needkey">Add your key to start.</b> </>}Keys stay in this tab and pass through the LegalSense server for this review only. Never stored. A key with a spending limit is a good idea. By starting a review you agree to the <a href="/terms" target="_blank" rel="noopener">terms and privacy</a>.</span>
        </div>
      </section>
    </main>
  );
}

function ConnectionCard({ c, left, canRemove, onChange, onTest, onRemove }: {
  c: Connection; left: number; canRemove: boolean;
  onChange: (p: Partial<Connection>) => void; onTest: () => void; onRemove: () => void;
}) {
  const info = providerInfo(c.provider);
  const [show, setShow] = useState(false);
  const listId = `models-${c.id}`;
  const setModel = (i: number, patch: Partial<{ model: string; count: number }>) =>
    onChange({ models: c.models.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  return (
    <div className="conn">
      <div className="conn-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <b className="cname">{info.name}</b>
          <div className="small mut">{info.preferred ? 'Works best' : 'OpenAI-compatible'}{c.provider === 'custom' ? ' · your own address' : ''}</div>
        </div>
        {c.status !== 'untested' && <span className={`status ${c.status}`} role="status">{c.status === 'ok' ? '✓ ' : ''}{c.statusText}</span>}
        {canRemove && <button className="iconbtn" aria-label={`Remove the ${info.name} key`} onClick={onRemove}>×</button>}
      </div>
      <div className="keyrow">
        <div className="keyfield">
          <label className="sr" htmlFor={`key-${c.id}`}>{info.name} API key</label>
          <input id={`key-${c.id}`} className="mono" type={show ? 'text' : 'password'} autoComplete="off" spellCheck={false}
            data-1p-ignore data-lpignore="true" data-form-type="other" placeholder={info.keyHint}
            value={c.api_key} onChange={e => onChange({ api_key: e.target.value, status: 'untested', statusText: '' })} />
          <button type="button" onClick={() => setShow(s => !s)} aria-pressed={show}>{show ? 'Hide' : 'Show'}</button>
          <button type="button" onClick={() => onChange({ api_key: '', status: 'untested', statusText: '', found: null })}>Clear</button>
        </div>
        <button className="btn sm" onClick={onTest} disabled={c.status === 'testing'}>{c.status === 'testing' ? 'Checking...' : 'Test connection'}</button>
      </div>
      {c.provider === 'custom' && (
        <div className="field">
          <label htmlFor={`url-${c.id}`}>Address <span className="mut">(https, a public host name)</span></label>
          <input id={`url-${c.id}`} className="in mono" placeholder="https://api.example.com/v1" value={c.base_url}
            onChange={e => onChange({ base_url: e.target.value, status: 'untested', statusText: '' })} />
        </div>
      )}
      <datalist id={listId}>{(c.found || []).map(m => <option key={m} value={m} />)}</datalist>
      <div className="models">
        {c.models.map((m, i) => (
          <div className="modelrow" key={i}>
            <label className="sr" htmlFor={`m-${c.id}-${i}`}>Model</label>
            <input id={`m-${c.id}-${i}`} className="in mono" list={listId} placeholder={info.defaultModel || 'Pick or type a model name'}
              value={m.model} onChange={e => setModel(i, { model: e.target.value })} />
            <span className="small mut">Reviewers</span>
            <span className="stepper">
              <button aria-label="One fewer reviewer" onClick={() => (m.count > 1 || c.models.length > 1) && (m.count === 1 ? onChange({ models: c.models.filter((_, j) => j !== i) }) : setModel(i, { count: m.count - 1 }))}>−</button>
              <b aria-live="polite">{m.count}</b>
              <button aria-label="One more reviewer" disabled={left <= 0} onClick={() => setModel(i, { count: m.count + 1 })}>+</button>
            </span>
          </div>
        ))}
      </div>
      {left > 0 && <button className="link small" onClick={() => onChange({ models: [...c.models, { model: '', count: 1 }] })}>+ Add another model on this key</button>}
    </div>
  );
}

function SameModelNote({ model, count }: { model: string; count: number }) {
  return (
    <div className="samenote" role="note">
      <b>{count} reviewers on {model}: worth knowing</b>
      <ul>
        <li><b>Less variety:</b> copies of one model tend to agree with each other, so the council catches fewer mistakes than with different models.</li>
        <li><b>Shared speed limit:</b> they use one key, so batches may wait their turn and the review can take longer.</li>
        <li><b>Same cost per reviewer:</b> each reviewer is billed as a full read of the contract.</li>
      </ul>
      <div className="small mut">For the strongest check, give each reviewer a different model, even on the same key.</div>
    </div>
  );
}

function LongPicker({ doc, sp, picked, setPicked }: {
  doc: Doc; sp: SplitPreview; picked: Set<string> | null; setPicked: (s: Set<string>) => void;
}) {
  // Start with as many clauses from the top as fit.
  useEffect(() => {
    if (picked) return;
    const s = new Set<string>();
    let chars = 0;
    for (const c of sp.clauses) {
      const len = c.end - c.start;
      if (s.size >= MAX_CLAUSES || chars + len > MAX_DOCUMENT_CHARS) break;
      s.add(c.id); chars += len + 2;
    }
    setPicked(s);
  }, [sp]); // eslint-disable-line react-hooks/exhaustive-deps
  const sel = picked || new Set<string>();
  const chars = sp.clauses.filter(c => sel.has(c.id)).reduce((a, c) => a + (c.end - c.start) + 2, 0);
  const over = chars > MAX_DOCUMENT_CHARS || sel.size > MAX_CLAUSES;
  const toggle = (id: string) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setPicked(n); };
  return (
    <section className="card glass picker">
      <h2>This contract is long. Pick the clauses to review</h2>
      <p className="small mut">It has {doc.text.length.toLocaleString()} characters in {sp.clauses.length} clauses. One review takes up to {MAX_DOCUMENT_CHARS.toLocaleString()} characters and {MAX_CLAUSES} clauses, so it finishes within four minutes.</p>
      <div className={`meter ${over ? 'over' : ''}`}><i style={{ width: `${Math.min(100, (chars / MAX_DOCUMENT_CHARS) * 100)}%` }} /></div>
      <div className="small"><b>{sel.size}</b> clauses, {chars.toLocaleString()} of {MAX_DOCUMENT_CHARS.toLocaleString()} characters{over && <span className="errtext"> · too much, untick a few</span>}</div>
      <div className="picklist">
        {sp.clauses.map(c => (
          <label key={c.id} className={sel.has(c.id) ? 'on' : ''}>
            <input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} />
            <span className="ellip">{[c.number, c.heading].filter(Boolean).join(' ') || `Clause ${c.id}`}</span>
            <span className="small mut">{(c.end - c.start).toLocaleString()}</span>
          </label>
        ))}
      </div>
    </section>
  );
}
