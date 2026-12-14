import type { ClauseResult, Report } from './types';

/**
 * The heading line a clause starts with, such as "7. NOTICE PERIOD\n", or ''
 * when the clause has no separate heading line.
 */
export function headingLine(c: Pick<ClauseResult, 'text' | 'number' | 'heading'>): string {
  const lead = c.text.match(/^\s*/)![0];
  const nl = c.text.indexOf('\n', lead.length);
  if (nl < 0) return '';
  const first = c.text.slice(lead.length, nl).trim();
  if (!first || first.length > 120) return '';
  const low = first.toLowerCase();
  const byHeading = !!c.heading && low.includes(c.heading.toLowerCase());
  const byNumber = !!c.number && low.startsWith(c.number.toLowerCase());
  return byHeading || byNumber ? c.text.slice(0, nl + 1) : '';
}

/**
 * Models usually redraft only the body of a clause and leave out its number
 * and heading, so a diff against the full clause showed the heading as
 * deleted. Put the original heading line (and the clause's trailing line
 * breaks) back on any suggestion that lacks them. Works on old recordings too.
 */
export function keepHeading(c: ClauseResult): ClauseResult {
  const s = c.suggested_correction;
  if (!s) return c;
  const head = headingLine(c);
  let body = s.trim();
  if (head && !body.toLowerCase().startsWith(head.trim().toLowerCase())) body = head + body;
  else body = (c.text.match(/^\s*/)![0]) + body;
  body += c.text.match(/\s*$/)![0];
  return body === s ? c : { ...c, suggested_correction: body };
}

export function keepHeadings(report: Report): Report {
  return { ...report, clauses: report.clauses.map(keepHeading) };
}
