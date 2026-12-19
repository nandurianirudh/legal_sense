import type { ClauseResult, Report, RiskLevel } from './types';

export const LEVEL_NAME: Record<RiskLevel, string> = {
  high: 'High risk', medium: 'Medium risk', low: 'Looks fine', none: 'Looks fine', unknown: 'Not scored',
};

export const PROVIDER_NAME: Record<string, string> = { openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Gemini' };

/** "openai:gpt-6-luna" -> "gpt-6-luna" */
export const modelName = (label: string) => label.split(':').slice(1).join(':') || label;

export const clauseTitle = (c: Pick<ClauseResult, 'number' | 'heading' | 'clause_id'>) =>
  [c.number, niceHeading(c.heading)].filter(Boolean).join(' ') || `Clause ${c.clause_id}`;

/** The rule set type, or a note when a clause fits none of them. */
export const typeLabel = (c: Pick<ClauseResult, 'clause_type' | 'risk_level'>) =>
  c.clause_type || (c.risk_level === 'unknown' ? '' : 'Outside the checklist');

export const scoreText = (c: ClauseResult) => (c.risk_score == null ? '?' : c.risk_score.toFixed(1));

/**
 * The level people see. A low-scored clause outside the checklist ("none" in
 * the report data, such as a joining date) reads as "Looks fine" like any other
 * low clause; risky clauses outside the checklist already carry their level.
 */
export const shownLevel = (level: RiskLevel): Exclude<RiskLevel, 'none'> => (level === 'none' ? 'low' : level);

/** Counts by shown level: low includes the routine clauses outside the checklist. */
export const shownCounts = (s: Report['summary']) => ({
  high: s.by_level.high || 0, medium: s.by_level.medium || 0,
  low: (s.by_level.low || 0) + (s.by_level.none || 0), unknown: s.by_level.unknown || 0,
});

export function firstSentences(s: string | null | undefined, n = 1): string {
  if (!s) return '';
  return s.trim().split(/(?<=[.!?])\s+/).slice(0, n).join(' ');
}

/** The reasons to show: the model's key risks, else the start of its rationale. */
export const reasons = (c: ClauseResult): string[] =>
  c.key_risks.length ? c.key_risks : c.rationale ? [firstSentences(c.rationale, 2)] : [];

export function mainIssue(c: ClauseResult): string {
  return c.key_risks[0] || firstSentences(c.business_risk_if_ignored) || (c.risk_level === 'none' ? 'Nothing unusual' : firstSentences(c.rationale));
}

export const byRisk = (a: ClauseResult, b: ClauseResult) => (b.risk_score ?? -1) - (a.risk_score ?? -1);

/** A short, plain-English summary built from the report. No extra model call. */
export function plainSummary(report: Report): { lead: string; watch: ClauseResult[] } {
  const b = report.summary.by_level;
  const total = report.summary.clauses;
  const unchecked = b.unknown || 0;
  const checked = total - unchecked;
  const risky = (b.high || 0) + (b.medium || 0);
  let lead =
    checked === 0
      ? `None of the ${total} clauses could be checked.`
      : risky === 0
      ? `None of the ${checked} checked clauses stood out as risky against the checklist.`
      : `${risky} of ${total} clauses are worth a closer look` +
        (b.high ? `, and ${b.high} ${b.high === 1 ? 'is' : 'are'} high risk.` : '.');
  if (checked > 0 && unchecked > 0) lead += ` ${unchecked} ${unchecked === 1 ? 'clause was' : 'clauses were'} not checked because the models did not return a result; read ${unchecked === 1 ? 'it' : 'them'} yourself.`;
  if (risky > 0) lead += ' Start with these:';
  const watch = [...report.clauses].filter(c => c.risk_level === 'high' || c.risk_level === 'medium').sort(byRisk).slice(0, 3);
  return { lead, watch };
}

/** The headline for the overall level. "Clear" only when every clause was checked. */
export function overallLabel(s: Report['summary']): string {
  const unchecked = s.by_level.unknown || 0;
  if (s.overall_level === 'unknown') return 'Not scored';
  if (s.overall_level === 'none') return unchecked ? 'Incomplete' : 'Clear';
  return s.overall_level.charAt(0).toUpperCase() + s.overall_level.slice(1);
}

export function resolutionText(c: ClauseResult, modelCount: number): string | null {
  if (!Object.keys(c.model_scores).length) return null;
  switch (c.resolution) {
    case 'consensus': return `All ${modelCount} reviewers agreed`;
    case 'council': return 'Settled by the council';
    case 'arbitration': return 'Settled by the judge';
    case 'single_model': return 'One reviewer';
    case 'fallback': return 'Only one reviewer answered';
    case 'failed': return 'No reviewer answered';
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const baseName = (f: string) => f.replace(/\.[^.]+$/, '');

// ── Plain wording for the live run ──────────────────────────────────────────

/** "HANDING OVER" -> "Handing over". Headings already in mixed case are kept. */
export function niceHeading(h: string | null | undefined): string {
  if (!h) return '';
  const letters = h.replace(/[^A-Za-z]/g, '');
  if (letters.length < 4 || letters !== letters.toUpperCase()) return h;
  const low = h.toLowerCase();
  return low.charAt(0).toUpperCase() + low.slice(1);
}

/** "Clause 13, Handing over". */
export function clauseLabel(number: string | null | undefined, heading: string | null | undefined, id?: string): string {
  const head = niceHeading(heading);
  if (number) return head ? `Clause ${number}, ${head}` : `Clause ${number}`;
  return head || `Clause ${id ?? ''}`.trim();
}

/** "Term, Lock-in and Termination" -> "Term, lock-in and termination". Acronyms such as IP stay. */
export function kindName(type: string | null | undefined): string {
  if (!type) return '';
  const words = type.split(' ').map((w, i) => (i === 0 || w === w.toUpperCase() ? w : w.toLowerCase()));
  return words.join(' ');
}

/**
 * The council prompt shows each reviewer the others' views as "Analysis A",
 * "Analysis B" and so on. People reading the live run know them as reviewers.
 */
export function plainNote(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/\bthe other analyses\b/gi, m => (m[0] === 'T' ? 'The other reviewers' : 'the other reviewers'))
    .replace(/\bother analyses\b/gi, 'other reviewers')
    .replace(/\banalyses [A-C](?:,? (?:and|or) [A-C])?\b/gi, 'other reviewers')
    .replace(/\banalysis [A-C]'s\b/gi, "another reviewer's")
    .replace(/\banalysis [A-C]\b/gi, 'another reviewer')
    .replace(/\banother reviewer\b/g, (m, at: number, all: string) => (at === 0 || /[.!?]\s*$/.test(all.slice(0, at)) ? 'Another reviewer' : m));
}

/** A sentence that starts with a capital and ends with a full stop. */
export function asSentence(text: string | null | undefined): string {
  const t = (text || '').trim();
  if (!t) return '';
  const s = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?…]$/.test(s) ? s : `${s}.`;
}

/** "I raised the score from 2 to 3 because X" -> "X". Other notes are kept as they are. */
export function becausePart(note: string): string {
  const m = note.match(/^I (?:have )?(?:raised|lowered|increased|reduced|decreased|adjusted|changed|moved)\b[^.]*?\bbecause\s+(.+)$/i);
  return asSentence(m ? m[1] : note);
}

export const fmtScore = (v: number) => (v % 1 ? v.toFixed(1) : String(v));
export const levelWord = (v: number) => (v < 4 ? 'low' : v < 8 ? 'medium' : 'high');
