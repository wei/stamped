"""Predict entrypoint. Contract: CONTRACTS.md on master."""
import argparse
import json

from stamped.city import kind_of, load_city, load_rules
from stamped.marker import mark


def ranked_topics(city, kind):
    topics = load_rules(city, kind)["topics"]
    names = {t["topic"] for t in topics}
    # Top up a short kind list from _all, keeping each topic's rule metadata.
    if len(topics) < 10:
        topics = topics + [t for t in load_rules(city, "_all")["topics"] if t["topic"] not in names]
    return topics[:10]


def round_one(city):
    cfg, cache = load_city(city), {}

    def predict(row):
        kind = kind_of(cfg, row.get("description"))
        if kind not in cache:
            cache[kind] = [t["topic"] for t in ranked_topics(city, kind)]
        return {"permit": row["permit"], "kind": kind, "topics": list(cache[kind])}
    return predict


def fix_check(city):
    """Marks whole files at once so the marker can batch cases."""
    def predict(rows):
        return [{"permit": o["permit"], "discipline": o["discipline"],
                 "marks": [{"id": m["id"], "status": m["status"]} for m in o["marks"]]} for o in mark(city, rows)]
    return predict


TASKS = {"round-one": lambda city: lambda rows: map(round_one(city), rows), "fix-check": fix_check}


def main(argv=None):
    ap = argparse.ArgumentParser(prog="stamped-predict")
    ap.add_argument("--city", default="seattle")
    ap.add_argument("--task", required=True, choices=TASKS)
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    fn = TASKS[a.task](a.city)
    with open(a.inp) as f:
        rows = [json.loads(line) for line in f if line.strip()]
    with open(a.out, "w") as g:
        for p in fn(rows):
            g.write(json.dumps(p) + "\n")


if __name__ == "__main__":
    main()
