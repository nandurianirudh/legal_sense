import { API_BASE_URL } from './api';

export interface RuleSetInfo {
  id: string;
  name: string;
  description?: string;
  reviewing_party?: string;
  jurisdiction?: string;
  keywords?: string[];
}

/** Used when the server list cannot be fetched, so a live run can still start. */
export const FALLBACK_RULESETS: RuleSetInfo[] = [
  { id: 'residential_lease', name: 'Rental agreement (India)' },
  { id: 'nda', name: 'Non-disclosure agreement (India)' },
  { id: 'freelance', name: 'Freelance or contractor agreement (India)' },
  { id: 'employment_offer', name: 'Employment offer letter (India)' },
  { id: 'saas_terms', name: 'SaaS terms of service (India)' },
  { id: 'b2b_services', name: 'B2B service agreement (India)' },
];
export const DEFAULT_RULESET = 'b2b_services';

export async function loadRulesets(): Promise<RuleSetInfo[]> {
  try {
    const r = await fetch(`${API_BASE_URL}/rulesets`, { credentials: 'omit' });
    if (!r.ok) return FALLBACK_RULESETS;
    const list = (await r.json()) as RuleSetInfo[];
    if (!Array.isArray(list) || !list.length) return FALLBACK_RULESETS;
    const order = FALLBACK_RULESETS.map(f => f.id);
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
    // Show the app's own names (the server's names also go into the prompt, so they stay as they are).
    const shown = (r: RuleSetInfo) => ({ ...r, name: FALLBACK_RULESETS.find(f => f.id === r.id)?.name ?? r.name });
    return [...list].map(shown).sort((a, b) => rank(a.id) - rank(b.id));
  } catch {
    return FALLBACK_RULESETS;
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^$|()[\]{}\\]/g, '\\$&');

/** Guess the document type from the opening text: the rule set whose keywords appear most often wins. */
export function guessRuleset(text: string, list: RuleSetInfo[]): string | null {
  const head = text.slice(0, 6000).toLowerCase();
  let best: string | null = null;
  let bestHits = 0;
  for (const rs of list) {
    let hits = 0;
    for (const k of rs.keywords || []) {
      const re = new RegExp('\\b' + escapeRe(k.toLowerCase()) + '\\b', 'g');
      hits += (head.match(re) || []).length;
    }
    if (hits > bestHits) { best = rs.id; bestHits = hits; }
  }
  return bestHits >= 2 ? best : null;
}

export function rulesetName(id: string): string {
  return FALLBACK_RULESETS.find(r => r.id === id)?.name ?? id.replace(/_/g, ' ');
}
