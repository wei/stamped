import json, random, subprocess, sys
import pytest
from stamped_gate import cli

FAKE = '''
import argparse, json, os, random, pathlib
ap = argparse.ArgumentParser()
ap.add_argument("--city"); ap.add_argument("--task"); ap.add_argument("--in", dest="inp"); ap.add_argument("--out")
a = ap.parse_args()
mode = pathlib.Path(__file__).with_name("mode.txt").read_text().strip()
hold = pathlib.Path(os.environ["FAKE_ORACLE"]) / a.city / a.task
rows = [json.loads(l) for l in open(a.inp)]
labs = {(l["permit"], l.get("discipline")): l for l in map(json.loads, open(hold / "labels.jsonl"))}
rng = random.Random(1)
out = []
for r in rows:
    l = labs[(r["permit"], r.get("discipline"))]
    if a.task == "round-one":
        t = l["topics"] + [f"Z{i}" for i in range(10)] if mode == "good" else [f"X{rng.randrange(60)}" for _ in range(10)]
        out.append({"permit": r["permit"], "kind": "k", "topics": t[:10]})
    else:
        ms = []
        for i, it in enumerate(r["items"]):
            bad = (l["second_letter"] and i == 0) if mode == "good" else rng.random() < 0.5
            ms.append({"id": it["id"], "status": "weak" if bad else "answered"})
        out.append({"permit": r["permit"], "discipline": r["discipline"], "marks": ms})
open(a.out, "w").write("\\n".join(map(json.dumps, out)))
'''


def write(p, rows):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text("\n".join(json.dumps(r) for r in rows))


@pytest.fixture
def env(tmp_path, monkeypatch):
    root = tmp_path / "holdout"
    h = root / "seattle"
    ro = [{"permit": f"P{i}", "description": "d"} for i in range(30)]
    write(h / "round-one/inputs.jsonl", ro)
    write(h / "round-one/labels.jsonl", [{"permit": f"P{i}", "topics": [f"K{i%3}a", f"K{i%3}b", "C0"]} for i in range(30)])
    write(h / "round-one/train_topics.jsonl", [{"permit": f"T{i}", "topics": [f"C{j}" for j in range(10)] + [f"X{i}"]} for i in range(60)])
    fx = [{"permit": f"F{i}", "discipline": "d", "items": [{"id": f"{i}-1"}, {"id": f"{i}-2"}]} for i in range(200)]
    write(h / "fix-check/inputs.jsonl", fx)
    write(h / "fix-check/labels.jsonl", [{"permit": f"F{i}", "discipline": "d", "second_letter": i % 3 == 0,
                                          "repeated_item_ids": [f"{i}-1"] if i % 3 == 0 else []} for i in range(200)])
    wt = tmp_path / "wt"
    (wt / "web/data").mkdir(parents=True)
    (wt / "web/data/x.json").write_text('{"ok": 1}')
    (wt / "fake_predict.py").write_text(FAKE)
    (wt / "mode.txt").write_text("good")
    for c in (["init", "-q"], ["add", "."], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x"]):
        subprocess.run(["git", *c], cwd=wt, check=True)
    repo = tmp_path / "repo"
    (repo).mkdir()
    monkeypatch.setenv("STAMPED_HOLDOUT", str(root))
    monkeypatch.setenv("STAMPED_TRAIN", str(tmp_path / "train"))
    monkeypatch.setenv("FAKE_ORACLE", str(root))  # test-only oracle; the gate strips STAMPED_HOLDOUT from predict
    monkeypatch.setattr(cli, "main_repo", lambda: repo)
    monkeypatch.setattr(cli, "predict_cmd", lambda w, c, t, i, o: [sys.executable, str(w / "fake_predict.py"), "--city", c, "--task", t, "--in", str(i), "--out", str(o)])
    return wt, repo


def run(wt, checks="A1,R1,A4,S1,S0", job="j", city="seattle"):
    return cli.main(["run", "--worktree", str(wt), "--job", job, "--checks", checks, "--city", city])


def test_good_passes_and_receipt(env, capsys):
    wt, repo = env
    assert run(wt) == 0
    r = json.loads((repo / "receipts/j-1.json").read_text())
    assert r == json.loads(capsys.readouterr().out)
    assert r["city"] == "seattle" and r["data_hash"] == "missing"
    for k in ("job", "city", "n", "pass", "commit", "gate_hash", "data_hash", "holdout_hash", "checks", "at"):
        assert k in r
    assert r["at"].endswith("+09:00") and len(r["commit"]) == 40
    assert run(wt) == 0 and (repo / "receipts/j-2.json").exists()


def test_random_fails(env):
    wt, repo = env
    (wt / "mode.txt").write_text("random")
    assert run(wt, "R1,A4") == 1
    checks = {c["id"]: c for c in json.loads((repo / "receipts/j-1.json").read_text())["checks"]}
    assert not checks["R1"]["pass"] and not checks["A4"]["pass"]


def test_selftest_ok_then_permissive_scorer_is_broken(env, monkeypatch):
    assert cli.main(["selftest"]) == 0
    monkeypatch.setattr(cli, "a4_score", lambda p, l: {"pass": True, "summary": "", "metrics": {}})
    assert cli.main(["selftest"]) == 2
    assert run(env[0], "S0") == 2


def test_s1_catches_phone_and_stubs_fail(env):
    wt, repo = env
    (wt / "web/data/x.json").write_text('{"t": "call 206-555-1234 or a@b.com"}')
    assert run(wt, "S1") == 1
    assert run(wt, "A2") == 2  # unwritten check = gate broken


def test_holdout_missing(env, monkeypatch, tmp_path):
    monkeypatch.setenv("STAMPED_HOLDOUT", str(tmp_path / "nope"))
    assert run(env[0], "A1") == 1


def test_new_city_round_one_only_and_data_hash(env, tmp_path):
    wt, repo = env
    src, dst = tmp_path / "holdout/seattle/round-one", tmp_path / "holdout/testcity/round-one"
    dst.mkdir(parents=True)
    for f in src.iterdir():
        (dst / f.name).write_bytes(f.read_bytes())
    m = tmp_path / "train/testcity/manifest.json"
    m.parent.mkdir(parents=True)
    m.write_text('{"counts": {}}')
    assert run(wt, "A1,R1,S1,S0", job="k", city="testcity") == 0
    r = json.loads((repo / "receipts/k-1.json").read_text())
    assert r["city"] == "testcity" and r["data_hash"] == cli.hashlib.sha256(m.read_bytes()).hexdigest()
    assert cli.main(["selftest", "--city", "testcity"]) == 0
    assert run(wt, "A1", job="k", city="nowhere") == 1  # other city's holdout is never used
