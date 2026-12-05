"""Fetch Seattle land use permits, their document listings, first-cycle letters and first plan set."""

import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

PERMITS_URL = "https://data.seattle.gov/resource/ht3q-kdvx.json"
DOCS_URL = "https://web.seattle.gov/ecm/SearchService/searchByRef_Public/{}"
GET_URL = "https://web.seattle.gov/dpd/edms/GetDocument?id={}"
APPLIED_FROM, APPLIED_TO = "2023-06-01", "2025-06-30T23:59:59"
WANT = 360  # 260 train + 100 holdout
MAX_BYTES = 8 * 1024 * 1024
WORKERS = 6

PLAN, LETTER, RESPONSE = "Plan Set - Land Use", "Correction Letter", "Correction Response"

_session = requests.Session()
_session.headers["User-Agent"] = "stamped-seal/0.1 (research)"


def _get(url, **kw):
    for attempt in range(5):
        try:
            r = _session.get(url, timeout=120, **kw)
            if r.status_code == 200:
                return r
            if r.status_code < 500 and r.status_code != 429:
                r.raise_for_status()
        except requests.RequestException as e:
            if attempt == 4:
                raise
            print(f"  retry {attempt + 1} {url}: {e}")
        time.sleep(2**attempt)
    raise RuntimeError(f"gave up on {url}")


def _write_atomic(path: Path, data: bytes):
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(data)
    tmp.rename(path)


def permits(raw: Path) -> list[dict]:
    path = raw / "permits.json"
    if not path.exists():
        rows = _get(PERMITS_URL, params={
            "$select": "permitnum,applieddate,description,originaladdress1,permitclass",
            "$where": f"permittypemapped='Master Use Permit' AND applieddate between '{APPLIED_FROM}' and '{APPLIED_TO}'",
            "$limit": 5000,
        }).json()
        _write_atomic(path, json.dumps(rows, indent=1).encode())
    return json.loads(path.read_text())


def doc_list(raw: Path, permit: str) -> list[dict]:
    path = raw / "docs" / f"{permit}.json"
    if not path.exists():
        _write_atomic(path, _get(DOCS_URL.format(permit)).content)
    return json.loads(path.read_text())


def first_cycle(docs: list[dict]) -> tuple[dict | None, list[dict]]:
    """First plan set before the first letter, and letters before the applicant's first response.

    The response is any "Correction Response*" document or a plan set resubmitted after the first letter.
    """
    by_date = sorted(docs, key=lambda d: (d["documentDate"], d["id"]))
    letters = [d for d in by_date if d["documentType"] == LETTER]
    if not letters:
        return None, []
    first = letters[0]["documentDate"]
    responses = [d["documentDate"] for d in by_date if d["documentType"].startswith(RESPONSE)
                 or (d["documentType"] == PLAN and d["documentDate"] > first)]
    if responses:
        letters = [d for d in letters if d["documentDate"] < responses[0]]
    if not letters:
        return None, []
    plans = [d for d in by_date if d["documentType"] == PLAN and d["documentDate"] < letters[0]["documentDate"]]
    return (plans[0] if plans else None), letters


def download(raw: Path, doc: dict) -> str:
    path = raw / "files" / f"{doc['id']}.pdf"
    if path.exists():
        return "cached"
    if (doc.get("documentFileSize") or 0) > MAX_BYTES:
        return "too big"
    _write_atomic(path, _get(GET_URL.format(doc["id"])).content)
    return "ok"


def select(raw: Path, limit: int | None) -> list[dict]:
    """Newest-first eligible permits (letter + earlier plan set), with their cycle docs."""
    want = limit or WANT
    rows = sorted(permits(raw), key=lambda p: p.get("applieddate", ""), reverse=True)
    chosen = []
    with ThreadPoolExecutor(WORKERS) as pool:
        for i in range(0, len(rows), WORKERS * 4):
            batch = rows[i : i + WORKERS * 4]
            for p, docs in zip(batch, pool.map(lambda p: doc_list(raw, p["permitnum"]), batch)):
                plan, letters = first_cycle(docs)
                if plan and letters:
                    chosen.append({**p, "plan": plan, "letters": letters})
            print(f"  listed {min(i + WORKERS * 4, len(rows))}/{len(rows)}, eligible {len(chosen)}")
            if len(chosen) >= want:
                break
    return chosen[:want]


def run(raw: Path, limit: int | None):
    for sub in ("docs", "files"):
        (raw / sub).mkdir(parents=True, exist_ok=True)
    chosen = select(raw, limit)
    (raw / "selected.json").write_text(json.dumps(chosen, indent=1))
    docs = [d for c in chosen for d in c["letters"]] + [c["plan"] for c in chosen]
    print(f"selected {len(chosen)} permits, {len(docs)} files to fetch")
    done = {}
    with ThreadPoolExecutor(WORKERS) as pool:
        for n, status in enumerate(pool.map(lambda d: download(raw, d), docs), 1):
            done[status] = done.get(status, 0) + 1
            if n % 25 == 0 or n == len(docs):
                print(f"  files {n}/{len(docs)} {done}")
