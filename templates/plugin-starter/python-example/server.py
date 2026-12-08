#!/usr/bin/env python3
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import threading
import time
from urllib.parse import urlparse

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))


def load_manifest():
    try:
        with open(os.path.join(SCRIPT_DIR, "plugin.json"), "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"id": "hello-python-plugin", "version": "0.1.0", "agentTools": []}


def format_mm_ss(total_sec: float) -> str:
    s = max(0, int(total_sec))
    hours = s // 3600
    mins = (s % 3600) // 60
    secs = s % 60
    if hours > 0:
        return f"{hours}:{mins:02d}:{secs:02d}"
    return f"{mins:02d}:{secs:02d}"


def run_echo_script_stats(manifest, args):
    text = str(args.get("text") or "").strip()
    if not text:
        return 400, {"ok": False, "error": "text must be a non-empty string"}
    try:
        rate = float(args.get("charsPerSec") or 4.2)
    except (TypeError, ValueError):
        rate = 4.2
    if rate <= 0:
        rate = 4.2

    cjk_chars = len(re.findall(r"[\u4e00-\u9fff\u3400-\u4dbf]", text))
    no_cjk = re.sub(r"[\u4e00-\u9fff\u3400-\u4dbf]", " ", text).strip()
    english_words = len([w for w in re.split(r"\s+", no_cjk) if w])
    sentences = len([s for s in re.split(r"[。！？!?.；;\n]+", text) if s.strip()])
    est_sec = round(cjk_chars / rate + english_words / 2.5, 2)

    return 200, {
        "ok": True,
        "pluginId": manifest.get("id", "hello-python-plugin"),
        "cjkChars": cjk_chars,
        "englishWords": english_words,
        "sentenceCount": sentences,
        "totalChars": len(text),
        "estimatedSpeechSec": est_sec,
    }


def run_generate_chapter_markers(manifest, args):
    segments = args.get("segments")
    if not isinstance(segments, list):
        segments = []
    chapters = []
    for seg in segments:
        if not isinstance(seg, dict):
            continue
        title = str(seg.get("title") or "Untitled").strip() or "Untitled"
        try:
            start_sec = max(0.0, float(seg.get("startSec", 0)))
        except (TypeError, ValueError):
            continue
        chapters.append(
            {
                "title": title,
                "startSec": start_sec,
                "timecode": format_mm_ss(start_sec),
            }
        )
    chapters.sort(key=lambda item: item["startSec"])
    lines = [f"{c['timecode']} {c['title']}" for c in chapters]
    return 200, {
        "ok": True,
        "pluginId": manifest.get("id", "hello-python-plugin"),
        "count": len(chapters),
        "chapters": chapters,
        "formattedText": "\n".join(lines),
    }


def dispatch_tool(manifest, name, args):
    if name == "echo_script_stats":
        return run_echo_script_stats(manifest, args or {})
    if name == "generate_chapter_markers":
        return run_generate_chapter_markers(manifest, args or {})
    return 404, {"ok": False, "error": f"Unknown plugin tool: {name}"}


def is_pid_alive(pid: int) -> bool:
    if pid <= 1:
        return True
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except OSError:
        return False


def main():
    parser = argparse.ArgumentParser(description="Pie AICut Python Community Plugin")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=17441)
    parser.add_argument("--token", default="")
    parser.add_argument("--parent-pid", type=int, default=0)
    parser.add_argument("--bridge-file", default="")
    parser.add_argument("--runtime-root", default=SCRIPT_DIR)
    config = parser.parse_args()

    manifest = load_manifest()
    started_at = time.time()
    server_holder = {}

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):
            return

        def send_json(self, code: int, payload):
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def read_json(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0:
                return {}
            data = self.rfile.read(min(length, 8 * 1024 * 1024))
            if not data:
                return {}
            return json.loads(data.decode("utf-8"))

        def authorized(self) -> bool:
            if not config.token:
                return True
            return self.headers.get("Authorization", "") == f"Bearer {config.token}"

        def do_GET(self):
            path = urlparse(self.path).path
            if path == "/api/health":
                self.send_json(
                    200,
                    {
                        "ok": True,
                        "pluginId": manifest.get("id", "hello-python-plugin"),
                        "version": manifest.get("version", "0.1.0"),
                        "state": "idle",
                        "uptimeSec": int(time.time() - started_at),
                        "runtimeRoot": config.runtime_root,
                    },
                )
                return

            if not self.authorized():
                self.send_json(401, {"ok": False, "error": "Unauthorized"})
                return

            if path == "/api/tools":
                tools = manifest.get("agentTools")
                self.send_json(
                    200,
                    {"ok": True, "tools": tools if isinstance(tools, list) else []},
                )
                return

            if path == "/api/events/stream":
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                try:
                    self.wfile.write(b'event: status\ndata: {"state":"idle"}\n\n')
                    self.wfile.flush()
                    while not server_holder.get("stopping"):
                        time.sleep(10)
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
                except Exception:
                    pass
                return

            self.send_json(404, {"ok": False, "error": f"Unknown endpoint: GET {path}"})

        def do_POST(self):
            if not self.authorized():
                self.send_json(401, {"ok": False, "error": "Unauthorized"})
                return

            path = urlparse(self.path).path
            if path == "/api/shutdown":
                server_holder["stopping"] = True
                self.send_json(200, {"ok": True, "shuttingDown": True})
                threading.Thread(
                    target=lambda: server_holder["server"].shutdown(), daemon=True
                ).start()
                return

            try:
                body = self.read_json()
            except Exception as exc:
                self.send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return

            if path == "/api/tools/call":
                tname = str(body.get("name") or "").strip()
                targs = body.get("arguments") or {}
                code, res = dispatch_tool(manifest, tname, targs)
                self.send_json(code, res)
                return

            if path.startswith("/api/tools/"):
                tname = path[len("/api/tools/") :].strip()
                code, res = dispatch_tool(manifest, tname, body)
                self.send_json(code, res)
                return

            self.send_json(404, {"ok": False, "error": f"Unknown endpoint: POST {path}"})

    httpd = ThreadingHTTPServer((config.host, config.port), Handler)
    server_holder["server"] = httpd

    if config.parent_pid > 1:
        def watch_parent():
            while not server_holder.get("stopping"):
                time.sleep(1.5)
                if not is_pid_alive(config.parent_pid):
                    server_holder["stopping"] = True
                    httpd.shutdown()
                    break

        threading.Thread(target=watch_parent, daemon=True).start()

    print(f"[pie-plugin] {manifest.get('id')} listening on http://{config.host}:{config.port}", flush=True)
    try:
        httpd.serve_forever()
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
