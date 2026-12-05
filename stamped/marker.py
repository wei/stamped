"""Fix-check marker: asks the model for answered / weak / missing per correction item.

Env: OPENAI_API_KEY. Model gpt-6.2-astra on the OpenAI API.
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

MODEL = "gpt-6.2-astra"
EFFORT = "medium"  # default effort overthinks: 5 cases ran past 20k tokens
BATCH, WORKERS = 5, 4  # reasoning takes ~2k tokens per case, so max_tokens scales with the batch
STATUSES = {"answered", "weak", "missing"}
CACHE = Path(os.environ.get("STAMPED_CACHE", "~/.stamped/cache")).expanduser() / "marks"
MAX_REPLY = 60000  # shortcut: covers the longest training reply (54k chars); cut beyond, chunk if replies grow

PROMPT = """You check an applicant's reply to a city's permit correction letter.
For each correction item, mark the reply:
- answered: the reply addresses the item specifically (states what changed and where, or gives the requested document or value).
- weak: the reply mentions the item but only points elsewhere, defers, restates, or is vague. A reply that adds a note
  or refers to another sheet instead of showing the change itself on the drawing is weak.
- missing: the reply does not address the item.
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


def reviewer_of(cfg, discipline):
    """The panel reviewer for a city discipline (fixcheck.yaml reviewers); unknown disciplines go to Other."""
    revs = cfg.get("reviewers") or {}
    return next((name for name, r in revs.items() if discipline in (r.get("disciplines") or [])), "Other" if revs else "")


def prompt_for(cfg, reviewer):
    """Shared prompt plus the reviewer's own section; a city without reviewers keeps the shared prompt."""
    r = (cfg.get("reviewers") or {}).get(reviewer)
    if not r:
        return PROMPT
    ex = "\n".join(f"- {e}" for e in r.get("examples") or [])
    return PROMPT + f"You are the city's {reviewer} reviewer. {r['focus']}\nPast {reviewer} corrections from this city, for reference:\n{ex}\n\n"


def _norm(s):
    return " ".join(re.sub(r"[\"'“”‘’]", "", s or "").lower().split())


def verify(case, marks):
    """An 'answered' mark stands only if its quote is in the reply word for word (case and spacing aside); else weak."""
    reply = _norm(case["reply_text"])
    out = []
    for m in marks:
        ok = m["status"] == "answered" and bool(_norm(m["quote"])) and _norm(m["quote"]) in reply
        out.append({**m, "status": "weak" if m["status"] == "answered" and not ok else m["status"], "verified": ok})
    return out


def _key(cfg, case, prompt=PROMPT):
    # key on the prompt text, model and settings, not just the version label: an edited prompt must never reuse old marks
    blob = json.dumps([cfg["prompt_version"], cfg["header_pattern"], prompt, MODEL, EFFORT, case["discipline"], case["items"], case["reply_text"]], sort_keys=True)
    return hashlib.sha256(blob.encode()).hexdigest()


def _client():
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        sys.exit("stamped marker: OPENAI_API_KEY must be set (source secrets/openai.env with set -a)")
    return httpx.Client(base_url="https://api.openai.com/v1", headers={"Authorization": f"Bearer {key}"}, timeout=600)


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


def _ask(client, batch, prompt=PROMPT):
    body = prompt + "\n\n".join(
        f"=== Case {n} (discipline: {c['discipline']})\nCorrections:\n"
        + "\n".join(f"[{i['id']}] {i['text']}" for i in c["items"])
        + f"\nReply:\n{c['reply_text'][:MAX_REPLY]}" for n, c in enumerate(batch, 1))
    r = client.post("/chat/completions", json={"model": MODEL, "max_completion_tokens": 4000 * len(batch), "reasoning_effort": EFFORT,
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


def _mark_batch(client, cfg, batch, prompt=PROMPT):
    marks = [None] * len(batch)
    for _ in range(2):  # one retry, for the cases still incomplete
        todo = [n for n, m in enumerate(marks) if m is None]
        if not todo:
            break
        try:
            for n, m in zip(todo, _ask(client, [batch[n] for n in todo], prompt)):
                marks[n] = m
        except (httpx.HTTPError, KeyError, IndexError) as e:
            print(f"stamped marker: call failed: {e}", file=sys.stderr)
    for c, m in zip(batch, marks):
        if m is not None:  # never cache an incomplete answer
            CACHE.mkdir(parents=True, exist_ok=True)
            (CACHE / f"{_key(cfg, c, prompt)}.json").write_text(json.dumps(m))
    return marks


def mark(city, rows, check=True):
    """rows: fix-check inputs. Returns one {permit, discipline, reviewer, marks:[{id,status,quote,verified}]} per row.
    Each case goes to its discipline's reviewer prompt; check=False skips the quote check (the panel runs it as its own step)."""
    cfg = load_cfg(city)
    cases = [{"discipline": r["discipline"], "items": strip_header(cfg, r["items"]), "reply_text": r.get("reply_text") or ""}
             for r in rows]
    revs = [reviewer_of(cfg, c["discipline"]) for c in cases]
    prompts = {v: prompt_for(cfg, v) for v in set(revs)}
    marks, todo = [None] * len(cases), {}
    for n, (c, v) in enumerate(zip(cases, revs)):
        p = CACHE / f"{_key(cfg, c, prompts[v])}.json"
        if not c["items"]:
            marks[n] = []
        elif p.exists():
            marks[n] = json.loads(p.read_text())
        else:
            todo.setdefault(v, []).append(n)
    if todo:
        client = _client()
        batches = [(v, ns[k:k + BATCH]) for v, ns in todo.items() for k in range(0, len(ns), BATCH)]
        with ThreadPoolExecutor(WORKERS) as ex:
            for (v, b), ms in zip(batches, ex.map(lambda vb: _mark_batch(client, cfg, [cases[n] for n in vb[1]], prompts[vb[0]]), batches)):
                for n, m in zip(b, ms):
                    marks[n] = m
    out = []
    for r, c, v, m in zip(rows, cases, revs, marks):
        if m is None:
            print(f"stamped marker: no complete marks for {r['permit']} {r['discipline']}, marking weak", file=sys.stderr)
            m = [{"id": i["id"], "status": "weak", "quote": ""} for i in c["items"]]
        if check:
            m = verify(c, m)
        got = {str(x["id"]): x for x in m}
        # the dropped header item is not a correction; it gets "answered" so it never flags a reply
        full = [got.get(str(i["id"]), {"id": i["id"], "status": "answered", "quote": "", "verified": True}) for i in r["items"]]
        out.append({"permit": r["permit"], "discipline": r["discipline"], "reviewer": v, "marks": full})
    return out
