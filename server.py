"""Tiny local server: serves index.html and proxies drawing requests to the espresso model.
Run:  python server.py   then open http://localhost:8642
"""
import json, os, threading, time, urllib.request, urllib.error
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

ROOT = os.path.dirname(os.path.abspath(__file__))

def load_env():
    env = {}
    path = os.path.join(ROOT, ".env")
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.strip().split("=", 1)
                env[k] = v
    env.update({k: v for k, v in os.environ.items() if k.startswith("F13_")})
    return env

ENV = load_env()
KEY = ENV.get("F13_API_KEY")
BASE = ENV.get("F13_BASE_URL", "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1").rstrip("/")
MODEL = ENV.get("F13_MODEL", "espresso")
MAX_UPSTREAM = int(ENV.get("F13_MAX_PARALLEL", 2))   # the API returns 429 above ~3 parallel requests

cache, cache_lock = {}, threading.Lock()
upstream = threading.Semaphore(MAX_UPSTREAM)

def call_api(prompt):
    body = json.dumps({"model": MODEL, "messages": [{"role": "user", "content": prompt}]}).encode()
    req = urllib.request.Request(f"{BASE}/chat/completions", body,
                                 {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=240) as r:
        return json.load(r)["choices"][0]["message"]["content"]

def draw(prompt):
    with cache_lock:
        if prompt in cache:
            return cache[prompt]
    delay = 3
    for attempt in range(5):
        try:
            with upstream:
                svg = call_api(prompt)
            break
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < 4:
                time.sleep(delay); delay *= 2; continue
            raise
        except (TimeoutError, urllib.error.URLError):
            if attempt < 2:
                continue
            raise
    with cache_lock:
        cache[prompt] = svg
    return svg

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def do_GET(self):
        if self.path.startswith("/.env"):
            return self.send_error(404)
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/draw":
            return self.send_error(404)
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            prompt = str(data.get("prompt", "")).strip()[:600]
            if not prompt:
                raise ValueError("empty prompt")
            out, code = {"svg": draw(prompt)}, 200
        except urllib.error.HTTPError as e:
            out, code = {"error": f"upstream {e.code}: {e.read()[:300].decode(errors='replace')}"}, 502
        except Exception as e:
            out, code = {"error": str(e) or type(e).__name__}, 500
        payload = json.dumps(out).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, fmt, *args):
        if "/api/draw" in str(args[0] if args else ""):
            super().log_message(fmt, *args)

if __name__ == "__main__":
    if not KEY:
        raise SystemExit("Missing F13_API_KEY in .env")
    port = int(os.environ.get("PORT", 8642))
    print(f"Scene Table running at http://localhost:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
