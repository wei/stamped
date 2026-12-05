import json
from pathlib import Path

import pytest

from stamped_labels.markup import NotMarkupSummary, parse_letter, parse_variant
from stamped_labels.pdftext import scrub_authors

FX = Path(__file__).parent / "fixtures"


def texts(doc):
    return {v: (FX / f"{doc}.{v}.txt").read_text() for v in ("layout", "raw")}


def test_letter_11843731_expected():
    ms, info = parse_letter(texts("11843731"), "11843731")
    assert [m.to_dict() for m in ms] == json.loads((FX / "11843731.expected.json").read_text())
    assert info["agree"] and info["variant"] == "layout"


@pytest.mark.parametrize("variant", ["layout", "raw"])
def test_each_variant_alone(variant):
    ms = parse_variant(texts("11843731")[variant], "11843731", variant)
    exp = json.loads((FX / "11843731.expected.json").read_text())
    assert [(m.subject, m.page, m.comment) for m in ms] == [(e["subject"], e["page"], e["comment"]) for e in exp]


def test_no_author_field():
    ms, _ = parse_letter(texts("11843731"), "11843731")
    assert all("author" not in {k.lower() for k in m.to_dict()} for m in ms)


def test_scrub_keeps_layout_columns():
    line = "      Author: Jane Q Reviewer        remain) is not shown"
    out = scrub_authors(line)
    assert "Jane" not in out and len(out) == len(line) and out.endswith("remain) is not shown")
    assert scrub_authors("Author: Jane Q Reviewer\nX: 1 in") == "Author:                \nX: 1 in"


def test_other_formats_are_reported_not_guessed():
    with pytest.raises(NotMarkupSummary) as e:
        parse_letter({"layout": "CORRECTION NOTICE\nPlease revise", "raw": "x"}, "1")
    assert e.value.kind == "other"
    with pytest.raises(NotMarkupSummary) as e:
        parse_letter({"layout": "  \n\f", "raw": ""}, "1")
    assert e.value.kind == "scanned"
