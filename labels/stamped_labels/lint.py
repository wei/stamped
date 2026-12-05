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


def load_source(city="seattle"):
    """The hand-written rules (rules.yaml)."""
    return yaml.safe_load((LINT / city / "rules.yaml").read_text())


def load(city="seattle"):
    """The built rules (rules.json): sources resolved, kinds derived. Run lint-build first."""
    return json.loads((LINT / city / "rules.json").read_text())


def kind_of(permit, description=None, city="seattle"):
    if permit and permit.endswith("-CN"):
        return "building permit"
    d = (description or "").lower()
    for k in yaml.safe_load((LINT / city / "kinds.yaml").read_text()):
        if k["match"] and re.search(k["match"], d):
            return k["name"]
    return "other"


def _flat(text):
    return re.sub(r"[ \t]+", " ", text)


def applies(rule, text, permit=None, kind=None):
    a = rule.get("applies", {})
    if rule.get("kinds") and kind not in rule["kinds"]:
        return False
    if a.get("permit") and not (permit and _rx(a["permit"]).search(permit)):
        return False
    return (all(_rx(p).search(text) for p in a.get("plan_all", []))
            and not any(_rx(p).search(text) for p in a.get("plan_none", [])))


def check(rule, text, permit=None, kind=None):
    """One rule against one plan text -> {id, status, evidence}. Evidence is redacted."""
    text = _flat(text)
    if not applies(rule, text, permit, kind):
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


def run(rules, text, permit=None, kind=None):
    return [check(r, text, permit, kind) for r in rules]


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
    kinds = {}
    for rule in load_source(city):
        srcs = []
        for s in rule.get("sources", []):
            hit = next((m for m in letters.get(str(s["doc"]), []) if s["match"].lower() in m["comment"].lower()), None)
            if not hit:
                missing.append(f"{rule['id']}: {s['doc']} '{s['match']}'")
                continue
            srcs.append({"permit": hit["permit"], "doc": str(s["doc"]), "cycle": hit["cycle"], "discipline": hit["discipline"],
                         "date": hit["date"], "sheet_page": hit["page"], "subject": hit["subject"],
                         "quote": redact.redact(hit["comment"]), "url": DOC_URL.format(s["doc"])})
        for x in srcs:  # a rule applies to the kinds of application it was raised on, and no others
            kinds.setdefault(x["permit"], kind_of(x["permit"], fetch.description(x["permit"]), city))
        out.append({**{k: v for k, v in rule.items() if k != "sources"},
                    "kinds": sorted({kinds[x["permit"]] for x in srcs}),
                    "code_clause": _clause(rule.get("code"), rule.get("cites"), city) if rule.get("code") else None,
                    "sources": srcs, "permits": sorted({x["permit"] for x in srcs})})
    if missing:
        raise LookupError("sources not found in parsed letters:\n  " + "\n  ".join(missing))
    path = LINT / city / "rules.json"
    path.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    return path, out


# ---- export: the rules in the shape the app reads (web/data/<city>/lint.json) ----

def js_find(rule):
    """One JavaScript regex (flag i) for a text_present rule, run on pdf.js text (one line per page)."""
    return "|".join(f"(?:{p})" for p in rule["check"]["any"]).replace("[^\\n]", ".")


def export(city="seattle"):
    out = []
    for r in load(city):
        c, clause = r["check"], r.get("code_clause") or {}
        out.append({"id": r["id"], "title": r["title"], "discipline": r["discipline"], "kinds": r["kinds"],
                    "message": r["message"],
                    "check": {"find": js_find(r), "what": r["title"].lower()} if c["kind"] == "text_present" else None,
                    "by_eye": c.get("what") if c["kind"] == "manual" else None,
                    "code": r.get("code"), "code_url": clause.get("url"), "code_title": clause.get("title"),
                    "sources": [{k: s[k] for k in ("permit", "cycle", "discipline", "sheet_page", "date", "quote", "url")}
                                for s in r["sources"]]})
    return {"city": city, "made_by": "labels lint-export from labels/lint/" + city + "/rules.yaml", "rules": out}
