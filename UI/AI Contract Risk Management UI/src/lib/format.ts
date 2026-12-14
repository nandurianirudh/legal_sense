import type { ClauseResult, Report, RiskLevel } from './types';

export const LEVEL_NAME: Record<RiskLevel, string> = {
  high: 'High risk', medium: 'Medium risk', low: 'Low risk', none: 'Not covered', unknown: 'Not scored',
};

export const PROVIDER_NAME: Record<string, string> = { openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Gemini' };

/** "openai:gpt-6-luna" -> "gpt-6-luna" */
export const modelName = (label: string) => label.split(':').slice(1).join(':') || label;

export const clauseTitle = (c: Pick<ClauseResult, 'number' | 'heading' | 'clause_id'>) =>
  [c.number, c.heading].filter(Boolean).join(' ') || `Clause ${c.clause_id}`;

export const scoreText = (c: ClauseResult) =>
  c.risk_level === 'none' ? 'n/a' : c.risk_score == null ? '?' : c.risk_score.toFixed(1);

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
  const risky = (b.high || 0) + (b.medium || 0);
  const lead =
    risky === 0
      ? `None of the ${report.summary.clauses} clauses stood out as risky against the checklist.`
      : `${risky} of ${report.summary.clauses} clauses are worth a closer look` +
        (b.high ? `, and ${b.high} ${b.high === 1 ? 'is' : 'are'} high risk.` : '.') +
        ' Start with these:';
  const watch = [...report.clauses].filter(c => c.risk_level === 'high' || c.risk_level === 'medium').sort(byRisk).slice(0, 3);
  return { lead, watch };
}

export function resolutionText(c: ClauseResult, modelCount: number): string | null {
  if (!Object.keys(c.model_scores).length) return null;
  switch (c.resolution) {
    case 'consensus': return `All ${modelCount} models agreed`;
    case 'council': return 'Settled by the council';
    case 'arbitration': return 'Settled by arbitration';
    case 'single_model': return 'One model';
    case 'fallback': return 'Only one model answered';
    case 'failed': return 'No model answered';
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
