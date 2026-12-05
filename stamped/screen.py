"""stamped-screen --city <city> [--task fix-check] --permit <id>: writes web/data/<city>/<task>.json (screen contract)."""
import argparse
import json
import re
import sys

from stamped.city import ROOT, kind_of, load_city, load_rules, mask, train_dir
from stamped.marker import load_cfg, mark, strip_header
from stamped.predict import round_one

ADDRESS = re.compile(r"\b\d{2,6}\s+(?:[NSEW]{1,2}\s+)?[\w ]+?\s(?:AVE|ST|WAY|PL|RD|DR|BLVD|CT|LN|TER|PKWY)\b(?:\s+[NSEW]{1,2}\b)?", re.I)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="stamped-screen")
    ap.add_argument("--city", required=True)
    ap.add_argument("--permit", required=True)
    ap.add_argument("--measured", help="one line from the latest gate receipt")
    ap.add_argument("--sheet-image", help="path relative to web/")
    ap.add_argument("--task", default="round-one", choices=["round-one", "fix-check"])
    ap.add_argument("--discipline", help="fix-check: the letter's discipline")
    ap.add_argument("--clean-error-rate", type=float, default=0.17, help="fix-check: from the latest gate receipt")
    a = ap.parse_args(argv)
    if a.task == "fix-check":
        return fix_check(ap, a)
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


def fix_check(ap, a):
    rows = [json.loads(l) for l in (train_dir(a.city) / "fix-check.jsonl").read_text().splitlines() if l.strip()]
    rates = load_cfg(a.city)["usual_rates"]
    hit = [r for r in rows if r["permit"] == a.permit and (not a.discipline or r["discipline"] == a.discipline)]
    if hit:
        row, m = hit[0], mark(a.city, hit[:1])[0]
    else:
        row, m = pick(a.city, rows)
        print(f"{a.permit} {a.discipline or ''} not in the training snapshot; showing {row['permit']} {row['discipline']}", file=sys.stderr)
    if row["discipline"] not in rates:
        ap.error(f"no usual rate for {row['discipline']}: run stamped-build --city {a.city}")
    repeated = {str(i) for i in row.get("repeated_item_ids") or []}
    marks = {str(x["id"]): x for x in m["marks"]}
    items = [{"id": str(i["id"]), "correction": mask(" ".join(i["text"].split())),
              "reply": mask(" ".join(marks[str(i["id"])]["quote"].split())) or "No reply found for this item.",
              "status": marks[str(i["id"])]["status"], "repeated_in_second_letter": str(i["id"]) in repeated}
             for i in strip_header(load_cfg(a.city), row["items"])]
    out = {"sample": False, "permit": row["permit"], "discipline": row["discipline"], "usual_rate": rates[row["discipline"]],
           "approval": {"auto_enabled": False, "clean_error_rate": a.clean_error_rate}, "items": items}
    p = ROOT / "web" / "data" / a.city / "fix-check.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    print(p)


def pick(city, rows, n=10):
    """Best paired case with 3-6 items: among up to n came-back letters that repeated some but not all items,
    the one whose weak/missing marks match the repeated items best."""
    cfg = load_cfg(city)
    def ok(r):
        k, rep = len(strip_header(cfg, r["items"])), len(r.get("repeated_item_ids") or [])
        return (r.get("reply_text") or "").strip() and 3 <= k <= 6 and r.get("second_letter") and 0 < rep < k
    cands = [r for r in rows if ok(r)][:n]
    if not cands:
        sys.exit("stamped-screen: no paired training case with 3-6 items")
    def agree(r, m):
        rep = {str(i) for i in r["repeated_item_ids"]}
        kept = {str(i["id"]) for i in strip_header(cfg, r["items"])}
        return sum((x["status"] != "answered") == (str(x["id"]) in rep) for x in m["marks"] if str(x["id"]) in kept) / len(kept)
    return max(zip(cands, mark(city, cands)), key=lambda rm: agree(*rm))


if __name__ == "__main__":
    main()
