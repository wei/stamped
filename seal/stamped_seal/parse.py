"""Letters -> comment blocks; first plan set -> text; description -> kind of application."""

import json
import logging
import re
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from pypdf import PdfReader

logging.getLogger("pypdf").setLevel(logging.ERROR)

PLAN_PAGES = 6  # first sheets carry the project data; keeps rows small
PLAN_CHARS = 20000

# the city's standard page header, repeated on every page of a markup summary
BOILERPLATE = re.compile(
    r"^(Responding to Review Comments|You can upload corrected plans|To respond to comments:|"
    r"1\. Provide a response to each comment|2\. Make sure drawings are|See How to Respond|"
    r"An equal employment opportunity|700 5th Avenue)"
)
META = re.compile(r"^(Page Index|Author|X|Y|Layer|Review Type|Status|Date|Color|Label|Checkmark|Space|Page Label):\s*(.*)$")
FOOTER = re.compile(r"\s\(\d+\)\s*$")  # block ends "Zoning (1)", "LOPEZC2 (1)" or "...text. (1)"; snippet junk follows

KINDS = [  # first match wins
    ("unit lot subdivision", re.compile(r"unit lot", re.I)),
    ("short subdivision", re.compile(r"short (subdivision|plat)|subdivide one (parcel|lot) into", re.I)),
    ("lot boundary adjustment", re.compile(r"boundary (line )?adjustment|adjust the boundar", re.I)),
    ("new building", re.compile(r"\bconstruct|new building|\d+-story|story (apartment|building|residential)", re.I)),
]


def kind_of(description: str) -> str:
    return next((k for k, rx in KINDS if rx.search(description or "")), "other")


def pdf_text(path: Path, pages: int | None = None) -> str:
    try:
        r = PdfReader(path)
        return "\n".join((p.extract_text() or "") for p in r.pages[:pages])
    except Exception as e:  # damaged PDFs happen; an empty text is a valid outcome
        print(f"  unreadable {path.name}: {e}")
        return ""


def letter_comments(text: str) -> list[dict]:
    lines = [ln for ln in text.splitlines() if not BOILERPLATE.match(ln.strip())]
    out, cur = [], None
    for ln in lines:
        s = ln.strip()
        if s.startswith("Subject:"):
            cur = {"subject": s[len("Subject:"):].strip(), "review_type": "", "lines": [], "meta": True, "seen_meta": False, "done": False}
            out.append(cur)
        elif cur is None or cur["done"]:
            continue  # title line before the first block, or snippet junk after a footer
        elif cur["meta"] and (m := META.match(s)):
            cur["seen_meta"] = True
            if m[1] == "Review Type":
                cur["review_type"] = m[2].strip()
        elif cur["meta"] and not cur["seen_meta"] and ":" not in s and len(s) < 60:
            cur["subject"] += " " + s  # long subject wrapped onto a second line
            cur["seen_meta"] = True
        elif FOOTER.search(s):
            cur["done"] = True
            if text := FOOTER.sub("", s).strip():
                if not re.fullmatch(r"[A-Za-z][\w .,&/-]{0,50}", text) or cur["lines"] == []:
                    cur["lines"].append(text)
        else:
            cur["meta"] = False
            cur["lines"].append(s)
    comments = [{"subject": c["subject"], "review_type": c["review_type"],
                 "text": re.sub(r"\s+", " ", " ".join(c["lines"])).strip()} for c in out]
    if not comments:  # not a markup summary: keep the letter body as one comment
        body = re.sub(r"\s+", " ", " ".join(lines)).strip()
        comments = [{"subject": "", "review_type": "", "text": body}] if body else []
    return [c for c in comments if c["text"]]


def parse_permit(args) -> dict:
    raw, p = args
    files = raw / "files"
    seen, comments = set(), []
    for doc in p["letters"]:
        f = files / f"{doc['id']}.pdf"
        if not f.exists():
            continue
        for c in letter_comments(pdf_text(f)):
            key = (c["subject"], c["text"])
            if key not in seen:  # letters are often uploaded twice ("- Copy")
                seen.add(key)
                comments.append(c)
    plan = files / f"{p['plan']['id']}.pdf"
    plan_text = pdf_text(plan, PLAN_PAGES)[:PLAN_CHARS] if plan.exists() else ""
    return {
        "permit": p["permitnum"], "applied": p["applieddate"][:10],
        "description": p.get("description", ""), "kind": kind_of(p.get("description", "")),
        "address": p.get("originaladdress1", ""),
        "plan_id": p["plan"]["id"], "plan_file": plan.exists(), "plan_text": plan_text,
        "letters": len(p["letters"]), "comments": comments,
    }


def run(raw: Path):
    sel = json.loads((raw / "selected.json").read_text())
    with ProcessPoolExecutor() as pool:
        rows = list(pool.map(parse_permit, [(raw, p) for p in sel], chunksize=4))
    with open(raw / "parsed.jsonl", "w") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")
    print(f"parsed {len(rows)} permits: {sum(1 for r in rows if r['comments'])} with comments, "
          f"{sum(1 for r in rows if r['plan_text'].strip())} with plan text, "
          f"{sum(len(r['comments']) for r in rows)} comments")
