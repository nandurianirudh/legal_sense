import type { ModelInput, PipelineEvent } from './types';

/**
 * Backend for live runs. Demo mode never calls it. In production the API is
 * served from the same origin under /api (see vercel.json), so there is no
 * CORS preflight. Override with VITE_API_BASE_URL.
 */
export const API_BASE_URL: string =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ??
  (import.meta.env.PROD ? '/api' : 'http://localhost:8000');

export const MAX_DOCUMENT_CHARS = 150_000;

export class ApiError extends Error {}

/**
 * POST the text and keys, then read the Server-Sent Events stream.
 * The keys exist only in this request; nothing is stored in the browser.
 */
export async function streamAnalyze(
  body: { text: string; filename: string; ruleset: string; models: ModelInput[] },
  onEvent: (ev: PipelineEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const models = body.models.map(m => ({
    provider: m.provider,
    api_key: m.api_key.trim(),
    model: m.model.trim(),
    base_url: m.base_url.trim() || null,
  }));
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/analyze/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ text: body.text, filename: body.filename, ruleset: body.ruleset, models }),
      signal,
      credentials: 'omit',
      cache: 'no-store',
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError('Could not reach the LegalSense server. Check your connection and try again.');
  }
  if (!res.ok || !res.body) {
    let msg = `The server returned ${res.status}.`;
    try {
      const j = await res.json();
      if (typeof j.detail === 'string') msg = j.detail;
      else if (Array.isArray(j.detail)) msg = j.detail.map((d: any) => `${(d.loc || []).slice(1).join('.')}: ${d.msg}`).join('; ');
    } catch { /* keep the generic message */ }
    throw new ApiError(msg);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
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
