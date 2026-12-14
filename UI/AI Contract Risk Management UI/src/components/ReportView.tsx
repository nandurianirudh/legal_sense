import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClauseResult, RiskLevel, RunResult } from '../lib/types';
import { byRisk, clauseTitle, overallLabel, firstSentences, LEVEL_NAME, modelName, plainSummary, reasons, resolutionText, scoreText } from '../lib/format';
import { wordDiff } from '../lib/diff';
import { Disclaimer, Redline } from './common';
import { rulesetName } from '../lib/rulesets';

const COL: Record<RiskLevel, string> = { high: 'var(--hi)', medium: 'var(--me)', low: 'var(--lo)', none: 'var(--no)', unknown: 'var(--no)' };
const BG: Record<RiskLevel, string> = { high: 'var(--hib)', medium: 'var(--meb)', low: 'var(--lob)', none: 'var(--nob)', unknown: 'var(--nob)' };
const LEVELS: RiskLevel[] = ['high', 'medium', 'low', 'none'];
type Filter = 'risk' | 'order' | RiskLevel;

export function ReportView({ run, onCompare }: { run: RunResult; onCompare: () => void }) {
  const { report } = run;
  const [filter, setFilter] = useState<Filter>('risk');
  const s = report.summary;
  const b = s.by_level;
  const { lead, watch } = plainSummary(report);
  const withFix = report.clauses.filter(c => c.suggested_correction).length;
  const council = report.clauses.filter(c => c.resolution === 'council').length;
  const arbitration = report.clauses.filter(c => c.resolution === 'arbitration').length;

  const shown = useMemo(() => {
    const list = [...report.clauses];
    if (filter === 'risk') return list.sort(byRisk);
    if (filter === 'order') return list;
    return list.filter(c => c.risk_level === filter).sort(byRisk);
  }, [filter, report]);

  const meta = [
    `${s.clauses} clauses`,
    report.ruleset_id ? `${rulesetName(report.ruleset_id)} rules` : null,
    report.models.length ? `${report.models.length} model${report.models.length > 1 ? 's' : ''}` : null,
    council ? `${council} settled by the council` : null,
    arbitration ? `${arbitration} by arbitration` : null,
    report.duration_secs ? `${Math.round(report.duration_secs)}s` : null,
    report.llm_calls ? `${report.llm_calls} AI calls` : null,
  ].filter(Boolean).join(' · ');

  return (
    <main className="wrap">
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, marginBottom: 16, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div className="small mut">Report</div>
          <h2 style={{ fontSize: 22, overflowWrap: 'anywhere' }}>{run.filename}</h2>
          <div className="small mut">{meta}</div>
        </div>
        <div className="sp" />
        {withFix > 0 && <button className="btn sm" onClick={onCompare}>Compare suggested wording ({withFix})</button>}
      </div>

      <section className="card sum">
        <div>
          <div className="small mut">Overall</div>
          <div className="big" style={{ color: COL[s.overall_level] }}>{overallLabel(s)}</div>
          <div className="small mut">Highest clause risk{s.average_score != null && <> &middot; average <b style={{ color: 'var(--ink)' }}>{s.average_score.toFixed(1)}</b> / 10</>}</div>
        </div>
        <div>
          <div className="small mut">In plain English</div>
          <p style={{ fontSize: 14.5, marginTop: 4 }}>{lead}</p>
          {watch.length > 0 && (
            <ul className="top3">
              {watch.map(c => <li key={c.clause_id}><b>{clauseTitle(c)}:</b> {c.key_risks[0] || firstSentences(c.business_risk_if_ignored) || firstSentences(c.rationale)}</li>)}
            </ul>
          )}
        </div>
        <div>
          <div className="small mut">Clauses by risk</div>
          <div className="stack">{LEVELS.map(k => <i key={k} style={{ width: `${((b[k] || 0) / Math.max(1, s.clauses)) * 100}%`, background: COL[k] }} />)}</div>
          <div className="legend" style={{ flexDirection: 'column', gap: 6 }}>
            {LEVELS.map(k => <span key={k}><i className="sq" style={{ background: COL[k] }} />{LEVEL_NAME[k]} <b style={{ marginLeft: 'auto' }}>{b[k] || 0}</b></span>)}
          </div>
        </div>
      </section>
      {run.demo?.legacy && <p className="note" style={{ marginTop: 12 }}>This sample comes from the first version of the pipeline, so per-model scores and short risk labels are missing. A fresh recording will fill them in.</p>}
      {report.warnings.length > 0 && <div className="note" style={{ marginTop: 12 }}>{report.warnings.map((w, i) => <div key={i}>{w}</div>)}</div>}
      <div style={{ marginTop: 12 }}><Disclaimer /></div>

      <div className="filters" role="toolbar" aria-label="Sort and filter">
        <button className={`f ${filter === 'risk' ? 'on' : ''}`} onClick={() => setFilter('risk')}>Riskiest first</button>
        {(['high', 'medium', 'low'] as RiskLevel[]).map(k => (
          <button key={k} className={`f ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{k.charAt(0).toUpperCase() + k.slice(1)} ({b[k] || 0})</button>
        ))}
        <button className={`f hidem ${filter === 'order' ? 'on' : ''}`} onClick={() => setFilter('order')}>Contract order</button>
        <div className="sp" />
        <span className="small mut hidem">Original text on the left, review on the right</span>
      </div>
      {shown.map(c => <ClauseRow key={c.clause_id} c={c} modelCount={report.models.length} />)}
      {!shown.length && <p className="mut" style={{ padding: 20 }}>No clauses at this level.</p>}
    </main>
  );
}

function ClauseRow({ c, modelCount }: { c: ClauseResult; modelCount: number }) {
  const [openFix, setOpenFix] = useState(false);
  const [openText, setOpenText] = useState(false);
  const [copied, setCopied] = useState(false);
  const long = c.text.length > 700;
  const res = resolutionText(c, modelCount);
  const parts = useMemo(() => (openFix && c.suggested_correction ? wordDiff(c.text, c.suggested_correction) : []), [openFix, c]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(c.suggested_correction || ''); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  };
  return (
    <article className="row">
      <div className="orig">
        <div className="num">{[c.number, c.heading].filter(Boolean).join(' · ') || `Clause ${c.clause_id}`}</div>
        <div className="tx">{long && !openText ? c.text.slice(0, 700).replace(/\s+\S*$/, '') + ' ...' : c.text}</div>
        {long && <button className="link small" style={{ marginTop: 6 }} onClick={() => setOpenText(o => !o)}>{openText ? 'Show less' : 'Show the whole clause'}</button>}
      </div>
      <div className="an">
        <div className="score">
          <div className="ring" style={{ background: BG[c.risk_level], color: COL[c.risk_level] }}>{scoreText(c)}</div>
          <div>
            <span className={`badge b-${c.risk_level === 'unknown' ? 'none' : c.risk_level}`}>{LEVEL_NAME[c.risk_level]}</span>{' '}
            <span className="small mut">&nbsp;{c.clause_type || ''}</span>
            <div className="small mut" style={{ marginTop: 4 }}>
              {[res, c.confidence != null ? `confidence ${Math.round(c.confidence * 100)}%` : null].filter(Boolean).join(' · ')}
            </div>
          </div>
        </div>
        {c.error && <p className="err" style={{ marginTop: 10 }}>{c.error}</p>}
        {reasons(c).length > 0 && <><div className="lbl">{c.risk_level === 'none' || c.risk_level === 'low' ? 'Notes' : 'Why'}</div>
          <ul className="reasons">{reasons(c).map((k, i) => <li key={i}>{k}</li>)}</ul></>}
        {c.business_risk_if_ignored && <><div className="lbl">If you ignore it</div><p style={{ fontSize: 13, marginTop: 4 }}>{c.business_risk_if_ignored}</p></>}
        {Object.keys(c.model_scores).length > 1 && (
          <div className="mrow">{Object.entries(c.model_scores).map(([m, v]) => <span className="ms" key={m}>{modelName(m)} <b>{v ?? '-'}</b></span>)}</div>
        )}
        {c.suggested_correction && (openFix ? (
          <div className="fix">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <b>Suggested wording</b><span className="sp" />
              <button className="link small" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
              <button className="link small" onClick={() => setOpenFix(false)}>Hide</button>
            </div>
            <div className="tx"><Redline parts={parts} /></div>
          </div>
        ) : <button className="fixc link" onClick={() => setOpenFix(true)}>Show suggested wording &#9662;</button>)}
      </div>
    </article>
  );
}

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
    { key: 'pdf', icon: '\u{1F4C4}', title: 'Risk report (PDF)', text: 'Summary and every clause with score, reasons and suggested wording. Opens the print dialog: choose Save as PDF.', f: onPdf, on: true },
    { key: 'redline', icon: '\u{1F4DD}', title: 'Redlined contract (Word)', text: 'Your contract with the suggested changes as tracked changes, ready to send back.', f: onRedline, on: hasFixes },
    { key: 'clean', icon: '\u{1F4CB}', title: 'Clean revised text (Word)', text: 'The contract with the changes applied, no markup. Skipped changes are left out.', f: onClean, on: hasFixes },
    { key: 'json', icon: '{ }', title: 'Raw data (JSON)', text: 'The full report, for developers.', f: onJson, on: true },
  ].filter(i => i.on);
  return (
    <span ref={ref} style={{ position: 'relative' }}>
      <button className="btn sm pri" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>&#8681; Download &#9662;</button>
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
