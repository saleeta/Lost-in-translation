"""Tiny local server: serves index.html and proxies drawing requests to the espresso model.
Run:  python server.py   then open http://localhost:8642
"""
import json, os, threading, time, urllib.request, urllib.error, urllib.parse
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
def safe_upstream(url, allowed_hosts, allowed_suffixes=()):
    """Outbound calls may only go to HTTPS hosts on an allowlist (stops SSRF via a tampered .env)."""
    p = urllib.parse.urlparse((url or "").strip())
    host = (p.hostname or "").lower()
    if p.scheme != "https" or not host or p.username or p.password or \
            (host not in allowed_hosts and not host.endswith(tuple(allowed_suffixes))):
        raise SystemExit(f"Refusing upstream URL {url!r}: must be https on an allowed host")
    return f"https://{host}{p.path.rstrip('/')}"

BASE = safe_upstream(ENV.get("F13_BASE_URL", "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1"),
                     {"ls-espresso-openai-yezmxbhcwq-ew.a.run.app"}, (".a.run.app",))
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

# ---------- Gradium voice (optional): TTS for characters, STT for the learner's spoken answers ----------
# The permanent key stays here on the server; the browser only ever talks to /api/tts and /api/stt.
GRADIUM_KEY = ENV.get("GRADIUM_API_KEY", "").strip()
GRADIUM_BASE = safe_upstream(ENV.get("GRADIUM_BASE_URL", "https://api.gradium.ai/api"),
                             {"api.gradium.ai", "eu.api.gradium.ai", "us.api.gradium.ai"})
VOICES = {  # German catalog voices from the Gradium docs
    "krueger": ENV.get("GRADIUM_VOICE_KRUEGER", "MxhgvuHuUER7qjmL"),   # Jule, female
    "jonas": ENV.get("GRADIUM_VOICE_JONAS", "SKaMrKh4pNVD5dLg"),       # Arne, male
}
tts_cache, tts_lock = {}, threading.Lock()

def gradium_tts(text, who):
    voice = VOICES.get(who, VOICES["krueger"])
    key = (voice, text)
    with tts_lock:
        if key in tts_cache:
            return tts_cache[key]
    body = json.dumps({"text": text, "voice_id": voice, "output_format": "wav", "only_audio": True,
                       "json_config": json.dumps({"rewrite_rules": "de"})}).encode()
    req = urllib.request.Request(f"{GRADIUM_BASE}/speech/tts", body,
                                 {"x-api-key": GRADIUM_KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        audio = r.read()
    with tts_lock:
        tts_cache[key] = audio
    return audio

def gradium_stt(wav_bytes):
    q = urllib.parse.quote(json.dumps({"language": "de"}))
    req = urllib.request.Request(f"{GRADIUM_BASE}/speech/asr?json_config={q}", wav_bytes,
                                 {"x-api-key": GRADIUM_KEY, "Content-Type": "audio/wav"})
    parts = []
    with urllib.request.urlopen(req, timeout=60) as r:
        for raw in r:
            line = raw.decode("utf-8", "replace").strip()
            if not line:
                continue
            msg = json.loads(line)
            if msg.get("type") == "text":
                parts.append(msg.get("text", ""))
            elif msg.get("type") == "error":
                raise RuntimeError(msg.get("message", "stt error"))
    return " ".join(p.strip() for p in parts if p.strip())

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def send_json(self, obj, code=200):
        payload = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path.startswith("/.env"):
            return self.send_error(404)
        if self.path == "/api/voice/status":
            return self.send_json({"gradium": bool(GRADIUM_KEY)})
        return super().do_GET()

    def do_POST(self):
        if self.path == "/api/tts":
            if not GRADIUM_KEY:
                return self.send_json({"error": "no GRADIUM_API_KEY configured"}, 503)
            try:
                data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                audio = gradium_tts(str(data.get("text", ""))[:400], str(data.get("who", "krueger")))
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gradium {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e)}, 500)
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(audio)))
            self.end_headers()
            self.wfile.write(audio)
            return
        if self.path == "/api/stt":
            if not GRADIUM_KEY:
                return self.send_json({"error": "no GRADIUM_API_KEY configured"}, 503)
            try:
                n = int(self.headers.get("Content-Length", 0))
                if n > 8_000_000:
                    raise ValueError("recording too long")
                return self.send_json({"text": gradium_stt(self.rfile.read(n))})
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gradium {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e)}, 500)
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
