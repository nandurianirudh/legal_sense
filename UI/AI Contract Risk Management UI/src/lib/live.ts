import type { PipelineEvent, Report, Stage } from './types';

export type CardState = 'pending' | 'scored' | 'council' | 'arbitration' | 'final';

export interface LiveCard {
  id: string;
  number: string | null;
  heading: string | null;
  state: CardState;
  /** First score from each reviewer. */
  first: Record<string, number>;
  /** Latest score from each reviewer (revised in the council). */
  scores: Record<string, number>;
  final: number | null;
}

export type BatchState = 'waiting' | 'reading' | 'done' | 'failed';

/** What a reviewer last said, for its speech bubble. */
export interface Said { clause: string; score: number | null; text: string | null; stage: Stage }

/**
 * Everything one reviewer (or the judge) said about one clause at one step:
 * the first read, a council revision, or the judge's ruling. Runs and
 * recordings from before full reasoning was streamed only carry a short note,
 * which lands in ``why`` with no risks.
 */
export interface Thought {
  stage: Stage;
  score: number | null;
  risks: string[];
  why: string;
  balanced: boolean | null;
  /** The kind of clause this reviewer filed it under, from the rule set. */
  type: string | null;
  /** Council: what changed after reading the others. */
  note?: string;
  t: number;
}

/** The judge's thoughts are filed under this key, next to the reviewers. */
export const JUDGE = '__judge__';

export interface Retry { kind: string; wait: number; attempt: number; max: number; t: number }

export interface LiveWarning { text: string; kind: string; model: string | null; t: number }

/** secs: how long the model call behind this event took (recorded, so replays show the real time). */
export interface FeedItem { t: number; kind: 'info' | 'done' | 'warn' | 'council' | 'error'; text: string; secs?: number }

export interface LiveState {
  stage: Stage | null;
  stagesSeen: Stage[];
  models: string[];
  judge: string | null;
  batches: string[][];
  batchState: Record<string, BatchState[]>;
  batchSecs: Record<string, (number | null)[]>;
  said: Record<string, Said>;
  retry: Record<string, Retry | undefined>;
  failedModels: Record<string, string>;
  councilIds: string[];
  arbitrateIds: string[];
  cards: LiveCard[];
  /** clause id, then reviewer label or JUDGE, then each step in order. */
  thoughts: Record<string, Record<string, Thought[]>>;
  /** Clause ids in the order Clause notes walks them when following live: each arrival, riskiest first. */
  noteBatches: string[][];
  /** Each reviewer's (and the judge's) latest batch, riskiest first, for its cycling speech bubble. */
  latest: Record<string, { stage: Stage; ids: string[]; t: number }>;
  /** Why each clause went to the council: score_gap, low_confidence or (older runs) type_conflict. */
  councilReasons: Record<string, string>;
  feed: FeedItem[];
  warnings: LiveWarning[];
  report: Report | null;
  error: string | null;
  t: number;
}

export const initialLive: LiveState = {
  stage: null, stagesSeen: [], models: [], judge: null, batches: [], batchState: {}, batchSecs: {}, said: {},
  retry: {}, failedModels: {}, councilIds: [], arbitrateIds: [], cards: [], thoughts: {}, noteBatches: [], latest: {}, councilReasons: {}, feed: [], warnings: [],
  report: null, error: null, t: 0,
};

const CHUNK = 8;  // mirrors CHUNK_SIZE in llm_council/pipeline/config.py; older recordings do not send batches

/** Drop provider prefixes and fix the "3 model(s)" wording of older recordings. */
const tidy = (m: string) => m
  .replace(/\b(openai|anthropic|gemini|xai|openrouter|groq|mistral|custom):/g, '')
  .replace(/\b(\d+) (model|clause)\(s\)( are)?/g, (_, n, w, are) => Number(n) === 1 ? `${n} ${w}${are ? ' is' : ''}` : `${n} ${w}s${are || ''}`);

const ORDER: Stage[] = ['segment', 'analyze', 'council', 'arbitrate', 'finalize'];

function feedKind(ev: PipelineEvent): FeedItem['kind'] {
  if (ev.type === 'warning') return 'warn';
  if (ev.type === 'error') return 'error';
  if (ev.stage === 'council' || ev.stage === 'arbitrate') return 'council';
  if (ev.type === 'progress') return 'done';
  return 'info';
}

function asThought(raw: any, fallbackNote: string | null | undefined, score: number | null, stage: Stage, t: number): Thought {
  if (raw && typeof raw === 'object') {
    return {
      stage, t,
      score: typeof raw.score === 'number' ? raw.score : score,
      risks: Array.isArray(raw.risks) ? raw.risks.map(String) : [],
      why: typeof raw.why === 'string' ? raw.why : '',
      balanced: typeof raw.balanced === 'boolean' ? raw.balanced : null,
      type: typeof raw.type === 'string' ? raw.type : null,
      note: typeof raw.note === 'string' && raw.note ? raw.note : undefined,
    };
  }
  return { stage, t, score, risks: [], why: fallbackNote || '', balanced: null, type: null };
}

function addThoughts(s: LiveState, who: string, items: { id: string; th: Thought }[]): Pick<LiveState, 'thoughts' | 'noteBatches' | 'latest'> {
  const thoughts = { ...s.thoughts };
  for (const { id, th } of items) {
    const forClause = { ...(thoughts[id] || {}) };
    forClause[who] = [...(forClause[who] || []), th];
    thoughts[id] = forClause;
  }
  const order = [...items].sort((a, b) => (b.th.score ?? -1) - (a.th.score ?? -1)).map(x => x.id);
  const t = items[0]?.th.t ?? 0;
  return {
    thoughts,
    noteBatches: order.length ? [...s.noteBatches, order] : s.noteBatches,
    latest: order.length ? { ...s.latest, [who]: { stage: items[0].th.stage, ids: order, t } } : s.latest,
  };
}

/** The bubble line: the reviewer's first risk in full, or the council note. */
function bubbleText(th: Thought): string | null {
  if (th.stage === 'council' && th.note) return th.note;
  return th.risks[0] || th.why || null;
}

/** Batches still being read when analysis ends did not come back. */
function closeBatches(s: LiveState): Record<string, BatchState[]> {
  const out: Record<string, BatchState[]> = {};
  for (const [m, list] of Object.entries(s.batchState)) out[m] = list.map(b => (b === 'reading' || b === 'waiting' ? 'failed' : b));
  return out;
}

/** Fold one pipeline event into the live view. Pure, so replay and live share it. */
export function applyEvent(s: LiveState, ev: PipelineEvent, t: number): LiveState {
  const d = ev.data || {};
  const isRetry = !!d.retry;
  const n: LiveState = {
    ...s, t,
    feed: ev.type === 'result' || isRetry ? s.feed
      : [...s.feed, { t, kind: feedKind(ev), text: tidy(ev.message), secs: typeof d.secs === 'number' ? d.secs : undefined }],
  };
  const setCards = (f: (c: LiveCard) => LiveCard) => { n.cards = n.cards.map(f); };

  if (ev.type === 'stage' && ev.stage) {
    if (s.stage === 'analyze' && ev.stage !== 'analyze') n.batchState = closeBatches(s);
    n.stage = ev.stage;
    n.stagesSeen = Array.from(new Set([...s.stagesSeen, ev.stage]));
  }
  if (ev.stage === 'segment' && Array.isArray(d.outline)) {
    n.cards = d.outline.map((o: any) => ({
      id: String(o.id), number: o.number, heading: o.part ? `${o.heading || ''} (part ${o.part})`.trim() : o.heading,
      state: 'pending', first: {}, scores: {}, final: null,
    }));
  }
  if (ev.type === 'stage' && ev.stage === 'analyze') {
    const models: string[] = d.models || [];
    n.models = models;
    n.judge = models.length > 1 ? (d.judge ?? null) : null;
    n.batches = Array.isArray(d.batches) && d.batches.length ? d.batches.map((b: any[]) => b.map(String))
      : Array.from({ length: Math.ceil(n.cards.length / CHUNK) }, (_, i) => n.cards.slice(i * CHUNK, (i + 1) * CHUNK).map(c => c.id));
    n.batchState = Object.fromEntries(models.map(m => [m, n.batches.map(() => 'reading' as BatchState)]));
    n.batchSecs = Object.fromEntries(models.map(m => [m, n.batches.map(() => null)]));
  }
  if (isRetry && d.model) {
    n.retry = { ...s.retry, [d.model]: { ...d.retry, t } };
  }
  if (d.scores && d.model) {
    const model: string = d.model;
    const ids = Object.keys(d.scores);
    const notes: Record<string, string | null> = d.notes || {};
    const reasoning: Record<string, any> = d.reasoning || {};
    const items = ids.map(id => ({ id, th: asThought(reasoning[id], notes[id], d.scores[id], ev.stage as Stage, t) }));
    Object.assign(n, addThoughts(n, model, items));
    setCards(c => {
      if (!(c.id in d.scores)) return c;
      const v = d.scores[c.id];
      return {
        ...c,
        first: ev.stage === 'analyze' ? { ...c.first, [model]: v } : c.first,
        scores: { ...c.scores, [model]: v },
        state: c.state === 'pending' ? 'scored' : c.state,
      };
    });
    // The bubble shows the riskiest clause of this batch.
    const top = ids.reduce((a, b) => (d.scores[b] > d.scores[a] ? b : a), ids[0]);
    const topTh = items.find(x => x.id === top)?.th;
    if (top) n.said = { ...s.said, [model]: { clause: top, score: d.scores[top], text: topTh ? bubbleText(topTh) : notes[top] ?? null, stage: ev.stage as Stage } };
    // A retry notice stays up until its wait is over, even if another batch of the same reviewer lands meanwhile.
    const r = n.retry[model];
    if (r && t >= r.t + r.wait) n.retry = { ...n.retry, [model]: undefined };
    if (ev.stage === 'analyze') {
      const bi = n.batches.findIndex(b => b.includes(ids[0]));
      if (bi >= 0 && n.batchState[model]) {
        n.batchState = { ...n.batchState, [model]: n.batchState[model].map((x, i) => (i === bi ? 'done' : x)) };
        n.batchSecs = { ...n.batchSecs, [model]: (n.batchSecs[model] || []).map((x, i) => (i === bi ? (typeof d.secs === 'number' ? d.secs : null) : x)) };
      }
    }
  }
  if (d.final) {
    setCards(c => (c.id in d.final ? { ...c, final: d.final[c.id], state: 'final' } : c));
  }
  if (ev.type === 'stage' && ev.stage === 'council') {
    const ids = (d.clauses || []).map(String);
    n.councilIds = ids;
    if (d.reasons && typeof d.reasons === 'object') n.councilReasons = { ...s.councilReasons, ...d.reasons };
    setCards(c => (ids.includes(c.id) ? { ...c, state: 'council' } : c));
  }
  if (ev.type === 'stage' && ev.stage === 'arbitrate') {
    const ids = (d.clauses || []).map(String);
    n.arbitrateIds = ids;
    if (d.arbitrator) n.judge = d.arbitrator;
    setCards(c => (ids.includes(c.id) ? { ...c, state: 'arbitration' } : c));
  }
  if (ev.type === 'progress' && ev.stage === 'arbitrate' && Array.isArray(d.clauses) && d.clauses.length) {
    const judge = d.model || n.judge;
    const ids = (d.clauses as any[]).map(String);
    const reasoning: Record<string, any> = d.reasoning || {};
    const items = ids.map(id => ({ id, th: asThought(reasoning[id], d.notes?.[id], d.final?.[id] ?? null, 'arbitrate', t) }));
    Object.assign(n, addThoughts(n, JUDGE, items));
    const top = [...items].sort((a, b) => (b.th.score ?? -1) - (a.th.score ?? -1))[0];
    if (judge && top) n.said = { ...n.said, [JUDGE]: { clause: top.id, score: top.th.score, text: bubbleText(top.th), stage: 'arbitrate' } };
  }
  if (ev.type === 'warning') {
    const kind: string = d.kind || 'general';
    const model: string | null = d.model || null;
    n.warnings = [...s.warnings, { text: tidy(ev.message), kind, model, t }];
    if (model && ['key_refused', 'model_not_found', 'out_of_credit'].includes(kind)) {
      n.failedModels = { ...s.failedModels, [model]: kind };
      if (n.batchState[model]) n.batchState = { ...n.batchState, [model]: n.batchState[model].map(b => (b === 'reading' ? 'failed' : b)) };
    }
    if (model) n.retry = { ...n.retry, [model]: undefined };
  }
  if (ev.type === 'result') {
    const report = d as Report;
    n.report = report;
    if (s.stage === 'analyze') n.batchState = closeBatches(s);
    n.stage = 'finalize';
    n.stagesSeen = Array.from(new Set([...n.stagesSeen, 'finalize' as Stage]));
    const scoreOf = new Map(report.clauses.map(c => [c.clause_id, c.risk_score]));
    setCards(c => ({ ...c, state: 'final', final: scoreOf.get(c.id) ?? c.final }));
    n.retry = {};
    n.feed = [...n.feed, { t, kind: 'done', text: 'Report ready' }];
  }
  if (ev.type === 'error') { n.error = ev.message; n.batchState = closeBatches(n); n.retry = {}; }
  return n;
}

export type StepState = 'done' | 'active' | 'skipped' | 'todo';
export type StepKey = 'read' | 'council' | 'judge' | 'report';

/** Read, Council, Judge, Report. With one reviewer the council and judge never run. */
export function stepStates(s: LiveState): Record<StepKey, StepState> {
  const cur = s.stage ? ORDER.indexOf(s.stage) : -1;
  const single = s.models.length === 1;
  const one = (st: Stage, alsoActive?: Stage): StepState => {
    const i = ORDER.indexOf(st);
    if ((s.stage === st || s.stage === alsoActive) && !s.report) return s.error ? 'todo' : 'active';
    if (s.stagesSeen.includes(st)) return 'done';
    if (single && (st === 'council' || st === 'arbitrate')) return 'skipped';
    if (cur > i || s.report) return 'skipped';
    return 'todo';
  };
  return {
    read: one('analyze', 'segment'),
    council: one('council'),
    judge: one('arbitrate'),
    report: s.report ? 'done' : s.stage === 'finalize' ? 'active' : 'todo',
  };
}

export type Mood = 'thinking' | 'happy' | 'worried' | 'talking';

/** How a reviewer looks right now. */
export function moodOf(s: LiveState, model: string): Mood {
  // A reviewer that stopped looks the same everywhere it appears.
  if (s.failedModels[model]) return 'worried';
  if (s.stage === 'council' && !s.report) return 'talking';
  const mine = s.cards.map(c => c.scores[model]).filter((v): v is number => typeof v === 'number');
  if (!mine.length) return 'thinking';
  if (s.batchState[model]?.includes('reading') && !s.report) return 'thinking';
  return Math.max(...mine) >= 8 ? 'worried' : 'happy';
}

export type Band = 'up' | 'side' | 'down';
export const band = (score: number): Band => (score < 4 ? 'up' : score < 8 ? 'side' : 'down');
export const BAND_WORD: Record<Band, string> = { up: 'Looks fine', side: 'Medium risk', down: 'High risk' };
