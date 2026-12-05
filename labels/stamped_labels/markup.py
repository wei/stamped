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
GROUP_NAME = re.compile(r"[A-Za-z][\w&/-]*(?: [\w&/-]+){0,3}")  # short label, no sentence punctuation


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

    def __init__(self, kind, reason=""):
        # never carries letter text: cover pages hold reviewer names, emails and phones
        super().__init__(f"{kind}: {reason}" if reason else kind)
        self.kind, self.reason = kind, reason


class ParseError(Exception):
    pass


def ws(s):
    return " ".join(s.split())


def _num(v, cast):
    m = re.search(r"-?\d+(?:\.\d+)?", v or "")
    return cast(m[0]) if m else None


LOOSE = re.compile(r"^.*(?:Markup Summary|Review Cycle.*Summary).*$", re.M | re.I)  # any title line naming the summary
LOOSE_DATE = re.compile(r"(\d{1,2})-(\d{1,2})-(\d{4})")
# the city's standard page text, repeated on cover pages and page tops
BOILERPLATE = re.compile(
    r"^\s*(Responding to Review Comments|You can upload corrected plans|To respond to comments:|"
    r"1\. Provide a response to each comment|2\. Make sure drawings are|See How to Respond|"
    r"An equal employment opportunity|700 5th Avenue).*$", re.M)


def header(text, permit=None, date=None):
    """Letter-level facts. A letter is a Markup Summary when it has Subject: blocks carrying Bluebeam
    fields; the title line varies (with or without .pdf, date, or missing), so permit and date fall
    back to the caller's document-list values. The file name is never kept: it can hold reviewer initials."""
    if not text.strip():
        raise NotMarkupSummary("scanned")
    # keys may follow thumbnail text on the same line ("General Co Subject: ...")
    subjects = len(re.findall(r"(?:^|[ \t])Subject:", text, re.M))
    fields = len(re.findall(r"(?:^|[ \t])(?:Page Index|Page Label|Review Type|Layer):", text, re.M))
    if not subjects or fields < subjects:
        raise NotMarkupSummary("other", f"{subjects} Subject: lines, {fields} field lines")
    m = HEADER.search(text)
    if m:
        permit = permit or m["permit"].upper()
        date = date or datetime.strptime(m["date"], "%m-%d-%Y").date().isoformat()
    elif (t := LOOSE.search(text)) and (d := LOOSE_DATE.search(t[0].split("Cycle")[-1])) and not date:
        date = f"{d[3]}-{int(d[1]):02d}-{int(d[2]):02d}"
    if not permit:
        pm = re.search(r"\b\d{7}-[A-Z]{2}\b", text)
        permit = pm[0] if pm else ""
    title = (m[0] if m else (t[0] if (t := LOOSE.search(text)) else ""))
    cyc = re.search(r"Cycle\s*#?\s*(\d+)(?![\d-])", title, re.I)  # not "Cycle# 9-20-2024"
    hp = re.search(r"\b\d{7}-[A-Z]{2}\b", title)
    return {"permit": permit, "discipline": "", "date": date or "", "cycle": int(cyc[1]) if cyc else None,
            "header_permit": hp[0] if hp else None}


def _strip_headers(text):
    text = HEADER.sub("", text.replace("\f", "\n"))
    return BOILERPLATE.sub("", LOOSE.sub("", text))


KEY_ANYWHERE = re.compile(rf"(?:^|(?<=\s))(?:{_KEYS}):")


def _clear_left_column(lines):
    """Some letters carry a thumbnail column left of the fields (text lifted from the drawing
    snippet), and the column moves between pages. Field lines are found by structure: a Subject:
    whose next non-blank line holds a field, then each field line that follows a field line.
    Anything left of the field name on those lines is blanked."""
    def key_in(l):
        return next(iter(KEY_ANYWHERE.finditer(l)), None)

    field_at = {}
    prev_field = False
    for i, l in enumerate(lines):
        if not l.strip():
            continue
        m = key_in(l)
        if m and m.group(0) == "Subject:":
            nxt = [x for x in lines[i + 1:i + 8] if x.strip()][:3]  # subject may wrap onto 1-2 lines
            if any(key_in(x) for x in nxt):
                field_at[i] = m.start()
                prev_field = True
                continue
        if m and prev_field:
            field_at[i] = m.start()
            continue
        prev_field = False
    if not field_at:
        return lines
    out = []
    for i, l in enumerate(lines):
        if i in field_at:
            c = field_at[i]
            out.append(" " * c + l[c:] if l[:c].strip() else l)
            continue
        col = min(field_at.values())
        if l[:max(col - 2, 0)].strip() and len(l) - len(l.lstrip()) < col - 2:
            # thumbnail text alone, or thumbnail text then comment text far right: keep the right part
            parts = GAP.split(l.rstrip(), 1)
            right = parts[1] if len(parts) > 1 else ""
            l = (" " * l.index(right) + right) if right and l.index(right) > col else ""
        out.append(l)
    return out


def _blocks_layout(text):
    """Yield (fields: dict, comment: str) per markup from -layout text."""
    blocks, cur = [], None
    field_indent = None
    lines = [l for page in text.split("\f") for l in _clear_left_column(_strip_headers(page).splitlines())]
    for line in lines:
        if not line.strip():
            if cur is not None:
                cur["right"].append("")
            continue
        indent = len(line) - len(line.lstrip())
        fm = FIELD.match(line)
        if fm and (cur is not None or fm["key"] == "Subject") and not (cur and cur["col"] is not None and indent >= cur["col"] - 2):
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
        if not in_comment and len(cur["fields"]) == 1:  # long subject wrapped before its fields
            cur["fields"]["Subject"] += " " + line.strip()
            continue
        in_comment = True
        cur["comment"].append(line.strip())
    # group headers ("<name> (n)") land after a comment in raw order: drop them. The name is the
    # subject, the review type, or a reviewer account (e.g. "SMITHJ2"); never kept.
    names = {ws(b["fields"].get(k, "")).lower() for b in blocks for k in ("Subject", "Review Type")}
    for b in blocks:
        while b["comment"]:
            g = GROUP.match(b["comment"][-1])
            if g and (ws(g["name"]).lower() in names or GROUP_NAME.fullmatch(g["name"].strip())):
                b["comment"].pop()
            else:
                break
    return [(b["fields"], ws(" ".join(b["comment"]))) for b in blocks]


def _to_markups(blocks, head, doc_id):
    out = []
    for f, comment in blocks:
        out.append(Markup(
            permit=head["permit"], docId=str(doc_id), discipline=head["discipline"] or ws(f.get("Review Type", "")), date=head["date"],
            subject=ws(f.get("Subject", "")), page=_num(f.get("Page Index") or f.get("Page Label"), int),
            x_in=_num(f.get("X"), float), y_in=_num(f.get("Y"), float),
            layer=ws(f.get("Layer", "")), review_type=ws(f.get("Review Type", "")), comment=comment))
    return out


def parse_variant(text, doc_id, variant, permit=None, date=None):
    head = header(text, permit, date)
    blocks = (_blocks_layout if variant == "layout" else _blocks_raw)(text)
    ms = _to_markups(blocks, head, doc_id)
    for m in ms:
        m.header_cycle, m.header_permit = head["cycle"], head["header_permit"]
    return ms


def _ok(ms):
    return bool(ms) and all(m.comment for m in ms)


def parse_letter(texts: dict, doc_id, permit=None, date=None):
    """texts: {"layout": str, "raw": str}. Returns (markups, info) or raises NotMarkupSummary/ParseError.

    info = {"variant": chosen, "agree": bool, "counts": {variant: n}} so callers can log disagreements.
    """
    parsed, errors = {}, {}
    for v in ("layout", "raw"):
        try:
            parsed[v] = parse_variant(texts[v], doc_id, v, permit, date)
        except NotMarkupSummary:
            raise
        except Exception as e:  # noqa: BLE001 - reported, not swallowed
            errors[v] = f"{type(e).__name__}: {e}"
    good = [v for v in ("layout", "raw") if v in parsed and _ok(parsed[v])]
    counts = {v: len(ms) for v, ms in parsed.items()}
    if not good:
        raise ParseError(f"doc {doc_id}: no variant gives a comment for every markup; counts={counts} errors={errors}")
    from .redact import redact_comment
    key = lambda ms: [(m.subject, redact_comment(m.comment)) for m in ms]
    agree = "layout" in parsed and "raw" in parsed and key(parsed["layout"]) == key(parsed["raw"])
    return parsed[good[0]], {"variant": good[0], "agree": agree, "counts": counts}
