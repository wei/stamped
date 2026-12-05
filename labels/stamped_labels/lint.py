"""Pseudo-lint: rules written from past review comments, checked against a plan set's text.

Every finding carries the rule's sources (the past comments it came from), so a screen can show
"the city asked for this on permit X, cycle N, sheet P" with a link to the letter.

A rule result is one of:
  pass          the plan text matches the check
  fail          the rule applies and the plan text does not match
  needs_review  the rule applies but its check needs a person looking at the drawing
  n/a           the rule's `applies` conditions do not match this plan set
"""
import json
import re
from pathlib import Path

import yaml

from . import fetch, redact

HERE = Path(__file__).resolve().parent.parent
LINT = HERE / "lint"
SEAL = HERE.parent / "seal"
DOC_URL = "https://web.seattle.gov/dpd/edms/GetDocument?id={}"


def _rx(p):
    return re.compile(p, re.I)


def load(city="seattle"):
    return yaml.safe_load((LINT / city / "rules.yaml").read_text())


def _flat(text):
    return re.sub(r"[ \t]+", " ", text)


def applies(rule, text, permit=None):
    a = rule.get("applies", {})
    if a.get("permit") and not (permit and _rx(a["permit"]).search(permit)):
        return False
    return (all(_rx(p).search(text) for p in a.get("plan_all", []))
            and not any(_rx(p).search(text) for p in a.get("plan_none", [])))


def check(rule, text, permit=None):
    """One rule against one plan text -> {id, status, evidence}. Evidence is redacted."""
    text = _flat(text)
    if not applies(rule, text, permit):
        return {"id": rule["id"], "status": "n/a"}
    c = rule["check"]
    if c["kind"] == "manual":
        return {"id": rule["id"], "status": "needs_review", "what": c.get("what", "")}
    if c["kind"] == "text_present":
        for p in c["any"]:
            if m := _rx(p).search(text):
                line = text[text.rfind("\n", 0, m.start()) + 1: (text.find("\n", m.end()) + 1 or len(text) + 1) - 1]
                return {"id": rule["id"], "status": "pass", "evidence": redact.redact(line.strip())[:200]}
        return {"id": rule["id"], "status": "fail"}
    raise ValueError(f"{rule['id']}: unknown check kind {c['kind']}")


def run(rules, text, permit=None):
    return [check(r, text, permit) for r in rules]


# ---- build: resolve sources and code text ----

def _letters():
    """All parsed letter comments in the cache, by docId."""
    out = {}
    for f in sorted((fetch.CACHE / "permits").glob("*-*.json")):
        r = json.loads(f.read_text())
        for m in r["markups"]:
            if m["source_class"] == "markup_summary":
                out.setdefault(str(m["docId"]), []).append(m)
    return out


def _clause(code, cites, city):
    """The code clause, and the subsection text when a cite names one (SMC 23.54.030.L -> L.)."""
    path = SEAL / city / "code.jsonl"
    rows = {json.loads(l)["code"]: json.loads(l) for l in path.read_text().splitlines() if l.strip()} if path.exists() else {}
    row = rows.get(code)
    if not row:
        return None
    out = {"code": code, "title": row["title"], "url": row["source_url"], "version": row["version"]}
    for c in cites or []:
        if c.startswith(code + ".") and (sub := c[len(code) + 1:].split(".")[0]):
            m = re.search(rf"(?:^|\n){re.escape(sub)}\.\n\n(.*?)(?=\n[A-Z]\.\n\n|\Z)", row["text"], re.S)
            if m:
                out["subsection"], out["text"] = sub, f"{sub}. " + m[1].strip()
                break
    return out


def build(city="seattle"):
    """rules.yaml -> rules.json with resolved, redacted sources. Raises if a source is not found."""
    letters, missing, out = _letters(), [], []
    for rule in load(city):
        srcs = []
        for s in rule.get("sources", []):
            hit = next((m for m in letters.get(str(s["doc"]), []) if s["match"].lower() in m["comment"].lower()), None)
            if not hit:
                missing.append(f"{rule['id']}: {s['doc']} '{s['match']}'")
                continue
            srcs.append({"permit": hit["permit"], "doc": str(s["doc"]), "cycle": hit["cycle"], "discipline": hit["discipline"],
                         "date": hit["date"], "sheet_page": hit["page"], "subject": hit["subject"],
                         "quote": redact.redact(hit["comment"]), "url": DOC_URL.format(s["doc"])})
        out.append({**{k: v for k, v in rule.items() if k != "sources"},
                    "code_clause": _clause(rule.get("code"), rule.get("cites"), city) if rule.get("code") else None,
                    "sources": srcs, "permits": sorted({x["permit"] for x in srcs})})
    if missing:
        raise LookupError("sources not found in parsed letters:\n  " + "\n  ".join(missing))
    path = LINT / city / "rules.json"
    path.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    return path, out
