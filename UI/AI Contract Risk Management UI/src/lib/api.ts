import type { LiveRequest, PipelineEvent, Provider } from './types';

/**
 * Backend for live runs. Demo mode never calls it. In production the API is
 * served from the same origin under /api (see vercel.json), so there is no
 * CORS preflight. Override with VITE_API_BASE_URL.
 */
export const API_BASE_URL: string =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ??
  (import.meta.env.PROD ? '/api' : 'http://localhost:8000');

export const MAX_DOCUMENT_CHARS = 60_000;

/** kind: 'connection' when the server could not be reached, 'busy' for 429, else 'request'. */
export class ApiError extends Error {
  constructor(message: string, public kind: 'connection' | 'busy' | 'request' = 'request') { super(message); }
}

const post = (path: string, body: unknown, signal?: AbortSignal) => fetch(`${API_BASE_URL}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify(body),
  signal,
  credentials: 'omit',
  cache: 'no-store',
});

async function errorMessage(res: Response): Promise<string> {
  let msg = `The server returned ${res.status}.`;
  try {
    const j = await res.json();
    if (typeof j.detail === 'string') msg = j.detail;
    // A form check failed on the server (a field too short or missing). Say it in plain words, not field paths.
    else if (Array.isArray(j.detail)) {
      const where = j.detail.map((d: any) => String((d.loc || []).slice(-1)[0] ?? ''));
      msg = where.includes('api_key') ? 'A key looks too short or incomplete. Copy the whole key and try again.'
        : where.includes('model') ? 'A model name is missing or not valid. Pick a model for each reviewer.'
        : 'Part of the review settings was not accepted. Check your keys and models, then try again.';
    }
  } catch { /* keep the generic message */ }
  return msg;
}

/**
 * POST the text and keys, then read the Server-Sent Events stream.
 * The keys exist only in this request; nothing is stored in the browser.
 */
export async function streamAnalyze(
  body: { text: string; filename: string; ruleset: string } & LiveRequest,
  onEvent: (ev: PipelineEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const payload = {
    text: body.text, filename: body.filename, ruleset: body.ruleset, judge: body.judge,
    reviewers: body.reviewers,
    connections: body.connections.map(c => ({
      id: c.id, provider: c.provider, api_key: c.api_key.trim(), base_url: c.base_url?.trim() || null,
    })),
  };
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/analyze/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(payload),
      signal,
      credentials: 'omit',
      cache: 'no-store',
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError('Could not reach the LegalSense server. Check your connection and try again.', 'connection');
  }
  if (!res.ok || !res.body) throw new ApiError(await errorMessage(res), res.status === 429 ? 'busy' : 'request');

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    let chunk;
    try { chunk = await reader.read(); } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new ApiError('The connection dropped while the review was running.', 'connection');
    }
    const { value, done } = chunk;
    if (done) break;
    buf += value;
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
      if (data) onEvent(JSON.parse(data) as PipelineEvent);
    }
  }
}

export interface TestResult { ok: boolean; models?: string[]; kind?: string; message?: string; note?: string }

/** Check a key with one cheap call. The key is sent once and not kept. */
export async function testConnection(provider: Provider, api_key: string, base_url: string): Promise<TestResult> {
  try {
    const res = await post('/test-connection', { provider, api_key: api_key.trim(), base_url: base_url.trim() || null });
    if (!res.ok) return { ok: false, kind: res.status === 429 ? 'busy' : 'request', message: await errorMessage(res) };
    return await res.json();
  } catch {
    return { ok: false, kind: 'connection', message: 'Could not reach the LegalSense server.' };
  }
}

export interface SplitPreview {
  passed: boolean;
  method: string;
  reasons: string[];
  coverage: number;
  max_chars?: number;
  max_clauses?: number;
  clauses: { id: string; number: string | null; heading: string | null; part: number | null; start: number; end: number }[];
}

/** How the rules split the text, before any key is used. Null if the server cannot be reached. */
export async function splitPreview(text: string): Promise<SplitPreview | null> {
  try {
    const res = await post('/split', { text });
    if (!res.ok) return null;
    const out = (await res.json()) as SplitPreview;
    // The server counts code points, the browser UTF-16 units; they differ only after emoji and the like.
    if (/[\uD800-\uDBFF]/.test(text)) {
      const map: number[] = [];
      let u = 0;
      for (const ch of text) { map.push(u); u += ch.length; }
      map.push(u);
      const at = (i: number) => map[Math.min(Math.max(i, 0), map.length - 1)];
      out.clauses = out.clauses.map(c => ({ ...c, start: at(c.start), end: at(c.end) }));
    }
    return out;
  } catch {
    return null;
  }
}
