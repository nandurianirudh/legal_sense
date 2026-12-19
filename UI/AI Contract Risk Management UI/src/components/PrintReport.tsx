import { useEffect, useMemo } from 'react';
import type { ClauseResult, Decision, RunResult } from '../lib/types';
import { byRisk, typeLabel, clauseTitle, overallLabel, LEVEL_NAME, mainIssue, modelName, plainSummary, reasons, scoreText, shownLevel } from '../lib/format';
import { wordDiff } from '../lib/diff';
import { isUsed } from '../lib/exports';
import { Disclaimer, Redline, Wordmark } from './common';
import { rulesetName } from '../lib/rulesets';

const COL: Record<string, string> = { high: 'var(--hi)', medium: 'var(--me)', low: 'var(--lo)', none: 'var(--no)', unknown: 'var(--no)' };

/** A printable report. The browser's print dialog turns it into a PDF, entirely on this device. */
export function PrintReport({ run, decisions, onClose, autoPrint }: {
  run: RunResult; decisions: Record<string, Decision>; onClose: () => void; autoPrint: boolean;
}) {
  const { report } = run;
  const s = report.summary;
  const { lead, watch } = plainSummary(report);
  const rows = useMemo(() => [...report.clauses].sort(byRisk), [report]);
  const detail = rows.filter(c => c.risk_level === 'high' || c.risk_level === 'medium');
  const date = run.finishedAt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  useEffect(() => {
    const prev = document.title;
    document.title = `${run.filename}, LegalSense report`;
    const t = autoPrint ? window.setTimeout(() => window.print(), 400) : undefined;
    return () => { document.title = prev; if (t) clearTimeout(t); };
  }, [run, autoPrint]);

  return (
    <div className="printwrap">
      <div className="printbar">
        <button className="btn sm" onClick={onClose}>&#8592; Back to the report</button>
        <button className="btn sm pri" onClick={() => window.print()}>Print or save as PDF</button>
      </div>
      <div className="page">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Wordmark size={18} /><span className="sp" /><span className="small mut">Contract risk report</span>
        </div>
        <h1 style={{ fontSize: 26, marginTop: 26, overflowWrap: 'anywhere' }}>{run.filename}</h1>
        <div className="small mut" style={{ marginTop: 4 }}>
          Reviewed {date} &middot; {s.clauses} clauses
          {report.models.length > 0 && <> &middot; {report.models.map(modelName).join(', ')}</>}
          {' '}&middot; Checklist: {rulesetName(report.ruleset_id)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '170px 1fr', gap: 20, marginTop: 22, border: '1px solid var(--line)', borderRadius: 12, padding: 16 }}>
          <div>
            <div className="small mut">Overall</div>
            <div style={{ fontSize: 30, fontWeight: 800, color: COL[s.overall_level] }}>{overallLabel(s)}</div>
            {s.average_score != null && <div className="small mut">Average {s.average_score.toFixed(1)} of 10</div>}
            <div className="stack" style={{ height: 8 }}>{['high', 'medium', 'low', 'none'].map(k => <i key={k} style={{ width: `${((s.by_level[k] || 0) / Math.max(1, s.clauses)) * 100}%`, background: COL[k] }} />)}</div>
            <div className="small">{s.by_level.high || 0} high risk &middot; {s.by_level.medium || 0} medium risk &middot; {(s.by_level.low || 0) + (s.by_level.none || 0)} {(s.by_level.low || 0) + (s.by_level.none || 0) === 1 ? 'looks' : 'look'} fine</div>
          </div>
          <div>
            <div className="small mut">In plain words</div>
            <p style={{ marginTop: 3 }}>{lead}</p>
            <ul className="top3">{watch.map(c => <li key={c.clause_id}><b>{clauseTitle(c)}:</b> {mainIssue(c)}</li>)}</ul>
          </div>
        </div>
        <h2 style={{ fontSize: 14, marginTop: 24 }}>All clauses, riskiest first</h2>
        <table>
          <thead><tr><th>Clause</th><th>Type</th><th style={{ width: 70 }}>Score</th><th>Main issue</th></tr></thead>
          <tbody>
            {rows.map(c => (
              <tr key={c.clause_id}>
                <td>{clauseTitle(c)}</td>
                <td className="mut">{typeLabel(c) || 'Not checked'}</td>
                <td><span className={`badge b-${c.risk_level === 'unknown' ? 'none' : shownLevel(c.risk_level)}`}>{scoreText(c)}</span></td>
                <td>{mainIssue(c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 18, fontSize: 11 }}><Disclaimer compact /></div>
        <div className="pf"><span>LegalSense &middot; Not legal advice &middot; Generated in your browser on {date}</span></div>
      </div>
      {detail.length > 0 && (
        <div className="page">
          <h2 style={{ fontSize: 16 }}>Clause details</h2>
          <div className="small mut">Medium and high risk clauses. Removed wording is struck through in red, added wording is underlined in green.</div>
          {detail.map(c => <Detail key={c.clause_id} c={c} used={isUsed(c, decisions)} />)}
          <div className="pf"><span>LegalSense &middot; Not legal advice &middot; Generated in your browser on {date}</span></div>
        </div>
      )}
    </div>
  );
}

function Detail({ c, used }: { c: ClauseResult; used: boolean }) {
  return (
    <div style={{ borderTop: '1.5px solid var(--ink)', paddingTop: 10, marginTop: 18, breakInside: 'avoid-page' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 14 }}>{clauseTitle(c)}</b>
        <span className={`badge b-${shownLevel(c.risk_level)}`}>{LEVEL_NAME[c.risk_level]} &middot; {scoreText(c)}</span>
        <span className="small mut">{typeLabel(c)}</span>
      </div>
      {reasons(c).length > 0 && <><div className="lbl">Why</div><ul className="reasons">{reasons(c).map((r, i) => <li key={i}>{r}</li>)}</ul></>}
      {c.business_risk_if_ignored && <><div className="lbl">If you ignore it</div><p style={{ marginTop: 3 }}>{c.business_risk_if_ignored}</p></>}
      {c.suggested_correction && used && <>
        <div className="lbl">Suggested change (tracked)</div>
        <div className="rl" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}><Redline parts={wordDiff(c.text, c.suggested_correction)} /></div>
      </>}
      {(!c.suggested_correction || !used) && <><div className="lbl">Original text</div><div className="rl" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{c.text}</div></>}
    </div>
  );
}
