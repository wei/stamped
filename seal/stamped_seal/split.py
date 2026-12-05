"""Label permits with topics, split by application date, write holdout + training snapshot + manifest."""

import hashlib
import json
import re
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import yaml

from . import fetch
from .parse import kind_of

HOLDOUT_N, TRAIN_N, TOP_K = 100, 260, 10

EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
PHONE = re.compile(r"(\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b")


def mask(text: str) -> str:
    return PHONE.sub("[phone]", EMAIL.sub("[email]", text))


def load_topics(path: Path) -> list[tuple[str, re.Pattern]]:
    spec = yaml.safe_load(path.read_text())
    return [(t["name"], re.compile("|".join(t["keywords"]), re.I)) for t in spec["topics"]]


def topics_of(comment: dict, topics) -> list[str]:
    text = f"{comment['subject']} {comment['review_type']} {comment['text']}"
    return [name for name, rx in topics if rx.search(text)]


def _write_jsonl(path: Path, rows) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = "".join(json.dumps(r) + "\n" for r in rows).encode()
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def recall_at_k(ranked: list[str], truth: list[str]) -> float:
    return len(set(ranked[:TOP_K]) & set(truth)) / len(truth)


def baselines(train: list[dict], holdout: list[dict]) -> dict:
    """R1 sanity: one ranked list for every permit vs one list per kind (padded from the overall list)."""
    overall = [t for t, _ in Counter(t for r in train for t in r["topics"]).most_common()]
    by_kind = {}
    for k in {r["kind"] for r in train}:
        own = [t for t, _ in Counter(t for r in train if r["kind"] == k for t in r["topics"]).most_common()]
        by_kind[k] = own + [t for t in overall if t not in own]
    one = [recall_at_k(overall, h["topics"]) for h in holdout]
    kind = [recall_at_k(by_kind.get(h["kind"], overall), h["topics"]) for h in holdout]
    return {"one_list": sum(one) / len(one), "by_kind": sum(kind) / len(kind), "n": len(holdout)}


def copy_code(city_dir: Path, train_dir: Path) -> dict | None:
    """Copy the city's code clauses (seal/<city>/code*.jsonl, saved from Municode) into the training snapshot."""
    if not (city_dir / "code.jsonl").exists():
        return None
    files = {}
    for name in ("code.jsonl", "code_renames.jsonl"):
        if (src := city_dir / name).exists():
            data = src.read_bytes()
            (train_dir / name).write_bytes(data)
            files[name] = hashlib.sha256(data).hexdigest()
    rows = [json.loads(ln) for ln in (city_dir / "code.jsonl").read_text().splitlines()]
    return {"versions": sorted({r["version"] for r in rows}), "fetched": max(r["fetched"] for r in rows),
            "clauses": len(rows), "files": files}


def run(home: Path, city: str, topics_path: Path):
    raw = home / "raw" / city
    topics = load_topics(topics_path)
    rows = [json.loads(ln) for ln in (raw / "parsed.jsonl").read_text().splitlines()]
    for r in rows:
        for c in r["comments"]:
            c["topics"] = topics_of(c, topics)
        r["topics"] = sorted({t for c in r["comments"] for t in c["topics"]})
    usable = sorted((r for r in rows if r["topics"]), key=lambda r: (r["applied"], r["permit"]), reverse=True)
    holdout, train = usable[:HOLDOUT_N], usable[HOLDOUT_N:HOLDOUT_N + TRAIN_N]
    split_date = holdout[-1]["applied"]
    print(f"{len(rows)} parsed, {len(rows) - len(usable)} dropped (no topic in first-cycle letters), "
          f"holdout {len(holdout)} (applied {split_date}..{holdout[0]['applied']}), "
          f"train {len(train)} (applied {train[-1]['applied']}..{train[0]['applied']})")

    hold_dir = home / "holdout" / city / "round-one"
    _write_jsonl(hold_dir / "inputs.jsonl", ({"permit": r["permit"], "applied": r["applied"],
                                              "description": r["description"], "plan_text": mask(r["plan_text"])}
                                             for r in holdout))
    _write_jsonl(hold_dir / "labels.jsonl", ({"permit": r["permit"], "topics": r["topics"]} for r in holdout))
    _write_jsonl(hold_dir / "train_topics.jsonl", ({"topics": r["topics"]} for r in train))

    train_dir = home / "train" / city
    train_rows = [{
        "permit": r["permit"], "applied": r["applied"], "description": r["description"], "kind": r["kind"],
        "plan_text": mask(r["plan_text"]), "topics": r["topics"],
        "comments": [{"topic": c["topics"][0] if c["topics"] else None, "subject": mask(c["subject"]),
                      "text": mask(c["text"])} for c in r["comments"]],
    } for r in train]
    sha = _write_jsonl(train_dir / "round-one.jsonl", train_rows)

    spec = yaml.safe_load(topics_path.read_text())
    manifest = {
        "city": city,
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sources": {"permits": fetch.PERMITS_URL + " (permittypemapped='Master Use Permit')",
                    "document_list": fetch.DOCS_URL.format("<permit>"),
                    "document": fetch.GET_URL.format("<id>")},
        "selection": {"applied_from": fetch.APPLIED_FROM, "applied_to": fetch.APPLIED_TO[:10],
                      "rule": "Master Use Permit with a 'Plan Set - Land Use' dated before the first "
                              "'Correction Letter'; first cycle = letters before the first 'Correction Response*' "
                              "or resubmitted plan set; files over 8 MB skipped",
                      "label": "set of topics (keyword match on subject, review type and text) in first-cycle letters"},
        "split": {"by": "applied date", "holdout_from": split_date, "holdout_n": len(holdout),
                  "train_n": len(train), "dropped_no_topic": len(rows) - len(usable)},
        "counts": {"train_permits": len(train), "train_comments": sum(len(r["comments"]) for r in train),
                   "train_with_plan_text": sum(1 for r in train if r["plan_text"].strip()),
                   "kinds": dict(Counter(r["kind"] for r in train))},
        "files": {"round-one.jsonl": sha},
        "topics": spec["topics"],
    }
    mpath = train_dir / "manifest.json"
    if mpath.exists() and "fix_check" in (prev := json.loads(mpath.read_text())):
        manifest["fix_check"] = prev["fix_check"]  # written by the fix-check task; keep it
    if code := copy_code(topics_path.parent, train_dir):
        manifest["code"] = code
    mpath.write_text(json.dumps(manifest, indent=1))

    freq = Counter(t for r in train for t in r["topics"])
    print("top topics (train permits):", ", ".join(f"{t} {n}" for t, n in freq.most_common(12)))
    print("unused topics:", [n for n, _ in topics if n not in freq] or "none")
    for r in holdout:
        r["kind"] = kind_of(r["description"])
    b = baselines(train, holdout)
    print(f"R1 top-{TOP_K} recall on holdout (n={b['n']}): one list {b['one_list']:.1%}, list by kind {b['by_kind']:.1%}")
    for p in [hold_dir / f for f in ("inputs.jsonl", "labels.jsonl", "train_topics.jsonl")] + [train_dir / "round-one.jsonl", train_dir / "manifest.json"]:
        print(f"  {p} {p.stat().st_size / 1e6:.2f} MB")
