from pipeline import config
from pipeline.schemas import BoundaryItem, BoundaryOutput
from pipeline.segmentation import segment_by_rules, segment_from_boundaries, split_lines

LOREM = ("The Supplier shall perform the services with reasonable skill and care and in accordance "
         "with good industry practice. ")


def rejoins(text, result):
    return "".join(text[s.start:s.end] for s in result.segments) == text


def test_simple_contract_uses_rules(simple_text):
    r = segment_by_rules(simple_text)
    assert r.method == "rules" and r.passed, r.reasons
    assert [c.number for c in r.clauses] == ["1", "2", "3", "4"]
    assert [c.heading for c in r.clauses] == ["TERM", "PAYMENT TERMS", "INDEMNIFICATION", "TERMINATION"]
    assert r.checks.rejoin_ok and rejoins(simple_text, r)
    assert r.checks.coverage >= config.MIN_COVERAGE


def test_real_sla_fails_numbering_check_and_skips_toc(sla_text):
    r = segment_by_rules(sla_text)
    assert not r.passed
    # The source document itself skips 8.3 and 8.5, so the rules path must not be trusted.
    assert any("8.4" in reason for reason in r.reasons)
    assert r.segments[1].kind == "toc"
    assert rejoins(sla_text, r)
    # List items "1." "2." inside section 5.0 and "5 years" table rows are not headings.
    assert all(c.number.endswith(".0") or "." in c.number for c in r.clauses)
    # The 6,500 character section 5.0 is split into pieces under the limit.
    assert not r.checks.oversize_clauses
    assert sum(1 for c in r.clauses if c.number == "5.0") > 1


def test_nested_numbering_annex_and_table():
    text = (
        "MASTER SERVICES AGREEMENT\n\n"
        "1. DEFINITIONS\nIn this Agreement the following terms have the meanings set out below.\n"
        "1.1 Services\nThe services described in Schedule A, including all deliverables.\n"
        "1.2 Fees\nThe fees set out in Schedule A, payable in accordance with clause 3.\n"
        "2. TERM\nThis Agreement starts on the Effective Date and continues for two years.\n"
        "(a) either party may renew it by written notice;\n(b) renewal terms are agreed in writing.\n"
        "3. PAYMENT\nInvoices are payable within thirty days of receipt by the Customer.\n"
        "Tier        Monthly fee     Hours\n"
        "Basic       1,000           10\n"
        "Premium     2,500           40\n"
        "\nSCHEDULE A - FEES AND SERVICES\nThe Supplier provides managed IT support at the fees below.\n"
    )
    r = segment_by_rules(text)
    assert r.passed, r.reasons
    assert [c.number for c in r.clauses if c.kind == "clause"] == ["1", "1.1", "1.2", "2", "3"]
    annex = [c for c in r.clauses if c.kind == "annex"]
    assert len(annex) == 1 and annex[0].number == "Schedule A"
    payment = next(c for c in r.clauses if c.number == "3")
    assert len(payment.tables) == 1
    assert "Premium" in text[payment.tables[0].start:payment.tables[0].end]
    assert r.checks.tables == 1 and r.checks.annexes == 1
    assert rejoins(text, r)


def test_oversized_clause_is_split_on_paragraphs():
    para = LOREM * 6                      # about 660 characters
    text = f"1. SERVICES\n{para}\n\n{para}\n\n{para}\n2. FEES\nFees are payable monthly in arrears.\n"
    r = segment_by_rules(text)
    assert r.passed, r.reasons
    parts = [c for c in r.clauses if c.number == "1"]
    assert len(parts) >= 2 and [p.part for p in parts] == list(range(1, len(parts) + 1))
    for p in parts:
        body = text[p.start:p.end]
        assert len("".join(body.split())) <= config.MAX_CLAUSE_CHARS
    assert rejoins(text, r)


def test_unsplittable_clause_fails_size_check():
    text = "1. SERVICES\n" + ("word " * 400) + "\n2. FEES\nFees are payable monthly in arrears.\n"
    r = segment_by_rules(text)
    assert not r.passed
    assert r.checks.oversize_clauses == ["1"]


def test_tiny_heading_only_clause_is_merged():
    text = ("1. GENERAL\n1.1 Notices\nNotices must be in writing and sent to the addresses above.\n"
            "1.2 Assignment\nNeither party may assign this Agreement without consent.\n")
    r = segment_by_rules(text)
    assert r.passed, r.reasons
    assert [c.number for c in r.clauses] == ["1.1", "1.2"]
    assert r.clauses[0].start == 0


def test_unnumbered_document_needs_llm():
    text = "This agreement is between A and B.\n\n" + LOREM * 3 + "\n\nThe parties agree as follows.\n"
    r = segment_by_rules(text)
    assert not r.passed
    assert any("numbered headings" in reason for reason in r.reasons)


def test_low_coverage_needs_llm():
    preamble = ("RECITALS\n" + LOREM * 4 + "\n\n") * 4
    text = preamble + "1. TERM\nOne year.\n2. FEES\nFees are payable monthly in arrears by the Customer.\n"
    r = segment_by_rules(text)
    assert not r.passed
    assert any("cover" in reason for reason in r.reasons)


def test_llm_boundaries_are_applied_with_guardrails(sla_text):
    lines = split_lines(sla_text)
    starts = [i for i, l in enumerate(lines) if l.text[:4].rstrip() in
              {f"{n}.0" for n in range(1, 10)} or l.text.startswith(("8.", "10.0", "11.0", "12.0", "13.0"))]
    toc_end = next(i for i, l in enumerate(lines) if l.text.startswith("1.0 Service Level Agreement Overview")
                   and "...." not in l.text)
    bounds = [BoundaryItem(start_line=1, kind="preamble", number=None, heading=None),
              BoundaryItem(start_line=4, kind="toc", number=None, heading="Contents")]
    bounds += [BoundaryItem(start_line=i + 1, kind="clause", number=lines[i].text.split()[0], heading=None)
               for i in starts if i >= toc_end]
    r = segment_from_boundaries(sla_text, BoundaryOutput(boundaries=bounds))
    assert r.method == "llm"
    assert r.checks.rejoin_ok and rejoins(sla_text, r)
    assert not r.checks.oversize_clauses
