"""One permit end to end: document list -> classify -> download (cached, 1 req/s) -> text -> parse letters."""
import json
import re

from . import fetch, markup, pdftext, redact

# documentType -> our class. Types not listed are skipped (billing, financial statements, public
# comments, record snapshots...: personal or financial details and nothing about review).
CLASSES = {
    "Correction Letter": "markup_summary",
    "Revision Letter": "markup_summary",
    "Plan Set - Land Use Consolidated Summary Report (Public access)": "consolidated_summary",
    "Correction Response": "correction_response",
    "Correction Response Plan Set - Land Use": "correction_response",
    "Plan Set - Land Use": "plan_set",
    "Approved Plan Set - Land Use": "approved_plan_set",
    "PUBLISHED Decision/Recommendation": "decision",
    "Arborist Report": "report", "Geotechnical Report": "report", "Drainage Report": "report",
    "Geotech Engineer's Letter of Evaluation": "report", "Design Review Recommendation Report": "report",
    "Drainage Review Documents - Miscellaneous": "report",
}
TITLE = re.compile(r"^Correction Letter-(?P<disc>.+?)(?:-Cycle(?P<cycle>\d+))?$")


def classify(doc):
    return CLASSES.get(doc["documentType"], "skipped")


def letter_meta(doc):
    """Discipline and cycle from the title ("Correction Letter-Drainage-Cycle1"), when the city wrote them."""
    m = TITLE.match((doc.get("documentTitle") or "").strip())
    return (m["disc"], int(m["cycle"])) if m and m["cycle"] else ((m["disc"], None) if m else (None, None))


def run(permit, log=print):
    docs = sorted(fetch.doc_list(permit), key=lambda d: (d["documentDate"], d["id"]))
    out = {"permit": permit, "docs": [], "markups": [], "letters": []}
    for d in docs:
        cls = classify(d)
        rec = {"id": str(d["id"]), "date": d["documentDate"][:10], "type": d["documentType"],
               "title": d.get("documentTitle") or "", "class": cls, "mb": round((d.get("documentFileSize") or 0) / 1e6, 1)}
        out["docs"].append(rec)
        if cls == "skipped":
            continue
        try:
            path = fetch.pdf(d["id"])
        except fetch.FetchError as e:
            rec["error"] = str(e)
            log(f"  {permit} {d['id']} download failed: {e}")
            continue
        texts = {}
        for v in pdftext.VARIANTS:
            try:
                texts[v] = pdftext.extract(path, v)
            except RuntimeError as e:
                rec["error"] = str(e)
        rec["chars"] = len(texts.get("layout", ""))
        if cls not in ("markup_summary", "consolidated_summary") or len(texts) < 2:
            continue
        disc, cycle = letter_meta(d)
        letter = {"doc": rec["id"], "date": rec["date"], "class": cls, "title_discipline": disc, "title_cycle": cycle}
        try:
            ms, info = markup.parse_letter(texts, d["id"], permit, rec["date"])
            names = redact.names_in(texts["layout"]) | redact.names_in(texts["raw"])
            for m in ms:
                row = m.to_dict()
                row["subject"] = redact.redact(row["subject"], names)
                row["comment"] = redact.redact_comment(row["comment"], names)
                row["discipline"] = disc or m.review_type or m.discipline
                row["title_cycle"] = cycle
                row["header_cycle"] = getattr(m, "header_cycle", None)
                hp = getattr(m, "header_permit", None)
                row["header_permit_mismatch"] = bool(hp and hp != permit)
                # the city's document title is the record of truth; the reviewer-typed header is next
                row["cycle"] = cycle or row["header_cycle"]
                row["cycle_source"] = "title" if cycle else ("header" if row["header_cycle"] else None)
                row["cycle_conflict"] = bool(cycle and row["header_cycle"] and cycle != row["header_cycle"])
                row["source_class"] = cls
                out["markups"].append(row)
            letter.update(status="parsed", n=len(ms), **info)
        except markup.NotMarkupSummary as e:
            letter.update(status=e.kind, reason=e.reason)
        except markup.ParseError as e:
            letter.update(status="parse_error", error=str(e)[:200])
        out["letters"].append(letter)
    # cycles still unknown: count this discipline's earlier letters (dated) + 1, per discipline
    seen = {}
    for row in sorted(out["markups"], key=lambda r: (r["date"], r["docId"])):
        if row["source_class"] != "markup_summary":
            continue
        docs = seen.setdefault(row["discipline"], [])
        if row["docId"] not in docs:
            docs.append(row["docId"])
        if row["cycle"] is None:
            row["cycle"], row["cycle_source"] = docs.index(row["docId"]) + 1, "date"
    return out
