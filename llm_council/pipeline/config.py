"""Tunable limits for the document check pipeline.

Everything that affects cost, latency or the segmentation guardrails lives
here so it can be tuned in one place.
"""

# ── Segmentation guardrails ──────────────────────────────────────────────────
MIN_COVERAGE = 0.85          # share of main-body characters that must sit in clauses
MAX_CLAUSE_CHARS = 1500      # roughly 250 words; tables are not counted
MIN_CLAUSE_CHARS = 40        # shorter pieces are merged into a neighbour
MIN_NUMBERED_HEADINGS = 2    # fewer than this means "no usable numbering"
MAX_NUMBER_JUMP = 3          # how far a number may jump and still count as a heading

# ── Batching ─────────────────────────────────────────────────────────────────
CHUNK_SIZE = 8               # clauses per batched LLM call; 12-clause calls took 35 to 53 s

# ── Disagreement thresholds ─────────────────────────────────────────────────
SCORE_GAP_THRESHOLD = 2.0    # max minus min risk score above this is a disagreement
LOW_CONFIDENCE = 0.6         # any model below this sends the clause to the council

# ── Reliability ──────────────────────────────────────────────────────────────
MAX_RETRIES = 3              # retries after the first attempt, for 429 / 5xx / timeouts
BACKOFF_BASE_SECS = 1.0      # 1s, 2s, 4s plus jitter
BACKOFF_MAX_SECS = 20.0      # cap for a single wait, including Retry-After
CONNECT_TIMEOUT_SECS = 5.0
CALL_TIMEOUT_SECS = 75.0     # per batched call
TOTAL_BUDGET_SECS = 240.0    # whole document; stays under the serverless function limit
MAX_CONCURRENCY = 6          # simultaneous LLM calls per run
PER_KEY_CONCURRENCY = 3      # simultaneous calls on one key, so reviewers sharing a key wait their turn
MAX_REVIEWERS = 3            # reviewers per run, across all keys
MAX_OUTPUT_TOKENS = 16000

# ── Up-front size limits ─────────────────────────────────────────────────────
MAX_DOCUMENT_CHARS = 60_000   # about 25 pages; what three models can finish in the budget
MAX_CLAUSES = 60
