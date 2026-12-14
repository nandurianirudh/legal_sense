import type { PipelineEvent, Report, Stage } from './types';

export type CardState = 'pending' | 'scored' | 'council' | 'arbitration' | 'final';

export interface LiveCard {
  id: string;
  number: string | null;
  heading: string | null;
  state: CardState;
  scores: Record<string, number>;   // first or revised score per model
  final: number | null;
}

/** secs: how long the model call behind this event took (recorded, so replays show the real time). */
export interface FeedItem { t: number; kind: 'info' | 'done' | 'warn' | 'council' | 'error'; text: string; secs?: number }

export interface LiveState {
  stage: Stage | null;
  stagesSeen: Stage[];
  stageNotes: Partial<Record<Stage, string>>;
  models: string[];
  modelStatus: Record<string, string>;
  cards: LiveCard[];
  feed: FeedItem[];
  report: Report | null;
  error: string | null;
}

export const initialLive: LiveState = {
  stage: null, stagesSeen: [], stageNotes: {}, models: [], modelStatus: {}, cards: [], feed: [], report: null, error: null,
};

/** Drop provider prefixes and fix the "3 model(s)" wording of older recordings. */
const tidy = (m: string) => m
  .replace(/\b(openai|anthropic|gemini):/g, '')
  .replace(/\b(\d+) (model|clause)\(s\)( are)?/g, (_, n, w, are) => Number(n) === 1 ? `${n} ${w}${are ? ' is' : ''}` : `${n} ${w}s${are || ''}`);

const ORDER: Stage[] = ['segment', 'analyze', 'council', 'arbitrate', 'finalize'];

function feedKind(ev: PipelineEvent): FeedItem['kind'] {
  if (ev.type === 'warning') return 'warn';
  if (ev.type === 'error') return 'error';
  if (ev.stage === 'council' || ev.stage === 'arbitrate') return 'council';
  if (ev.type === 'progress') return 'done';
  return 'info';
}

/** Fold one pipeline event into the live view. Pure, so replay and live share it. */
export function applyEvent(s: LiveState, ev: PipelineEvent, t: number): LiveState {
  const n: LiveState = { ...s, feed: ev.type === 'result' ? s.feed : [...s.feed, { t, kind: feedKind(ev), text: tidy(ev.message), secs: typeof ev.data?.secs === 'number' ? ev.data.secs : undefined }] };
  const d = ev.data || {};
  const setCards = (f: (c: LiveCard) => LiveCard) => { n.cards = n.cards.map(f); };

  if (ev.type === 'stage' && ev.stage) {
    n.stage = ev.stage;
    n.stagesSeen = Array.from(new Set([...s.stagesSeen, ev.stage]));
  }
  if (ev.stage === 'segment' && Array.isArray(d.outline)) {
    n.cards = d.outline.map((o: any) => ({ id: String(o.id), number: o.number, heading: o.part ? `${o.heading || ''} (part ${o.part})`.trim() : o.heading, state: 'pending', scores: {}, final: null }));
    n.stageNotes = { ...n.stageNotes, segment: `${d.outline.length} clauses` };
  }
  if (ev.type === 'stage' && ev.stage === 'analyze') {
    const models: string[] = d.models || [];
    n.models = models;
    n.modelStatus = Object.fromEntries(models.map(m => [m, 'reviewing']));
    n.stageNotes = { ...n.stageNotes, analyze: models.length ? `${models.length} model${models.length > 1 ? 's' : ''} reviewing` : 'Reviewing' };
  }
  if (d.scores && d.model) {
    const model: string = d.model;
    setCards(c => (c.id in d.scores ? { ...c, scores: { ...c.scores, [model]: d.scores[c.id] }, state: c.state === 'pending' ? 'scored' : c.state } : c));
    if (ev.stage === 'analyze') {
      const done = n.cards.filter(c => model in c.scores).length;
      const took = typeof d.secs === 'number' ? `, last call ${d.secs.toFixed(1)}s` : '';
      n.modelStatus = { ...n.modelStatus, [model]: done >= n.cards.length ? 'done' : `${done} of ${n.cards.length} clauses${took}` };
    } else {
      n.modelStatus = { ...n.modelStatus, [model]: 'revised its view' };
    }
  }
  if (d.final) {
    setCards(c => (c.id in d.final ? { ...c, final: d.final[c.id], state: 'final' } : c));
  }
  if (ev.type === 'stage' && ev.stage === 'council') {
    const ids = new Set((d.clauses || []).map(String));
    setCards(c => (ids.has(c.id) ? { ...c, state: 'council' } : c));
    n.modelStatus = Object.fromEntries(n.models.map(m => [m, 'council round']));
    n.stageNotes = { ...n.stageNotes, council: `${ids.size} clause${ids.size === 1 ? '' : 's'} in review` };
  }
  if (ev.type === 'stage' && ev.stage === 'arbitrate') {
    const ids = new Set((d.clauses || []).map(String));
    setCards(c => (ids.has(c.id) ? { ...c, state: 'arbitration' } : c));
    n.stageNotes = { ...n.stageNotes, arbitrate: `${ids.size} clause${ids.size === 1 ? '' : 's'}` };
  }
  if (ev.type === 'result') {
    const report = d as Report;
    n.report = report;
    n.stage = 'finalize';
    n.stagesSeen = Array.from(new Set([...n.stagesSeen, 'finalize' as Stage]));
    const scoreOf = new Map(report.clauses.map(c => [c.clause_id, c.risk_score]));
    setCards(c => ({ ...c, state: 'final', final: scoreOf.get(c.id) ?? c.final }));
    n.modelStatus = Object.fromEntries(n.models.map(m => [m, 'done']));
    n.feed = [...n.feed, { t, kind: 'done', text: 'Report ready' }];
  }
  if (ev.type === 'error') n.error = ev.message;
  return n;
}

export type StepState = 'done' | 'active' | 'skipped' | 'todo';

export function stepStates(s: LiveState): Record<'segment' | 'analyze' | 'council' | 'arbitrate', StepState> {
  const cur = s.stage ? ORDER.indexOf(s.stage) : -1;
  const out: any = {};
  for (const st of ['segment', 'analyze', 'council', 'arbitrate'] as const) {
    const i = ORDER.indexOf(st);
    if (s.stage === st && !s.report) out[st] = 'active';
    else if (s.stagesSeen.includes(st)) out[st] = 'done';
    else if (cur > i) out[st] = 'skipped';
    else out[st] = 'todo';
  }
  return out;
}
