/**
 * Text extraction in the browser. The file never leaves this tab; only the
 * extracted text is sent, and only in live mode.
 */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_PAGES = 40;

export async function extractText(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`This file is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is 5 MB. Try a shorter document or paste the clauses you care about.`);
  }
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) return extractPdf(file);
  if (name.endsWith('.docx')) return extractDocx(file);
  if (name.endsWith('.txt') || name.endsWith('.md')) return (await file.text()).replace(/\r\n/g, '\n');
  throw new Error('Please choose a PDF, Word (.docx) or text file.');
}

async function extractPdf(file: File): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  try {
    if (doc.numPages > MAX_PAGES) throw new Error(`This PDF has ${doc.numPages} pages; the limit is ${MAX_PAGES}. Try a shorter document or paste the clauses you care about.`);
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let out = '';
      for (const item of content.items as any[]) {
        if (typeof item.str !== 'string') continue;
        out += item.str;
        if (item.hasEOL) out += '\n';
        else if (item.str && !out.endsWith(' ')) out += ' ';
      }
      pages.push(out.replace(/[ \t]+\n/g, '\n').replace(/ {2,}/g, ' ').trim());
    }
    const text = pages.join('\n').trim();
    if (!text) throw new Error('No text found. This PDF may be a scan; try a PDF with selectable text.');
    return text;
  } finally {
    await task.destroy();
  }
}

async function extractDocx(file: File): Promise<string> {
  const mammoth = await import('mammoth');
  const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return value.replace(/\n{3,}/g, '\n\n').trim();
}
