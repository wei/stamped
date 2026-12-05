"""stamped-screen --city <city> --permit <id>: writes web/data/<city>/round-one.json (screen contract)."""
import argparse
import json
import re

from stamped.city import ROOT, kind_of, load_city, load_rules, mask, train_dir
from stamped.predict import round_one

ADDRESS = re.compile(r"\b\d{2,6}\s+(?:[NSEW]{1,2}\s+)?[\w ]+?\s(?:AVE|ST|WAY|PL|RD|DR|BLVD|CT|LN|TER|PKWY)\b(?:\s+[NSEW]{1,2}\b)?", re.I)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="stamped-screen")
    ap.add_argument("--city", required=True)
    ap.add_argument("--permit", required=True)
    ap.add_argument("--measured", help="one line from the latest gate receipt")
    ap.add_argument("--sheet-image", help="path relative to web/")
    a = ap.parse_args(argv)
    cfg = load_city(a.city)
    if not re.match(cfg["permit_pattern"], a.permit):
        ap.error(f"permit {a.permit} does not match {cfg['permit_pattern']}")
    rows = (json.loads(l) for l in (train_dir(a.city) / "round-one.jsonl").read_text().splitlines() if l.strip())
    row = next((r for r in rows if r["permit"] == a.permit), None)
    if row is None:
        ap.error(f"permit {a.permit} not in the training snapshot")
    kind = kind_of(cfg, row.get("description"))
    m = ADDRESS.search(row.get("description") or "")
    topics = {t["topic"]: t for t in load_rules(a.city, "_all")["topics"]}
    topics |= {t["topic"]: t for t in load_rules(a.city, kind)["topics"]}
    names = round_one(a.city)(row)["topics"]
    out = {"permit": a.permit, "kind": kind,
           "address": row.get("address") or (m.group(0) if m else f"{cfg['name']}")}
    if a.sheet_image:
        out["sheet_image"] = a.sheet_image
    if a.measured:
        out["measured"] = a.measured
    out["drafts"] = [{"id": f"t{i}", "topic": n, "text": topics[n].get("draft", ""),
                      "source_permit": topics[n].get("source_permit", "")} for i, n in enumerate(names, 1)]
    notes = [mask(" ".join(c["text"].split())) for c in row.get("comments", []) if c.get("topic") in names]
    out["real_notes"] = list(dict.fromkeys(notes))
    p = ROOT / "web" / "data" / a.city / "round-one.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    print(p)


if __name__ == "__main__":
    main()
