"""Polite, cached HTTP for seattle.gov: at most 1 request/second, every response cached, reruns resume."""
import hashlib
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

LABELS_DIR = Path(__file__).resolve().parents[1]
CACHE = Path(os.environ.get("STAMPED_LABELS_CACHE") or LABELS_DIR / "cache")
UA = "stamped-labels/0.1 (permit research; cached, 1 req/s)"
MIN_INTERVAL = 1.0  # seconds between requests to any seattle.gov host

DOC_URL = "https://web.seattle.gov/dpd/edms/GetDocument?id={doc_id}"
LIST_URL = "https://web.seattle.gov/ecm/SearchService/searchByRef_Public/{permit}"

_last = 0.0


class FetchError(Exception):
    pass


def _throttle():
    global _last
    wait = MIN_INTERVAL - (time.monotonic() - _last)
    if wait > 0:
        time.sleep(wait)
    _last = time.monotonic()


def get(url, dest: Path, retries=3):
    """Return dest's bytes, downloading url into dest first if it is not cached.

    Writes atomically (tmp + rename) so an interrupted run never leaves a half file.
    """
    if dest.exists():
        return dest.read_bytes()
    dest.parent.mkdir(parents=True, exist_ok=True)
    err = None
    for attempt in range(retries):
        _throttle()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                body = r.read()
            tmp = dest.with_suffix(dest.suffix + ".part")
            tmp.write_bytes(body)
            tmp.replace(dest)
            return body
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            err = e
            if isinstance(e, urllib.error.HTTPError) and e.code in (403, 404, 410):
                break
            time.sleep(2 ** attempt * 2)
    raise FetchError(f"{url}: {err}")


def pdf(doc_id) -> Path:
    dest = CACHE / "pdf" / f"{doc_id}.pdf"
    get(DOC_URL.format(doc_id=doc_id), dest)
    return dest


def doc_list(permit):
    dest = CACHE / "doclist" / f"{permit}.json"
    return json.loads(get(LIST_URL.format(permit=permit), dest))


def cached_json(url, name):
    """Generic cached JSON GET (e.g. Socrata pages); cache key is a hash of the URL."""
    key = hashlib.sha256(url.encode()).hexdigest()[:16]
    return json.loads(get(url, CACHE / "http" / f"{name}-{key}.json"))


PERMITS_URL = "https://data.seattle.gov/resource/ht3q-kdvx.json?permitnum={permit}&$select=permitnum,description"


def description(permit):
    """The permit's public description from the land use permit list (cached). None if not listed."""
    rows = cached_json(PERMITS_URL.format(permit=permit), f"permit-{permit}")
    return rows[0].get("description") if rows else None
