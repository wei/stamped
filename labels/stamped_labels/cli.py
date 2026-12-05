"""stamped-labels CLI."""
import argparse
import json
import sys

from . import fetch, markup, pdftext, permit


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


def main(argv=None):
    ap = argparse.ArgumentParser(prog="stamped-labels")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("letter", help="parse one Markup Summary letter by docId")
    s.add_argument("doc_id")
    s.set_defaults(fn=cmd_letter)
    s = sub.add_parser("permits", help="fetch, classify, download and parse whole permits")
    s.add_argument("permits", nargs="+")
    s.set_defaults(fn=cmd_permits)
    a = ap.parse_args(argv)
    return a.fn(a)


def cli():
    sys.exit(main())
