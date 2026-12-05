"""Predict entrypoint. Contract: CONTRACTS.md on master."""
import argparse
import json

from stamped.city import kind_of, load_city, load_rules


def round_one(city):
    cfg, cache = load_city(city), {}

    def predict(row):
        kind = kind_of(cfg, row.get("description"))
        if kind not in cache:
            topics = [t["topic"] for t in load_rules(city, kind)["topics"]]
            # top up a short kind list from _all so every permit gets 10
            topics += [t["topic"] for t in load_rules(city, "_all")["topics"] if t["topic"] not in topics]
            cache[kind] = topics[:10]
        return {"permit": row["permit"], "kind": kind, "topics": list(cache[kind])}
    return predict


def fix_check(city):
    return lambda row: {"permit": row["permit"], "discipline": row["discipline"],
                        "marks": [{"id": i["id"], "status": "answered"} for i in row["items"]]}


TASKS = {"round-one": round_one, "fix-check": fix_check}


def main(argv=None):
    ap = argparse.ArgumentParser(prog="stamped-predict")
    ap.add_argument("--city", default="seattle")
    ap.add_argument("--task", required=True, choices=TASKS)
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    fn = TASKS[a.task](a.city)
    with open(a.inp) as f, open(a.out, "w") as g:
        for line in f:
            if line.strip():
                g.write(json.dumps(fn(json.loads(line))) + "\n")


if __name__ == "__main__":
    main()
