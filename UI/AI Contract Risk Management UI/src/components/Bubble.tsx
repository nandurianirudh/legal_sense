import { useEffect, useState } from 'react';
import { band, BAND_WORD, JUDGE, type LiveState, type Thought } from '../lib/live';
import { asSentence, clauseLabel, firstSentences, fmtScore, plainNote } from '../lib/format';

/** How long each clause stays in a bubble, in real seconds at 1x. */
const BUBBLE_SECS = 4;

const TAG = { analyze: 'First read', council: 'Council', arbitrate: 'Ruling' } as const;

/** The score line: "7 of 10 · medium risk", "Changed 2 → 3 of 10 · looks fine", "Kept 3 of 10 · ...". */
export function scoreLine(th: Thought, first: number | undefined): string {
  if (th.score == null) return '';
  const word = BAND_WORD[band(th.score)].toLowerCase();
  if (th.stage === 'council') {
    return first == null || first === th.score
      ? `Kept ${fmtScore(th.score)} of 10 · ${word}`
      : `Changed ${fmtScore(first)} → ${fmtScore(th.score)} of 10 · ${word}`;
  }
  if (th.stage === 'arbitrate') return `Ruled ${fmtScore(th.score)} of 10 · ${word}`;
  return `${fmtScore(th.score)} of 10 · ${word}`;
}

/** The words under the score: the first risk on a first read, the reason in the council, the ruling's reason. */
export function bubbleWords(th: Thought): string {
  if (th.stage === 'council' && th.note) return asSentence(plainNote(th.note));
  if (th.stage === 'arbitrate') return asSentence(firstSentences(plainNote(th.why), 2));
  return asSentence(th.risks[0] || firstSentences(plainNote(th.why)));
}

/**
 * A reviewer's (or the judge's) speech bubble. It steps through the clauses of
 * that reviewer's latest batch, riskiest first, one every few seconds. Hovering
 * pauses it, the arrows step back and forward (and pause it), and a tap on the
 * text opens the clause in Clause notes. Every clause of the batch is laid out
 * in the same spot, with only the current one visible, so the bubble keeps the
 * height of the longest one and nothing below it moves while it cycles.
 */
export function Bubble({ s, who, speed, onPick, idle }: {
  s: LiveState; who: string; speed: number; onPick: (id: string) => void; idle: string;
}) {
  const latest = s.latest[who];
  const ids = latest?.ids ?? [];
  const key = latest ? `${latest.stage}|${latest.t}|${ids.join(',')}` : '';
  const [i, setI] = useState(0);
  const [hold, setHold] = useState(false);
  const [paused, setPaused] = useState(false);
  useEffect(() => { setI(0); }, [key]);
  useEffect(() => {
    if (hold || paused || ids.length < 2) return;
    const id = window.setInterval(() => setI(x => (x + 1) % ids.length), (BUBBLE_SECS * 1000) / Math.max(speed, 0.25));
    return () => window.clearInterval(id);
  }, [hold, paused, ids.length, speed, key]);

  if (!latest || !ids.length) return <div className="bubble">{idle}</div>;
  const at = Math.min(i, ids.length - 1);
  const go = (d: number) => { setPaused(true); setI((at + d + ids.length) % ids.length); };
  const tag = TAG[latest.stage as keyof typeof TAG] || 'Note';
  return (
    <div className="bubble" onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)}>
      <div className="bhead">
        <span className={`btag st-${latest.stage}`}>{tag}</span>
        {ids.length > 1 && (
          <span className="bnav">
            <button aria-label="Previous clause" onClick={() => go(-1)}>‹</button>
            <span aria-live="polite">{at + 1} of {ids.length} riskiest</span>
            <button aria-label="Next clause" onClick={() => go(1)}>›</button>
            <button className="bplay" aria-label={paused ? 'Play' : 'Pause'} onClick={() => setPaused(p => !p)}>{paused ? '▶' : '❚❚'}</button>
          </span>
        )}
      </div>
      <div className="bstack">
        {ids.map((cid, k) => {
          const steps = s.thoughts[cid]?.[who] || [];
          const th = [...steps].reverse().find(x => x.stage === latest.stage) || steps[steps.length - 1];
          const card = s.cards.find(c => c.id === cid);
          const first = who === JUDGE ? undefined : card?.first[who];
          const words = th ? bubbleWords(th) : '';
          const shown = k === at;
          return (
            <button key={cid} className={`bbody ${shown ? 'on' : ''}`} aria-hidden={!shown} tabIndex={shown ? 0 : -1}
              onClick={() => onPick(cid)} title="Open this clause in Clause notes">
              <b className="bclause">{clauseLabel(card?.number, card?.heading, cid)}</b>
              {th && th.score != null && <span className={`bscore ${band(th.score)}`}>{scoreLine(th, first)}</span>}
              {words && <span className="bwords">{words}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
