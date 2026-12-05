import json
import shutil
from pathlib import Path

import pytest
import yaml

import stamped.city as city
from stamped.build import main as build_main
from stamped.predict import main
from stamped.screen import main as screen_main

FIX = Path(__file__).parent / "fixtures" / "train"
VOCAB = {t["name"] for t in json.loads((FIX / "seattle" / "manifest.json").read_text())["topics"]}


@pytest.fixture
def cities(tmp_path, monkeypatch):
    """Copy of cities/seattle without rules, built from the synthetic snapshot."""
    shutil.copytree(city.CITIES / "seattle", tmp_path / "cities" / "seattle", ignore=shutil.ignore_patterns("rules"))
    monkeypatch.setattr(city, "CITIES", tmp_path / "cities")
    monkeypatch.setattr(city, "ROOT", tmp_path)
    monkeypatch.setattr("stamped.build.CITIES", tmp_path / "cities")
    monkeypatch.setattr("stamped.screen.ROOT", tmp_path)
    monkeypatch.setenv("STAMPED_TRAIN", str(FIX))
    build_main(["--city", "seattle"])
    return tmp_path / "cities" / "seattle"


def run(tmp_path, task, rows):
    i, o = tmp_path / "in.jsonl", tmp_path / "out.jsonl"
    i.write_text("".join(json.dumps(r) + "\n" for r in rows))
    main(["--city", "seattle", "--task", task, "--in", str(i), "--out", str(o)])
    return [json.loads(l) for l in o.read_text().splitlines()]


def test_build_rules(cities):
    rules = {p.stem: yaml.safe_load(p.read_text()) for p in (cities / "rules").glob("*.yaml")}
    assert rules["_all"]["permits"] == 46
    assert rules["unit-lot-subdivision"]["permits"] == 20 and rules["new-building"]["permits"] == 3
    for r in rules.values():
        shares = [t["share"] for t in r["topics"]]
        assert shares == sorted(shares, reverse=True)
        assert {t["topic"] for t in r["topics"]} <= VOCAB
        for t in r["topics"]:
            assert t["draft"] != "See note." and "206-555" not in t["draft"]


def test_round_one(cities, tmp_path):
    rows = [
        {"permit": "1", "description": "Land Use Application to subdivide one development site into 4 unit lots.", "plan_text": ""},
        {"permit": "2", "description": "Land Use Application to adjust the boundary between two parcels.", "plan_text": ""},
        {"permit": "3", "description": "", "plan_text": ""},
    ]
    out = run(tmp_path, "round-one", rows)
    assert len(out) == 3 and all(len(o["topics"]) == 10 and set(o["topics"]) <= VOCAB for o in out)
    assert [o["kind"] for o in out] == ["unit lot subdivision", "lot boundary adjustment", "other"]
    top = lambda name: [t["topic"] for t in yaml.safe_load((cities / "rules" / name).read_text())["topics"]][:10]
    assert out[0]["topics"] == top("unit-lot-subdivision.yaml")
    assert out[1]["topics"] == top("_all.yaml")  # 5 training permits < 15: falls back


def test_fix_check_baseline(cities, tmp_path):
    fc = [{"permit": "p", "discipline": "d", "items": [{"id": "1", "text": "a"}, {"id": "2", "text": "b"}], "reply_text": ""}]
    out = run(tmp_path, "fix-check", fc)
    assert len(out) == 1 and len(out[0]["marks"]) == 2


def test_screen(cities, tmp_path):
    screen_main(["--city", "seattle", "--permit", "3040001-LU", "--measured", "names 69%"])
    d = json.loads((tmp_path / "web" / "data" / "seattle" / "round-one.json").read_text())
    assert d["kind"] == "unit lot subdivision" and d["address"].endswith("Ave N") and d["measured"] == "names 69%"
    assert len(d["drafts"]) == 10 and all(x["text"] for x in d["drafts"])
