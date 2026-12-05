import json

from stamped.predict import main


def run(tmp_path, task, rows):
    i, o = tmp_path / "in.jsonl", tmp_path / "out.jsonl"
    i.write_text("".join(json.dumps(r) + "\n" for r in rows))
    main(["--task", task, "--in", str(i), "--out", str(o)])
    return [json.loads(l) for l in o.read_text().splitlines()]


def test_row_counts_match(tmp_path):
    r1 = [{"permit": f"p{n}", "description": "", "plan_text": ""} for n in range(3)]
    out = run(tmp_path, "round-one", r1)
    assert len(out) == 3 and all(len(o["topics"]) == 10 for o in out)
    fc = [{"permit": "p", "discipline": "d", "items": [{"id": "1", "text": "a"}, {"id": "2", "text": "b"}], "reply_text": ""}]
    out = run(tmp_path, "fix-check", fc)
    assert len(out) == 1 and len(out[0]["marks"]) == 2
