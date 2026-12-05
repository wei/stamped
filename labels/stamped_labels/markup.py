"""Parse Bluebeam "Markup Summary" letters (pdftotext output) into Markup records.

Two text variants exist: `-layout` keeps the right-hand comment column on the same lines as the
fields; `-raw` keeps reading order but puts each group header ("Subject text (1)") after the
comment. Both are parsed; `parse_letter` picks the one where every markup has a comment.
The Author field is never kept.
"""
import re
from dataclasses import asdict, dataclass
from datetime import datetime

# Header may wrap: "3043024-LU Plan Set - Land Use_City Light Review.pdf Markup\nSummary 06-27-2025"
HEADER = re.compile(
    r"^[ \t]*(?P<permit>\d{6,7}-[A-Z]{2})[ \t]+(?P<file>.+?\.pdf)[ \t]+Markup\s+Summary[ \t]+(?P<date>\d\d-\d\d-\d{4})[ \t]*$",
    re.M | re.I)
FIELDS = {  # Bluebeam column label -> Markup attribute (None = recognised but dropped)
    "Subject": "subject", "Page Index": "page", "Author": None, "X": "x_in", "Y": "y_in",
    "Layer": "layer", "Review Type": "review_type",
    # other Bluebeam columns some letters may carry; recognised so they never leak into comments
    "Page Label": None, "Date": None, "Status": None, "Color": None, "Label": None,
    "Checkmark": None, "Space": None, "Lock": None, "Comments": None,
}
_KEYS = "|".join(sorted(map(re.escape, FIELDS), key=len, reverse=True))
FIELD = re.compile(rf"^(?P<indent>[ \t]*)(?P<key>{_KEYS}):(?:[ \t]?(?P<val>.*))?$")
GROUP = re.compile(r"^(?P<name>\S.*?) \((?P<n>\d+)\)[ \t]*$")
GAP = re.compile(r"[ \t]{3,}")


@dataclass
class Markup:
    permit: str
    docId: str
    discipline: str
    date: str          # ISO yyyy-mm-dd of the summary
    subject: str
    page: int | None
    x_in: float | None
    y_in: float | None
    layer: str
    review_type: str
    comment: str

    def to_dict(self):
        return asdict(self)


class NotMarkupSummary(Exception):
    """Text is not a Bluebeam Markup Summary (kind is 'scanned' or 'other')."""

    def __init__(self, kind, first_line):
        super().__init__(f"{kind}: {first_line!r}")
        self.kind, self.first_line = kind, first_line


class ParseError(Exception):
    pass


def ws(s):
    return " ".join(s.split())


def _num(v, cast):
    m = re.search(r"-?\d+(?:\.\d+)?", v or "")
    return cast(m[0]) if m else None


def header(text):
    m = HEADER.search(text)
    if not m:
        first = next((l.strip() for l in text.splitlines() if l.strip()), "")
        raise NotMarkupSummary("scanned" if not first else "other", first[:120])
    if not re.search(r"^[ \t]*Subject:", text, re.M):
        raise NotMarkupSummary("other", m[0].strip()[:120])
    discipline = m["file"].rsplit("_", 1)[-1][:-4].strip() if "_" in m["file"] else ""
    date = datetime.strptime(m["date"], "%m-%d-%Y").date().isoformat()
    return {"permit": m["permit"].upper(), "file": m["file"], "discipline": discipline, "date": date}


def _strip_headers(text):
    return HEADER.sub("", text.replace("\f", "\n"))


def _blocks_layout(text):
    """Yield (fields: dict, comment: str) per markup from -layout text."""
    blocks, cur = [], None
    field_indent = None
    for line in _strip_headers(text).splitlines():
        if not line.strip():
            if cur is not None:
                cur["right"].append("")
            continue
        indent = len(line) - len(line.lstrip())
        fm = FIELD.match(line)
        if fm and (field_indent is None or abs(indent - field_indent) <= 2 or fm["key"] == "Subject"):
            if fm["key"] == "Subject":
                cur = {"fields": {}, "right": [], "last": None, "col": None}
                blocks.append(cur)
                field_indent = indent
            if cur is None:
                continue
            val = fm["val"] or ""
            left, right = (GAP.split(val, 1) + [""])[:2] if GAP.search(val) else (val, "")
            cur["fields"][fm["key"]] = left.strip()
            cur["last"] = fm["key"]
            if right.strip():
                if cur["col"] is None:
                    cur["col"] = line.index(right.strip(), len(fm["indent"]) + len(fm["key"]) + 1)
                cur["right"].append(right.strip())
            continue
        if cur is None:
            continue  # group header or preamble before first markup
        if indent == 0 and GROUP.match(line):
            cur["last"] = None  # next group starts; its "Subject:" opens the block
            continue
        col = cur["col"]
        if col is not None and indent >= col - 2:
            cur["right"].append(line.strip())
        elif field_indent is not None and indent >= field_indent - 2:
            # wrapped field value in the left column, maybe with comment text to the right
            parts = GAP.split(line.strip(), 1)
            if cur["last"]:
                cur["fields"][cur["last"]] += " " + parts[0]
            if len(parts) > 1:
                if col is None:
                    cur["col"] = line.index(parts[1])
                cur["right"].append(parts[1])
        elif col is None and indent > (field_indent or 0) + 20:
            cur["col"] = indent
            cur["right"].append(line.strip())
    return [(b["fields"], ws(" ".join(b["right"]))) for b in blocks]


def _blocks_raw(text):
    blocks, cur, in_comment = [], None, False
    for line in _strip_headers(text).splitlines():
        if not line.strip():
            continue
        fm = FIELD.match(line)
        if fm and fm["key"] == "Subject":
            cur = {"fields": {"Subject": (fm["val"] or "").strip()}, "comment": []}
            blocks.append(cur)
            in_comment = False
            continue
        if cur is None:
            continue
        if fm and not in_comment:
            cur["fields"][fm["key"]] = (fm["val"] or "").strip()
            continue
        in_comment = True
        cur["comment"].append(line.strip())
    # group headers ("<subject> (n)") land after a comment in raw order: drop them
    names = {ws(b["fields"].get("Subject", "")).lower() for b in blocks}
    for b in blocks:
        while b["comment"]:
            g = GROUP.match(b["comment"][-1])
            if g and ws(g["name"]).lower() in names:
                b["comment"].pop()
            else:
                break
    return [(b["fields"], ws(" ".join(b["comment"]))) for b in blocks]


def _to_markups(blocks, head, doc_id):
    out = []
    for f, comment in blocks:
        out.append(Markup(
            permit=head["permit"], docId=str(doc_id), discipline=head["discipline"], date=head["date"],
            subject=ws(f.get("Subject", "")), page=_num(f.get("Page Index"), int),
            x_in=_num(f.get("X"), float), y_in=_num(f.get("Y"), float),
            layer=ws(f.get("Layer", "")), review_type=ws(f.get("Review Type", "")), comment=comment))
    return out


def parse_variant(text, doc_id, variant):
    head = header(text)
    blocks = (_blocks_layout if variant == "layout" else _blocks_raw)(text)
    return _to_markups(blocks, head, doc_id)


def _ok(ms):
    return bool(ms) and all(m.comment for m in ms)


def parse_letter(texts: dict, doc_id):
    """texts: {"layout": str, "raw": str}. Returns (markups, info) or raises NotMarkupSummary/ParseError.

    info = {"variant": chosen, "agree": bool, "counts": {variant: n}} so callers can log disagreements.
    """
    parsed, errors = {}, {}
    for v in ("layout", "raw"):
        try:
            parsed[v] = parse_variant(texts[v], doc_id, v)
        except NotMarkupSummary:
            raise
        except Exception as e:  # noqa: BLE001 - reported, not swallowed
            errors[v] = f"{type(e).__name__}: {e}"
    good = [v for v in ("layout", "raw") if v in parsed and _ok(parsed[v])]
    counts = {v: len(ms) for v, ms in parsed.items()}
    if not good:
        raise ParseError(f"doc {doc_id}: no variant gives a comment for every markup; counts={counts} errors={errors}")
    agree = ("layout" in parsed and "raw" in parsed
             and [(m.subject, m.comment) for m in parsed["layout"]] == [(m.subject, m.comment) for m in parsed["raw"]])
    return parsed[good[0]], {"variant": good[0], "agree": agree, "counts": counts}
