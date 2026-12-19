import type { ReactNode } from 'react';
import { Face } from './common';

/**
 * What went wrong, in plain words, and what to do next. Keys come from the
 * server's error kinds (llm_council/pipeline/llm.py) plus a few the browser
 * finds itself. Provider error text is never shown raw: the server scrubs it,
 * and these screens lead with our own words.
 */
export const PROBLEM: Record<string, { title: string; body: string; fix: string }> = {
  rate_limited: {
    title: 'Too many requests at once',
    body: 'The provider asked this key to slow down. LegalSense waits and tries again by itself, up to three times.',
    fix: 'If it keeps happening, use fewer reviewers on this key, add a second key, or try again in a minute.',
  },
  model_not_found: {
    title: 'That model name was not found',
    body: 'The service did not recognise the model name for this reviewer, so it stopped. The other reviewers carried on.',
    fix: 'Use Test connection to pick a model from the list your key can use.',
  },
  out_of_credit: {
    title: 'This key is out of credit',
    body: 'The provider says the account behind this key has no credit or has hit its spending limit. That reviewer stopped.',
    fix: 'Add credit in your provider account, or use another key.',
  },
  key_refused: {
    title: 'The key was refused',
    body: 'The provider did not accept this key, so that reviewer stopped.',
    fix: 'Check the key was copied in full and belongs to this provider, then try again.',
  },
  timed_out: {
    title: 'A batch is slow',
    body: 'One batch of clauses is taking longer than usual (more than about 40 seconds). LegalSense keeps waiting and retries it if needed.',
    fix: 'Nothing to do yet. If it fails, the report marks those clauses as not checked and the rest still arrive.',
  },
  server_error: {
    title: 'The provider had a hiccup',
    body: 'The provider returned an error on its side. LegalSense tries again by itself.',
    fix: 'If it keeps failing, try again in a few minutes.',
  },
  connection: {
    title: 'Could not reach the provider',
    body: 'The connection to the service failed.',
    fix: 'Check the address for a custom service, or try again.',
  },
  bad_output: {
    title: 'A reviewer answered in the wrong shape',
    body: 'The model returned something that was not a valid review, even after one repair attempt.',
    fix: 'Smaller or older models do this more often. Try a stronger model for this reviewer.',
  },
  budget: {
    title: 'The review ran out of time',
    body: 'A review has four minutes. Some calls had not finished.',
    fix: 'Try fewer reviewers, a faster model, or a shorter part of the contract.',
  },
  judge_replaced: {
    title: 'Another reviewer judged',
    body: 'The judge you picked did not answer, so another reviewer settled what the council could not.',
    fix: 'Nothing to do. The report says who judged.',
  },
  bad_request: {
    title: 'The provider turned the request down',
    body: 'The service rejected part of the review.',
    fix: 'This model may not support the answer format LegalSense needs. Try another model.',
  },
};

export const problemFor = (kind: string) => PROBLEM[kind] ?? {
  title: 'Something went wrong', body: 'Part of the review did not finish.', fix: 'Try again. The report marks any clause that was not checked.',
};

export function ProblemCard({ title, children, actions, tone = 'warn', who }: {
  title: string; children: ReactNode; actions?: ReactNode; tone?: 'warn' | 'stop' | 'info'; who?: number | 'judge';
}) {
  return (
    <div className={`problem ${tone}`} role={tone === 'stop' ? 'alert' : 'status'}>
      <Face who={who ?? 1} mood={tone === 'info' ? 'thinking' : 'worried'} size={44} />
      <div className="pbody">
        <b>{title}</b>
        <div className="small">{children}</div>
        {actions && <div className="pact">{actions}</div>}
      </div>
    </div>
  );
}

export function ScannedPdf({ filename, onPaste, onOther }: { filename: string; onPaste: () => void; onOther: () => void }) {
  return (
    <ProblemCard title="This PDF looks like a scan" actions={<>
      <button className="btn sm" onClick={onPaste}>Paste the text instead</button>
      <button className="btn sm" onClick={onOther}>Choose another file</button>
    </>}>
      <p>{filename} has no text layer, only pictures of pages, so there is nothing to read. LegalSense does not send files to a text recognition service.</p>
      <p>Open it in a PDF app with text recognition (OCR), or copy the text from the original document, then come back.</p>
    </ProblemCard>
  );
}

export function LeaveDialog({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="leave-title">
      <div className="card glass dialog">
        <Face who={0} mood="worried" size={52} />
        <h2 id="leave-title">Leave this review?</h2>
        <p className="mut">The reviewers are still working. If you leave, the review stops and the results so far are lost. Calls already sent may still be billed to your key.</p>
        <div className="pact">
          <button className="btn pri" onClick={onStay} autoFocus>Keep reviewing</button>
          <button className="btn" onClick={onLeave}>Stop and leave</button>
        </div>
      </div>
    </div>
  );
}
