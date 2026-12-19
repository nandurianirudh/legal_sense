import { useMemo, useRef, useState } from 'react';
import { band, JUDGE, moodOf, stepStates, type LiveCard, type LiveState, type StepKey, type Thought } from '../lib/live';
import { asSentence, becausePart, clauseLabel, firstSentences, fmtScore, kindName, levelWord, plainNote } from '../lib/format';
import { Bubble } from './Bubble';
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

const short = (c: LiveCard | undefined) => (c ? clauseLabel(c.number, c.heading, c.id) : 'a clause');

export function LiveRun({ s, filename, elapsed, replay, onCancel, onReport, onRetry }: {
  s: LiveState; filename: string; elapsed: number; replay?: ReplayControls;
  onCancel: () => void; onReport: () => void; onRetry?: () => void;
}) {
  const running = !s.report && !s.error;
  const steps = stepStates(s);
  // A clause picked on the board or in Clause notes; null while following live.
  const [pick, setPick] = useState<string | null>(null);
  const speed = replay ? replay.speed : 1;
  // A tap on a bubble opens that clause in Clause notes.
  const openNotes = (id: string) => {
    setPick(id);
    window.setTimeout(() => document.querySelector('.notes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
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
        <>
          <p className="small mut readers-guide">
            {single ? 'The card is your AI reviewer.' : 'Each card is one AI reviewer.'} Its bubble steps through the clauses it just read, riskiest first. Tap a bubble to see everything it said about that clause.
          </p>
          <section className={`reviewers n${s.models.length}`} aria-label="Reviewers">
            {s.models.map((m, i) => (
              <ReviewerCard key={m} i={i} model={m} s={s} speed={speed} onPick={openNotes} />
            ))}
          </section>
        </>
      ) : running && (
        <section className="reviewers n3 waiting" aria-label="Reviewers">
          <div className="card glass rcard"><Face who={0} mood="thinking" size={56} /><div className="bubble">Splitting the document into clauses...</div></div>
        </section>
      )}

      {s.cards.length > 0 && s.models.length > 0 && <Board s={s} pick={pick} onPick={setPick} />}
      {s.noteBatches.length > 0 && <ClauseNotes s={s} speed={speed} pick={pick} setPick={setPick} />}

      {s.councilIds.length > 0 && <CouncilPanel s={s} />}
      {s.arbitrateIds.length > 0 && <JudgeCard s={s} speed={speed} onPick={openNotes} />}

      {s.report && (
        <section className="card glass donecard">
          <Face who={s.arbitrateIds.length ? 'judge' : 0} mood="happy" size={56} />
          <div style={{ flex: 1 }}>
            <h2>Done. {s.report.summary.by_level.high || 0} high risk, {s.report.summary.by_level.medium || 0} medium risk, {(s.report.summary.by_level.low || 0) + (s.report.summary.by_level.none || 0)} look fine.</h2>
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

function ReviewerCard({ i, model, s, speed, onPick }: { i: number; model: string; s: LiveState; speed: number; onPick: (id: string) => void }) {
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
      {s.failedModels[model]
        ? <div className="bubble">{problemFor(s.failedModels[model]).title}.</div>
        : <Bubble s={s} who={model} speed={speed} onPick={onPick} idle="Reading the clauses..." />}
      {mine.length > 0 && (
        <div className="tally small">
          <span className="mut">So far:</span>
          <span className="react up">{counts.up} look{counts.up === 1 ? 's' : ''} fine</span>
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

const NUM = ['no', 'one', 'two', 'three'];
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const lastOf = (steps: Thought[] | undefined, stage: string) => [...(steps || [])].reverse().find(t => t.stage === stage);

/** "Why it came here: ..." in plain words, from the reason the run gave and the first reads. */
function whyLine(s: LiveState, c: LiveCard): string {
  const reason = s.councilReasons[c.id];
  const firsts = s.models.map(m => c.first[m]).filter((v): v is number => typeof v === 'number');
  const sorted = [...firsts].sort((a, b) => a - b).map(fmtScore);
  if (reason === 'score_gap') return `The scores were far apart (${list(sorted)} of 10).`;
  if (reason === 'low_confidence') return "A reviewer said it wasn't sure of its score.";
  if (reason === 'type_conflict') {
    const same = firsts.length > 1 && firsts.every(v => v === firsts[0]);
    const scores = same ? `${firsts.length === 2 ? 'Both' : `All ${NUM[firsts.length] || firsts.length}`} scored it ${fmtScore(firsts[0])} of 10`
      : `The scores were close (${list(sorted)} of 10)`;
    const kinds = new Map<string, number>();
    for (const m of s.models) {
      const th = lastOf(s.thoughts[c.id]?.[m], 'analyze');
      if (!th) continue;
      const k = th.type ? kindName(th.type) : '';
      kinds.set(k, (kinds.get(k) || 0) + 1);
    }
    const parts = [...kinds.entries()].sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${NUM[n] || n} ${k ? `said ${k}` : 'gave no kind'}`);
    return `${scores}, but filed it as different kinds of clause.${parts.length ? ` ${cap(list(parts))}.` : ''}`;
  }
  return "The reviewers didn't agree.";
}

/** One line per reviewer on what it did in the council, or null while it is still talking. */
function whatHappened(s: LiveState, c: LiveCard): { lines: string[]; changed: boolean } | null {
  const lines: string[] = [];
  let changed = false;
  let answered = 0;
  const kept: string[] = [];
  s.models.forEach((m, i) => {
    const after = lastOf(s.thoughts[c.id]?.[m], 'council');
    if (!after || after.score == null) return;
    answered++;
    const a = c.first[m];
    const before = lastOf(s.thoughts[c.id]?.[m], 'analyze');
    const kindMoved = before && after.type && before.type !== after.type ? ` It now calls it ${kindName(after.type)}.` : '';
    if (a != null && a !== after.score) {
      changed = true;
      lines.push(`Reviewer ${i + 1} ${after.score > a ? 'raised' : 'lowered'} ${fmtScore(a)} → ${fmtScore(after.score)}: ${after.note ? becausePart(plainNote(after.note)) : asSentence(firstSentences(plainNote(after.why)))}${kindMoved}`);
    } else {
      kept.push(`Reviewer ${i + 1} kept ${fmtScore(after.score)}.${kindMoved}`);
    }
  });
  if (!answered) return null;
  if (!changed) {
    const moves = kept.filter(k => k.includes('now calls')).map(k => k.replace(/^Reviewer (\d+) kept [^.]+\. It now calls it (.+)\.$/, 'Reviewer $1 now calls it $2 too.'));
    return { lines: ['No one changed their score.', ...moves], changed };
  }
  return { lines: [...lines, ...kept], changed };
}

function CouncilPanel({ s }: { s: LiveState }) {
  const cards = s.cards.filter(c => s.councilIds.includes(c.id));
  const talking = s.stage === 'council' && !s.report && !s.error;
  return (
    <section className="card glass council">
      <h2>{talking ? 'The council is talking' : 'What the council did'}</h2>
      <p className="small mut">When the reviewers disagree on a clause, each one reads the others' reasons, without names, and may change its score. If they still disagree, the judge decides.</p>
      <div className="clist">
        {cards.map(c => {
          const happened = whatHappened(s, c);
          const judged = s.arbitrateIds.includes(c.id);
          const ruling = lastOf(s.thoughts[c.id]?.[JUDGE], 'arbitrate');
          const status = judged ? (c.state === 'final' ? 'sent to the judge' : 'with the judge')
            : c.state === 'final' ? 'settled by the council' : 'talking';
          const filedOnly = s.councilReasons[c.id] === 'type_conflict';
          return (
            <article className="ccard" key={c.id}>
              <div className="cchead">
                <b>{short(c)}</b>
                <span className={`cstatus ${judged ? 'cs-judge' : c.state === 'final' ? 'cs-done' : 'cs-live'}`}>{status}</span>
              </div>
              <p><span className="clabel">Why it came here:</span> {whyLine(s, c)}</p>
              {happened ? (
                <div>
                  <span className="clabel">What happened:</span>
                  {happened.lines.length === 1 ? <> {happened.lines[0]}</> : <ul>{happened.lines.map((l, k) => <li key={k}>{l}</li>)}</ul>}
                </div>
              ) : <p className="mut">The reviewers are reading each other's reasons...</p>}
              {happened && !judged && c.final != null && (
                <p><span className="clabel">Result:</span> {happened.changed ? 'they now agree' : 'agreed'}. {fmtScore(c.final)} of 10, {levelWord(c.final)} risk.</p>
              )}
              {happened && judged && (
                <p><span className="clabel">Result:</span> {filedOnly ? 'still filed differently' : 'still split'}, so the judge decided.</p>
              )}
              {judged && ruling && ruling.score != null && (
                <div className="ruling">
                  <b>The judge ruled: {fmtScore(ruling.score)} of 10, {levelWord(ruling.score)} risk.</b>
                  {ruling.risks[0] && <div>Risk noted: {asSentence(ruling.risks[0])}</div>}
                  {ruling.why && <div>Why: {asSentence(firstSentences(plainNote(ruling.why), 2))}</div>}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function JudgeCard({ s, speed, onPick }: { s: LiveState; speed: number; onPick: (id: string) => void }) {
  const done = s.cards.filter(c => s.arbitrateIds.includes(c.id) && c.state === 'final').length;
  return (
    <section className="card glass judgecard">
      <Face who="judge" mood={s.stage === 'arbitrate' && !s.report ? 'thinking' : 'happy'} size={60} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>The judge</b>{s.judge && <ModelLabel label={s.judge} />}
        <Bubble s={s} who={JUDGE} speed={speed} onPick={onPick}
          idle={`Reading every view on ${s.arbitrateIds.length} clause${s.arbitrateIds.length === 1 ? '' : 's'} the council could not settle...`} />
        <div className="small mut">{done} of {s.arbitrateIds.length} ruled</div>
      </div>
    </section>
  );
}
