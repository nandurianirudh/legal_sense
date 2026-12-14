import type { Stage } from './types';

/**
 * Rough run-time estimate for a live (bring-your-own-key) run.
 *
 * Calibrated on the six demo recordings from December 2026 (13 to 17 clauses,
 * three models, 29 to 70 seconds end to end). A batch call of k clauses took
 * roughly 5 + 2.5k seconds for the slowest model; the server sends up to
 * CHUNK clauses per call and runs at most CONCURRENCY calls at once. These
 * mirror llm_council/pipeline/config.py. Provider speed varies a lot, so the
 * result is always a range.
 */
const CHUNK = 12;
const CONCURRENCY = 4;
const SPLIT_SECS = 2;
const callSecs = (k: number) => 5 + 2.5 * k;
const FAST = 0.7;
const SLOW = 1.5;
const REVIEW_MAX = 25;            // council plus a possible arbitration
const COUNCIL = [5, 25] as const; // council, and arbitration if it follows
const ARBITRATE = [3, 15] as const;

export type Range = { low: number; high: number };

/** Typical analysis time for n clauses and m models. */
function analysisSecs(n: number, m: number): number {
  const sizes: number[] = [];
  for (let left = n; left > 0; left -= CHUNK) sizes.push(Math.min(CHUNK, left));
  const calls = sizes.length * m;
  const work = m * sizes.reduce((a, k) => a + callSecs(k), 0);
  return Math.max(callSecs(sizes[0] ?? 0), work / Math.min(CONCURRENCY, Math.max(calls, 1)));
}

/** Whole-run range in seconds, from clause and model counts. */
export function totalRange(clauses: number, models: number): Range {
  const a = analysisSecs(clauses, Math.max(models, 1));
  return { low: SPLIT_SECS + a * FAST, high: SPLIT_SECS + a * SLOW + REVIEW_MAX };
}

/**
 * Time left, in seconds, or null when there is nothing sensible to say yet.
 * `stageStart` is the elapsed time when the current stage began.
 */
export function remaining(opts: {
  clauses: number; models: number; stage: Stage | null; elapsed: number; stageStart: number;
}): (Range & { late: boolean }) | null {
  const { clauses, models, stage, elapsed, stageStart } = opts;
  if (!clauses || !models || !stage || stage === 'segment') return null;
  const since = elapsed - stageStart;
  const left = (r: readonly [number, number] | Range, from: number) => {
    const [lo, hi] = Array.isArray(r) ? r : [(r as Range).low, (r as Range).high];
    return { low: Math.max(0, lo - from), high: Math.max(0, hi - from), late: hi - from <= 0 };
  };
  if (stage === 'analyze') return left(totalRange(clauses, models), elapsed);
  if (stage === 'council') return left(COUNCIL, since);
  if (stage === 'arbitrate') return left(ARBITRATE, since);
  return { low: 0, high: 2, late: false };
}

/** "0:20 to 0:45", rounded to 5 seconds, never a zero-width range. */
export function fmtRange(r: Range, fmt: (t: number) => string): string {
  const round = (t: number) => Math.round(t / 5) * 5;
  const lo = round(r.low);
  const hi = Math.max(round(r.high), lo + 5);
  return lo <= 0 ? `under ${fmt(hi)}` : `${fmt(lo)} to ${fmt(hi)}`;
}
