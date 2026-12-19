import { useEffect, useMemo, useRef, useState } from 'react';
import { band, JUDGE, type LiveCard, type LiveState, type Thought } from '../lib/live';
import { Face, ModelLabel, Reaction } from './common';
import { clauseLabel, plainNote } from '../lib/format';

/** How long each clause stays up while following live, in real seconds at 1x. */
const STEP_SECS = 4;
/** When this many clauses are waiting, jump ahead so following live stays close to live. */
const MAX_BEHIND = 16;

const fmt = (v: number) => (v % 1 ? v.toFixed(1) : String(v));
export const clauseName = (c: LiveCard | undefined, id?: string) => clauseLabel(c?.number, c?.heading, c?.id ?? id);

/**
 * What each reviewer thought about one clause, while the run goes.
 *
 * Following live, it steps through each batch as it lands, riskiest clause
 * first, one every few seconds. Picking a clause (a chip, an arrow, a column on
 * the board) stops following until "Follow live" is pressed.
 */
export function ClauseNotes({ s, speed, pick, setPick }: {
  s: LiveState; speed: number; pick: string | null; setPick: (id: string | null) => void;
}) {
  const flat = useMemo(() => s.noteBatches.flat(), [s.noteBatches]);
  const [pos, setPos] = useState(0);
  const following = pick === null;
  const running = !s.report && !s.error;

  // Step forward one clause at a time while following.
  const flatLen = useRef(flat.length);
  flatLen.current = flat.length;
  useEffect(() => {
    if (!following) return;
    const id = window.setInterval(() => {
      setPos(p => {
        const last = flatLen.current - 1;
        if (p >= last) return Math.max(0, last);
        return last - p > MAX_BEHIND ? last - MAX_BEHIND + 1 : p + 1;
      });
    }, (STEP_SECS * 1000) / Math.max(speed, 0.25));
    return () => window.clearInterval(id);
  }, [following, speed]);

  const byId = useMemo(() => new Map(s.cards.map((c, i) => [c.id, { c, n: i + 1 }])), [s.cards]);
  const seen = s.cards.filter(c => s.thoughts[c.id]);
  const shown = pick ?? flat[Math.min(pos, flat.length - 1)] ?? null;
  // Keep the open clause's chip in view inside the strip, without scrolling the page.
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const chip = strip?.querySelector<HTMLElement>('.cchip.sel');
    if (!strip || !chip) return;
    const left = chip.offsetLeft - strip.offsetLeft;
    if (left < strip.scrollLeft || left + chip.offsetWidth > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left: Math.max(0, left - strip.clientWidth / 2 + chip.offsetWidth / 2), behavior: 'smooth' });
    }
  }, [shown]);
  if (!shown) return null;

  const idx = seen.findIndex(c => c.id === shown);
  const go = (d: number) => {
    const next = seen[(idx + d + seen.length) % seen.length];
    if (next) setPick(next.id);
  };
  const resume = () => {
    // Pick up at the start of the newest arrival.
    let start = 0;
    for (let i = 0; i < s.noteBatches.length - 1; i++) start += s.noteBatches[i].length;
    setPos(start);
    setPick(null);
  };

  const card = byId.get(shown)?.c;
  const forClause = s.thoughts[shown] || {};
  const judge = forClause[JUDGE];
  const head = card?.final != null ? card.final : null;
  const status = card?.state === 'council' ? 'In the council'
    : card?.state === 'arbitration' ? 'With the judge'
    : head != null ? `Final ${fmt(head)} of 10` : 'Still coming in';

  return (
    <section className="card glass notes" aria-label="Clause notes" onClick={e => {
      // A tap on the panel holds the current clause, unless it was on a control.
      if (following && !(e.target as HTMLElement).closest('button')) setPick(shown);
    }}>
      <div className="noteshead">
        <h2>Clause notes</h2>
        <span className="small mut">What each reviewer found risky, and why.</span>
        <div className="sp" />
        {following
          ? <span className={`livepill ${running ? 'on' : ''}`}>{running ? 'Following live' : `Showing clause ${byId.get(shown)?.n ?? ''}`}</span>
          : <button className="btn sm" onClick={resume}>Follow live</button>}
      </div>

      <div className="notechips" role="tablist" aria-label="Clauses">
        <button className="iconbtn" aria-label="Previous clause" onClick={() => go(-1)}>‹</button>
        <div className="chiprow" ref={stripRef}>
          {seen.map(c => {
            const scores = Object.values(s.thoughts[c.id] || {}).flat().map(t => t.score).filter((v): v is number => v != null);
            const v = c.final ?? (scores.length ? Math.max(...scores) : null);
            return (
              <button key={c.id} role="tab" aria-selected={c.id === shown} title={clauseName(c)}
                className={`cchip ${v != null ? band(v) : ''} ${c.id === shown ? 'sel' : ''}`} onClick={() => setPick(c.id)}>
                {byId.get(c.id)?.n}
              </button>
            );
          })}
        </div>
        <button className="iconbtn" aria-label="Next clause" onClick={() => go(1)}>›</button>
      </div>

      <div className="notetitle">
        <b>{clauseName(card, shown)}</b>
        <span className={`small chipstate ${head != null ? band(head) : ''}`}>{status}</span>
      </div>

      <div className={`notecards n${Math.min(s.models.length, 3)}`}>
        {s.models.map((m, i) => (
          <ReviewerNote key={m} i={i} model={m} steps={forClause[m] || []} failed={!!s.failedModels[m]} waiting={running} />
        ))}
      </div>

      {judge && judge.length > 0 && (
        <div className="notecard judgenote">
          <div className="nctop">
            <Face who="judge" mood="happy" size={32} />
            <div style={{ minWidth: 0 }}>
              <b>The judge's ruling</b>
              {s.judge && <ModelLabel label={s.judge} />}
            </div>
            <div className="sp" />
            {judge[judge.length - 1].score != null && <Reaction score={judge[judge.length - 1].score!} size={13} label />}
          </div>
          <Body th={judge[judge.length - 1]} />
        </div>
      )}
    </section>
  );
}

function ReviewerNote({ i, model, steps, failed, waiting }: { i: number; model: string; steps: Thought[]; failed: boolean; waiting: boolean }) {
  const first = steps.find(t => t.stage === 'analyze') || steps[0];
  const council = [...steps].reverse().find(t => t.stage === 'council');
  return (
    <div className="notecard">
      <div className="nctop">
        <Face who={i} mood={failed || (first?.score != null && first.score >= 8) ? 'worried' : council ? 'talking' : 'happy'} size={32} />
        <div style={{ minWidth: 0 }}>
          <b>Reviewer {i + 1}</b>
          <ModelLabel label={model} />
        </div>
        <div className="sp" />
        {first?.score != null && <Reaction score={first.score} size={13} label />}
      </div>
      {!first ? <p className="small mut">{failed ? 'This reviewer stopped before it got here.' : waiting ? 'Still reading this clause...' : 'No answer for this clause.'}</p>
        : <Body th={first} />}
      {council && (
        <div className="councilnote">
          <b className="small">After the council{first?.score != null && council.score != null && council.score !== first.score
            ? <>: {fmt(first.score)} → {fmt(council.score)}</> : council.score != null ? <>: kept {fmt(council.score)}</> : null}</b>
          {council.note && <p>{plainNote(council.note)}</p>}
        </div>
      )}
    </div>
  );
}

function Body({ th }: { th: Thought }) {
  if (!th.risks.length && !th.why) return <p className="small mut">Only the score was saved for this clause.</p>;
  return (
    <>
      {th.risks.length > 0 && (
        <div className="nrow"><span className="nlabel">Risky</span>
          <ul>{th.risks.map((r, k) => <li key={k}>{r}</li>)}</ul>
        </div>
      )}
      {th.why && <div className="nrow"><span className="nlabel">Why</span><p>{plainNote(th.why)}</p></div>}
    </>
  );
}
