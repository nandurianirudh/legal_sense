import type { Provider } from './types';

export interface ProviderInfo {
  id: Provider;
  name: string;
  /** Shown first and recommended. */
  preferred: boolean;
  baseUrl: string;
  /** Suggested model; empty means the user picks one after Test connection. */
  defaultModel: string;
  keyHint: string;
}

/** Mirrors llm_council/pipeline/providers.py. */
export const PROVIDERS: ProviderInfo[] = [
  { id: 'openai', name: 'OpenAI', preferred: true, baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-6-luna', keyHint: 'sk-...' },
  { id: 'anthropic', name: 'Anthropic', preferred: true, baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-haiku-5-5', keyHint: 'sk-ant-...' },
  { id: 'gemini', name: 'Google', preferred: true, baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-3.8-flash', keyHint: 'AIza...' },
  { id: 'xai', name: 'Grok (xAI)', preferred: false, baseUrl: 'https://api.x.ai/v1', defaultModel: '', keyHint: 'xai-...' },
  { id: 'openrouter', name: 'OpenRouter', preferred: false, baseUrl: 'https://openrouter.ai/api/v1', defaultModel: '', keyHint: 'sk-or-...' },
  { id: 'groq', name: 'Groq', preferred: false, baseUrl: 'https://api.groq.com/openai/v1', defaultModel: '', keyHint: 'gsk_...' },
  { id: 'mistral', name: 'Mistral', preferred: false, baseUrl: 'https://api.mistral.ai/v1', defaultModel: '', keyHint: 'Your Mistral key' },
  { id: 'custom', name: 'Custom address', preferred: false, baseUrl: '', defaultModel: '', keyHint: 'Your key' },
];

export const providerInfo = (p: string) => PROVIDERS.find(x => x.id === p) ?? PROVIDERS[PROVIDERS.length - 1];

export const MAX_REVIEWERS = 3;
