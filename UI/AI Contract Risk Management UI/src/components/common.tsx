import type { ReactNode } from 'react';
import type { ClauseResult } from '../lib/types';
import { scoreText } from '../lib/format';
import type { Part } from '../lib/diff';

export const REPO_URL = 'https://github.com/nandurianirudh/legal_sense';

export function TopBar({ live, right, onHome }: { live: boolean; right?: ReactNode; onHome: () => void }) {
  return (
    <header className="top noprint">
      <button className="logo" onClick={onHome} style={{ border: 'none', background: 'none', padding: 0 }}>
        <i>&#167;</i>LegalSense
      </button>
      <nav className="nav">
        <a href="#how" onClick={onHome}>How it works</a>
        <a href={REPO_URL} target="_blank" rel="noreferrer">GitHub</a>
      </nav>
      <div className="sp" />
      {right}
      {live ? (
        <span className="pill live"><span className="dot" /><span className="long">Live: your key, this tab only</span><span className="short">Live</span></span>
      ) : (
        <span className="pill demo"><span className="dot" /><span className="long">Demo mode: replaying a saved run</span><span className="short">Demo</span></span>
      )}
    </header>
  );
}

export function Disclaimer({ compact }: { compact?: boolean }) {
  return (
    <div className="disclaimer" role="note">
      <span aria-hidden>&#9888;</span>
      <div>
        <b>Not legal advice.</b>{' '}
        {compact
          ? 'Automated review by AI models. It can be wrong or miss things. Check anything important with a qualified lawyer.'
          : 'LegalSense is a portfolio demo that flags clauses worth a closer look. It can be wrong. For decisions that matter, talk to a qualified lawyer.'}
      </div>
    </div>
  );
}

export const STEPS = [
  { key: 'segment', icon: '✂', name: 'Split', text: 'Cut the document into clauses with simple rules, checked for coverage. An AI only finds boundaries if the rules fail.' },
  { key: 'analyze', icon: '\u{1F50D}', name: 'Analyze', text: 'Each model scores every clause against a checklist of standard terms, in batches.' },
  { key: 'council', icon: '\u{1F465}', name: 'Council', text: "Only where the models disagree, they read each other's reasoning and revise." },
  { key: 'arbitrate', icon: '⚖', name: 'Arbitrate', text: 'If they still disagree, one final pass picks a score and explains why.' },
] as const;

export function HowItWorks() {
  return (
    <section className="card how" id="how">
      <h2>How it works</h2>
      <p className="mut small" style={{ margin: '2px 0 16px' }}>Up to three AI models review your contract like a small panel.</p>
      <div className="flow">
        {STEPS.map((s, i) => (
          <div className="step" key={s.key}>
            <div className="n" aria-hidden>{s.icon}</div>
            <div><b>{i + 1}. {s.name}</b><p>{s.text}</p></div>
          </div>
        ))}
      </div>
      <div className="small mut" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
        Then: a plain-English summary and a score for every clause, with the original text beside it.
      </div>
    </section>
  );
}

export function Badge({ c }: { c: ClauseResult }) {
  return <span className={`badge b-${c.risk_level === 'unknown' ? 'none' : c.risk_level}`}>{scoreText(c)}</span>;
}

export function Redline({ parts, show = 'both' }: { parts: Part[]; show?: 'both' | 'before' | 'after' }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === 'same') return <span key={i}>{p.text}</span>;
        if (p.kind === 'removed') return show === 'after' ? null : <del key={i} className="d" style={show === 'before' ? { textDecoration: 'none' } : undefined}>{p.text}</del>;
        return show === 'before' ? null : <ins key={i} className="d" style={show === 'after' ? { border: 'none' } : undefined}>{p.text}</ins>;
      })}
    </>
  );
}
