import type { DemoFile, DemoMeta, PipelineEvent } from './types';

const base = import.meta.env.BASE_URL;

export async function loadDemoIndex(): Promise<DemoMeta[]> {
  const r = await fetch(`${base}demo/index.json`);
  if (!r.ok) return [];
  return r.json();
}

export async function loadDemo(id: string): Promise<DemoFile> {
  const r = await fetch(`${base}demo/${encodeURIComponent(id)}.json`);
  if (!r.ok) throw new Error('Could not load the sample.');
  return r.json();
}

export const REPLAY_SPEEDS = [1, 2, 4] as const;
export const DEFAULT_REPLAY_SPEED = 2;

/** Length of the recorded run in seconds (the time of its last event). */
export const demoLength = (demo: DemoFile) => demo.events.reduce((m, e) => Math.max(m, e.t), 0);

export interface Replayer {
  /** Position in the recording, in recorded seconds. */
  position(): number;
  setSpeed(speed: number): void;
  /** Send every remaining event now. */
  skip(): void;
  stop(): void;
}

/**
 * Replay recorded events in recorded time. The speed can change mid-run and
 * the rest can be skipped. Each event is passed with its recorded time, so the
 * feed and the per-call durations always show the real run.
 */
export function replay(demo: DemoFile, onEvent: (ev: PipelineEvent, t: number) => void,
  speed = DEFAULT_REPLAY_SPEED): Replayer {
  const events = [...demo.events].sort((a, b) => a.t - b.t);
  let next = 0;
  let pos = 0;
  let last = performance.now();
  let timer: number | null = null;

  const flush = (until: number) => {
    while (next < events.length && events[next].t <= until) {
      const { t, event } = events[next++];
      onEvent(event, t);
    }
    if (next >= events.length) stop();
  };
  const tick = () => {
    const now = performance.now();
    pos += ((now - last) / 1000) * speed;
    last = now;
    flush(pos);
  };
  const stop = () => {
    if (timer != null) window.clearInterval(timer);
    timer = null;
  };

  timer = window.setInterval(tick, 50);
  flush(0);

  return {
    position: () => Math.min(pos, demoLength(demo)),
    setSpeed: (s: number) => { tick(); speed = s; },
    skip: () => { pos = demoLength(demo); flush(Infinity); },
    stop,
  };
}
