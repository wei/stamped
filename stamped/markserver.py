"""Local marking endpoint for the portal: POST /mark runs stamped.marker on each reply.

The portal is static; this lets "Check my replies" mark replies the applicant rewrote.
Env: OPENAI_API_KEY (as for marker.py). Run: uv run stamped-markserver [--port 4301]
"""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from stamped.marker import mark


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")  # the portal is served from another port
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        self._send(200, {"ok": True}) if self.path == "/health" else self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/mark":
            return self._send(404, {"error": "not found"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            todo = body["items"][:20]  # one portal letter; a cap keeps a bad request from running up cost
            # one case per correction, so a reply is marked only against its own correction
            rows = [{"permit": body.get("permit", ""), "discipline": i.get("discipline") or "Land Use",
                     "items": [{"id": str(i["id"]), "text": str(i["text"])}], "reply_text": str(i.get("reply") or "")} for i in todo]
        except (ValueError, KeyError, TypeError) as e:
            return self._send(400, {"error": f"bad request: {e}"})
        out = {}
        for r, m in zip(rows, mark(body.get("city", "seattle"), rows)):
            x = m["marks"][0] if m["marks"] else {"status": "weak", "quote": ""}
            out[r["items"][0]["id"]] = {"status": x["status"], "quote": x.get("quote", "")}
        self._send(200, {"marks": out})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=4301)
    port = ap.parse_args().port
    print(f"stamped markserver on :{port}")
    ThreadingHTTPServer(("", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
