"""Review panel steps for the Mastra workflow in panel/: python -m stamped.panel <route|mark|verify>, JSON on stdin and stdout.

The workflow calls these so the portal runs the same marker code the gate scores (stamped-predict -> marker.mark).
Items: [{"id", "discipline", "text", "reply"}], one correction each.
mode "recorded" reads marks saved under cities/<city>/panel-recorded/ and never calls the model.
"""
import json
import sys

from stamped import marker
from stamped.city import CITIES


def _rows(items):
    return [{"permit": "", "discipline": i["discipline"], "items": [{"id": str(i["id"]), "text": i["text"]}], "reply_text": i.get("reply") or ""}
            for i in items]


def route(req):
    cfg = marker.load_cfg(req["city"])
    groups = {name: [] for name in cfg.get("reviewers") or {}}
    for i in req["items"]:
        groups.setdefault(marker.reviewer_of(cfg, i["discipline"]), []).append(str(i["id"]))
    return {"groups": groups}


def mark(req):
    city, items = req["city"], req["items"]
    blank = [i for i in items if not (i.get("reply") or "").strip()]
    todo = [i for i in items if (i.get("reply") or "").strip()]
    out = {str(i["id"]): {"status": "missing", "quote": ""} for i in blank}  # nothing to read, no model call
    if req.get("mode") == "recorded":
        marker.CACHE = CITIES / city / "panel-recorded" / "marks"
        cfg = marker.load_cfg(city)
        for r in _rows(todo):
            c = {"discipline": r["discipline"], "items": marker.strip_header(cfg, r["items"]), "reply_text": r["reply_text"]}
            if not (marker.CACHE / f"{marker._key(cfg, c, marker.prompt_for(cfg, marker.reviewer_of(cfg, c['discipline'])))}.json").exists():
                sys.exit(f"stamped panel: reply to correction {r['items'][0]['id']} is not in the recording; switch to Live")
    for i, o in zip(todo, marker.mark(city, _rows(todo), check=False)):
        m = o["marks"][0]
        out[str(i["id"])] = {"status": m["status"], "quote": m["quote"]}
    return {"marks": out}


def verify(req):
    """marks: {id: {status, quote}} -> same with the quote check applied and verified set."""
    out = {}
    for i in req["items"]:
        m = req["marks"].get(str(i["id"]))
        if m:
            v = marker.verify({"reply_text": i.get("reply") or ""}, [{"id": str(i["id"]), **m}])[0]
            out[str(i["id"])] = {**m, "status": v["status"], **({"verified": v["verified"]} if m["status"] == "answered" else {})}
    return {"marks": out}


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    fn = {"route": route, "mark": mark, "verify": verify}.get(cmd)
    if not fn:
        sys.exit("usage: python -m stamped.panel route|mark|verify < request.json")
    json.dump(fn(json.load(sys.stdin)), sys.stdout)


if __name__ == "__main__":
    main()
