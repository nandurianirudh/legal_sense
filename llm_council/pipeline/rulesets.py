"""Rule sets ("golden clause" libraries) loaded by document type.

Each rule set is a JSON file in ``llm_council/rulesets/``. Adding a new
document type (rental, NDA, employment, freelance) means adding a file, with
no code changes.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel, Field, model_validator

RULESET_DIR = Path(__file__).resolve().parent.parent / "rulesets"
DEFAULT_RULESET = "b2b_services"
_ID_RE = re.compile(r"^[a-z0-9_]{1,40}$")


class ClauseType(BaseModel):
    name: str = Field(min_length=1)
    definition: str = Field(min_length=1)
    example: str = ""
    # Where the fair norm depends on local law (deposit caps, notice periods,
    # non-competes), say so here; the prompt tells models not to assume a country.
    jurisdiction_note: str = ""


class RuleSet(BaseModel):
    id: str
    name: str
    description: str = ""
    jurisdiction: str = "general"
    # Whose side the scores are from, e.g. "the tenant". Scores still measure
    # distance from terms that are fair to both parties.
    reviewing_party: str = "the party reviewing the contract"
    # Words that suggest a document is of this type, used by the UI to preselect it.
    keywords: list[str] = Field(default_factory=list)
    clause_types: list[ClauseType] = Field(min_length=1)

    @model_validator(mode="after")
    def _unique(self) -> "RuleSet":
        names = [c.name for c in self.clause_types]
        if len(set(names)) != len(names):
            raise ValueError("clause type names must be unique")
        return self

    @property
    def type_names(self) -> list[str]:
        return [c.name for c in self.clause_types]

    def for_prompt(self) -> list[dict]:
        return [c.model_dump(exclude_defaults=True) for c in self.clause_types]


class UnknownRuleSet(ValueError):
    pass


def available_rulesets() -> list[str]:
    return sorted(p.stem for p in RULESET_DIR.glob("*.json"))


@lru_cache(maxsize=16)
def load_ruleset(ruleset_id: str = DEFAULT_RULESET) -> RuleSet:
    if not _ID_RE.match(ruleset_id or ""):
        raise UnknownRuleSet(f"Invalid rule set id: {ruleset_id!r}")
    path = RULESET_DIR / f"{ruleset_id}.json"
    if not path.is_file():
        raise UnknownRuleSet(f"Unknown rule set: {ruleset_id}. Available: {', '.join(available_rulesets())}")
    rs = RuleSet.model_validate(json.loads(path.read_text(encoding="utf-8")))
    if rs.id != ruleset_id:
        raise UnknownRuleSet(f"Rule set file {path.name} declares id {rs.id!r}")
    return rs
