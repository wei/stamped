"""Fix-check marker: asks the model for answered / weak / missing per correction item.

"answered" is strict: only a reply that names the exact plan sheet (sheet number/title) the change is shown on is
answered; a reply that addresses the item without naming that sheet is weak. prompt_version in cities/<city>/fixcheck.yaml
versions the prompt, so stricter marking does not reuse old marks.

Env: AIAND_BASE_URL (OpenAI-compatible, ends in /v1), AIAND_API_KEY. Model zai-org/glm-5.3.
"""
import hashlib
import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import yaml

from stamped.city import CITIES

MODEL = "zai-org/glm-5.3"
EFFORT = "medium"  # default effort overthinks: 5 cases ran past 20k tokens
BATCH, WORKERS = 5, 4  # reasoning takes ~2k tokens per case, so max_tokens scales with the batch
STATUSES = {"answered", "weak", "missing"}
CACHE = Path(os.environ.get("STAMPED_CACHE", "~/.stamped/cache")).expanduser() / "marks"
MAX_REPLY = 60000  # shortcut: covers the longest training reply (54k chars); cut beyond, chunk if replies grow

PROMPT = """You check an applicant's reply to a city's permit correction letter.
For each correction item, mark the reply:
- answered: the reply addresses the item and names the exact plan sheet - sheet number and/or sheet title - on which the
  change is shown, e.g. "tree protection fencing added on sheet C2.1, site plan". The sheet is required: the reviewer
  must be able to open that sheet and see the fix on it.
- weak: the reply mentions the item but does not name that exact plan sheet. Describing the fix without the sheet it is
  drawn on - "tree table updated", "revised plans submitted", "report uploaded" - is weak, and so is pointing at a
  general note, a document or another reply instead of the sheet, deferring, restating, or being vague. A note that
  refers to a sheet instead of showing the change on it is still weak.
- missing: the reply does not address the item.
Only a reply that names the exact sheet showing the change is answered; when torn between answered and weak, mark weak.
For each item also give "quote": the shortest verbatim passage (under 300 characters) of the reply that answers it, or "" if none.

Return strict JSON only, no prose, in this shape:
{"cases": [{"case": <case number>, "marks": [{"id": "<item id>", "status": "answered|weak|missing", "quote": "..."}]}]}
Every item of every case must have a mark.

"""


def load_cfg(city):
    return yaml.safe_load((CITIES / city / "fixcheck.yaml").read_text())


def strip_header(cfg, items):
    pat = re.compile(cfg["header_pattern"], re.I)
    return [i for i in items if not pat.search(i["text"])]


def _key(cfg, case):
    # key on the prompt text, model and settings, not just the version label: an edited prompt must never reuse old marks
    blob = json.dumps([cfg["prompt_version"], cfg["header_pattern"], PROMPT, MODEL, EFFORT, case["discipline"], case["items"], case["reply_text"]], sort_keys=True)
    return hashlib.sha256(blob.encode()).hexdigest()


def _client():
    base, key = os.environ.get("AIAND_BASE_URL"), os.environ.get("AIAND_API_KEY")
    if not base or not key:
        sys.exit("stamped marker: AIAND_BASE_URL and AIAND_API_KEY must be set (source secrets/aiand.env with set -a)")
    return httpx.Client(base_url=base.rstrip("/"), headers={"Authorization": f"Bearer {key}"}, timeout=600)


def parse(text):
    """First {...} block of the reply, fences and reasoning text tolerated."""
    text = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S)
    a, b = text.find("{"), text.rfind("}")
    if a < 0 or b < a:
        return None
    try:
        return json.loads(text[a:b + 1])
    except json.JSONDecodeError:
        return None


def complete(case, marks):
    """Marks for every item of the case with a valid status, else None."""
    by_id = {str(m.get("id")): m for m in marks or [] if isinstance(m, dict)}
    out = []
    for i in case["items"]:
        m = by_id.get(str(i["id"]))
        if not m or m.get("status") not in STATUSES:
            return None
        out.append({"id": i["id"], "status": m["status"], "quote": str(m.get("quote") or "")})
    return out


def _ask(client, batch):
    body = PROMPT + "\n\n".join(
        f"=== Case {n} (discipline: {c['discipline']})\nCorrections:\n"
        + "\n".join(f"[{i['id']}] {i['text']}" for i in c["items"])
        + f"\nReply:\n{c['reply_text'][:MAX_REPLY]}" for n, c in enumerate(batch, 1))
    r = client.post("/chat/completions", json={"model": MODEL, "max_tokens": 4000 * len(batch), "temperature": 0, "reasoning_effort": EFFORT,
                                               "messages": [{"role": "user", "content": body}]})
    r.raise_for_status()
    u = r.json().get("usage") or {}
    print(f"stamped marker: {len(batch)} cases, tokens in {u.get('prompt_tokens')} out {u.get('completion_tokens')}", file=sys.stderr)
    got = parse(r.json()["choices"][0]["message"].get("content"))
    by_case = {}
    for c in (got or {}).get("cases", []) if isinstance(got, dict) else []:
        if isinstance(c, dict):
            by_case[str(c.get("case"))] = c.get("marks")
    return [complete(c, by_case.get(str(n))) for n, c in enumerate(batch, 1)]


def _mark_batch(client, cfg, batch):
    marks = [None] * len(batch)
    for _ in range(2):  # one retry, for the cases still incomplete
        todo = [n for n, m in enumerate(marks) if m is None]
        if not todo:
            break
        try:
            for n, m in zip(todo, _ask(client, [batch[n] for n in todo])):
                marks[n] = m
        except (httpx.HTTPError, KeyError, IndexError) as e:
            print(f"stamped marker: call failed: {e}", file=sys.stderr)
    for c, m in zip(batch, marks):
        if m is not None:  # never cache an incomplete answer
            CACHE.mkdir(parents=True, exist_ok=True)
            (CACHE / f"{_key(cfg, c)}.json").write_text(json.dumps(m))
    return marks


def mark(city, rows):
    """rows: fix-check inputs. Returns one {permit, discipline, marks:[{id,status,quote}]} per row."""
    cfg = load_cfg(city)
    cases = [{"discipline": r["discipline"], "items": strip_header(cfg, r["items"]), "reply_text": r.get("reply_text") or ""}
             for r in rows]
    marks, todo = [None] * len(cases), []
    for n, c in enumerate(cases):
        p = CACHE / f"{_key(cfg, c)}.json"
        if not c["items"]:
            marks[n] = []
        elif p.exists():
            marks[n] = json.loads(p.read_text())
        else:
            todo.append(n)
    if todo:
        client = _client()
        batches = [todo[k:k + BATCH] for k in range(0, len(todo), BATCH)]
        with ThreadPoolExecutor(WORKERS) as ex:
            for b, ms in zip(batches, ex.map(lambda b: _mark_batch(client, cfg, [cases[n] for n in b]), batches)):
                for n, m in zip(b, ms):
                    marks[n] = m
    out = []
    for r, c, m in zip(rows, cases, marks):
        if m is None:
            print(f"stamped marker: no complete marks for {r['permit']} {r['discipline']}, marking weak", file=sys.stderr)
            m = [{"id": i["id"], "status": "weak", "quote": ""} for i in c["items"]]
        got = {str(x["id"]): x for x in m}
        # the dropped header item is not a correction; it gets "answered" so it never flags a reply
        full = [got.get(str(i["id"]), {"id": i["id"], "status": "answered", "quote": ""}) for i in r["items"]]
        out.append({"permit": r["permit"], "discipline": r["discipline"], "marks": full})
    return out
