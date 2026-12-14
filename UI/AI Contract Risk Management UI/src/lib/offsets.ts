import type { Report } from './types';

/**
 * The server counts offsets in Unicode code points (Python), the browser in
 * UTF-16 units (JavaScript). They differ only after characters outside the
 * Basic Multilingual Plane, such as emoji. Convert once when a report arrives
 * so every slice of the original text lines up.
 */
export function toUtf16Offsets(report: Report, text: string): Report {
  if (!/[\uD800-\uDBFF]/.test(text)) return report;
  const map: number[] = [];   // code point index -> UTF-16 index
  let u = 0;
  for (const ch of text) { map.push(u); u += ch.length; }
  map.push(u);
  const at = (i: number) => map[Math.min(Math.max(i, 0), map.length - 1)];
  return { ...report, clauses: report.clauses.map(c => ({ ...c, start: at(c.start), end: at(c.end) })) };
}
