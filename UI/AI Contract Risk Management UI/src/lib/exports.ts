import type { ClauseResult, Decision, RunResult } from './types';
import { wordDiff } from './diff';
import { baseName, clauseTitle, downloadBlob, scoreText, LEVEL_NAME } from './format';

/** A suggestion is used unless the reader skipped it. */
export const isUsed = (c: ClauseResult, decisions: Record<string, Decision>) =>
  !!c.suggested_correction && decisions[c.clause_id] !== 'skipped';

type Piece = { kind: 'same' | 'removed' | 'added'; text: string };

/**
 * The whole document as pieces. Text outside the clauses is kept as is. Each
 * clause with a used suggestion becomes a word diff (redline) or the new
 * wording (clean). Falls back to clause texts only if offsets are missing.
 */
export function documentPieces(run: RunResult, decisions: Record<string, Decision>, mode: 'redline' | 'clean'): Piece[] {
  const clauses = [...run.report.clauses].sort((a, b) => a.start - b.start);
  const located = clauses.every(c => c.start >= 0 && c.end >= c.start) && run.text.length > 0;
  const out: Piece[] = [];
  let pos = 0;
  for (const c of clauses) {
    if (located) {
      if (c.start < pos) continue;
      out.push({ kind: 'same', text: run.text.slice(pos, c.start) });
    } else {
      out.push({ kind: 'same', text: '\n' });
    }
    const original = located ? run.text.slice(c.start, c.end) : c.text;
    if (isUsed(c, decisions)) {
      if (mode === 'clean') out.push({ kind: 'same', text: c.suggested_correction! });
      else out.push(...wordDiff(original, c.suggested_correction!));
    } else {
      out.push({ kind: 'same', text: original });
    }
    if (located) pos = c.end;
  }
  if (located) out.push({ kind: 'same', text: run.text.slice(pos) });
  return out;
}

export async function downloadWord(run: RunResult, decisions: Record<string, Decision>, mode: 'redline' | 'clean') {
  const docx = await import('docx');
  const { Document, Packer, Paragraph, TextRun, InsertedTextRun, DeletedTextRun, HeadingLevel } = docx;
  const date = new Date().toISOString();
  let id = 1;
  const paragraphs: InstanceType<typeof Paragraph>[] = [];
  let runs: any[] = [];
  const flush = () => { paragraphs.push(new Paragraph({ children: runs, spacing: { after: 80 } })); runs = []; };

  for (const p of documentPieces(run, decisions, mode)) {
    if (p.kind === 'removed') {
      // Deleted text stays on one line; its line breaks are not part of the new text.
      runs.push(new DeletedTextRun({ text: p.text.replace(/\s*\n\s*/g, ' '), id: id++, author: 'LegalSense', date }));
      continue;
    }
    const lines = p.text.split('\n');
    lines.forEach((line, i) => {
      if (i > 0) flush();
      if (!line) return;
      runs.push(p.kind === 'added'
        ? new InsertedTextRun({ text: line, id: id++, author: 'LegalSense', date })
        : new TextRun(line));
    });
  }
  flush();

  const intro = [
    new Paragraph({ text: mode === 'redline' ? 'Suggested changes from LegalSense' : 'Revised text from LegalSense', heading: HeadingLevel.HEADING_2 }),
    new Paragraph({
      children: [new TextRun({
        text: `Source: ${run.filename}. Not legal advice: these changes were suggested by AI models and can be wrong. ` +
          (mode === 'redline' ? 'Each change is a tracked change you can accept or reject in Word.' : 'Check every change before you rely on it.'),
        italics: true, size: 18,
      })],
      spacing: { after: 240 },
    }),
  ];
  const doc = new Document({
    creator: 'LegalSense',
    title: `${baseName(run.filename)} (${mode === 'redline' ? 'redline' : 'revised'})`,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [{ children: [...intro, ...paragraphs] }],
  });
  const blob = await Packer.toBlob(doc);
  downloadBlob(blob, `${baseName(run.filename)} - ${mode === 'redline' ? 'redline' : 'revised'}.docx`);
}

export function downloadJson(run: RunResult) {
  const data = { filename: run.filename, generated: new Date().toISOString(), report: run.report };
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `${baseName(run.filename)} - LegalSense report.json`);
}

/** Plain-text line used in a few places, e.g. copy to clipboard. */
export const clauseLine = (c: ClauseResult) => `${clauseTitle(c)}: ${LEVEL_NAME[c.risk_level]} (${scoreText(c)})`;
