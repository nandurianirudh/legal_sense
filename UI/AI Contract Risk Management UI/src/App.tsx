import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { Decision, LiveRequest, PipelineEvent, Report, RunResult } from './lib/types';
import { applyEvent, initialLive, type LiveState } from './lib/live';
import { DEFAULT_REPLAY_SPEED, demoLength, loadDemo, replay, type Replayer } from './lib/demo';
import { ApiError, streamAnalyze } from './lib/api';
import { downloadJson, downloadWord } from './lib/exports';
import { toUtf16Offsets } from './lib/offsets';
import { keepHeadings } from './lib/headings';
import { Blobs, TopBar } from './components/common';
import { Home, type Doc } from './components/Home';
import { Setup } from './components/Setup';
import { LiveRun } from './components/LiveRun';
import { ReportView } from './components/ReportView';
import { DownloadMenu } from './components/DownloadMenu';
import { PrintReport } from './components/PrintReport';
import { LeaveDialog } from './components/ErrorScreens';

type View = 'home' | 'setup' | 'run' | 'report' | 'print';
type Action = { type: 'reset' } | { type: 'event'; ev: PipelineEvent; t: number };

function liveReducer(s: LiveState, a: Action): LiveState {
  return a.type === 'reset' ? initialLive : applyEvent(s, a.ev, a.t);
}

export default function App() {
  const [view, setView] = useState<View>('home');
  const [doc, setDoc] = useState<Doc | null>(null);
  const [live, dispatch] = useReducer(liveReducer, initialLive);
  const [runInfo, setRunInfo] = useState<Omit<RunResult, 'report' | 'finishedAt'> | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [elapsed, setElapsed] = useState(0);
  const [autoPrint, setAutoPrint] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const started = useRef(0);
  const stopRef = useRef<() => void>(() => {});
  const replayer = useRef<Replayer | null>(null);
  // The last live request, kept in memory only so "Try again" can rerun it. Cleared when leaving the run.
  const lastLive = useRef<{ doc: Doc; ruleset: string; req: LiveRequest } | null>(null);
  const [speed, setSpeedState] = useState(DEFAULT_REPLAY_SPEED);
  const [demoTotal, setDemoTotal] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The settings of a live run that was left to change a model. In memory only, like lastLive.
  const [prefill, setPrefill] = useState<{ ruleset: string; req: LiveRequest } | null>(null);
  const ended = useRef(false);
  const liveRunning = view === 'run' && !!runInfo && !runInfo.demo && !live.report && !live.error;

  const go = (v: View) => { setView(v); window.scrollTo(0, 0); };
  const stop = useCallback(() => { stopRef.current(); stopRef.current = () => {}; replayer.current = null; }, []);

  const begin = (info: Omit<RunResult, 'report' | 'finishedAt'>) => {
    stop();
    dispatch({ type: 'reset' });
    setResult(null);
    setDecisions({});
    setRunInfo(info);
    setElapsed(0);
    setLoadError(null);
    ended.current = false;
    started.current = performance.now();
    go('run');
  };
  const onEvent = useCallback((ev: PipelineEvent, t?: number) => {
    if (ev.type === 'result' || ev.type === 'error') ended.current = true;
    dispatch({ type: 'event', ev, t: t ?? (performance.now() - started.current) / 1000 });
  }, []);

  const startDemo = async (id: string) => {
    try {
      const demo = await loadDemo(id);
      lastLive.current = null;
      begin({ filename: demo.meta.filename, text: demo.text, demo: demo.meta });
      setDemoTotal(demoLength(demo));
      const r = replay(demo, onEvent, speed);
      replayer.current = r;
      stopRef.current = r.stop;
    } catch (e) {
      setLoadError((e as Error).message);
    }
  };

  const startLive = (d: Doc, ruleset: string, req: LiveRequest) => {
    lastLive.current = { doc: d, ruleset, req };
    begin({ filename: d.filename, text: d.text, demo: null });
    const ctrl = new AbortController();
    stopRef.current = () => ctrl.abort();
    streamAnalyze({ text: d.text, filename: d.filename, ruleset, ...req }, onEvent, ctrl.signal)
      .then(() => {
        if (!ended.current) onEvent({ type: 'error', stage: null, message: 'The connection closed before the report was ready.', data: { kind: 'connection' } });
      })
      .catch(e => {
        if ((e as Error).name === 'AbortError') return;
        onEvent({ type: 'error', stage: null, message: e instanceof ApiError ? e.message : 'The connection was lost.', data: { kind: e instanceof ApiError ? e.kind : 'connection' } });
      });
  };
  const retry = () => { const l = lastLive.current; if (l) startLive(l.doc, l.ruleset, l.req); };

  useEffect(() => {
    if (view !== 'run' || live.report || live.error) return;
    const t = window.setInterval(() => setElapsed(
      replayer.current ? replayer.current.position() : (performance.now() - started.current) / 1000), 250);
    return () => clearInterval(t);
  }, [view, live.report, live.error]);

  // Keep the report when it arrives, but stay on the run so the council and judge stay visible.
  useEffect(() => {
    if (!live.report || !runInfo) return;
    setResult({ ...runInfo, report: keepHeadings(toUtf16Offsets(live.report as Report, runInfo.text)), finishedAt: new Date() });
  }, [live.report, runInfo]);

  // Warn before closing the tab while a live review is spending the user's key.
  useEffect(() => {
    if (!liveRunning) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [liveRunning]);

  useEffect(() => () => stop(), [stop]);

  const changeSpeed = (s: number) => { setSpeedState(s); replayer.current?.setSpeed(s); };
  const skipReplay = () => { replayer.current?.skip(); setElapsed(demoTotal); };

  const leave = (then: () => void) => {
    if (liveRunning) { setLeaving(() => then); return; }
    then();
  };
  const toHome = () => { stop(); lastLive.current = null; go('home'); };
  const home = () => leave(toHome);

  const setDecision = (id: string, d: Decision | null) =>
    setDecisions(prev => { const n = { ...prev }; if (d) n[id] = d; else delete n[id]; return n; });

  const downloads = result && view === 'report' && (
    <DownloadMenu
      hasFixes={result.report.clauses.some(c => c.suggested_correction)}
      onPdf={() => { setAutoPrint(true); go('print'); }}
      onRedline={() => downloadWord(result, decisions, 'redline')}
      onClean={() => downloadWord(result, decisions, 'clean')}
      onJson={() => downloadJson(result)}
    />
  );

  if (view === 'print' && result) {
    return <PrintReport run={result} decisions={decisions} autoPrint={autoPrint} onClose={() => { setAutoPrint(false); go('report'); }} />;
  }

  const mode = (view === 'run' || view === 'report') && runInfo ? (runInfo.demo ? 'demo' : 'live') : null;
  return (
    <>
      <Blobs />
      <TopBar mode={mode} finished={live.report ? 'Finished' : live.error ? 'Stopped' : null} onHome={home} />
      {view === 'home' && loadError && <div className="wrap" style={{ paddingBottom: 0 }}><div className="err">{loadError}</div></div>}
      {view === 'home' && <Home speed={speed} setSpeed={changeSpeed} onDemo={startDemo} onDoc={d => { setDoc(d); setPrefill(null); go('setup'); }} />}
      {view === 'setup' && doc && <Setup doc={doc} initial={prefill} onBack={() => { setPrefill(null); go('home'); }} onStart={(d, r, q) => { setPrefill(null); startLive(d, r, q); }} />}
      {view === 'run' && runInfo && (
        <LiveRun s={live} filename={runInfo.filename} elapsed={elapsed}
          replay={runInfo.demo ? { total: demoTotal, speed, setSpeed: changeSpeed, skip: skipReplay } : undefined}
          onCancel={() => leave(toHome)} onReport={() => go('report')}
          onRetry={!runInfo.demo && lastLive.current ? retry : undefined}
          onSetup={!runInfo.demo && doc ? () => leave(() => {
            const l = lastLive.current;
            stop(); lastLive.current = null;
            setPrefill(l ? { ruleset: l.ruleset, req: l.req } : null);
            go('setup');
          }) : undefined} />
      )}
      {view === 'report' && result && (
        <>
          <div className="wrap backrow"><button className="link small" onClick={() => go('run')}>&#8592; Back to the review</button></div>
          <ReportView run={result} decisions={decisions} setDecision={setDecision} onRedline={() => downloadWord(result, decisions, 'redline')} actions={downloads} />
        </>
      )}
      {leaving && <LeaveDialog onStay={() => setLeaving(null)} onLeave={() => { const f = leaving; setLeaving(null); f(); }} />}
      <footer className="site noprint">
        <span>LegalSense by <a href="/faq#who-built-this">Nanduri VPS Anirudh</a></span>
        <a href="/how-the-council-works">How the council works</a>
        <a href="/faq">FAQ</a>
        <a href="/terms">Terms and privacy</a>
        <span>Not legal advice</span>
      </footer>
    </>
  );
}
