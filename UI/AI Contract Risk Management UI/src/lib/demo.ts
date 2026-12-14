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

/** Replay recorded events with their original timing. Returns a stop function. */
export function replay(demo: DemoFile, onEvent: (ev: PipelineEvent) => void, speed = 1): () => void {
  const timers = demo.events.map(({ t, event }) => window.setTimeout(() => onEvent(event), (t * 1000) / speed));
  return () => timers.forEach(clearTimeout);
}
