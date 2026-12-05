"""Rebuild cities/seattle/rules/*.yaml from the training snapshot.

Run: uv run stamped-build --city seattle   (reads $STAMPED_TRAIN/seattle, default ~/.stamped/train)
"""
import json
from collections import Counter, defaultdict
from pathlib import Path

import yaml

from stamped.city import kind_of, load_city, mask, slug, train_dir

CITY = "seattle"
HERE = Path(__file__).resolve().parent


def vocabulary(manifest):
    v = manifest["topics"]
    if isinstance(v, dict):
        return list(v)
    return [t if isinstance(t, str) else (t.get("name") or t.get("topic") or t["id"]) for t in v]


def pick_draft(comments):
    """Shortest clear comment: at least 8 words, so headers and fragments lose to real sentences."""
    clear = [c for c in comments if len(c["text"].split()) >= 8] or comments
    c = min(clear, key=lambda c: len(c["text"]))
    return mask(" ".join(c["text"].split())), c["permit"]


def rank(rows, vocab):
    count, comments = Counter(), defaultdict(list)
    for r in rows:
        count.update(set(r["topics"]) & vocab)
        for c in r.get("comments", []):
            if c.get("topic") in vocab and c.get("text", "").strip():
                comments[c["topic"]].append({"text": c["text"], "permit": r["permit"]})
    out = []
    for topic, n in sorted(count.items(), key=lambda kv: (-kv[1], kv[0])):
        t = {"topic": topic, "share": round(n / len(rows), 3), "count": n}
        if comments[topic]:
            t["draft"], t["source_permit"] = pick_draft(comments[topic])
        out.append(t)
    return out


def build(src=None, out=None):
    src, out = Path(src or train_dir(CITY)), Path(out or HERE / "rules")
    manifest = json.loads((src / "manifest.json").read_text())
    vocab = set(vocabulary(manifest))
    rows = [json.loads(l) for l in (src / "round-one.jsonl").read_text().splitlines() if l.strip()]
    cfg = load_city(CITY)
    by_kind = defaultdict(list)
    for r in rows:
        by_kind[kind_of(cfg, r.get("description"))].append(r)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.yaml"):
        old.unlink()
    for kind, rs in [("all", rows)] + sorted(by_kind.items()):
        name = "_all" if kind == "all" else slug(kind)
        doc = {"kind": kind, "permits": len(rs), "topics": rank(rs, vocab)}
        (out / f"{name}.yaml").write_text(yaml.safe_dump(doc, sort_keys=False, allow_unicode=True, width=100))
    return {k: len(v) for k, v in by_kind.items()} | {"all": len(rows)}
