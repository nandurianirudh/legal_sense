import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClauseResult, Decision, RiskLevel, RunResult } from '../lib/types';
import { byRisk, clauseShort, clauseTitle, firstSentences, LEVEL_NAME, overallBecause, overallLabel, plainSummary, reasons, resolutionText, scoreText, secondsText, shownCounts, shownLevel, typeLabel } from '../lib/format';
import { wordDiff } from '../lib/diff';
import { rulesetName } from '../lib/rulesets';
import { Disclaimer, Face, ModelLabel, Reaction, Redline } from './common';

type Filter = 'all' | 'high' | 'medium' | 'low';
const LEGEND: Record<'high' | 'medium' | 'low', (n: number) => string> = {
  high: () => 'high risk', medium: () => 'medium risk', low: n => (n === 1 ? 'looks fine' : 'look fine'),
};

export function ReportView({ run, decisions, setDecision, onRedline, actions }: {
  actions?: React.ReactNode;
  run: RunResult;
  decisions: Record<string, Decision>;
  setDecision: (id: string, d: Decision | null) => void;
  onRedline: () => Promise<void>;
}) {
  const { report } = run;
  const s = report.summary;
  const { lead, watch } = plainSummary(report);
  const [filter, setFilter] = useState<Filter>('all');
  const ordered = useMemo(() => [...report.clauses].sort(byRisk), [report]);
  const counts = shownCounts(s);
  const list = filter === 'all' ? ordered : ordered.filter(c => shownLevel(c.risk_level) === filter);
  const [sel, setSel] = useState<string>(() => (watch[0] ?? ordered[0])?.clause_id);
  const selected = report.clauses.find(c => c.clause_id === sel) ?? ordered[0];
  const fixes = report.clauses.filter(c => c.suggested_correction);
  const accepted = fixes.filter(c => decisions[c.clause_id] === 'accepted').length;
  const skipped = fixes.filter(c => decisions[c.clause_id] === 'skipped').length;
  const [busy, setBusy] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);
  const council = report.clauses.filter(c => c.resolution === 'council').length;
  const judged = report.clauses.filter(c => c.resolution === 'arbitration').length;

  const pick = (id: string, scroll = false) => {
    setSel(id);
    if (scroll || window.matchMedia('(max-width: 860px)').matches) detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const idx = list.findIndex(c => c.clause_id === selected?.clause_id);
  const step = (d: number) => { const n = list[idx + d]; if (n) pick(n.clause_id); };

  const meta = [
    `${s.clauses} clauses`,
    report.ruleset_id ? `${rulesetName(report.ruleset_id)} checklist` : null,
    report.models.length ? `${report.models.length} reviewer${report.models.length > 1 ? 's' : ''}` : null,
    council ? `${council} settled by the council` : null,
    judged ? `${judged} settled by the judge` : null,
    report.duration_secs != null ? secondsText(report.duration_secs) : null,
  ].filter(Boolean).join(' · ');

  return (
    <main className="wrap report">
      <div className="runhead">
        <div style={{ minWidth: 0 }}>
          <div className="small mut">{run.demo ? 'Sample report' : 'Report'}</div>
          <h1 className="ellip">{run.filename}</h1>
          <div className="small mut">{meta}</div>
        </div>
        <div className="sp" />
        {actions}
      </div>

      <section className="card glass summary">
        <Gauge score={s.average_score} level={s.overall_level} label={overallLabel(s)} because={overallBecause(s)} />
        <div className="sumtext">
          <div className="kicker">In plain words</div>
          <p>{lead.replace(/ Start with these:$/, '')}</p>
          <div className="levels" role="toolbar" aria-label="Show clauses by risk">
            {(['high', 'medium', 'low'] as const).map(k => (
              <button key={k} className={`lv ${k} ${filter === k ? 'on' : ''}`} aria-pressed={filter === k} disabled={!counts[k]}
                title={`Show only the clauses that ${k === 'low' ? 'look fine' : `are ${k} risk`}`}
                onClick={() => {
                  const next = filter === k ? 'all' : k;
                  setFilter(next);
                  const first = next === 'all' ? ordered[0] : ordered.find(c => shownLevel(c.risk_level) === next);
                  if (first) setSel(first.clause_id);
                  document.querySelector('.clausegrid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}>
                <b>{counts[k]}</b> {LEGEND[k](counts[k])}
              </button>
            ))}
          </div>
          {report.judge && <div className="small mut">Judge: <ModelLabel label={report.judge} /></div>}
        </div>
        {watch.length > 0 && (
          <div className="sumfix" aria-label="Fix these first">
            <div className="kicker">Fix these first</div>
            {watch.map((c, i) => (
              <button key={c.clause_id} className={`fixrow ${c.risk_level}`} onClick={() => { setFilter('all'); pick(c.clause_id, true); }}>
                <span className="rank">{i + 1}</span>
                <span style={{ minWidth: 0 }}>
                  <b>{clauseTitle(c)}</b>
                  <span className="small">{c.key_risks[0] || firstSentences(c.business_risk_if_ignored) || firstSentences(c.rationale)}</span>
                </span>
                <span className={`riskpill ${c.risk_level}`}>{scoreText(c)}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {report.warnings.length > 0 && <div className="note">{report.warnings.map((w, i) => <div key={i}>{w}</div>)}</div>}

      <div className="clausegrid">
        <nav className="card glass pinned" aria-label="Clauses">
          <div className="filters" role="toolbar" aria-label="Filter by risk">
            {(['all', 'high', 'medium', 'low'] as Filter[]).map(f => (
              <button key={f} className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}
                title={f === 'all' ? 'All clauses' : f === 'low' ? 'Looks fine' : `${f === 'high' ? 'High' : 'Medium'} risk`}>
                {f === 'all' ? `All ${s.clauses}` : `${f === 'low' ? 'Looks fine' : f === 'high' ? 'High' : 'Medium'} ${counts[f]}`}
              </button>
            ))}
          </div>
          <div className="plist">
            {list.map(c => (
              <button key={c.clause_id} className={`pit ${c.clause_id === selected?.clause_id ? 'on' : ''}`} onClick={() => pick(c.clause_id)} aria-current={c.clause_id === selected?.clause_id}>
                <span className={`lt ${shownLevel(c.risk_level)}`} title={LEVEL_NAME[c.risk_level]}><span className="sr">{LEVEL_NAME[c.risk_level]}, </span>{scoreText(c)}</span>
                <span className="ellip">{clauseShort(c)}</span>
                {decisions[c.clause_id] === 'accepted' && <span className="acc" aria-label="accepted">✓</span>}
                {decisions[c.clause_id] === 'skipped' && <span className="skp">skip</span>}
              </button>
            ))}
            {!list.length && <p className="small mut" style={{ padding: 10 }}>No clauses at this level.</p>}
          </div>
          <div className="small mut pfoot">{accepted} of {fixes.length} suggested changes accepted{skipped ? `, ${skipped} skipped` : ''}</div>
        </nav>

        <div ref={detailRef} className="detailwrap">
          <label className="clausesel">
            <span className="sr">Clause</span>
            <select className="in" value={selected?.clause_id} onChange={e => pick(e.target.value)}>
              {list.map(c => <option key={c.clause_id} value={c.clause_id}>{clauseTitle(c)} · {LEVEL_NAME[c.risk_level]}</option>)}
            </select>
          </label>
          {selected && <ClauseDetail c={selected} models={report.models} judge={report.judge ?? null}
            decision={decisions[selected.clause_id]} setDecision={d => setDecision(selected.clause_id, d)}
            onPrev={idx > 0 ? () => step(-1) : undefined} onNext={idx < list.length - 1 ? () => step(1) : undefined} />}
        </div>
      </div>

      <section className="card glass redlinebar">
        <div style={{ flex: 1 }}>
          <b>{fixes.length - skipped} suggested change{fixes.length - skipped === 1 ? '' : 's'} in the redline: {accepted} accepted, {skipped} skipped</b>
          <div className="small mut">The redline is a Word file with tracked changes, built in your browser. It has every suggested change except the ones you skip.</div>
        </div>
        <button className="btn pri" disabled={busy || !fixes.length} onClick={async () => { setBusy(true); try { await onRedline(); } finally { setBusy(false); } }}>
          {busy ? 'Building...' : 'Download redline'}
        </button>
      </section>
      <Disclaimer />
    </main>
  );
}

function ClauseDetail({ c, models, judge, decision, setDecision, onPrev, onNext }: {
  c: ClauseResult; models: string[]; judge: string | null; decision?: Decision;
  setDecision: (d: Decision | null) => void; onPrev?: () => void; onNext?: () => void;
}) {
  const parts = useMemo(() => (c.suggested_correction ? wordDiff(c.text, c.suggested_correction) : null), [c]);
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [c.clause_id]);
  const res = resolutionText(c, models.length);
  return (
    <article className="card glass detail">
      <div className="dhead">
        <span className={`ring ${shownLevel(c.risk_level)}`}>{scoreText(c)}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>{clauseTitle(c)}</h2>
          <div className="small mut">{[LEVEL_NAME[c.risk_level], typeLabel(c), res, c.confidence != null ? `confidence ${Math.round(c.confidence * 100)}%` : null].filter(Boolean).join(' · ')}</div>
        </div>
        <span className="navbtns">
          <button className="iconbtn" onClick={onPrev} disabled={!onPrev} aria-label="Previous clause">‹</button>
          <button className="iconbtn" onClick={onNext} disabled={!onNext} aria-label="Next clause">›</button>
        </span>
      </div>

      {Object.keys(c.model_scores).length > 1 && (
        <div className="reactrow" aria-label="Each reviewer's score">
          {models.map((m, i) => {
            const v = c.model_scores[m];
            return (
              <span key={m} className="rr">
                <Face who={i} mood={v == null ? 'neutral' : v >= 8 ? 'worried' : v < 4 ? 'happy' : 'thinking'} size={26} />
                <ModelLabel label={m} />
                {v != null ? <Reaction score={v} size={13} /> : <span className="small mut">No answer</span>}
                {judge === m && c.resolution === 'arbitration' && <span className="judgebadge">Judge</span>}
              </span>
            );
          })}
        </div>
      )}

      {c.error && <p className="err">{c.error}</p>}
      {reasons(c).length > 0 && <><div className="kicker">{c.risk_level === 'none' || c.risk_level === 'low' ? 'Notes' : 'Why it was flagged'}</div>
        <ul className="reasons">{reasons(c).map((k, i) => <li key={i}>{k}</li>)}</ul></>}
      {c.business_risk_if_ignored && <><div className="kicker">If you ignore it</div><p>{firstSentences(c.business_risk_if_ignored, 2)}</p></>}

      {parts ? (
        <>
          <div className="sidehead">
            <div className="kicker">Original and safer wording</div>
            <span className="legend small"><del className="d">removed</del> <ins className="d">added</ins></span>
          </div>
          <div className="side2">
            <div><div className="sidelbl orig">Original</div><div className="tx"><Redline parts={parts} show="before" /></div></div>
            <div><div className="sidelbl sugg">Suggested</div><div className="tx"><Redline parts={parts} show="after" /></div></div>
          </div>
          <div className="decide">
            <button className="btn pri acceptbtn" aria-pressed={decision === 'accepted'} onClick={() => setDecision(decision === 'accepted' ? null : 'accepted')}>
              {decision === 'accepted' ? '✓ Accepted' : 'Accept'}
            </button>
            <button className={`link skipbtn ${decision === 'skipped' ? 'on' : ''}`} aria-pressed={decision === 'skipped'} onClick={() => setDecision(decision === 'skipped' ? null : 'skipped')}>
              {decision === 'skipped' ? 'Skipped' : 'Skip'}
            </button>
            <span className="sp" />
            <button className="link small copybtn" onClick={async () => { try { await navigator.clipboard.writeText(c.suggested_correction!); setCopied(true); } catch { /* ignore */ } }}>{copied ? 'Copied' : 'Copy the suggested wording'}</button>
          </div>
        </>
      ) : (
        <>
          <div className="kicker">Clause text</div>
          <div className="tx">{c.text}</div>
          <p className="small mut">No change suggested for this clause.</p>
        </>
      )}
    </article>
  );
}

/** A half-circle meter: green to amber to red, with the needle at the average clause score. */
export function Gauge({ score, level, label, because }: { score: number | null; level: RiskLevel; label: string; because?: string | null }) {
  const v = score == null ? 0 : Math.max(0, Math.min(10, score));
  const angle = -90 + (v / 10) * 180;
  const arc = (from: number, to: number) => {
    const p = (t: number) => { const a = Math.PI * (1 - t / 10); return [100 + 80 * Math.cos(a), 100 - 80 * Math.sin(a)]; };
    const [x1, y1] = p(from); const [x2, y2] = p(to);
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A 80 80 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  };
  return (
    <div className="gauge">
      <svg viewBox="0 0 200 118" role="img" aria-label={`Overall: ${label}. Average clause score ${score == null ? 'not available' : score.toFixed(1)} out of 10.`}>
        <path d={arc(0, 3.9)} className="arc low" />
        <path d={arc(4.1, 7.9)} className="arc medium" />
        <path d={arc(8.1, 10)} className="arc high" />
        {score != null && <g transform={`rotate(${angle} 100 100)`}><line x1="100" y1="100" x2="100" y2="34" className="needle" /></g>}
        <circle cx="100" cy="100" r="7" className="hub" />
      </svg>
      <div className={`glabel ${level}`}>{label}</div>
      {because && <div className={`gbecause ${level}`}>{because}</div>}
      <div className="small mut">{score == null ? 'No clause was checked' : <>Average clause score <b className="mono">{score.toFixed(1)}</b> of 10</>}</div>
    </div>
  );
}
