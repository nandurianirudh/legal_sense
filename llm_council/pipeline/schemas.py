"""Pydantic models for every step of the pipeline.

LLM-facing models (``*Output``) double as the JSON schema sent to the model
and as the validator for its reply. Validators that need run-time facts
(the clause ids in a batch, the rule set's clause types) read them from the
validation context.
"""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationInfo, field_validator, model_validator

RiskLevel = Literal["none", "low", "medium", "high", "unknown"]
Resolution = Literal["consensus", "council", "arbitration", "single_model", "fallback", "failed"]
SegmentKind = Literal["clause", "annex", "toc", "preamble"]


def risk_level_for(score: float | None, clause_type: str | None) -> RiskLevel:
    """One mapping used everywhere: 0 to <4 low, 4 to <8 medium, 8 to 10 high.

    A clause that fits no rule set type is "none" (not covered) only while its
    score is low; a risky clause outside the checklist still shows its level.
    """
    if score is None:
        return "unknown"
    if clause_type is None and score < 4:
        return "none"
    if score < 4:
        return "low"
    if score < 8:
        return "medium"
    return "high"


# ── Segmentation ─────────────────────────────────────────────────────────────

class Span(BaseModel):
    start: int = Field(ge=0)
    end: int = Field(ge=0)


class Segment(BaseModel):
    """A piece of the original text, stored as offsets only."""

    id: str
    kind: SegmentKind
    start: int = Field(ge=0)
    end: int = Field(ge=0)
    number: str | None = None        # "4.2", "7", "Schedule A"
    heading: str | None = None
    tables: list[Span] = Field(default_factory=list)   # table blocks inside this segment
    part: int | None = None          # set when an oversized clause was split

    def text(self, document: str) -> str:
        return document[self.start:self.end]


class SegmentationChecks(BaseModel):
    coverage: float                  # clause chars / main-body chars (whitespace ignored)
    numbered_headings: int
    numbering_ok: bool
    numbering_issues: list[str] = Field(default_factory=list)
    oversize_clauses: list[str] = Field(default_factory=list)
    rejoin_ok: bool
    annexes: int = 0
    tables: int = 0


class SegmentationResult(BaseModel):
    method: Literal["rules", "llm", "rules_unverified"]
    passed: bool                     # all guardrails passed
    reasons: list[str] = Field(default_factory=list)   # why the LLM fallback was used
    checks: SegmentationChecks
    segments: list[Segment]

    @property
    def clauses(self) -> list[Segment]:
        return [s for s in self.segments if s.kind in ("clause", "annex")]


class BoundaryItem(BaseModel):
    start_line: int = Field(ge=1, description="1-based line number where this unit starts")
    kind: SegmentKind
    number: str | None = Field(description="Clause number as printed, or null")
    heading: str | None = Field(description="Clause heading as printed, or null")


class BoundaryOutput(BaseModel):
    """LLM fallback: clause boundaries only, never rewritten text."""

    boundaries: list[BoundaryItem]

    @model_validator(mode="after")
    def _ordered(self, info: ValidationInfo) -> "BoundaryOutput":
        lines = [b.start_line for b in self.boundaries]
        if not lines:
            raise ValueError("at least one boundary is required")
        if lines != sorted(set(lines)):
            raise ValueError("start_line values must be strictly increasing")
        max_line = (info.context or {}).get("max_line")
        if max_line and lines[-1] > max_line:
            raise ValueError(f"start_line must be at most {max_line}")
        return self


# ── Analysis, council and arbitration ───────────────────────────────────────

def _check_type(v: str | None, info: ValidationInfo) -> str | None:
    allowed = (info.context or {}).get("allowed_types")
    if v is not None and allowed is not None and v not in allowed:
        raise ValueError(f"clause_type must be one of {allowed} or null")
    return v


def _check_ids(items: list[Any], info: ValidationInfo) -> None:
    expected = (info.context or {}).get("expected_ids")
    if expected is None:
        return
    got = [i.clause_id for i in items]
    missing = [i for i in expected if i not in got]
    extra = [i for i in got if i not in expected]
    dupes = sorted({i for i in got if got.count(i) > 1})
    if missing or extra or dupes:
        raise ValueError(f"clause ids must match the input exactly. missing={missing} extra={extra} duplicated={dupes}")


class ClauseAssessment(BaseModel):
    clause_id: str
    clause_type: str | None = Field(description="Exactly one rule set clause type, or null if none applies")
    risk_score: float = Field(ge=0, le=10, description="0 = no risk, 10 = extreme exposure")
    balanced: bool = Field(description="True if obligations are reasonably even for both parties")
    confidence: float = Field(ge=0, le=1)
    key_risks: list[str] = Field(description="Short phrases naming the main risks; empty if none")
    rationale: str = Field(description="Two to four sentences explaining the score")
    business_risk_if_ignored: str | None = Field(description="Plain-English consequence; null when risk_score < 4")
    suggested_correction: str | None = Field(description="Minimal redraft of the clause; null when risk_score < 4")

    _type = field_validator("clause_type")(_check_type)


class AnalysisOutput(BaseModel):
    assessments: list[ClauseAssessment]

    @model_validator(mode="after")
    def _ids(self, info: ValidationInfo) -> "AnalysisOutput":
        _check_ids(self.assessments, info)
        return self


class CouncilRevision(ClauseAssessment):
    review_note: str = Field(description="One sentence on what changed after reading the other analyses, or why nothing did")


class CouncilOutput(BaseModel):
    revisions: list[CouncilRevision]

    @model_validator(mode="after")
    def _ids(self, info: ValidationInfo) -> "CouncilOutput":
        _check_ids(self.revisions, info)
        return self


class ArbitrationVerdict(BaseModel):
    clause_id: str
    clause_type: str | None
    risk_score: float = Field(ge=0, le=10)
    confidence: float = Field(ge=0, le=1)
    key_risks: list[str]
    rationale: str
    business_risk_if_ignored: str | None
    suggested_correction: str | None

    _type = field_validator("clause_type")(_check_type)


class ArbitrationOutput(BaseModel):
    verdicts: list[ArbitrationVerdict]

    @model_validator(mode="after")
    def _ids(self, info: ValidationInfo) -> "ArbitrationOutput":
        _check_ids(self.verdicts, info)
        return self


# ── Final report ─────────────────────────────────────────────────────────────

class ClauseResult(BaseModel):
    clause_id: str
    number: str | None
    heading: str | None
    start: int
    end: int
    text: str
    in_annex: bool = False
    clause_type: str | None
    risk_score: float | None
    risk_level: RiskLevel
    confidence: float | None
    balanced: bool | None = None
    key_risks: list[str] = Field(default_factory=list)
    rationale: str | None
    business_risk_if_ignored: str | None = None
    suggested_correction: str | None = None
    resolution: Resolution
    model_scores: dict[str, float | None] = Field(default_factory=dict)
    error: str | None = None


class ReportSummary(BaseModel):
    clauses: int
    by_level: dict[str, int]
    average_score: float | None   # over clauses with a risk level (low, medium or high)
    overall_level: RiskLevel


class Report(BaseModel):
    ruleset_id: str
    models: list[str]
    judge: str | None = None          # the reviewer the user picked to judge, if any
    segmentation: SegmentationResult
    clauses: list[ClauseResult]
    summary: ReportSummary
    warnings: list[str] = Field(default_factory=list)
    llm_calls: int
    duration_secs: float


# ── Progress events (streamed to the browser later) ─────────────────────────

EventType = Literal["stage", "progress", "warning", "result", "error"]
Stage = Literal["segment", "analyze", "council", "arbitrate", "finalize"]


class PipelineEvent(BaseModel):
    type: EventType
    stage: Stage | None = None
    message: str
    data: dict[str, Any] | None = None
