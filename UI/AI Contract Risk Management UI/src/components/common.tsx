import { useId, type ReactNode } from 'react';
import type { ClauseResult } from '../lib/types';
import { fmtScore, scoreText } from '../lib/format';
import type { Part } from '../lib/diff';
import { band, BAND_WORD, type Band, type Mood } from '../lib/live';
import { providerInfo } from '../lib/providers';


/** The marked-up page: a contract page with one clause highlighted. */
export function Mark({ size = 30 }: { size?: number }) {
  const id = useId();
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 40 40" style={{ flex: 'none' }}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#7C5CFF" /><stop offset="1" stopColor="#FF6B8B" /></linearGradient></defs>
      <path d="M7 3h18l9 9v22a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z" fill={`url(#${id})`} />
      <path d="M25 3v6a3 3 0 0 0 3 3h6" fill="#fff" opacity=".45" />
      <rect x="9" y="15" width="16" height="3" rx="1.5" fill="#fff" opacity=".7" />
      <rect x="9" y="21" width="20" height="5" rx="2" fill="#FFE27A" />
      <rect x="9" y="29" width="12" height="3" rx="1.5" fill="#fff" opacity=".7" />
    </svg>
  );
}

export function Wordmark({ size = 20 }: { size?: number }) {
  return <span className="wordmark" style={{ fontSize: size }}><Mark size={Math.round(size * 1.5)} /><span>Legal<span className="grad">Sense</span></span></span>;
}

const RV = [['#7C5CFF', '#A993FF'], ['#FF6B8B', '#FF9DB1'], ['#F59E0B', '#FFC970']];

const WIG_CURLS: [number, number][] = [
  [14, 9], [22, 5], [30, 4], [38, 5], [46, 9],
  [8, 17], [6, 25], [5, 33], [6, 41], [8, 49],
  [52, 17], [54, 25], [55, 33], [54, 41], [52, 49],
];

/** A curled white court wig for the judge. */
function JudgeWig() {
  return (
    <g>
      <path d="M8 22 Q8 4 30 3 Q52 4 52 22 L50 18 Q46 10 30 10 Q14 10 10 18 Z" fill="#fff" stroke="#D9D3EE" strokeWidth="1" />
      {WIG_CURLS.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4.6" fill="#fff" stroke="#D9D3EE" strokeWidth="1" />)}
    </g>
  );
}

/** A small wooden gavel, held at the judge's side. */
function Gavel() {
  return (
    <g transform="rotate(-35 50 50)">
      <rect x="47.5" y="44" width="4" height="15" rx="2" fill="#8A5A2B" />
      <rect x="41" y="38" width="17" height="8" rx="2.5" fill="#B9773A" stroke="#6E4520" strokeWidth="1" />
      <rect x="44" y="38" width="2" height="8" fill="#FFC970" />
      <rect x="53" y="38" width="2" height="8" fill="#FFC970" />
    </g>
  );
}

/** A reviewer character. index 0 to 2, or 'judge'. */
export function Face({ who, mood = 'happy', size = 48 }: { who: number | 'judge'; mood?: Mood | 'neutral'; size?: number }) {
  const id = useId();
  const judge = who === 'judge';
  const [c1, c2] = judge ? ['#2A1F5C', '#5B3DD9'] : RV[(who as number) % 3];
  const ink = judge ? '#fff' : '#1A1530';
  let eyes = <><circle cx="22" cy="27" r="3" fill={ink} /><circle cx="38" cy="27" r="3" fill={ink} /></>;
  let brows: ReactNode = null;
  let mouth: ReactNode;
  if (mood === 'happy') mouth = <path d="M21 37 Q30 45 39 37" stroke={ink} strokeWidth="2.6" fill="none" strokeLinecap="round" />;
  else if (mood === 'worried') {
    mouth = <path d="M22 41 Q30 35 38 41" stroke={ink} strokeWidth="2.6" fill="none" strokeLinecap="round" />;
    brows = <path d="M17 20 L26 22 M43 20 L34 22" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />;
  } else if (mood === 'thinking') {
    eyes = <><circle cx="24" cy="26" r="3" fill={ink} /><circle cx="40" cy="26" r="3" fill={ink} /></>;
    mouth = <path d="M24 39 L36 38" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />;
  } else if (mood === 'talking') {
    mouth = <ellipse cx="30" cy="39" rx="5" ry="4" fill={ink} className="talk" />;
    brows = <path d="M17 19 L26 18 M43 19 L34 18" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />;
  } else mouth = <path d="M23 39 L37 39" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />;
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 60 60" className={`face ${mood}`} style={judge ? { overflow: 'visible' } : undefined}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={c2} /><stop offset="1" stopColor={c1} /></linearGradient></defs>
      <circle cx="30" cy="32" r="26" fill={`url(#${id})`} />
      {judge && <JudgeWig />}
      {!judge && <><circle cx="16" cy="35" r="3.5" fill="#fff" opacity=".35" /><circle cx="44" cy="35" r="3.5" fill="#fff" opacity=".35" /></>}
      {brows}{eyes}{mouth}
      {judge && <Gavel />}
    </svg>
  );
}

const THUMB = 'M7 11v8H4v-8h3zm2 8V11l4-7c1.3 0 2.2 1 2 2.3L14.5 10H19c1.1 0 2 1 1.8 2.1l-1.2 5.6c-.2.8-.9 1.3-1.7 1.3H9z';
const ROT: Record<Band, number> = { up: 0, side: -90, down: 180 };

export function Thumb({ b, size = 14 }: { b: Band; size?: number }) {
  return <svg aria-hidden width={size} height={size} viewBox="0 0 24 24"><g transform={`rotate(${ROT[b]} 12 12)`}><path d={THUMB} fill="currentColor" /></g></svg>;
}

/** A thumb with its score, coloured by band. */
export function Reaction({ score, size = 14, label }: { score: number; size?: number; label?: boolean }) {
  const b = band(score);
  return (
    <span className={`react ${b}`} title={`${fmtScore(score)} of 10: ${BAND_WORD[b].toLowerCase()}`}>
      <Thumb b={b} size={size} /><span className="mono">{Number.isInteger(score) ? score : score.toFixed(1)}</span>
      {label && <span>{BAND_WORD[b]}</span>}
    </span>
  );
}

/** "openai:gpt-6-luna#2" -> provider name and model on two lines, so long names never overlap. */
export function ModelLabel({ label, light }: { label: string; light?: boolean }) {
  const [prov, ...rest] = label.split(':');
  return (
    <span className={`mlabel ${light ? 'light' : ''}`}>
      <span className="prov">{providerInfo(prov).name}</span>
      <span className="mono mname" title={rest.join(':')}>{rest.join(':') || label}</span>
    </span>
  );
}

export function TopBar({ mode, finished, onHome }: { mode: 'demo' | 'live' | null; finished?: 'Finished' | 'Stopped' | null; onHome: () => void }) {
  return (
    <header className="top noprint">
      <button className="logo" onClick={onHome} aria-label="LegalSense home"><Wordmark /></button>
      <div className="sp" />
      {mode === 'demo' && <span className="pill demo"><span className="long">Sample: replay of a real run</span><span className="short">Sample</span></span>}
      {mode === 'live' && !finished && <span className="pill live"><span className="dot" /><span className="long">Live: your key, this tab only</span><span className="short">Live</span></span>}
      {mode === 'live' && finished && <span className="pill finished"><span className="long">{finished}: your key was not stored</span><span className="short">{finished}</span></span>}
      <nav className="nav glassy" aria-label="Pages">
        <a href="/how-the-council-works">How the council works</a>
        <a href="/faq">FAQ</a>
      </nav>
      <details className="sitemenu">
        <summary aria-label="Menu" className="iconbtn">☰</summary>
        <div className="menupop glassy">
          <a href="/how-the-council-works">How the council works</a>
          <a href="/faq">FAQ</a>
          <a href="/terms">Terms and privacy</a>
        </div>
      </details>
    </header>
  );
}

export function Disclaimer({ compact }: { compact?: boolean }) {
  return (
    <div className="disclaimer" role="note">
      <b>Not legal advice.</b>{' '}
      {compact
        ? 'AI reviewers can be wrong or miss things. Check anything important with a qualified lawyer.'
        : 'LegalSense flags clauses worth a closer look. It can be wrong. For decisions that matter, talk to a qualified lawyer.'}
    </div>
  );
}

export function Badge({ c }: { c: ClauseResult }) {
  return <span className={`badge b-${c.risk_level === 'unknown' ? 'none' : c.risk_level === 'none' ? 'low' : c.risk_level}`}>{scoreText(c)}</span>;
}

export function Blobs() {
  return <div className="blobs" aria-hidden><i /><i /><i /></div>;
}

export function Redline({ parts, show = 'both' }: { parts: Part[]; show?: 'both' | 'before' | 'after' }) {
  return (
    <>
      {parts.map((p, i) => {
        if (p.kind === 'same') return <span key={i}>{p.text}</span>;
        if (p.kind === 'removed') return show === 'after' ? null : <del key={i} className="d">{p.text}</del>;
        return show === 'before' ? null : <ins key={i} className="d">{p.text}</ins>;
      })}
    </>
  );
}

export function Speeds({ speeds, value, onChange }: { speeds: readonly number[]; value: number; onChange: (v: number) => void }) {
  return (
    <span className="speeds" role="group" aria-label="Replay speed">
      {speeds.map(v => <button key={v} className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>{v}x</button>)}
    </span>
  );
}
