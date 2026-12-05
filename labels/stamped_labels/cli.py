"""stamped-labels CLI."""
import argparse
import json
import sys

import re
from pathlib import Path

from . import fetch, lint, markup, pdftext, permit


def load_letter(doc_id):
    """Download (cached), extract both text variants, parse. Returns (markups, info)."""
    p = fetch.pdf(doc_id)
    texts = {v: pdftext.extract(p, v) for v in pdftext.VARIANTS}
    return markup.parse_letter(texts, doc_id)


def cmd_letter(a):
    ms, info = load_letter(a.doc_id)
    print(json.dumps({"info": info, "markups": [m.to_dict() for m in ms]}, indent=2))
    return 0


def cmd_permits(a):
    outdir = fetch.CACHE / "permits"
    outdir.mkdir(parents=True, exist_ok=True)
    for p in a.permits:
        print(f"== {p}", flush=True)
        r = permit.run(p, log=lambda m: print(m, flush=True))
        (outdir / f"{p}.json").write_text(json.dumps(r, indent=1))
        ok = sum(1 for l in r["letters"] if l["status"] == "parsed")
        print(f"   {len(r['docs'])} docs, {sum(1 for d in r['docs'] if d['class'] != 'skipped')} kept, "
              f"{len(r['letters'])} letters ({ok} parsed), {len(r['markups'])} markups", flush=True)
    return 0


def cmd_lint_build(a):
    path, rules = lint.build(a.city)
    print(f"{path}: {len(rules)} rules, {sum(len(r['sources']) for r in rules)} sources, "
          f"{sum(1 for r in rules if r['check']['kind'] != 'manual')} machine-checked")
    return 0


def _text(doc_id):
    return pdftext.extract(fetch.pdf(doc_id), "layout")


def cmd_lint(a):
    rules = lint.load(a.city)
    kind = lint.kind_of(a.permit, fetch.description(a.permit), a.city) if a.permit else None
    print(json.dumps(lint.run(rules, _text(a.doc_id), a.permit, kind), indent=1))
    return 0


def plan_sets(p):
    """A permit's plan sets in date order, one per distinct text, labeled with the cycle they answer."""
    r = json.loads((fetch.CACHE / "permits" / f"{p}.json").read_text())
    out, seen = [], set()
    for d in r["docs"]:
        if d["class"] not in ("plan_set", "approved_plan_set") or not d.get("chars", 0) > 1000:
            continue
        t = _text(d["id"])
        if t in seen:
            continue
        seen.add(t)
        m = re.search(r"Cycle\s*(\d+)", d["title"])
        out.append({"doc": d["id"], "date": d["date"], "label": f"cycle {m[1]}" if m else ("approved" if d["class"] == "approved_plan_set" else "submitted"), "text": t})
    return r, out


def cmd_lint_history(a):
    """Lint every plan set of a permit; mark where the city's own letters asked for the same thing."""
    rules = lint.load(a.city)
    built = {r["id"]: r for r in rules}
    r, plans = plan_sets(a.permit)
    kind = lint.kind_of(a.permit, fetch.description(a.permit), a.city)
    sym = {"pass": "PASS", "fail": "FAIL", "needs_review": "look", "n/a": "-"}
    print(f"{a.permit} ({kind}): " + " | ".join(f"{p['label']} {p['date']} ({p['doc']})" for p in plans))
    res = {p["doc"]: {x["id"]: x for x in lint.run(rules, p["text"], a.permit, kind)} for p in plans}
    for rule in rules:
        row = [res[p["doc"]][rule["id"]]["status"] for p in plans]
        if set(row) == {"n/a"}:
            continue
        asked = sorted({s["cycle"] for s in built[rule["id"]]["sources"] if s["permit"] == a.permit})
        print(f"  {rule['id']:<44} " + " ".join(f"{sym[s]:<5}" for s in row) + (f"  city asked in cycle {asked}" if asked else ""))
    if a.json:
        print(json.dumps({"permit": a.permit, "plans": [{k: v for k, v in p.items() if k != "text"} for p in plans],
                          "results": res}, indent=1))
    return 0


def cmd_lint_report(a):
    """Local HTML page: lint history of each permit, and optionally unseen permits (JSON from a run)."""
    from . import report
    rules = lint.load(a.city)
    hs = [report.history(p, plan_sets(p)[1], rules, a.city) for p in a.permits]
    unseen = json.loads(Path(a.unseen).read_text()) if a.unseen else None
    out = fetch.CACHE / "report" / "index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(report.render(hs, rules, unseen))
    print(out)
    return 0


def cmd_lint_export(a):
    """Write the rules for the app: web/data/<city>/lint.json in an app checkout."""
    out = Path(a.out)
    out.write_text(json.dumps(lint.export(a.city), indent=2, ensure_ascii=False) + "\n")
    print(f"{out}: {len(lint.load(a.city))} rules")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(prog="stamped-labels")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("letter", help="parse one Markup Summary letter by docId")
    s.add_argument("doc_id")
    s.set_defaults(fn=cmd_letter)
    s = sub.add_parser("permits", help="fetch, classify, download and parse whole permits")
    s.add_argument("permits", nargs="+")
    s.set_defaults(fn=cmd_permits)
    s = sub.add_parser("lint-build", help="resolve lint rule sources and code text -> lint/<city>/rules.json")
    s.add_argument("--city", default="seattle")
    s.set_defaults(fn=cmd_lint_build)
    s = sub.add_parser("lint", help="lint one plan set by docId")
    s.add_argument("doc_id")
    s.add_argument("--permit", help="permit number, for rules scoped to a permit type")
    s.add_argument("--city", default="seattle")
    s.set_defaults(fn=cmd_lint)
    s = sub.add_parser("lint-report", help="write a local HTML page of lint results (cache/report/index.html)")
    s.add_argument("permits", nargs="+")
    s.add_argument("--unseen", help="JSON rows {permit, kind, res, asked} from an out-of-sample run")
    s.add_argument("--city", default="seattle")
    s.set_defaults(fn=cmd_lint_report)
    s = sub.add_parser("lint-export", help="write the rules for the app (web/data/<city>/lint.json)")
    s.add_argument("--out", required=True)
    s.add_argument("--city", default="seattle")
    s.set_defaults(fn=cmd_lint_export)
    s = sub.add_parser("lint-history", help="lint every plan set of a permit, next to the city's letters")
    s.add_argument("permit")
    s.add_argument("--city", default="seattle")
    s.add_argument("--json", action="store_true")
    s.set_defaults(fn=cmd_lint_history)
    a = ap.parse_args(argv)
    return a.fn(a)


def cli():
    sys.exit(main())
