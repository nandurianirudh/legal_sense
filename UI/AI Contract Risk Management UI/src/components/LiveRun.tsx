import { useRef } from 'react';
import type { LiveCard, LiveState } from '../lib/live';
import { fmtRange, remaining, totalRange } from '../lib/estimate';
import { stepStates } from '../lib/live';
import { modelName } from '../lib/format';
import { STEPS } from './common';
import { REPLAY_SPEEDS } from '../lib/demo';

const levelOf = (s: number | null) => (s == null ? 'none' : s < 4 ? 'low' : s < 8 ? 'medium' : 'high');
const fmtT = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const FEED_ICON = { info: '▸', done: '✓', warn: '⚠', council: '\u{1F465}', error: '✕' };

export interface ReplayControls {
  total: number;          // recorded length of the run, seconds
  speed: number;
  setSpeed: (s: number) => void;
  skip: () => void;
}

export function LiveRun({ s, filename, elapsed, legacy, replay, onCancel, onReport }: {
  s: LiveState; filename: string; elapsed: number; legacy: boolean; replay?: ReplayControls;
  onCancel: () => void; onReport: () => void;
}) {
  const running = !s.report && !s.error;
  const left = replay ? Math.max(0, (replay.total - elapsed) / replay.speed) : 0;

  // Live runs: estimate from clause and model counts, refined at each stage.
  const stageStart = useRef<{ stage: string | null; at: number }>({ stage: null, at: 0 });
  if (stageStart.current.stage !== s.stage) stageStart.current = { stage: s.stage, at: elapsed };
  const est = !replay && running
    ? remaining({ clauses: s.cards.length, models: s.models.length, stage: s.stage, elapsed, stageStart: stageStart.current.at })
    : null;
  const typical = !replay && s.cards.length && s.models.length ? totalRange(s.cards.length, s.models.length) : null;
  const steps = stepStates(s);
  const total = s.cards.length;
  const final = s.cards.filter(c => c.state === 'final').length;
  const scoredByAll = s.models.length ? s.cards.filter(c => s.models.every(m => m in c.scores)).length : 0;
  const progress = total ? (s.stage === 'analyze' && s.models.length ? scoredByAll : final) / total : 0;
  const note = (k: keyof typeof steps) =>
    s.stageNotes[k] || (steps[k] === 'skipped' ? (k === 'council' ? 'Not needed' : 'Not needed') : k === 'arbitrate' ? 'Only if still split' : 'Waiting');

  return (
    <main className="wrap">
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}><div className="small mut">Reviewing</div><h2 style={{ fontSize: 22, overflowWrap: 'anywhere' }}>{filename}</h2></div>
        <div className="sp" />
        {replay ? (
          <span className="small mut" aria-live="off">
            {running ? <>About {fmtT(left)} left &middot; </> : null}
            {fmtT(elapsed)} of {fmtT(replay.total)} real run
          </span>
        ) : (
          <span className="small mut">
            {est ? <>{est.late ? 'Taking longer than usual, still working' : <>About {fmtRange(est, fmtT)} left</>} &middot; </> : null}
            {fmtT(elapsed)} elapsed
          </span>
        )}
        {s.report ? <button className="btn sm pri" onClick={onReport}>See the report &#8594;</button>
          : <button className="btn sm" onClick={onCancel}>{s.error ? 'Back' : 'Cancel'}</button>}
      </div>

      {!replay && running && (
        <div className="replaybar">
          <span className="spin" />
          <span className="small mut">
            {typical
              ? <>A document with {s.cards.length} clauses and {s.models.length} model{s.models.length > 1 ? 's' : ''} usually takes {fmtRange(typical, fmtT)}. The estimate updates as each step finishes.</>
              : <>Splitting the document. Most checks finish in under 2 minutes; the hard limit is 4.</>}
          </span>
        </div>
      )}

      {replay && running && (
        <div className="replaybar">
          <span className="small mut">This saved run took {fmtT(replay.total)} in real time.</span>
          <div className="sp" />
          <div className="speeds" role="group" aria-label="Replay speed">
            {REPLAY_SPEEDS.map(v => (
              <button key={v} className={v === replay.speed ? 'on' : ''} aria-pressed={v === replay.speed}
                onClick={() => replay.setSpeed(v)}>{v}x</button>
            ))}
          </div>
          <button className="btn sm" onClick={replay.skip}>Skip to results &#8594;</button>
        </div>
      )}

      <div className="pipe" aria-label="Pipeline progress">
        {STEPS.map((st, i) => {
          const state = steps[st.key];
          return (
            <div key={st.key} style={{ display: 'contents' }}>
              {i > 0 && <div className="arrow" />}
              <div className={`ps ${state === 'done' ? 'done' : state === 'active' ? 'act' : state === 'skipped' ? 'skip' : ''}`} aria-current={state === 'active' ? 'step' : undefined}>
                <div className="n">{state === 'done' ? '✓' : st.icon}</div>
                <div><b>{st.name}</b><span>{note(st.key)}</span></div>
              </div>
            </div>
          );
        })}
      </div>

      {s.error && <div className="err" style={{ marginTop: 16 }}><b>The check stopped.</b> {s.error}</div>}

      <div className="livegrid">
        <section className="card feed" aria-live="polite">
          <h2 style={{ fontSize: 15 }}>Live activity</h2>
          {total > 0 && <>
            <div style={{ margin: '10px 0 4px' }} className="small mut">
              {s.report ? `All ${total} clauses done` : s.stage === 'analyze' && s.models.length ? `${scoredByAll} of ${total} clauses scored by every model` : `${final} of ${total} clauses final`}
            </div>
            <div className="bar"><i style={{ width: `${Math.round((s.report ? 1 : progress) * 100)}%` }} /></div>
          </>}
          {s.models.length > 0 && (
            <div className="models">
              {s.models.map(m => {
                const st = s.modelStatus[m] || 'waiting';
                const busy = !s.report && !s.error && !['done', 'revised its view'].includes(st);
                return (
                  <div className="mod" key={m}>
                    {busy ? <span className="spin" /> : <span className="ok">&#10003;</span>}
                    <b style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{modelName(m)}</b>
                    <span className="st">{st}</span>
                  </div>
                );
              })}
            </div>
          )}
          {replay && replay.speed !== 1 && running && <p className="small mut" style={{ marginTop: 10 }}>Playing at {replay.speed}x. Times in the feed are from the real run.</p>}
          {legacy && <p className="note" style={{ marginTop: 12 }}>This sample was recorded with the first version of the pipeline, so it replays the split and the final scores only.</p>}
          <div style={{ marginTop: 12 }}>
            {s.feed.map((e, i) => (
              <div key={i} className={`ev ${i === s.feed.length - 1 && !s.report ? 'now' : ''}`}>
                <span className="t">{fmtT(e.t)}</span><span className="ic">{FEED_ICON[e.kind]}</span><span>{e.text}{e.secs != null && <span className="took" title="How long this model call took"> {e.secs.toFixed(1)}s</span>}</span>
              </div>
            ))}
            {!s.feed.length && <div className="ev now"><span className="t">0:00</span><span className="ic"><span className="spin" style={{ display: 'inline-block' }} /></span><span>Starting</span></div>}
          </div>
        </section>
        <div>
          <div className="cgrid">{s.cards.map(c => <Card key={c.id} c={c} models={s.models} />)}</div>
          {s.cards.length > 0 && <p className="small mut" style={{ marginTop: 12 }}>Cards fill in as each clause is scored. Purple cards are being discussed by the council.</p>}
        </div>
      </div>
    </main>
  );
}

function Card({ c, models }: { c: LiveCard; models: string[] }) {
  const title = [c.number, c.heading].filter(Boolean).join(' ') || `Clause ${c.id}`;
  const firstScores = models.map(m => c.scores[m]).filter(v => v != null);
  if (c.state === 'pending') {
    return (
      <div className="cc pend"><div className="h"><b title={title}>{title}</b><span className="spin" /></div>
        <div className="sk" style={{ width: '80%' }} /><div className="sk" style={{ width: '55%' }} /></div>
    );
  }
  if (c.state === 'council' || c.state === 'arbitration') {
    return (
      <div className="cc council"><div className="h"><b title={title}>{title}</b><span className="badge b-council">{c.state === 'council' ? 'Council' : 'Arbitration'}</span></div>
        <p>{firstScores.length ? `Models scored ${firstScores.join(' / ')}. ` : ''}{c.state === 'council' ? "Reading each other's reasons..." : 'Waiting for the final ruling...'}</p>
        <div className="sk" style={{ width: '60%' }} /></div>
    );
  }
  if (c.state === 'scored') {
    return (
      <div className="cc"><div className="h"><b title={title}>{title}</b><span className={`badge b-${levelOf(Math.max(...firstScores))}`}>{firstScores.join(' / ')}</span></div>
        <p>{firstScores.length < models.length ? `${firstScores.length} of ${models.length} models done` : 'All models done, checking agreement'}</p></div>
    );
  }
  return (
    <div className="cc final"><div className="h"><b title={title}>{title}</b><span className={`badge b-${levelOf(c.final)}`}>{c.final == null ? 'n/a' : c.final.toFixed(1)}</span></div>
      <p>{firstScores.length > 1 ? `Models: ${firstScores.join(' / ')}` : 'Final score'}</p></div>
  );
}
