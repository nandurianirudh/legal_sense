export type RiskLevel = 'none' | 'low' | 'medium' | 'high' | 'unknown';
export type Resolution = 'consensus' | 'council' | 'arbitration' | 'single_model' | 'fallback' | 'failed';
export type Stage = 'segment' | 'analyze' | 'council' | 'arbitrate' | 'finalize';

export interface ClauseResult {
  clause_id: string;
  number: string | null;
  heading: string | null;
  start: number;
  end: number;
  text: string;
  in_annex: boolean;
  clause_type: string | null;
  risk_score: number | null;
  risk_level: RiskLevel;
  confidence: number | null;
  balanced: boolean | null;
  key_risks: string[];
  rationale: string | null;
  business_risk_if_ignored: string | null;
  suggested_correction: string | null;
  resolution: Resolution;
  model_scores: Record<string, number | null>;
  error: string | null;
}

export interface Report {
  ruleset_id: string;
  models: string[];
  judge?: string | null;
  clauses: ClauseResult[];
  summary: {
    clauses: number;
    by_level: Record<string, number>;
    average_score: number | null;
    overall_level: RiskLevel;
  };
  warnings: string[];
  llm_calls: number;
  duration_secs: number;
}

export interface PipelineEvent {
  type: 'stage' | 'progress' | 'warning' | 'result' | 'error';
  stage: Stage | null;
  message: string;
  data: Record<string, any> | null;
}

export interface DemoMeta {
  id: string;
  title: string;
  subtitle: string;
  icon: string;
  filename: string;
  recorded: string;
  ruleset?: string;
}

export interface DemoFile {
  meta: DemoMeta;
  text: string;
  events: { t: number; event: PipelineEvent }[];
}

export type Provider = 'openai' | 'anthropic' | 'gemini' | 'xai' | 'openrouter' | 'groq' | 'mistral' | 'custom';

/** One key. The key itself lives only in memory for the length of the tab. */
export interface Connection {
  id: string;
  provider: Provider;
  api_key: string;
  base_url: string;
  /** Models found by Test connection, if the service lists them. */
  found: string[] | null;
  status: 'untested' | 'testing' | 'ok' | 'failed';
  statusText: string;
  /** Models on this key and how many reviewers each gets. */
  models: { model: string; count: number }[];
}

/** One reviewer as sent to the server: a model on a connection. */
export interface ReviewerInput { connection: string; model: string }

export interface LiveRequest {
  connections: { id: string; provider: Provider; api_key: string; base_url: string | null }[];
  reviewers: ReviewerInput[];
  judge: number | null;
}

/** Everything the report, comparison and exports need about one finished run. */
export interface RunResult {
  filename: string;
  text: string;
  report: Report;
  demo: DemoMeta | null;
  finishedAt: Date;
}

export type Decision = 'accepted' | 'skipped';
