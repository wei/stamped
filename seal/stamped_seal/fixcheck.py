"""Fix check on Seattle building permits: city's cycle-1 letter items, the applicant's cycle-2 reply, and whether
the same discipline sent a second letter. Comments come from the open dataset, replies from the document service."""

import hashlib
import json
import logging
import re
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from pypdf import PdfReader

from . import fetch

logging.getLogger("pypdf").setLevel(logging.ERROR)

COMMENTS_URL = "https://data.seattle.gov/resource/e285-aq8h.json"
REVIEWS_URL = "https://data.seattle.gov/resource/tqk8-y2z5.json"


def _soda(url, **params) -> list[dict]:
    rows, off = [], 0
    while True:
        page = fetch._get(url, params={**params, "$limit": 50000, "$offset": off, "$order": ":id"}).json()
        rows += page
        if len(page) < 50000:
            return rows
        off += 50000


def _cached(path: Path, make):
    if not path.exists():
        fetch._write_atomic(path, json.dumps(make()).encode())
    return json.loads(path.read_text())


def is_reply(doc: dict) -> bool:
    return doc["documentType"].startswith("Correction Response") and "cycle2" in doc["documentTitle"].lower().replace(" ", "")


def run_fetch(raw: Path):
    for sub in ("docs", "files"):
        (raw / sub).mkdir(parents=True, exist_ok=True)
    comments = _cached(raw / "fc_comments.json", lambda: _soda(COMMENTS_URL))
    permits = sorted({c["permitnum"] for c in comments})
    print(f"comments {len(comments)} on {len(permits)} permits")

    def reviews():
        out = []
        for i in range(0, len(permits), 100):
            ids = ",".join(f"'{p}'" for p in permits[i:i + 100])
            out += _soda(REVIEWS_URL, **{"$select": "permitnum,reviewcycle,reviewtype,reviewerfinishdate,reviewresultdesc,permittypedesc,permitclass",
                                        "$where": f"permitnum in ({ids})"})
        return out
    print(f"reviews {len(_cached(raw / 'fc_reviews.json', reviews))}")

    with ThreadPoolExecutor(fetch.WORKERS) as pool:
        lists = list(pool.map(lambda p: fetch.doc_list(raw, p), permits))
    replies = [d for docs in lists for d in docs if is_reply(d)]
    print(f"doc lists {len(lists)}, cycle-2 reply files {len(replies)}")
    done = {}
    with ThreadPoolExecutor(fetch.WORKERS) as pool:
        for n, status in enumerate(pool.map(lambda d: fetch.download(raw, d), replies), 1):
            done[status] = done.get(status, 0) + 1
            if n % 50 == 0 or n == len(replies):
                print(f"  files {n}/{len(replies)} {done}", flush=True)


# ---- build ----

HOLDOUT_SHARE = 0.30
QUOTE_SHARE = 0.25  # share of the letter's five-word phrases found in a reply file
REPEAT_SHARE = 0.5  # share of an item's five-word phrases (or words, for short items) found in one cycle-2 comment
REPLY_PAGES = 60
# same patterns as gate/stamped_gate/cli.py, so S1 finds nothing the seal let through
PHONE = re.compile(r"(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
HEADER = re.compile(r"has been reviewed for (conformance|consistency) with", re.I)
TITLE = re.compile(r"Correction Letter-(.+?)-Cycle\s*(\d+)", re.I)
ALIASES = {"mha": "mandatory housing affordability"}
# file-name words that name a discipline beyond its own words
NAME_EXTRA = {"ordinance structural": [r"\bos\b", r"\bs ?& ?o\b"], "eca geotech": [r"geo ?tech"],
              "mandatory housing affordability": [r"\bmha\b"], "geo soils": [r"geo ?soils?"]}


def mask(text: str) -> str:
    return PHONE.sub("[phone]", EMAIL.sub("[email]", text))


def norm_discipline(name: str) -> str:
    """'Ordinance/Structural' and 'Ordinance Structural' -> 'ordinance structural'; 'MHA' -> its long name."""
    n = " ".join(re.findall(r"[a-z0-9]+", (name or "").lower()))
    return ALIASES.get(n, n)


def is_header(text: str) -> bool:
    return bool(HEADER.search(text))


def words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", text.lower())


def grams(text: str, n: int = 5) -> set[tuple]:
    w = words(text)
    return {tuple(w[i:i + n]) for i in range(len(w) - n + 1)}


def names_discipline(filename: str, disc: str) -> bool:
    f = " ".join(words(filename))
    return all(re.search(rf"\b{w}\b", f) for w in disc.split()) or any(re.search(p, f) for p in NAME_EXTRA.get(disc, []))


def quotes_letter(letter_grams: set, reply_grams: set) -> bool:
    return bool(letter_grams) and len(letter_grams & reply_grams) / len(letter_grams) >= QUOTE_SHARE


def repeated(item: str, later: list[str]) -> bool:
    g = grams(item)
    for c in later:
        if g and len(g & grams(c)) / len(g) >= REPEAT_SHARE:
            return True
        w = set(words(item))
        if not g and w and len(w & set(words(c))) / len(w) >= REPEAT_SHARE:
            return True
    return False


def pdf_text(path: Path) -> str:
    """Page text plus annotation text: applicants often type answers as comments on the city's markup summary."""
    out = []
    try:
        for page in PdfReader(path).pages[:REPLY_PAGES]:
            out.append(page.extract_text() or "")
            for a in page.get("/Annots") or []:
                c = a.get_object().get("/Contents")
                if c:
                    out.append(str(c))
    except Exception as e:  # damaged PDFs happen; whatever was read so far is kept
        print(f"  unreadable {path.name}: {e}")
    return "\n".join(out)


def _comment_key(c: dict):
    disc, cycle = c.get("reviewtype") or "", c.get("reviewcycle")
    if (m := TITLE.search(c.get("documenttitle") or "")):
        disc = disc if disc and ":" not in disc else m[1]
        cycle = cycle or m[2]
    if not disc or ":" in disc or not cycle:
        return None  # Bluebeam header parsed as the discipline, or no cycle anywhere
    return disc, int(cycle)


def cases(comments: list[dict], reviews: list[dict]) -> tuple[list[dict], dict]:
    """One case per permit + discipline with cycle-1 items and a cycle-2 review result."""
    by = defaultdict(lambda: defaultdict(list))
    names, dropped = {}, 0
    for c in comments:
        k = _comment_key(c)
        if k is None:
            dropped += 1
            continue
        d = norm_discipline(k[0])
        by[(c["permitnum"], d)][k[1]].append(c)
    rv = defaultdict(list)
    for r in reviews:
        d = norm_discipline(r["reviewtype"])
        names[d] = r["reviewtype"]  # the review dataset's spelling is the one shown
        rv[(r["permitnum"], d)].append(r)
    out, stats = [], {"comment_rows_dropped_no_cycle_or_discipline": dropped, "letters": 0, "header_only": 0, "no_cycle2_review": 0}
    for (permit, d), cyc in by.items():
        seen, items = set(), []
        for c in cyc.get(1, []):
            text = re.sub(r"\s+", " ", c.get("comment") or "").strip()
            text = re.sub(rf"\s*{re.escape(c.get('reviewtype') or '~')}\s*\(\d+\)$", "", text)
            if text and not is_header(text) and text not in seen:  # letters are often listed twice
                seen.add(text)
                items.append(text)
        if not cyc.get(1):
            continue
        stats["letters"] += 1
        if not items:
            stats["header_only"] += 1
            continue
        r2 = sorted((r for r in rv[(permit, d)] if r["reviewcycle"] == "2"
                     and r["reviewresultdesc"] in ("Approved", "Corrections Required")),
                    key=lambda r: r.get("reviewerfinishdate") or "")
        if not r2:
            stats["no_cycle2_review"] += 1
            continue
        later = [c.get("comment") or "" for c in cyc.get(2, []) if not is_header(c.get("comment") or "")]
        second = r2[-1]["reviewresultdesc"] == "Corrections Required"
        dates = [c["documentdate"][:10] for c in cyc[1] if c.get("documentdate")]
        r1 = [r.get("reviewerfinishdate", "")[:10] for r in rv[(permit, d)] if r["reviewcycle"] == "1" and r.get("reviewerfinishdate")]
        out.append({
            "permit": permit, "discipline": names.get(d, cyc[1][0].get("reviewtype")), "norm": d,
            "letter_date": min(dates or r1 or [""]), "cycle2_date": (r2[-1].get("reviewerfinishdate") or "9999")[:10],
            "permit_type": r2[-1].get("permittypedesc", ""), "permit_class": r2[-1].get("permitclass", ""),
            "items": [{"id": str(i), "text": t} for i, t in enumerate(items, 1)],
            "second_letter": second,
            "repeated_item_ids": [str(i) for i, t in enumerate(items, 1) if second and repeated(t, later)],
        })
    return [c for c in out if c["letter_date"]], stats


def _texts(raw: Path, ids: list[int]) -> dict[str, str]:
    path = raw / "fc_texts.json"
    texts = json.loads(path.read_text()) if path.exists() else {}
    todo = [i for i in ids if str(i) not in texts and (raw / "files" / f"{i}.pdf").exists()]
    if todo:
        with ProcessPoolExecutor() as pool:
            for i, t in zip(todo, pool.map(pdf_text, [raw / "files" / f"{i}.pdf" for i in todo], chunksize=4)):
                texts[str(i)] = t
        fetch._write_atomic(path, json.dumps(texts).encode())
    return texts


def pair(cs: list[dict], raw: Path) -> dict:
    """Attach reply_text to each case whose cycle-2 reply file names its discipline or quotes its letter."""
    replies = defaultdict(list)
    for p in {c["permit"] for c in cs}:
        replies[p] = [d for d in fetch.doc_list(raw, p) if is_reply(d)]
    texts = _texts(raw, [d["id"] for ds in replies.values() for d in ds])
    gram_cache = {}
    stats = {"by_name": 0, "by_quote": 0, "on_permit_with_reply_file": 0}
    for c in cs:
        files = [d for d in replies[c["permit"]] if c["letter_date"] <= d["documentDate"][:10] <= c["cycle2_date"]
                 and str(d["id"]) in texts]
        stats["on_permit_with_reply_file"] += bool(files)
        letter = grams(" ".join(i["text"] for i in c["items"]))
        got, how = [], None
        for d in files:
            if names_discipline(d.get("originalName") or "", c["norm"]):
                got.append(d); how = how or "by_name"
            else:
                g = gram_cache.setdefault(d["id"], grams(texts[str(d["id"])]))
                if quotes_letter(letter, g):
                    got.append(d); how = how or "by_quote"
        if how:
            stats[how] += 1
        c["reply_text"] = "\n\n".join(texts[str(d["id"])] for d in got).strip()
        c["paired"] = bool(c["reply_text"])
    return stats


def _write_jsonl(path: Path, rows) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = "".join(json.dumps(r) + "\n" for r in rows).encode()
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def rates(cs: list[dict]) -> dict:
    n, k = defaultdict(int), defaultdict(int)
    for c in cs:
        n[c["discipline"]] += 1
        k[c["discipline"]] += c["second_letter"]
    return {d: {"rate": round(k[d] / n[d], 3), "n": n[d]} for d in sorted(n)}


def run_build(home: Path, city: str):
    raw = home / "raw" / city
    cs, stats = cases(json.loads((raw / "fc_comments.json").read_text()), json.loads((raw / "fc_reviews.json").read_text()))
    stats.update(pair(cs, raw))
    # split by permit (a reply file can serve several disciplines): newest ~30% of permits by first letter
    first = defaultdict(lambda: "9999")
    for c in cs:
        first[c["permit"]] = min(first[c["permit"]], c["letter_date"])
    order = sorted(first, key=lambda p: (first[p], p))
    split_date = first[order[int(len(order) * (1 - HOLDOUT_SHARE))]]
    train = [c for c in cs if first[c["permit"]] < split_date]
    hold = [c for c in cs if first[c["permit"]] >= split_date]
    usual = rates(train)
    overall = sum(c["second_letter"] for c in train) / len(train)

    def inp(c):
        return {"permit": c["permit"], "discipline": c["discipline"],
                "items": [{"id": i["id"], "text": mask(i["text"])} for i in c["items"]], "reply_text": mask(c["reply_text"])}

    hp = [c for c in hold if c["paired"]]
    hold_dir = home / "holdout" / city / "fix-check"
    _write_jsonl(hold_dir / "inputs.jsonl", (inp(c) for c in hp))
    _write_jsonl(hold_dir / "labels.jsonl", ({"permit": c["permit"], "discipline": c["discipline"], "second_letter": c["second_letter"],
                                              "repeated_item_ids": c["repeated_item_ids"]} for c in hp))
    tp = [c for c in train if c["paired"]]
    train_dir = home / "train" / city
    sha = _write_jsonl(train_dir / "fix-check.jsonl", ({
        **inp(c), "letter_date": c["letter_date"], "permit_type": c["permit_type"], "permit_class": c["permit_class"],
        "usual_rate": usual[c["discipline"]]["rate"], "second_letter": c["second_letter"],
        "repeated_item_ids": c["repeated_item_ids"]} for c in tp))

    mpath = train_dir / "manifest.json"
    manifest = json.loads(mpath.read_text()) if mpath.exists() else {"city": city}
    manifest["fix_check"] = {
        "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sources": {"comments": COMMENTS_URL, "reviews": REVIEWS_URL, "document_list": fetch.DOCS_URL.format("<permit>"),
                    "document": fetch.GET_URL.format("<id>")},
        "rules": {
            "case": "permit + discipline (names normalized: 'Ordinance Structural' = 'Ordinance/Structural', 'MHA' = "
                    "'Mandatory Housing Affordability') with cycle-1 comments other than the standard header and a "
                    "cycle-2 review result (Approved or Corrections Required); cycle and discipline read from the "
                    "letter title when the row lacks them",
            "items": "cycle-1 comments, minus the 'has been reviewed for conformance with' header, duplicates removed",
            "second_letter": "the discipline's last cycle-2 review result is 'Corrections Required' (tqk8-y2z5)",
            "repeated_item_ids": f">= {REPEAT_SHARE:.0%} of the item's five-word phrases (words, for items under five "
                                 "words) appear in one cycle-2 comment of the same discipline; reworded repeats are missed",
            "reply": "'Correction Response*' files titled Cycle 2, dated between the cycle-1 letter and the cycle-2 "
                     f"review, under 8 MB, first {REPLY_PAGES} pages, page text plus PDF annotations; a file pairs when "
                     f"its name names the discipline or >= {QUOTE_SHARE:.0%} of the letter's five-word phrases appear in it",
            "split": "by permit, first cycle-1 letter date; newest ~30% of permits = holdout (paired cases only)",
            "mask": "phones and emails replaced with the gate's patterns",
        },
        "split": {"holdout_from": split_date, "train_from": min(c["letter_date"] for c in train), "holdout_to": max(c["letter_date"] for c in hold)},
        "counts": {
            **stats, "cases": len(cs), "paired": sum(c["paired"] for c in cs),
            "train_cases": len(train), "train_paired": len(tp),
            "holdout_cases": len(hold), "holdout_paired": len(hp),
            "train_second_letter_rate": round(overall, 3),
            "holdout_paired_second_letter_rate": round(sum(c["second_letter"] for c in hp) / max(len(hp), 1), 3),
        },
        "usual_rate": usual,
        "files": {"fix-check.jsonl": sha},
    }
    mpath.write_text(json.dumps(manifest, indent=1))

    n, p = len(cs), manifest["fix_check"]["counts"]["paired"]
    print(f"letters (permit+discipline, cycle 1) {stats['letters']}; header only {stats['header_only']}; "
          f"no cycle-2 review {stats['no_cycle2_review']}; cases {n}")
    print(f"paired {p} of {n} cases ({p / n:.0%}); of {stats['on_permit_with_reply_file']} with a reply file in the window "
          f"({p / max(stats['on_permit_with_reply_file'], 1):.0%}); by name {stats['by_name']}, by quote {stats['by_quote']}")
    print(f"split: holdout permits from {split_date}; train {len(train)} cases ({len(tp)} paired), holdout {len(hold)} cases "
          f"({len(hp)} paired, written)")
    print(f"second-letter rate: train {overall:.0%} (all {len(train)} train cases); holdout paired "
          f"{manifest['fix_check']['counts']['holdout_paired_second_letter_rate']:.0%}")
    for want in ("7004518-CN", "7065126-CN"):
        for c in cs:
            if c["permit"] == want:
                side = "holdout" if c in hold else "train"
                print(f"  {want} {c['discipline']}: {side}, paired={c['paired']}, items={len(c['items'])}, "
                      f"second={c['second_letter']}, repeated={c['repeated_item_ids']}")
    for f in (hold_dir / "inputs.jsonl", hold_dir / "labels.jsonl", train_dir / "fix-check.jsonl", mpath):
        print(f"  {f} {f.stat().st_size / 1e6:.2f} MB")
