"""Split a contract into clauses, storing character offsets only.

The rules-based splitter runs first and costs no LLM calls. Its result is
used only when every guardrail passes:

1. Coverage: clauses cover at least ``MIN_COVERAGE`` of the main body
   (table of contents and annexes excluded, tables included).
2. Numbering: at least ``MIN_NUMBERED_HEADINGS`` numbered headings that run in
   order (1, 2, 3 / 4.1, 4.2) with no gaps or jumps.
3. Size: no clause over ``MAX_CLAUSE_CHARS`` (tables not counted) after trying
   to split it on paragraphs, subheadings, bullets or sentence ends. Pieces
   under ``MIN_CLAUSE_CHARS`` are merged into a neighbour.
4. Exact rejoin: the segments rejoin to exactly the original text.

If any check fails, one LLM call returns clause *boundaries* (line numbers),
never rewritten text, and the same size guardrails are applied to its result.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from . import config
from .schemas import (BoundaryOutput, Segment, SegmentationChecks, SegmentationResult,
                      SegmentKind, Span)

# ── Line handling ────────────────────────────────────────────────────────────


@dataclass
class Line:
    idx: int
    start: int
    end: int          # exclusive, includes the newline
    text: str         # without the newline

    @property
    def blank(self) -> bool:
        return not self.text.strip()


def split_lines(text: str) -> list[Line]:
    lines, pos = [], 0
    for i, raw in enumerate(text.splitlines(keepends=True)):
        lines.append(Line(i, pos, pos + len(raw), raw.rstrip("\r\n")))
        pos += len(raw)
    return lines


def _nonspace(s: str) -> int:
    return len(s) - sum(1 for ch in s if ch.isspace())


# ── Patterns ─────────────────────────────────────────────────────────────────

_TOC_HEADER = re.compile(r"^\s*(table\s+of\s+)?contents\s*$", re.I)
_TOC_ENTRY = re.compile(r"^.{2,}?(\.{4,}|…{2,})\s*\d{1,4}\s*$")
_NUMBERED = re.compile(
    r"^\s*(?P<prefix>(?:section|clause|article)\s+)?"
    r"(?P<num>\d{1,3}(?:\.\d{1,3})*)(?P<dot>\.)?(?=\s|$)\s*(?P<rest>.*)$",
    re.I,
)
_ANNEX = re.compile(
    r"^\s*(?P<word>ANNEX(?:URE)?|SCHEDULE|EXHIBIT|APPENDIX|ATTACHMENT|Annex(?:ure)?|Schedule|Exhibit|Appendix|Attachment)"
    r"(?:\s+(?P<label>[A-Z0-9]{1,4}|[IVX]{1,5}))?\s*(?:[:.\-–—]\s*(?P<title>.{0,80}))?\s*$"
)
_BULLET = re.compile(r"^\s*(?:[•\-\*▪◦●]|o\s|\(?[a-z]\)|\(?[ivx]{1,4}\)|\d{1,2}[.)])\s*")
_SENTENCE_END = re.compile(r"[.;:!?)\]\"”]\s*$")


def _is_table_line(s: str) -> bool:
    if "\t" in s.strip():
        return True
    if s.count("|") >= 2:
        return True
    return len(re.findall(r"\S\s{3,}(?=\S)", s.strip())) >= 2


def _heading_from_rest(rest: str) -> str | None:
    rest = rest.strip()
    if not rest:
        return None
    if len(rest) <= 100 and not rest.endswith((".", ";", ",")):
        return rest
    if rest.isupper() and len(rest) <= 100:
        return rest.rstrip(".")
    # Inline style: "Term. This Agreement shall ..."
    m = re.match(r"^([A-Z][^.]{1,60})\.\s", rest)
    return m.group(1) if m else None


# ── Numbered heading detection ──────────────────────────────────────────────


@dataclass
class Heading:
    line: int
    path: list[int]
    label: str
    heading: str | None
    style: tuple


def _parse_numbered(line: Line) -> tuple[list[int], tuple, str, str] | None:
    m = _NUMBERED.match(line.text)
    if not m:
        return None
    rest = m.group("rest")
    if rest and not (rest[0].isalpha() or rest[0] in "(\"“'"):
        return None          # "30 %", "2 - 4" and similar are not headings
    parts = [int(p) for p in m.group("num").split(".")]
    zero_suffix = len(parts) == 2 and parts[1] == 0
    if zero_suffix:
        parts = parts[:1]
    prefix = (m.group("prefix") or "").strip().lower()
    label = ((m.group("prefix") or "") + m.group("num")).strip()
    style = (prefix, zero_suffix)
    return parts, style, label, rest


def _successor(prev: list[int] | None, cand: list[int]) -> tuple[bool, int]:
    """Is ``cand`` a plausible next heading after ``prev``? Returns (ok, jump)."""
    j = config.MAX_NUMBER_JUMP
    if prev is None:
        ok = len(cand) == 1 and 1 <= cand[0] <= 1 + j
        return ok, (cand[0] - 1 if ok else 0)
    # first child: 4 -> 4.1
    if len(cand) == len(prev) + 1 and cand[:-1] == prev and 1 <= cand[-1] <= 1 + j:
        return True, cand[-1] - 1
    # sibling or ancestor's sibling: 4.2 -> 4.3, 4.2 -> 5
    for depth in range(len(prev), 0, -1):
        if len(cand) == depth and cand[:-1] == prev[:depth - 1]:
            step = cand[-1] - prev[depth - 1]
            if 1 <= step <= 1 + j:
                return True, step - 1
    return False, 0


def find_headings(lines: list[Line], skip: set[int]) -> tuple[list[Heading], list[str]]:
    headings: list[Heading] = []
    issues: list[str] = []
    top_style: tuple | None = None
    prev: list[int] | None = None
    for line in lines:
        if line.idx in skip or line.blank:
            continue
        parsed = _parse_numbered(line)
        if not parsed:
            continue
        path, style, label, rest = parsed
        if len(path) == 1:
            if top_style is None:
                if path[0] != 1 and prev is None and path[0] > 1 + config.MAX_NUMBER_JUMP:
                    continue
                top_style = style
            elif style != top_style:
                continue          # "1." list item inside a "1.0"-style document
        elif top_style is not None and style[0] != top_style[0]:
            continue
        ok, jump = _successor(prev, path)
        if not ok:
            continue
        if jump:
            issues.append(f"numbering jumps to {label}")
        headings.append(Heading(line.idx, path, label, _heading_from_rest(rest), style))
        prev = path
    return headings, issues


# ── Region detection: table of contents, annexes, tables ────────────────────


def find_toc(lines: list[Line]) -> set[int]:
    toc: set[int] = set()
    i = 0
    while i < len(lines):
        is_header = bool(_TOC_HEADER.match(lines[i].text))
        if is_header or _TOC_ENTRY.match(lines[i].text):
            j, entries = i + (1 if is_header else 0), 0
            last = i
            while j < len(lines) and (lines[j].blank or _TOC_ENTRY.match(lines[j].text)):
                if not lines[j].blank:
                    entries += 1
                    last = j
                j += 1
            if entries >= 3 or (is_header and entries >= 1):
                toc.update(range(i, last + 1))
                i = last + 1
                continue
        i += 1
    return toc


def find_annexes(lines: list[Line], after_line: int, skip: set[int]) -> list[tuple[int, str]]:
    out = []
    for line in lines:
        if line.idx <= after_line or line.idx in skip:
            continue
        m = _ANNEX.match(line.text)
        if m:
            label = " ".join(x for x in (m.group("word").title(), m.group("label")) if x)
            out.append((line.idx, label))
    return out


def find_tables(lines: list[Line], lo: int, hi: int) -> list[tuple[int, int]]:
    """Runs of at least two table-like lines in [lo, hi), as (first, last) line indexes."""
    runs, i = [], lo
    while i < hi:
        if _is_table_line(lines[i].text):
            j = i
            while j + 1 < hi and _is_table_line(lines[j + 1].text):
                j += 1
            if j > i:
                runs.append((i, j))
            i = j + 1
        else:
            i += 1
    return runs


# ── Units, merging and splitting ────────────────────────────────────────────


@dataclass
class Unit:
    kind: SegmentKind
    first: int                   # first line index
    last: int                    # last line index (inclusive)
    number: str | None = None
    heading: str | None = None
    part: int | None = None
    tables: list[tuple[int, int]] = field(default_factory=list)


def _span(lines: list[Line], u: Unit) -> tuple[int, int]:
    return lines[u.first].start, lines[u.last].end


def _body_len(lines: list[Line], text: str, u: Unit) -> int:
    s, e = _span(lines, u)
    n = _nonspace(text[s:e])
    for a, b in u.tables:
        n -= _nonspace(text[lines[a].start:lines[b].end])
    return n


def _merge_small(units: list[Unit], lines: list[Line], text: str) -> list[Unit]:
    """Merge clause pieces under MIN_CLAUSE_CHARS into a neighbouring clause."""
    out: list[Unit] = []
    pending: Unit | None = None          # small unit waiting to merge forward
    for u in units:
        if pending is not None:
            if u.kind == pending.kind:
                u = Unit(u.kind, pending.first, u.last, u.number, u.heading or pending.heading, u.part)
                pending = None
            else:
                out.append(pending)
                pending = None
        if u.kind in ("clause", "annex") and _nonspace(text[slice(*_span(lines, u))]) < config.MIN_CLAUSE_CHARS:
            pending = u
            continue
        out.append(u)
    if pending is not None:
        if out and out[-1].kind == pending.kind:
            prev = out[-1]
            out[-1] = Unit(prev.kind, prev.first, pending.last, prev.number, prev.heading, prev.part)
        else:
            out.append(pending)
    return out


def _cut_priorities(lines: list[Line], u: Unit, table_lines: set[int]) -> dict[int, int]:
    """Line indexes where a piece may start, with a priority (lower is better)."""
    cuts: dict[int, int] = {}
    for i in range(u.first + 1, u.last + 1):
        if i in table_lines and i - 1 in table_lines:
            continue                         # never cut inside a table
        line, prev = lines[i], lines[i - 1]
        if line.blank:
            continue
        prev_ends = prev.blank or bool(_SENTENCE_END.search(prev.text))
        if prev.blank:
            p = 0                            # paragraph break
        elif (prev_ends and len(line.text.strip()) <= 60 and line.text.strip()[:1].isupper()
              and not _SENTENCE_END.search(line.text) and not _BULLET.match(line.text)):
            p = 1                            # unnumbered subheading
        elif _BULLET.match(line.text) and prev_ends:
            p = 2                            # list item after a finished line
        elif prev_ends:
            p = 3                            # sentence end
        elif _BULLET.match(line.text):
            p = 4                            # list item
        else:
            continue
        cuts[i] = p
    return cuts


def _split_oversize(u: Unit, lines: list[Line], text: str) -> list[Unit] | None:
    """Split an oversized unit into pieces that fit, or return None."""
    table_lines = {i for a, b in u.tables for i in range(a, b + 1)}
    cuts = _cut_priorities(lines, u, table_lines)

    def piece_len(a: int, b: int) -> int:
        n = _nonspace(text[lines[a].start:lines[b].end])
        return n - sum(_nonspace(lines[i].text) for i in range(a, b + 1) if i in table_lines)

    for level in range(5):
        allowed = sorted(i for i, p in cuts.items() if p <= level)
        pieces, start, ok = [], u.first, True
        while start <= u.last:
            if piece_len(start, u.last) <= config.MAX_CLAUSE_CHARS:
                pieces.append((start, u.last))
                break
            fits = [c for c in allowed if c > start and piece_len(start, c - 1) <= config.MAX_CLAUSE_CHARS]
            if not fits:
                ok = False
                break
            end = fits[-1]
            pieces.append((start, end - 1))
            start = end
        if ok and len(pieces) > 1:
            out = []
            for n, (a, b) in enumerate(pieces, 1):
                tabs = [(x, y) for x, y in u.tables if a <= x <= b]
                out.append(Unit(u.kind, a, b, u.number, u.heading, n, tabs))
            return out
    return None


# ── Building and checking a segmentation ────────────────────────────────────


def _units_from_boundaries(lines: list[Line], bounds: list[tuple[int, SegmentKind, str | None, str | None]]) -> list[Unit]:
    bounds = sorted(bounds, key=lambda b: b[0])
    if not bounds or bounds[0][0] != 0:
        bounds.insert(0, (0, "preamble", None, None))
    units = []
    for k, (first, kind, number, heading) in enumerate(bounds):
        last = (bounds[k + 1][0] - 1) if k + 1 < len(bounds) else len(lines) - 1
        if last >= first:
            units.append(Unit(kind, first, last, number, heading))
    return units


def _finish(text: str, lines: list[Line], units: list[Unit], method: str,
            numbered: int, numbering_issues: list[str]) -> SegmentationResult:
    units = _merge_small(units, lines, text)
    sized: list[Unit] = []
    oversize: list[str] = []
    n_tables = 0
    for u in units:
        if u.kind in ("clause", "annex"):
            u.tables = find_tables(lines, u.first, u.last + 1)
            n_tables += len(u.tables)
            if _body_len(lines, text, u) > config.MAX_CLAUSE_CHARS:
                split = _split_oversize(u, lines, text)
                if split is None:
                    oversize.append(u.number or u.heading or f"line {u.first + 1}")
                    sized.append(u)
                else:
                    sized.extend(_merge_small(split, lines, text))
                continue
        sized.append(u)

    segments: list[Segment] = []
    for n, u in enumerate(sized, 1):
        s, e = _span(lines, u)
        segments.append(Segment(
            id=f"C{n}", kind=u.kind, start=s, end=e, number=u.number, heading=u.heading,
            part=u.part, tables=[Span(start=lines[a].start, end=lines[b].end) for a, b in u.tables],
        ))
    # Number clause ids densely in reading order; other segments keep an S prefix.
    c = 0
    for seg in segments:
        if seg.kind in ("clause", "annex"):
            c += 1
            seg.id = f"C{c}"
        else:
            seg.id = f"S{segments.index(seg) + 1}"

    rejoin_ok = (
        "".join(text[s.start:s.end] for s in segments) == text
        and all(a.end == b.start for a, b in zip(segments, segments[1:]))
        and (not segments or (segments[0].start == 0 and segments[-1].end == len(text)))
    )
    body = sum(_nonspace(text[s.start:s.end]) for s in segments if s.kind in ("clause", "preamble"))
    in_clauses = sum(_nonspace(text[s.start:s.end]) for s in segments if s.kind == "clause")
    coverage = in_clauses / body if body else 0.0

    checks = SegmentationChecks(
        coverage=round(coverage, 4),
        numbered_headings=numbered,
        numbering_ok=not numbering_issues,
        numbering_issues=numbering_issues,
        oversize_clauses=oversize,
        rejoin_ok=rejoin_ok,
        annexes=sum(1 for s in segments if s.kind == "annex" and s.part in (None, 1)),
        tables=n_tables,
    )
    reasons = []
    if method == "rules":
        if numbered < config.MIN_NUMBERED_HEADINGS:
            reasons.append(f"only {numbered} numbered headings found")
        if coverage < config.MIN_COVERAGE:
            reasons.append(f"numbered clauses cover {coverage:.0%} of the main body, below {config.MIN_COVERAGE:.0%}")
        reasons.extend(numbering_issues)
    if oversize:
        reasons.append(f"{len(oversize)} {'clause' if len(oversize) == 1 else 'clauses'} over {config.MAX_CLAUSE_CHARS} characters could not be split: {', '.join(oversize)}")
    if not rejoin_ok:
        reasons.append("segments do not rejoin to the original text")
    return SegmentationResult(method=method, passed=not reasons, reasons=reasons, checks=checks, segments=segments)


def segment_by_rules(text: str) -> SegmentationResult:
    lines = split_lines(text)
    if not lines:
        return _finish(text, lines, [], "rules", 0, [])
    toc = find_toc(lines)
    headings, issues = find_headings(lines, toc)
    first_heading = headings[0].line if headings else len(lines)
    annexes = find_annexes(lines, first_heading, toc)
    annex_start = annexes[0][0] if annexes else len(lines)
    headings = [h for h in headings if h.line < annex_start]

    bounds: list[tuple[int, SegmentKind, str | None, str | None]] = []
    if toc:
        bounds.append((min(toc), "toc", None, "Contents"))
        after = max(toc) + 1
        if after < len(lines) and after not in {h.line for h in headings}:
            bounds.append((after, "preamble", None, None))
    bounds += [(h.line, "clause", h.label, h.heading) for h in headings]
    bounds += [(line, "annex", label, label) for line, label in annexes]
    units = _units_from_boundaries(lines, bounds)
    return _finish(text, lines, units, "rules", len(headings), issues)


def numbered_lines(text: str) -> tuple[str, int]:
    lines = split_lines(text)
    return "\n".join(f"{l.idx + 1:04d}| {l.text}" for l in lines), len(lines)


def segment_from_boundaries(text: str, output: BoundaryOutput) -> SegmentationResult:
    lines = split_lines(text)
    bounds = [(b.start_line - 1, b.kind, b.number, b.heading) for b in output.boundaries
              if 0 <= b.start_line - 1 < len(lines)]
    units = _units_from_boundaries(lines, bounds)
    numbered = sum(1 for b in output.boundaries if b.kind == "clause" and b.number)
    return _finish(text, lines, units, "llm", numbered, [])


SEGMENTATION_SYSTEM = """You split legal documents into clauses.
You receive the document as numbered lines ("0001| text"). Return the line number where each unit starts.
Never rewrite, summarise or quote the text: return boundaries only.

Unit kinds:
- "toc": a table of contents.
- "preamble": title, parties, recitals or other text before the first clause.
- "clause": one operative clause or sub-clause. Start a new clause at each numbered or clearly headed clause.
  A clause should usually be under 250 words. Split long sections at their subheadings.
- "annex": an annex, schedule, exhibit or appendix (start one at each of their headings).

Rules: start_line values are strictly increasing. The first unit starts at line 1.
Give the clause number exactly as printed (or null) and the heading as printed (or null)."""
