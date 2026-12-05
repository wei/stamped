"""Baseline predict entrypoint. Contract: CONTRACTS.md on master."""
import argparse
import json

BASELINE_TOPICS = [
    "Tree protection", "Access and easements", "Utilities", "Lot dimensions", "Drainage",
    "Existing structures", "Setbacks", "Street improvements", "Zoning compliance", "Legal description",
]


def predict_round_one(row):
    return {"permit": row["permit"], "kind": "unit lot subdivision", "topics": list(BASELINE_TOPICS)}


def predict_fix_check(row):
    return {"permit": row["permit"], "discipline": row["discipline"],
            "marks": [{"id": i["id"], "status": "answered"} for i in row["items"]]}


TASKS = {"round-one": predict_round_one, "fix-check": predict_fix_check}


def main(argv=None):
    ap = argparse.ArgumentParser(prog="stamped-predict")
    ap.add_argument("--task", required=True, choices=TASKS)
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    fn = TASKS[a.task]
    with open(a.inp) as f, open(a.out, "w") as g:
        for line in f:
            if line.strip():
                g.write(json.dumps(fn(json.loads(line))) + "\n")


if __name__ == "__main__":
    main()
