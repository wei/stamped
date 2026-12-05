import argparse
from pathlib import Path

from . import fetch

HOME = Path.home() / ".stamped"


def cli():
    ap = argparse.ArgumentParser(prog="stamped-seal")
    ap.add_argument("--city", required=True, choices=["seattle"])
    ap.add_argument("--limit", type=int, help="only the N newest eligible permits (for testing)")
    ap.add_argument("--stage", default="all", choices=["fetch", "parse", "split", "all"])
    ap.add_argument("--task", default="round-one", choices=["round-one", "fix-check"])
    a = ap.parse_args()
    raw = HOME / "raw" / a.city
    if a.task == "fix-check":  # fetch downloads; parse and split are one build step
        from . import fixcheck
        if a.stage in ("fetch", "all"):
            fixcheck.run_fetch(raw)
        if a.stage != "fetch":
            fixcheck.run_build(HOME, a.city)
        return
    if a.stage in ("fetch", "all"):
        fetch.run(raw, a.limit)
    if a.stage in ("parse", "all"):
        from . import parse
        parse.run(raw)
    if a.stage in ("split", "all"):
        from . import split
        split.run(HOME, a.city, Path(__file__).parent.parent / a.city / "topics.yaml")
