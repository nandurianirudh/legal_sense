import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { Decision, ModelInput, PipelineEvent, Report, RunResult } from './lib/types';
import { applyEvent, initialLive, type LiveState } from './lib/live';
import { DEFAULT_REPLAY_SPEED, demoLength, loadDemo, replay, type Replayer } from './lib/demo';
import { ApiError, streamAnalyze } from './lib/api';
import { downloadJson, downloadWord } from './lib/exports';
import { toUtf16Offsets } from './lib/offsets';
import { keepHeadings } from './lib/headings';
import { REPO_URL, TopBar } from './components/common';
import { Home } from './components/Home';
import { LiveRun } from './components/LiveRun';
import { DownloadMenu, ReportView } from './components/ReportView';
import { CompareView } from './components/CompareView';
import { PrintReport } from './components/PrintReport';

type View = 'home' | 'run' | 'report' | 'compare' | 'print';
type Action = { type: 'reset' } | { type: 'event'; ev: PipelineEvent; t: number };

function liveReducer(s: LiveState, a: Action): LiveState {
  return a.type === 'reset' ? initialLive : applyEvent(s, a.ev, a.t);
}

export default function App() {
  const [view, setView] = useState<View>('home');
  const [mode, setMode] = useState<'demo' | 'byok'>('demo');
  const [live, dispatch] = useReducer(liveReducer, initialLive);
  const [runInfo, setRunInfo] = useState<Omit<RunResult, 'report' | 'finishedAt'> | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [elapsed, setElapsed] = useState(0);
  const [autoPrint, setAutoPrint] = useState(false);
  const started = useRef(0);
  const stopRef = useRef<() => void>(() => {});
  const replayer = useRef<Replayer | null>(null);
  const [speed, setSpeedState] = useState(DEFAULT_REPLAY_SPEED);
  const [demoTotal, setDemoTotal] = useState(0);
  const isLive = view === 'home' ? mode === 'byok' : !!runInfo && !runInfo.demo;
  const [loadError, setLoadError] = useState<string | null>(null);
  const ended = useRef(false);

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
  // A replay passes each event's recorded time; a live run uses the clock.
  const onEvent = useCallback((ev: PipelineEvent, t?: number) => {
    if (ev.type === 'result' || ev.type === 'error') ended.current = true;
    dispatch({ type: 'event', ev, t: t ?? (performance.now() - started.current) / 1000 });
  }, []);

  const startDemo = async (id: string) => {
    try {
      const demo = await loadDemo(id);
      begin({ filename: demo.meta.filename, text: demo.text, demo: demo.meta });
      setDemoTotal(demoLength(demo));
      const r = replay(demo, onEvent, speed);
      replayer.current = r;
      stopRef.current = r.stop;
    } catch (e) {
      setLoadError((e as Error).message);
    }
  };

  const startLive = (doc: { text: string; filename: string }, ruleset: string, models: ModelInput[]) => {
    begin({ filename: doc.filename, text: doc.text, demo: null });
    const ctrl = new AbortController();
    stopRef.current = () => ctrl.abort();
    streamAnalyze({ text: doc.text, filename: doc.filename, ruleset, models }, onEvent, ctrl.signal)
      .then(() => {
        if (!ended.current) onEvent({ type: 'error', stage: null, message: 'The server closed the connection before the report was ready.', data: null });
      })
      .catch(e => {
        if ((e as Error).name === 'AbortError') return;
        onEvent({ type: 'error', stage: null, message: e instanceof ApiError ? e.message : 'The connection was lost.', data: null });
      });
    // models (and their keys) go out of scope here; nothing keeps them.
  };

  // Elapsed timer while a run is in progress.
  useEffect(() => {
    if (view !== 'run' || live.report || live.error) return;
    const t = window.setInterval(() => setElapsed(
      replayer.current ? replayer.current.position() : (performance.now() - started.current) / 1000), 250);
    return () => clearInterval(t);
  }, [view, live.report, live.error]);

  // When the report arrives, keep it and move on after a short pause.
  useEffect(() => {
    if (!live.report || !runInfo) return;
    setResult({ ...runInfo, report: keepHeadings(toUtf16Offsets(live.report as Report, runInfo.text)), finishedAt: new Date() });
    const t = window.setTimeout(() => setView(v => (v === 'run' ? 'report' : v)), 1600);
    return () => clearTimeout(t);
  }, [live.report, runInfo]);

  useEffect(() => () => stop(), [stop]);

  const changeSpeed = (s: number) => { setSpeedState(s); replayer.current?.setSpeed(s); };
  const skipReplay = () => { replayer.current?.skip(); setElapsed(demoTotal); };

  const cancel = () => { stop(); go('home'); };
  const home = () => { if (view === 'run' && !live.report && !live.error) stop(); go('home'); };

  const setDecision = (id: string, d: Decision | null) =>
    setDecisions(prev => { const n = { ...prev }; if (d) n[id] = d; else delete n[id]; return n; });

  const downloads = result && (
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

  return (
    <>
      <TopBar live={isLive} onHome={home} right={(view === 'report' || view === 'compare') ? downloads : undefined} />
      {view === 'home' && loadError && <div className="wrap" style={{ paddingBottom: 0 }}><div className="err">{loadError}</div></div>}
      {view === 'home' && <Home mode={mode} setMode={setMode} onDemo={startDemo} onLive={startLive} />}
      {view === 'run' && runInfo && (
        <LiveRun s={live} filename={runInfo.filename} elapsed={elapsed} legacy={!!runInfo.demo?.legacy}
          replay={runInfo.demo ? { total: demoTotal, speed, setSpeed: changeSpeed, skip: skipReplay } : undefined}
          onCancel={cancel} onReport={() => go('report')} />
      )}
      {view === 'report' && result && <ReportView run={result} onCompare={() => go('compare')} />}
      {view === 'compare' && result && (
        <CompareView run={result} decisions={decisions} setDecision={setDecision}
          onDownload={() => downloadWord(result, decisions, 'redline')} onBack={() => go('report')} />
      )}
      <footer className="site noprint">
        LegalSense by Anirudh &middot; <a href={REPO_URL} target="_blank" rel="noreferrer">Source on GitHub</a> &middot; Not legal advice
      </footer>
    </>
  );
}
