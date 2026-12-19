import { useMemo, useRef, useState } from 'react';
import { band, BAND_WORD, JUDGE, moodOf, stepStates, type LiveCard, type LiveState, type Said, type StepKey } from '../lib/live';
import { fmtRange, remaining, totalRange } from '../lib/estimate';
import { REPLAY_SPEEDS } from '../lib/demo';
import { Face, ModelLabel, Reaction, Speeds } from './common';
import { problemFor, ProblemCard } from './ErrorScreens';
import { ClauseNotes } from './ClauseNotes';

const fmtT = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const FEED_ICON = { info: '▸', done: '✓', warn: '!', council: '↔', error: '✕' };

export interface ReplayControls {
  total: number;
  speed: number;
  setSpeed: (s: number) => void;
  skip: () => void;
}

const STEPS: { key: StepKey; name: string; text: string; skipped: string }[] = [
  { key: 'read', name: 'Read', text: 'Each reviewer reads alone', skipped: '' },
  { key: 'council', name: 'Council', text: "They check each other's work", skipped: 'Not needed' },
  { key: 'judge', name: 'Judge', text: 'Settles what is left', skipped: 'Not needed' },
  { key: 'report', name: 'Report', text: 'Your results', skipped: '' },
];

const short = (c: LiveCard | undefined) => (c ? [c.number, c.heading].filter(Boolean).join(' ') || `Clause ${c.id}` : 'a clause');

/**
 * A reviewer's line: the clause, its score and verdict, then the reviewer's
 * own words in full (its first risk, or what changed in the council). Older
 * recordings without those words fall back to the score.
 */
function line(said: Said | undefined, cards: LiveCard[]): string {
  if (!said) return 'Reading the clauses...';
  const c = cards.find(x => x.id === said.clause);
  const s = said.score;
  const num = s != null ? (s % 1 ? s.toFixed(1) : String(s)) : '';
  const words = said.text ? ` ${said.text}` : '';
  if (s == null) return `${short(c)}.${words}`;
  if (said.stage === 'council') return `Revised ${short(c)} to ${num}.${words}`;
  if (said.stage === 'arbitrate') return `Ruled on ${short(c)}: ${num}, ${BAND_WORD[band(s)].toLowerCase()}.${words}`;
  return `${short(c)}: ${num}, ${BAND_WORD[band(s)].toLowerCase()}.${words}`;
}

export function LiveRun({ s, filename, elapsed, replay, onCancel, onReport, onRetry }: {
  s: LiveState; filename: string; elapsed: number; replay?: ReplayControls;
  onCancel: () => void; onReport: () => void; onRetry?: () => void;
}) {
  const running = !s.report && !s.error;
  const steps = stepStates(s);
  // A clause picked on the board or in Clause notes; null while following live.
  const [pick, setPick] = useState<string | null>(null);
  const single = s.models.length === 1;
  const stageStart = useRef<{ stage: string | null; at: number }>({ stage: null, at: 0 });
  if (stageStart.current.stage !== s.stage) stageStart.current = { stage: s.stage, at: elapsed };
  const est = !replay && running
    ? remaining({ clauses: s.cards.length, models: s.models.length, stage: s.stage, elapsed, stageStart: stageStart.current.at })
    : null;
  const typical = !replay && s.cards.length && s.models.length ? totalRange(s.cards.length, s.models.length) : null;
  const left = replay ? Math.max(0, (replay.total - elapsed) / replay.speed) : 0;

  // One notice per reviewer and kind; the newest retry wins.
  const notices = useMemo(() => {
    const out: { key: string; kind: string; model: string | null; text?: string }[] = [];
    const seen = new Set<string>();
    const fatal = (m: string | null) => !!m && !!s.failedModels[m];
    for (const w of s.warnings) {
      // One notice per reviewer: a reviewer that stopped shows only why it stopped.
      const k = fatal(w.model) ? `${w.model}|fatal` : `${w.model}|${w.kind}`;
      if (seen.has(k) || w.kind === 'general') continue;
      if (fatal(w.model) && w.kind !== s.failedModels[w.model!]) continue;
      seen.add(k); out.push({ key: k, kind: w.kind, model: w.model, text: w.text });
    }
    if (running) for (const [m, r] of Object.entries(s.retry)) {
      if (!r) continue;
      const k = `${m}|retry`;
      out.push({ key: k, kind: r.kind === 'timed_out' ? 'timed_out' : r.kind === 'rate_limited' ? 'rate_limited' : r.kind, model: m,
        text: `Waiting ${Math.round(r.wait)} s, then try ${r.attempt} of ${r.max}.` });
    }
    return out;
  }, [s.warnings, s.retry, running]);
  const general = s.warnings.filter(w => w.kind === 'general');

  const reviewerIndex = (m: string | null) => (m ? s.models.indexOf(m) : -1);

  return (
    <main className="wrap run">
      <div className="runhead">
        <div style={{ minWidth: 0 }}>
          <div className="small mut">{s.report ? 'Review finished' : s.error ? 'Review stopped' : 'Reviewing'}</div>
          <h1 className="ellip">{filename}</h1>
        </div>
        <div className="sp" />
        <span className="small mut timer">
          {replay ? <>{running && <>About {fmtT(left)} left · </>}{fmtT(elapsed)} of {fmtT(replay.total)} real run</>
            : <>{est && <>{est.late ? 'Taking longer than usual · ' : <>About {fmtRange(est, fmtT)} left · </>}</>}{fmtT(elapsed)}</>}
        </span>
        {s.report ? <button className="btn pri" onClick={onReport}>Open the full report</button>
          : <button className="btn sm" onClick={onCancel}>{s.error ? 'Back' : 'Stop'}</button>}
      </div>

      {replay && running && (
        <div className="replaybar">
          <span className="small mut">This run took {fmtT(replay.total)} in real time. Times shown are from the real run.</span>
          <div className="sp" />
          <Speeds speeds={REPLAY_SPEEDS} value={replay.speed} onChange={replay.setSpeed} />
          <button className="btn sm" onClick={replay.skip}>Skip to results</button>
        </div>
      )}
      {!replay && running && (
        <div className="replaybar">
          <span className="spin" aria-hidden />
          <span className="small mut">{typical
            ? <>{s.cards.length} clauses with {s.models.length} reviewer{single ? '' : 's'} usually take {fmtRange(typical, fmtT)}.</>
            : <>Splitting the document. Most reviews finish in under 2 minutes; the limit is 4.</>}</span>
        </div>
      )}

      <ol className="stages" aria-label="Progress">
        {STEPS.map((st, i) => {
          const state = steps[st.key];
          return (
            <li key={st.key} className={`stage ${state}`} aria-current={state === 'active' ? 'step' : undefined}>
              <b>{state === 'done' ? '✓ ' : ''}{i + 1}. <span className={state === 'skipped' ? 'struck' : ''}>{st.name}</span></b>
              <span>{state === 'skipped' ? (single && st.key !== 'report' ? 'One reviewer: not needed' : st.skipped) : st.text}</span>
            </li>
          );
        })}
      </ol>

      {s.error && (
        <ProblemCard tone="stop" title="The review stopped" actions={<>
          {onRetry && <button className="btn sm pri" onClick={onRetry}>Try again</button>}
          <button className="btn sm" onClick={onCancel}>Back to the start</button>
        </>}>
          {s.error}{s.cards.some(c => Object.keys(c.scores).length) && ' The scores so far are kept below. Try again runs the whole review once more with the same keys.'}
        </ProblemCard>
      )}
      {notices.map(n => {
        const p = problemFor(n.kind);
        const i = reviewerIndex(n.model);
        return (
          <ProblemCard key={n.key} tone={n.kind === 'judge_replaced' || n.kind === 'timed_out' ? 'info' : 'warn'} who={i >= 0 ? i : 1}
            title={`${i >= 0 ? `Reviewer ${i + 1}: ` : ''}${p.title}`}>
            {p.body} {n.kind === 'rate_limited' || n.kind === 'timed_out' ? n.text : ''} <span className="mut">{p.fix}</span>
          </ProblemCard>
        );
      })}
      {general.length > 0 && <div className="note">{general.map((w, i) => <div key={i}>{w.text}</div>)}</div>}

      {s.models.length > 0 ? (
        <section className={`reviewers n${s.models.length}`} aria-label="Reviewers">
          {s.models.map((m, i) => (
            <ReviewerCard key={m} i={i} model={m} s={s} single={single} />
          ))}
        </section>
      ) : running && (
        <section className="reviewers n3 waiting" aria-label="Reviewers">
          <div className="card glass rcard"><Face who={0} mood="thinking" size={56} /><div className="bubble">Splitting the document into clauses...</div></div>
        </section>
      )}

      {s.cards.length > 0 && s.models.length > 0 && <Board s={s} pick={pick} onPick={setPick} />}
      {s.noteBatches.length > 0 && <ClauseNotes s={s} speed={replay ? replay.speed : 1} pick={pick} setPick={setPick} />}

      {s.councilIds.length > 0 && <CouncilPanel s={s} />}
      {s.arbitrateIds.length > 0 && <JudgeCard s={s} />}

      {s.report && (
        <section className="card glass donecard">
          <Face who={s.arbitrateIds.length ? 'judge' : 0} mood="happy" size={56} />
          <div style={{ flex: 1 }}>
            <h2>Done. {s.report.summary.by_level.high || 0} high, {s.report.summary.by_level.medium || 0} medium, {s.report.summary.by_level.low || 0} low risk.</h2>
            <p className="small mut">{s.report.clauses.filter(c => c.resolution === 'council').length} settled by the council, {s.report.clauses.filter(c => c.resolution === 'arbitration').length} by the judge, in {Math.round(s.report.duration_secs)} seconds.</p>
          </div>
          <button className="btn pri" onClick={onReport}>Open the full report</button>
        </section>
      )}

      <details className="feed card">
        <summary>Activity log ({s.feed.length})</summary>
        <div aria-live="off">
          {s.feed.map((e, i) => (
            <div key={i} className={`ev ${e.kind}`}>
              <span className="t mono">{fmtT(e.t)}</span><span className="ic" aria-hidden>{FEED_ICON[e.kind]}</span>
              <span>{e.text}{e.secs != null && <span className="took"> {e.secs.toFixed(1)}s</span>}</span>
            </div>
          ))}
        </div>
      </details>
    </main>
  );
}

function ReviewerCard({ i, model, s, single }: { i: number; model: string; s: LiveState; single: boolean }) {
  const mood = s.failedModels[model] ? 'worried' : moodOf(s, model);
  const batches = s.batchState[model] || [];
  const back = batches.filter(b => b === 'done').length;
  const mine = s.cards.map(c => c.scores[model]).filter((v): v is number => typeof v === 'number');
  const counts = { up: 0, side: 0, down: 0 };
  mine.forEach(v => { counts[band(v)]++; });
  const isJudge = s.judge === model;
  return (
    <article className="card glass rcard">
      <div className="rtop">
        <Face who={i} mood={mood} size={56} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <b>Reviewer {i + 1}{isJudge && <span className="judgetag"> · judge</span>}</b>
          <ModelLabel label={model} />
        </div>
      </div>
      <p className="rexplain small mut">
        {batches.length > 1
          ? <>Reads groups of up to 8 clauses at the same time, so the review finishes faster. {back} of {batches.length} groups back.</>
          : <>Reads all {s.cards.length} clauses in one go.</>}
      </p>
      <div className="bubble" aria-live="polite">{s.failedModels[model] ? problemFor(s.failedModels[model]).title + '.' : line(s.said[model], s.cards)}</div>
      {mine.length > 0 && (
        <div className="tally small">
          <span className="react up">{counts.up} fine</span>
          <span className="react side">{counts.side} worth a look</span>
          <span className="react down">{counts.down} push back</span>
        </div>
      )}
    </article>
  );
}

/** Clauses across, reviewers down, a thumb in each cell. The corner and the reviewer column stay put when it scrolls. */
function Board({ s, pick, onPick }: { s: LiveState; pick: string | null; onPick: (id: string) => void }) {
  const groups = s.batches.length ? s.batches : [s.cards.map(c => c.id)];
  const byId = new Map(s.cards.map((c, i) => [c.id, { c, n: i + 1 }]));
  return (
    <section className="card glass board" aria-label="How each reviewer scored each clause">
      <div className="boardhead">
        <h2>Agreement board</h2>
        <span className="small mut">Thumbs up 0 to 3 · sideways 4 to 7 · down 8 to 10. Tap a clause number to read the notes.</span>
      </div>
      <div className="boardscroll">
        <table>
          <thead>
            <tr><th className="corner" scope="col">Clause</th>{groups.flat().map(id => {
              const x = byId.get(id);
              const cls = [x && s.councilIds.includes(id) ? 'hot' : '', pick === id ? 'sel' : ''].join(' ').trim();
              return <th key={id} scope="col" className={cls}>
                {s.thoughts[id] ? <button className="colbtn" title={x ? short(x.c) : id} aria-label={`Notes for ${x ? short(x.c) : id}`} onClick={() => onPick(id)}>{x?.n}</button> : x?.n}
              </th>;
            })}</tr>
          </thead>
          <tbody>
            {s.models.map((m, i) => (
              <tr key={m}>
                <th scope="row"><span className="rowlabel"><Face who={i} mood={moodOf(s, m)} size={24} /><span className="rshort">R{i + 1}</span><ModelLabel label={m} /></span></th>
                {groups.flat().map(id => {
                  const v = byId.get(id)?.c.scores[m];
                  return <td key={id}>{typeof v === 'number' ? <Reaction score={v} size={13} /> : s.failedModels[m] || s.error || s.report ? <span className="cellnone" aria-label="no answer">–</span> : <span className="cellwait" aria-label="waiting" />}</td>;
                })}
              </tr>
            ))}
            {s.models.length > 1 && (
              <tr className="final">
                <th scope="row">Final</th>
                {groups.flat().map(id => {
                  const c = byId.get(id)?.c;
                  return <td key={id}>{c?.final != null ? <span className={`fin ${band(c.final)}`}>{c.final % 1 ? c.final.toFixed(1) : c.final}</span>
                    : c?.state === 'council' ? <span className="fin council" title="In the council">↔</span>
                    : c?.state === 'arbitration' ? <span className="fin council" title="With the judge">J</span> : null}</td>;
                })}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CouncilPanel({ s }: { s: LiveState }) {
  const cards = s.cards.filter(c => s.councilIds.includes(c.id));
  return (
    <section className="card glass council">
      <h2>The council is talking</h2>
      <p className="small mut">The reviewers disagreed on {cards.length} clause{cards.length === 1 ? '' : 's'}. Each one reads the others' reasons without names and may change its score.</p>
      <div className="clist">
        {cards.map(c => (
          <div className="crow" key={c.id}>
            <b className="ellip">{short(c)}</b>
            <span className="moves">
              {s.models.map((m, i) => {
                const a = c.first[m]; const b = c.scores[m];
                return (
                  <span key={m} className="move">
                    <Face who={i} mood="talking" size={22} />
                    {a != null ? <span className="mono">{a}</span> : '-'}
                    {b != null && b !== a && <><span aria-hidden>→</span><Reaction score={b} size={12} /></>}
                  </span>
                );
              })}
            </span>
            <span className="small mut">{c.state === 'final' ? (s.arbitrateIds.includes(c.id) ? `Still split, the judge ruled ${c.final}` : `Settled at ${c.final}`) : c.state === 'arbitration' ? 'Still split: to the judge' : 'Talking...'}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function JudgeCard({ s }: { s: LiveState }) {
  const said = s.said[JUDGE];
  const done = s.cards.filter(c => s.arbitrateIds.includes(c.id) && c.state === 'final').length;
  return (
    <section className="card glass judgecard">
      <Face who="judge" mood={s.stage === 'arbitrate' && !s.report ? 'thinking' : 'happy'} size={60} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>The judge</b>{s.judge && <ModelLabel label={s.judge} />}
        <div className="bubble">{said ? line(said, s.cards) : `Reading every view on ${s.arbitrateIds.length} clause${s.arbitrateIds.length === 1 ? '' : 's'} the council could not settle...`}</div>
        <div className="small mut">{done} of {s.arbitrateIds.length} ruled</div>
      </div>
    </section>
  );
}
