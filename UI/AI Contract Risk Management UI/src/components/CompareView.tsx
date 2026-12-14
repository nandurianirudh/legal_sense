import { useMemo, useState } from 'react';
import type { ClauseResult, Decision, RunResult } from '../lib/types';
import { wordDiff } from '../lib/diff';
import { typeLabel, clauseTitle, firstSentences, reasons, resolutionText } from '../lib/format';
import { Badge, Redline } from './common';

type View = 'track' | 'side' | 'clean';

export function CompareView({ run, decisions, setDecision, onDownload, onBack }: {
  run: RunResult;
  decisions: Record<string, Decision>;
  setDecision: (id: string, d: Decision | null) => void;
  onDownload: () => Promise<void>;
  onBack: () => void;
}) {
  const clauses = run.report.clauses;
  const fixes = clauses.filter(c => c.suggested_correction);
  const [view, setView] = useState<View>('track');
  const [sel, setSel] = useState<string>(() => [...fixes].sort((a, b) => (b.risk_score ?? 0) - (a.risk_score ?? 0))[0]?.clause_id ?? clauses[0]?.clause_id);
  const [busy, setBusy] = useState(false);
  const selected = clauses.find(c => c.clause_id === sel);
  const accepted = fixes.filter(c => decisions[c.clause_id] === 'accepted').length;
  const skipped = fixes.filter(c => decisions[c.clause_id] === 'skipped').length;
  const diffs = useMemo(() => new Map(fixes.map(c => [c.clause_id, wordDiff(c.text, c.suggested_correction!)])), [run]);

  const pick = (id: string) => {
    setSel(id);
    document.getElementById(`cl-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const download = async () => { setBusy(true); try { await onDownload(); } finally { setBusy(false); } };

  return (
    <main className="wrap" style={{ maxWidth: 1400 }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <button className="link small" onClick={onBack}>&#8592; Back to report</button>
          <h2 style={{ fontSize: 22, overflowWrap: 'anywhere' }}>Suggested changes: {run.filename}</h2>
          <div className="small mut">{fixes.length} clauses with suggested wording &middot; accept or skip each one; your file is never changed</div>
        </div>
        <div className="sp" />
        <div className="seg" style={{ width: 'auto' }} role="group" aria-label="How to show the changes">
          {(['track', 'side', 'clean'] as View[]).map(v => (
            <button type="button" key={v} aria-pressed={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
              {v === 'track' ? 'Track changes' : v === 'side' ? 'Side by side' : 'Clean copy'}
            </button>
          ))}
        </div>
        <button className="btn sm pri" onClick={download} disabled={busy || !fixes.length}>{busy ? 'Building...' : '⇩ Download redline (Word)'}</button>
      </div>

      <div className="cmpgrid">
        <nav className="card toc" aria-label="Clauses">
          <div className="lbl" style={{ margin: '2px 0 8px' }}>Clauses</div>
          {clauses.map(c => (
            <button key={c.clause_id} className={`it ${c.clause_id === sel ? 'on' : ''}`} onClick={() => pick(c.clause_id)}>
              <span style={{ minWidth: 34, textAlign: 'center' }}><Badge c={c} /></span>
              <span className="nm">{clauseTitle(c)}</span>
              {c.suggested_correction && <span className={decisions[c.clause_id] ? `dec ${decisions[c.clause_id]}` : 'chg'}>{decisions[c.clause_id] === 'accepted' ? '✓' : decisions[c.clause_id] === 'skipped' ? 'skip' : 'edit'}</span>}
            </button>
          ))}
        </nav>

        <div className="paper">
          {clauses.map(c => {
            const parts = diffs.get(c.clause_id);
            const d = decisions[c.clause_id];
            const on = c.clause_id === sel;
            return (
              <div key={c.clause_id} id={`cl-${c.clause_id}`} className={`cl ${on ? 'on' : ''} ${d === 'skipped' ? 'skipped' : ''}`} onClick={() => setSel(c.clause_id)}>
                <h4>
                  {clauseTitle(c)} <Badge c={c} />
                  {d && <span className={`dec ${d}`}>{d}</span>}
                  {parts && on && <>
                    <span className="sp" />
                    <button className="btn sm" style={{ fontFamily: 'inherit' }} onClick={e => { e.stopPropagation(); setDecision(c.clause_id, d === 'accepted' ? null : 'accepted'); }}>{d === 'accepted' ? 'Undo accept' : '✓ Accept'}</button>
                    <button className="btn sm" style={{ fontFamily: 'inherit' }} onClick={e => { e.stopPropagation(); setDecision(c.clause_id, d === 'skipped' ? null : 'skipped'); }}>{d === 'skipped' ? 'Undo skip' : 'Skip'}</button>
                  </>}
                </h4>
                {!parts ? <div className="tx">{c.text}</div>
                  : view === 'clean' ? <div className="tx">{d === 'skipped' ? c.text : c.suggested_correction}</div>
                  : view === 'side' ? (
                    <div className="side2">
                      <div><div className="lbl" style={{ margin: '0 0 6px', color: 'var(--hi)' }}>Original</div><div className="tx"><Redline parts={parts} show="before" /></div></div>
                      <div><div className="lbl" style={{ margin: '0 0 6px', color: 'var(--lo)' }}>Suggested</div><div className="tx"><Redline parts={parts} show="after" /></div></div>
                    </div>
                  ) : <div className="tx"><Redline parts={parts} /></div>}
              </div>
            );
          })}
        </div>

        <aside className="notes">
          {selected && <Notes c={selected} modelCount={run.report.models.length} />}
          <div className="small mut" style={{ marginTop: 10, padding: '0 4px' }}>
            {accepted} accepted, {skipped} skipped of {fixes.length}. The download includes every change you did not skip.
          </div>
        </aside>
      </div>
    </main>
  );
}

function Notes({ c, modelCount }: { c: ClauseResult; modelCount: number }) {
  const [copied, setCopied] = useState(false);
  const res = resolutionText(c, modelCount);
  return (
    <div className="card" style={{ padding: 18 }}>
      <div className="score">
        <Badge c={c} />
        <div><b>{clauseTitle(c)}</b><div className="small mut">{[typeLabel(c), res].filter(Boolean).join(' · ')}</div></div>
      </div>
      {reasons(c).length > 0 && <><div className="lbl">Why it was flagged</div><ul className="reasons">{reasons(c).map((r, i) => <li key={i}>{r}</li>)}</ul></>}
      {c.business_risk_if_ignored && <><div className="lbl">If you ignore it</div><p style={{ fontSize: 13, marginTop: 4 }}>{firstSentences(c.business_risk_if_ignored, 2)}</p></>}
      {c.suggested_correction ? <>
        <div className="legend" style={{ marginTop: 14 }}><span><del className="d">removed</del></span><span><ins className="d">added</ins></span></div>
        <button className="btn sm" style={{ marginTop: 14, width: '100%', justifyContent: 'center' }}
          onClick={async () => { try { await navigator.clipboard.writeText(c.suggested_correction!); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ } }}>
          {copied ? 'Copied' : 'Copy suggested wording'}
        </button>
      </> : <p className="small mut" style={{ marginTop: 12 }}>No change suggested for this clause.</p>}
    </div>
  );
}
