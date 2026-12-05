import json
import re

import httpx
import pytest
import yaml

import stamped.marker as marker
from stamped.screen import main as screen_main
from test_predict import FIX, cities, run  # noqa: F401  (cities is a fixture)

ROWS = [json.loads(l) for l in (FIX / "seattle" / "fix-check.jsonl").read_text().splitlines()]


@pytest.fixture
def model(cities, tmp_path, monkeypatch):
    """Mocked ai& endpoint: marks items naming 'fencing' weak, others answered. drop={id} omits that id."""
    monkeypatch.setattr(marker, "CITIES", cities.parent)
    monkeypatch.setattr(marker, "CACHE", tmp_path / "cache")
    calls, drop = [], set()

    def handler(req):
        prompt = json.loads(req.content)["messages"][0]["content"]
        calls.append(prompt)
        cases = []
        for n, block in enumerate(prompt.split("=== Case ")[1:], 1):
            corr = block.split("\nReply:\n")[0]
            marks = [{"id": i, "status": "weak" if "fencing" in t else "answered", "quote": "See note 4."}
                     for i, t in re.findall(r"^\[(\w+)\] (.*)$", corr, re.M) if i not in drop]
            cases.append({"case": n, "marks": marks})
        content = "```json\n" + json.dumps({"cases": cases}) + "\n```"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    monkeypatch.setattr(marker, "_client", lambda: httpx.Client(base_url="http://m", transport=httpx.MockTransport(handler)))
    return calls, drop


def test_batches_and_rows(model, tmp_path):
    calls, _ = model
    out = run(tmp_path, "fix-check", ROWS)
    assert sorted(c.count("=== Case ") for c in calls) == [2, 5, 5]
    assert len(out) == len(ROWS)
    for o, r in zip(out, ROWS):
        assert [m["id"] for m in o["marks"]] == [i["id"] for i in r["items"]]
        assert set(o["marks"][0]) == {"id", "status"}
    assert [m["status"] for m in out[0]["marks"]] == ["answered", "weak", "weak", "answered", "answered"]
    run(tmp_path, "fix-check", ROWS)
    assert len(calls) == 3  # second run is all cache


def test_header_dropped(model, tmp_path):
    calls, _ = model
    run(tmp_path, "fix-check", ROWS[:1])
    assert "reviewed for conformance" not in calls[0] and "[1] Show tree" in calls[0]


def test_incomplete_not_cached(model, tmp_path):
    calls, drop = model
    drop.add("2")
    out = run(tmp_path, "fix-check", ROWS[:1])
    assert len(calls) == 2  # retried once
    assert {m["status"] for m in out[0]["marks"][1:]} == {"weak"}  # unresolved falls back to weak
    assert not (tmp_path / "cache").exists() or not list((tmp_path / "cache").iterdir())
    drop.clear()
    run(tmp_path, "fix-check", ROWS[:1])
    assert len(calls) == 3 and len(list((tmp_path / "cache").iterdir())) == 1


def test_missing_env(cities, tmp_path, monkeypatch):
    monkeypatch.setattr(marker, "CITIES", cities.parent)
    monkeypatch.setattr(marker, "CACHE", tmp_path / "cache")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with pytest.raises(SystemExit, match="OPENAI_API_KEY"):
        run(tmp_path, "fix-check", ROWS[:1])


def test_build_rates(cities):
    assert yaml.safe_load((cities / "fixcheck.yaml").read_text())["usual_rates"]["Tree review"] == 0.46


def test_screen(model, tmp_path):
    screen_main(["--city", "seattle", "--task", "fix-check", "--permit", "7004518-CN", "--discipline", "Tree review"])
    d = json.loads((tmp_path / "web" / "data" / "seattle" / "fix-check.json").read_text())
    assert d["sample"] is False and d["permit"] == "7004518-CN" and d["usual_rate"] == 0.46
    assert d["approval"] == {"auto_enabled": False, "clean_error_rate": 0.17}
    assert [(i["id"], i["status"], i["repeated_in_second_letter"]) for i in d["items"]] == [
        ("1", "weak", True), ("2", "weak", True), ("3", "answered", False), ("4", "answered", False)]
    assert all(set(i) == {"id", "correction", "reply", "status", "repeated_in_second_letter"} for i in d["items"])


def test_screen_picks_when_missing(model, tmp_path):
    screen_main(["--city", "seattle", "--task", "fix-check", "--permit", "7999999-CN"])
    d = json.loads((tmp_path / "web" / "data" / "seattle" / "fix-check.json").read_text())
    assert 3 <= len(d["items"]) <= 6 and any(i["repeated_in_second_letter"] for i in d["items"])
