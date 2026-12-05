"""Stamped gate: scores a worktree's predictions against a holdout it alone reads."""
import argparse, hashlib, json, os, random, re, subprocess, sys, tempfile
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from scipy.stats import fisher_exact

GATE_DIR = Path(__file__).resolve().parents[1]
TIMEOUT = 600
PHONE = re.compile(r"(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")


class HoldoutMissing(Exception): pass
class PredictError(Exception): pass
class GateBroken(Exception): pass


def holdout_dir(city):
    return Path(os.environ.get("STAMPED_HOLDOUT") or "~/.stamped/holdout").expanduser() / city


def train_manifest(city):
    return Path(os.environ.get("STAMPED_TRAIN") or "~/.stamped/train").expanduser() / city / "manifest.json"


def data_hash(city):
    m = train_manifest(city)
    return hashlib.sha256(m.read_bytes()).hexdigest() if m.is_file() else "missing"


def jl(path):
    path = Path(path)
    if not path.exists():
        raise HoldoutMissing(str(path))
    return [json.loads(l) for l in path.read_text().splitlines() if l.strip()]


def sha(paths, root):
    h = hashlib.sha256()
    for p in sorted(paths):
        h.update(str(p.relative_to(root)).encode() + p.read_bytes())
    return h.hexdigest()


def gate_hash():
    files = [p for p in GATE_DIR.rglob("*.py") if ".venv" not in p.parts and "__pycache__" not in p.parts]
    return sha(files, GATE_DIR)


def holdout_hash(city):
    d = holdout_dir(city)
    return sha([p for p in d.rglob("*") if p.is_file()], d) if d.is_dir() else "missing"


def main_repo():
    out = subprocess.run(["git", "rev-parse", "--git-common-dir"], cwd=GATE_DIR, capture_output=True, text=True, check=True).stdout.strip()
    return (GATE_DIR / out).resolve().parent


def predict_cmd(worktree, city, task, inp, out):
    return ["uv", "run", "--project", str(worktree), "stamped-predict", "--city", city, "--task", task, "--in", str(inp), "--out", str(out)]


def run_predict(worktree, city, task, inp):
    out = Path(tempfile.mkdtemp()) / f"{task}.jsonl"
    # copy inputs out of the holdout dir so predict never learns where labels.jsonl lives
    src = out.parent / "inputs.jsonl"
    src.write_bytes(Path(inp).read_bytes())
    env = {k: v for k, v in os.environ.items() if k != "STAMPED_HOLDOUT"}
    try:
        r = subprocess.run(predict_cmd(worktree, city, task, src, out), capture_output=True, text=True, timeout=TIMEOUT, env=env)
    except subprocess.TimeoutExpired:
        raise PredictError(f"predict timed out after {TIMEOUT}s")
    if r.returncode != 0 or not out.exists():
        raise PredictError(f"predict exit {r.returncode}: {r.stderr[-500:]}")
    return jl(out)


class Ctx:
    def __init__(self, worktree, city):
        self.worktree, self.city, self.holdout, self._preds = Path(worktree), city, holdout_dir(city), {}

    def tasks(self):
        # a new city starts with round-one only; fix-check holdout comes later
        return [t for t in ("round-one", "fix-check") if (self.holdout / t / "inputs.jsonl").exists()] or ["round-one"]

    def inputs(self, task):
        return jl(self.holdout / task / "inputs.jsonl")

    def labels(self, task):
        return jl(self.holdout / task / "labels.jsonl")

    def preds(self, task):
        if task not in self._preds:
            self.inputs(task)  # raises HoldoutMissing early
            self._preds[task] = run_predict(self.worktree, self.city, task, self.holdout / task / "inputs.jsonl")
        return self._preds[task]


# ---- scorers (pure; selftest feeds them random data) ----

def r1_score(preds, labels, train):
    true = {l["permit"]: set(l["topics"]) for l in labels}
    base = {t for t, _ in Counter(t for r in train for t in r["topics"]).most_common(10)}
    pred = {p["permit"]: set(p["topics"][:10]) for p in preds}
    diffs = np.array([(len(pred.get(k, set()) & v) - len(base & v)) / len(v) for k, v in true.items() if v])
    if not len(diffs):
        raise GateBroken("R1: no labelled permits")
    means = np.random.default_rng(0).choice(diffs, (2000, len(diffs))).mean(axis=1)
    lo, hi = np.percentile(means, [2.5, 97.5])
    return {"pass": bool(lo > 0), "summary": f"model beats one list by {diffs.mean():+.1%} (95% CI {lo:+.1%} to {hi:+.1%}, n={len(diffs)})",
            "metrics": {"mean_diff": float(diffs.mean()), "ci_low": float(lo), "ci_high": float(hi), "n": len(diffs)}}


def a4_score(preds, labels):
    lab = {(l["permit"], l["discipline"]): l for l in labels}
    reply = [[0, 0], [0, 0]]  # [clean, flagged] x [no second letter, second letter]
    item = [[0, 0], [0, 0]]   # [answered, flagged] x [not repeated, repeated]
    for p in preds:
        l = lab.get((p["permit"], p["discipline"]))
        if l is None:
            continue
        bad = [m["status"] != "answered" for m in p["marks"]]
        reply[int(any(bad))][int(l["second_letter"])] += 1
        rep = set(l["repeated_item_ids"])
        for m, b in zip(p["marks"], bad):
            item[int(b)][int(m["id"] in rep)] += 1
    p1 = fisher_exact(reply, alternative="greater")[1]  # flagged row has more "second letter"
    p2 = fisher_exact(item, alternative="greater")[1]
    r = lambda row: row[1] / max(sum(row), 1)
    summary = (f"clean {r(reply[0]):.0%} (n={sum(reply[0])}) vs flagged {r(reply[1]):.0%} (n={sum(reply[1])}), p={p1:.4f}; "
               f"items answered {r(item[0]):.0%} (n={sum(item[0])}) vs flagged {r(item[1]):.0%} (n={sum(item[1])}) repeated, p={p2:.4f}")
    return {"pass": bool(p1 < 0.05 and p2 < 0.05 and r(reply[1]) > r(reply[0]) and r(item[1]) > r(item[0])), "summary": summary,
            "metrics": {"reply_table": reply, "item_table": item, "p_reply": p1, "p_item": p2}}


# ---- checks ----

def chk_A1(c):
    bad = []
    for task in c.tasks():
        n_in, n_out = len(c.inputs(task)), len(c.preds(task))
        if n_in != n_out:
            bad.append(f"{task}: {n_out} rows for {n_in} inputs")
    return {"pass": not bad, "summary": "; ".join(bad) or "row counts match", "metrics": {}}


def chk_R1(c):
    return r1_score(c.preds("round-one"), c.labels("round-one"), jl(c.holdout / "round-one" / "train_topics.jsonl"))


def chk_A4(c):
    return a4_score(c.preds("fix-check"), c.labels("fix-check"))


def a4r_score(preds, labels):
    """Reply level, within letter length: flagged vs clean second-letter rate, stratified by item count
    (1, 2, 3, 4-5, 6+), one-sided Mantel-Haenszel. Plain reply level passes on random marks (longer letters
    get flagged by chance and come back more often), which S0 caught."""
    from scipy.stats import norm
    lab = {(l["permit"], l["discipline"]): l for l in labels}
    strata = {}
    for p in preds:
        l = lab.get((p["permit"], p["discipline"]))
        if l is None:
            continue
        n = len(p["marks"]); k = n if n <= 3 else (4 if n <= 5 else 6)
        t = strata.setdefault(k, [[0, 0], [0, 0]])
        t[int(any(m["status"] != "answered" for m in p["marks"]))][int(l["second_letter"])] += 1
    x = e = v = 0.0
    for (a, b), (c, d) in strata.values():
        n = a + b + c + d
        if n < 2:
            continue
        r1, c1 = c + d, b + d
        x += d; e += r1 * c1 / n; v += (a + b) * r1 * (a + c) * c1 / (n * n * (n - 1))
    pval = float(norm.sf((x - e) / v ** 0.5)) if v > 0 else 1.0
    tot = [[sum(t[i][j] for t in strata.values()) for j in (0, 1)] for i in (0, 1)]
    r = lambda row: row[1] / max(sum(row), 1)
    return {"pass": bool(pval < 0.05 and x > e), "metrics": {"strata": {str(k): t for k, t in strata.items()}, "p_mh": pval, "observed": x, "expected": e},
            "summary": f"reply level within letter length: clean {r(tot[0]):.0%} (n={sum(tot[0])}) vs flagged {r(tot[1]):.0%} (n={sum(tot[1])}); "
                       f"flagged replies with a second letter {x:.0f} vs {e:.1f} expected at the same letter length, p={pval:.4f}"}


def chk_A4R(c):
    # added 2026-12-05 by Wei's decision after A4 failed on items (ledger); A4 itself is unchanged
    return a4r_score(c.preds("fix-check"), c.labels("fix-check"))


def chk_S1(c):
    texts = {f"{t} predictions": "\n".join(json.dumps(r) for r in c.preds(t)) for t in c.tasks()}
    for f in sorted((c.worktree / "web" / "data").rglob("*.json")):
        texts[str(f.relative_to(c.worktree))] = f.read_text()
    hits = [f"{k}: {m}" for k, t in texts.items() for rx in (PHONE, EMAIL) for m in rx.findall(t)]
    return {"pass": not hits, "summary": f"{len(hits)} phone/email hits" + (f", e.g. {hits[0]}" if hits else ""), "metrics": {"hits": len(hits)}}


def selftest(city, holdout=None):
    """Return list of failures; empty means the gate can tell random from real."""
    c = Ctx(".", city)
    if holdout:
        c.holdout = Path(holdout)
    rng, failures = random.Random(0), []
    if "fix-check" in c.tasks():
        fix_in, fix_lab = c.inputs("fix-check"), c.labels("fix-check")
        marks = lambda r: [{"id": i["id"], "status": rng.choice(["answered", "weak", "missing"])} for i in r["items"]]
        fake = [{"permit": r["permit"], "discipline": r["discipline"], "marks": marks(r)} for r in fix_in]
        res = a4_score(fake, fix_lab)
        if res["pass"]:
            failures.append("A4 passed on random marks")
        if a4r_score(fake, fix_lab)["pass"]:
            failures.append("A4R passed on random marks")
        # and a scorer that always fails is broken too: oracle answers must pass
        fl = {(l["permit"], l["discipline"]): set(l["repeated_item_ids"]) for l in fix_lab}
        orc = [{"permit": r["permit"], "discipline": r["discipline"],
                "marks": [{"id": i["id"], "status": "missing" if i["id"] in fl.get((r["permit"], r["discipline"]), set()) else "answered"} for i in r["items"]]}
               for r in fix_in]
        if not a4_score(orc, fix_lab)["pass"]:
            failures.append("A4 failed on oracle marks")
    lab, train = c.labels("round-one"), jl(c.holdout / "round-one" / "train_topics.jsonl")
    vocab = sorted({t for r in lab + train for t in r["topics"]})
    fake = [{"permit": l["permit"], "topics": rng.sample(vocab, min(10, len(vocab)))} for l in lab]
    if r1_score(fake, lab, train)["pass"]:
        failures.append("R1 passed on random topics")
    if not r1_score([{"permit": l["permit"], "topics": l["topics"][:10]} for l in lab], lab, train)["pass"]:
        failures.append("R1 failed on oracle topics")
    return failures


def chk_S0(c):
    try:
        failures = selftest(c.city, c.holdout)
    except HoldoutMissing as e:
        raise GateBroken(f"holdout missing: {e}")
    if failures:
        raise GateBroken("; ".join(failures))
    return {"pass": True, "summary": "random marks and random topics fail", "metrics": {}}


def stub(cid):
    # an unwritten check breaks the gate (exit 2) instead of burning agent tries
    def f(c):
        raise GateBroken(f"{cid} not implemented yet (written by Wei)")
    return f


CHECKS = {"A1": chk_A1, "A2": stub("A2"), "A3": stub("A3"), "A4": chk_A4, "A4R": chk_A4R, "P1": stub("P1"), "R1": chk_R1, "R2": stub("R2"), "S0": chk_S0, "S1": chk_S1}


def run_check(cid, ctx):
    try:
        res = CHECKS[cid](ctx)
    except HoldoutMissing:
        res = {"pass": False, "summary": "holdout missing", "metrics": {}}
    except PredictError as e:
        res = {"pass": False, "summary": str(e), "metrics": {}}
    return {"id": cid, **res}


def git_head(worktree):
    return subprocess.run(["git", "rev-parse", "HEAD"], cwd=worktree, capture_output=True, text=True, check=True).stdout.strip()


def cmd_run(a):
    ids = a.checks.split(",")
    unknown = [i for i in ids if i not in CHECKS]
    if unknown:
        raise GateBroken(f"unknown checks {unknown}")
    wt = Path(a.worktree).resolve()
    ctx = Ctx(wt, a.city)
    results = [run_check(i, ctx) for i in ids]
    rdir = main_repo() / "receipts"
    rdir.mkdir(exist_ok=True)
    n = 1
    while (rdir / f"{a.job}-{n}.json").exists():
        n += 1
    receipt = {"job": a.job, "city": a.city, "n": n, "pass": all(r["pass"] for r in results), "commit": git_head(wt), "gate_hash": gate_hash(),
               "data_hash": data_hash(a.city), "holdout_hash": holdout_hash(a.city), "checks": results,
               "at": datetime.now(timezone(timedelta(hours=9))).isoformat(timespec="seconds")}
    text = json.dumps(receipt, indent=2)
    (rdir / f"{a.job}-{n}.json").write_text(text + "\n")
    print(json.dumps(receipt))  # one line: the factory runner parses the last stdout line
    return 0 if receipt["pass"] else 1


def cmd_selftest(a):
    failures = selftest(a.city)
    print(json.dumps({"selftest": "FAIL" if failures else "ok", "failures": failures}))
    return 2 if failures else 0


def main(argv=None):
    ap = argparse.ArgumentParser(prog="stamped-gate")
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--worktree", required=True)
    r.add_argument("--job", required=True)
    r.add_argument("--checks", required=True)
    r.add_argument("--city", required=True)
    r.set_defaults(fn=cmd_run)
    st = sub.add_parser("selftest")
    st.add_argument("--city", default="seattle")
    st.set_defaults(fn=cmd_selftest)
    a = ap.parse_args(argv)
    try:
        return a.fn(a)
    except Exception as e:  # any exception, including a failed selftest, means the gate is broken
        print(json.dumps({"gate_broken": f"{type(e).__name__}: {e}"}), file=sys.stderr)
        return 2


def cli():
    sys.exit(main())
