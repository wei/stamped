import json
import re

import httpx
import pytest
import yaml

import stamped.marker as marker
from stamped.screen import main as screen_main
from test_predict import FIX, cities, run  # noqa: F401  (cities is a fixture)

ROWS = [json.loads(l) for l in (FIX / "seattle" / "fix-check.jsonl").read_text().splitlines()]

SHEET = re.compile(r"\bsheets?\s+(?:no\.?\s*|number\s*|#\s*)?[A-Z]?\d|\b[A-Z]{1,3}\d(?:\.\d+)?\b")


def per_item(reply):
    """{item id: that item's part of the reply} for a numbered reply ("1. ... 2. ..."); {} when the reply is not numbered."""
    segs = {}
    for seg in re.split(r"(?<=\.)\s+(?=\d{1,2}\.\s)", reply.strip()):
        m = re.match(r"(\d{1,2})\.\s*(.*)", seg, re.S)
        if m:
            segs[m.group(1)] = m.group(2).strip()
    return segs


@pytest.fixture
def model(cities, tmp_path, monkeypatch):
    """Mocked ai& endpoint playing the fc-3 marker: a reply that names the plan sheet the change is shown on is
    answered, a reply that addresses the item without naming a sheet is weak, an unaddressed item is missing.
    drop={id} omits that id."""
    monkeypatch.setattr(marker, "CITIES", cities.parent)
    monkeypatch.setattr(marker, "CACHE", tmp_path / "cache")
    calls, drop = [], set()

    def handler(req):
        prompt = json.loads(req.content)["messages"][0]["content"]
        calls.append(prompt)
        cases = []
        for n, block in enumerate(prompt.split("=== Case ")[1:], 1):
            corr, reply = block.split("\nReply:\n", 1)
            segs = per_item(reply)
            marks = []
            for i, _ in re.findall(r"^\[(\w+)\] (.*)$", corr, re.M):
                if i in drop:
                    continue
                part = segs[i] if i in segs else ("" if segs else reply.strip())
                status = "missing" if not part else "answered" if SHEET.search(part) else "weak"
                marks.append({"id": i, "status": status, "quote": part[:300]})
            cases.append({"case": n, "marks": marks})
        content = "```json\n" + json.dumps({"cases": cases}) + "\n```"
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    monkeypatch.setattr(marker, "_client", lambda: httpx.Client(base_url="http://m", transport=httpx.MockTransport(handler)))
    return calls, drop


def test_sheet_named_is_answered(model, tmp_path):
    """The fc-3 rule: only a reply that names the plan sheet the change is shown on is answered."""
    items = [{"id": "1", "text": "Show tree protection fencing for all trees to be retained."}]
    rows = [
        {"permit": "7001000-CN", "discipline": "Tree review", "items": items,
         "reply_text": "Tree protection fencing is now shown for all retained trees on sheet L2.1."},
        {"permit": "7001001-CN", "discipline": "Tree review", "items": items,
         "reply_text": "Tree protection fencing has been added for all retained trees."},
        {"permit": "7001002-CN", "discipline": "Tree review", "items": items, "reply_text": ""},
    ]
    out = run(tmp_path, "fix-check", rows)
    assert [m["status"] for m in out[0]["marks"]] == ["answered"]  # the fix, on a named sheet
    assert [m["status"] for m in out[1]["marks"]] == ["weak"]  # the fix, but no sheet named
    assert [m["status"] for m in out[2]["marks"]] == ["missing"]  # nothing addressed


def test_prompt_version_bumped(cities):
    """fc-3: the stricter prompt is versioned in the city, so marks made under fc-2 are not reused."""
    assert yaml.safe_load((cities / "fixcheck.yaml").read_text())["prompt_version"] == "fc-3"


def test_prompt_version_remarks(model, cities, tmp_path):
    """The version is part of the cache key, so a bump alone re-marks already marked replies."""
    calls, _ = model
    run(tmp_path, "fix-check", ROWS[:1])
    assert len(calls) == 1
    p = cities / "fixcheck.yaml"
    cfg = yaml.safe_load(p.read_text())
    cfg["prompt_version"] = "fc-4"
    p.write_text(yaml.safe_dump(cfg, sort_keys=False, allow_unicode=True, width=100))
    run(tmp_path, "fix-check", ROWS[:1])
    assert len(calls) == 2


def test_batches_and_rows(model, tmp_path):
    calls, _ = model
    out = run(tmp_path, "fix-check", ROWS)
    assert sorted(c.count("=== Case ") for c in calls) == [2, 5, 5]
    assert len(out) == len(ROWS)
    for o, r in zip(out, ROWS):
        assert [m["id"] for m in o["marks"]] == [i["id"] for i in r["items"]]
        assert set(o["marks"][0]) == {"id", "status"}
    # 7004518-CN: item 1 names sheet L2.1, items 2-4 address the item without naming a sheet
    assert [m["status"] for m in out[0]["marks"]] == ["answered", "answered", "weak", "weak", "weak"]
    # the other replies describe the fix ("revised sheets") without naming the sheet it is drawn on
    assert all(m["status"] == "weak" for o in out[1:] for m in o["marks"][1:])
    run(tmp_path, "fix-check", ROWS)
    assert len(calls) == 3  # second run is all cache


def test_header_dropped(model, tmp_path):
    calls, _ = model
    run(tmp_path, "fix-check", ROWS[:1])
    assert "reviewed for conformance" not in calls[0] and "[1] Show tree" in calls[0]


def test_prompt_asks_for_sheet(model, tmp_path):
    """The stricter criterion is in the prompt the marker sends."""
    calls, _ = model
    run(tmp_path, "fix-check", ROWS[:1])
    assert "names the exact plan sheet" in calls[0] and "Only a reply that names the exact sheet" in calls[0]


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
    monkeypatch.delenv("AIAND_API_KEY", raising=False)
    with pytest.raises(SystemExit, match="AIAND_API_KEY"):
        run(tmp_path, "fix-check", ROWS[:1])


def test_build_rates(cities):
    assert yaml.safe_load((cities / "fixcheck.yaml").read_text())["usual_rates"]["Tree review"] == 0.46


def test_screen(model, tmp_path):
    screen_main(["--city", "seattle", "--task", "fix-check", "--permit", "7004518-CN", "--discipline", "Tree review"])
    d = json.loads((tmp_path / "web" / "data" / "seattle" / "fix-check.json").read_text())
    assert d["sample"] is False and d["permit"] == "7004518-CN" and d["usual_rate"] == 0.46
    assert d["approval"] == {"auto_enabled": False, "clean_error_rate": 0.17}
    assert [(i["id"], i["status"], i["repeated_in_second_letter"]) for i in d["items"]] == [
        ("1", "answered", False), ("2", "weak", True), ("3", "weak", True), ("4", "weak", True)]
    assert "L2.1" in d["items"][0]["reply"]  # the one answered item points at the sheet
    assert all(set(i) == {"id", "correction", "reply", "status", "repeated_in_second_letter"} for i in d["items"])


def test_screen_picks_when_missing(model, tmp_path):
    screen_main(["--city", "seattle", "--task", "fix-check", "--permit", "7999999-CN"])
    d = json.loads((tmp_path / "web" / "data" / "seattle" / "fix-check.json").read_text())
    assert 3 <= len(d["items"]) <= 6 and any(i["repeated_in_second_letter"] for i in d["items"])
