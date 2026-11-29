"""Tiny local server: serves index.html and proxies drawing requests to the espresso model.
Run:  python server.py   then open http://localhost:8642
"""
import hmac, json, os, secrets, threading, time, urllib.request, urllib.error, urllib.parse
import xml.etree.ElementTree as ET
from http.cookies import SimpleCookie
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
    env.update({k: v for k, v in os.environ.items() if k.startswith("F13_") or k == "ESPRESSO_API_KEY"})
    return env

ENV = load_env()
KEY = ENV.get("F13_API_KEY") or ENV.get("ESPRESSO_API_KEY")

# Application-level access secret for /api/*. Loopback reachability is shared with every local user and process, so
# provider-backed routes additionally require this secret, presented as an HttpOnly SameSite=Strict session cookie.
# The operator opens the URL printed at startup (…/?access_token=…); the server exchanges it for the cookie.
# Set F13_ACCESS_TOKEN in .env to make the secret stable across restarts (min. 16 characters); otherwise it is random.
_configured_token = (ENV.get("F13_ACCESS_TOKEN") or "").strip()
ACCESS_TOKEN = _configured_token if len(_configured_token) >= 16 else secrets.token_urlsafe(32)
SESSION_COOKIE = "scene_session"

def _token_ok(candidate):
    return isinstance(candidate, str) and hmac.compare_digest(candidate.encode("utf-8"), ACCESS_TOKEN.encode("utf-8"))

def safe_upstream(url, allowed_hosts):
    """Outbound calls may only go to HTTPS hosts on an allowlist (stops SSRF via a tampered .env)."""
    p = urllib.parse.urlparse((url or "").strip())
    host = (p.hostname or "").lower()
    if p.scheme != "https" or not host or p.username or p.password or \
            host not in allowed_hosts:
        raise SystemExit(f"Refusing upstream URL {url!r}: must be https on an allowed host")
    return f"https://{host}{p.path.rstrip('/')}"

BASE = safe_upstream(ENV.get("F13_BASE_URL", "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1"),
                     {"ls-espresso-openai-yezmxbhcwq-ew.a.run.app"})
MODEL = ENV.get("F13_MODEL", "espresso")
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow redirects: the F13 bearer key must not be replayed to a host outside the allowlist."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None
_F13_OPENER = urllib.request.build_opener(_NoRedirect)
MAX_UPSTREAM = int(ENV.get("F13_MAX_PARALLEL", 2))   # the API returns 429 above ~3 parallel requests

cache, cache_lock = {}, threading.Lock()
upstream = threading.Semaphore(MAX_UPSTREAM)

# espresso API rules (F13 Espresso API guide):
#  - at most 2 requests per second per key → requests are spaced at least 0.5 s apart (and max 2 in flight)
#  - give a request up to 300 s and don't let the client retry on its own
#  - 429 → wait Retry-After seconds; 502 generation_failed / 504 timeout → send again; 422 → the words name nothing drawable
class NotDrawable(Exception):
    """422 unsupported_request: the words name nothing to draw. Not retried."""

_rate_lock, _last_start = threading.Lock(), [0.0]
def _space_requests():
    with _rate_lock:
        wait = _last_start[0] + 0.5 - time.time()
        if wait > 0: time.sleep(wait)
        _last_start[0] = time.time()

def complete_svg(svg):
    if not isinstance(svg, str) or len(svg) > 1_500_000:
        return False
    # Generated SVG never needs a DTD. Entity declarations only exist inside a DOCTYPE, so refusing any DOCTYPE or
    # ENTITY declaration before parsing prevents internal-entity expansion (billion laughs / quadratic blowup).
    lowered = svg.lower()
    if "<!doctype" in lowered or "<!entity" in lowered:
        return False
    try:
        root = ET.fromstring(svg)
    except (ET.ParseError, ValueError):
        return False
    ns = "{http://www.w3.org/2000/svg}"
    # reject event-handler attributes on any element, including the root (root.iter() yields the root itself)
    if "javascript:" in lowered or "<?xml-stylesheet" in lowered:
        return False
    # active or content-loading elements are never part of a generated drawing (matched on the local name,
    # so a namespace prefix such as <svg:script> cannot bypass the check)
    blocked = {"script", "foreignobject", "iframe", "object", "embed", "audio", "video", "canvas",
               "link", "meta", "base", "handler", "listener"}
    for node in root.iter():
        if not isinstance(node.tag, str):
            continue
        if node.tag.rpartition("}")[2].lower() in blocked:
            return False
        # animation of a reference or event-handler attribute could reintroduce script after validation
        if node.tag.rpartition("}")[2].lower() in ("animate", "set", "animatetransform", "animatemotion"):
            target = str(node.attrib.get("attributeName", "")).strip().lower().rpartition(":")[2]
            if target.startswith(("href", "on")):
                return False
        if any(k.rpartition("}")[2].lower().startswith("on") for k in node.attrib):
            return False
        # href / xlink:href may only reference a same-document fragment (blocks javascript: and external URLs)
        if any(k.rpartition("}")[2].lower() == "href" and not str(v).startswith("#") for k, v in node.attrib.items()):
            return False
    shapes = {ns + tag for tag in ("path", "rect", "circle", "ellipse", "line", "polygon", "polyline", "text", "use")}
    return root.tag == ns + "svg" and any(node.tag in shapes for node in root.iter())

def call_api(prompt):
    body = json.dumps({"model": MODEL, "messages": [{"role": "user", "content": prompt}],
                       "labels": False, "photo": False}).encode()
    req = urllib.request.Request(f"{BASE}/chat/completions", body,
                                 {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    _space_requests()
    try:
        with _F13_OPENER.open(req, timeout=300) as r:
            svg = json.load(r)["choices"][0]["message"]["content"]
    except urllib.error.HTTPError as e:
        if e.code == 422:
            raise NotDrawable(prompt) from e
        raise
    if not complete_svg(svg):
        raise RuntimeError("Espresso returned an invalid or empty SVG")
    return svg


# ---------- real-time helpers ----------
# single_flight: concurrent identical requests share one upstream call (no duplicate Gemini/espresso work)
_flights, _flights_lock = {}, threading.Lock()
def single_flight(key, fn, wait_timeout=60):
    with _flights_lock:
        f = _flights.get(key)
        leader = f is None
        if leader:
            f = _flights[key] = {"event": threading.Event(), "result": None, "error": None}
    if not leader:
        if not f["event"].wait(timeout=wait_timeout):
            raise TimeoutError("A matching request did not finish in time")
        if f["error"]: raise f["error"]
        return f["result"]
    try:
        f["result"] = fn(); return f["result"]
    except Exception as e:
        f["error"] = e; raise
    finally:
        f["event"].set()
        with _flights_lock: _flights.pop(key, None)

class BoundedAudioCache:
    """LRU cache for generated audio with an entry-count limit and a total byte budget.
    Caller-controlled text produces an unbounded number of distinct keys, so an unbounded dict would let repeated
    unique requests exhaust process memory. Least-recently-used entries are evicted; a single response larger than
    the whole budget is served but never retained. Callers hold their own lock around every access."""
    def __init__(self, max_entries, max_bytes, sizer=len):
        from collections import OrderedDict
        self.max_entries, self.max_bytes = max(1, max_entries), max(1, max_bytes)
        self._sizer = sizer
        self._d, self._sizes, self._bytes = OrderedDict(), {}, 0

    def __contains__(self, key):
        return key in self._d

    def __len__(self):
        return len(self._d)

    def __getitem__(self, key):
        self._d.move_to_end(key)
        return self._d[key]

    def __setitem__(self, key, audio):
        size = self._sizer(audio)
        if key in self._d:
            del self._d[key]
            self._bytes -= self._sizes.pop(key)
        if size > self.max_bytes:
            return
        self._d[key] = audio
        self._sizes[key] = size
        self._bytes += size
        while len(self._d) > self.max_entries or self._bytes > self.max_bytes:
            evicted_key, _ = self._d.popitem(last=False)
            self._bytes -= self._sizes.pop(evicted_key)

def _audio_cache():
    def _int(name, default):
        try: return int(ENV.get(name, default))
        except (TypeError, ValueError): return default
    return BoundedAudioCache(_int("F13_TTS_CACHE_ENTRIES", 128), _int("F13_TTS_CACHE_BYTES", 64 * 1024 * 1024))


# Live drawings are also saved to disk, so every new object is only ever drawn once (survives restarts).
DRAW_CACHE_DIR = os.path.join(ROOT, "assets", "live-cache")
def _disk_path(prompt):
    import hashlib
    return os.path.join(DRAW_CACHE_DIR, hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:24] + ".svg")

class DrawBusy(Exception):
    """Too many drawing requests are already running or queued for the upstream model."""

def _env_int(name, default):
    try: return max(1, int(ENV.get(name, default)))
    except (TypeError, ValueError): return default

# Admission control for uncached drawings: at most MAX_UPSTREAM run, at most MAX_DRAW_QUEUE more may wait for a
# slot. Anything beyond that is rejected immediately instead of blocking another handler thread on `upstream`.
MAX_DRAW_QUEUE = _env_int("F13_MAX_DRAW_QUEUE", 8)
_draw_slots = threading.BoundedSemaphore(MAX_UPSTREAM + MAX_DRAW_QUEUE)

def _draw(prompt):
    with cache_lock:
        if prompt in cache:
            return cache[prompt]
    dp = _disk_path(prompt)
    if os.path.exists(dp):
        with open(dp, encoding="utf-8") as f:
            svg = f.read()
        if complete_svg(svg):
            with cache_lock:
                cache[prompt] = svg
            return svg
    if not _draw_slots.acquire(blocking=False):
        raise DrawBusy("too many drawing requests in progress")
    try:
        svg = _draw_upstream(prompt)
    finally:
        _draw_slots.release()
    with cache_lock:
        cache[prompt] = svg
    if complete_svg(svg):
        try:
            os.makedirs(DRAW_CACHE_DIR, exist_ok=True)
            with open(dp, "w", encoding="utf-8") as f:
                f.write(svg)
        except OSError:
            pass
    return svg

def _draw_upstream(prompt):
    for attempt in range(4):
        try:
            with upstream:
                svg = call_api(prompt)
            break
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 3:
                try: wait = float(e.headers.get("Retry-After") or 1)
                except ValueError: wait = 1.0
                time.sleep(min(max(wait, 0.5), 10)); continue          # the guide: wait Retry-After, then send again
            if e.code in (502, 504) and attempt < 2:
                time.sleep(1); continue                                # generation_failed / timeout: send again
            raise
        # a client-side timeout after 300 s is not retried (the guide: no automatic retries)
    return svg

# ---------- Gradium voice (optional): TTS for characters, STT for the learner's spoken answers ----------
# The permanent key stays here on the server; the browser only ever talks to /api/tts and /api/stt.
GRADIUM_KEY = ENV.get("GRADIUM_API_KEY", "").strip()
GRADIUM_BASE = safe_upstream(ENV.get("GRADIUM_BASE_URL", "https://api.gradium.ai/api"),
                             {"api.gradium.ai", "eu.api.gradium.ai", "us.api.gradium.ai"})
# German flagship voices from the Gradium catalog (docs.gradium.ai → Self-hosted guide, voice tables).
# Override in .env if you prefer a different voice from https://studio.gradium.ai/voices/library
VOICES = {
    "krueger": ENV.get("GRADIUM_VOICE_KRUEGER", "yHyu3PRfSmmiL2a4"),   # Marlene: bubbly, warm German female
    "jonas":   ENV.get("GRADIUM_VOICE_JONAS", "Kf5m22mROozoMWj3"),     # Mats: sparky German male
    # optional monster voice for the boss fight (e.g. a German character voice from the voice library);
    # leave empty to keep Frau Krüger's own voice with angrier delivery
    "krueger_boss": ENV.get("GRADIUM_VOICE_KRUEGER_BOSS", "m3NAIqjw3hr30xTy").strip(),   # "Angry Matriarch": older German woman, angry, authoritative
}
tts_cache, tts_lock = _audio_cache(), threading.Lock()
# Gradium has no emotion parameter; mood is built from delivery controls:
# higher temperature = more dramatic, less flat delivery; negative padding_bonus = sharper, punchier pacing.
MOODS = {
    "boss": {"temp": 1.2, "padding_bonus": -0.8},
    "happy": {"temp": 1.05, "padding_bonus": 0.2},
    "sad": {"temp": 0.8, "padding_bonus": 0.6},
}

def gradium_tts(text, who, mood=""):
    mood = mood if mood in MOODS else ""
    voice = VOICES.get(who, VOICES["krueger"])
    if who == "krueger" and mood == "boss" and VOICES.get("krueger_boss"):
        voice = VOICES["krueger_boss"]
    key = (voice, mood, text)
    with tts_lock:
        if key in tts_cache:
            return tts_cache[key]
    config = {"rewrite_rules": "de"}
    if mood in MOODS:
        config.update(MOODS[mood])
    body = json.dumps({"text": text, "voice_id": voice, "output_format": "wav", "only_audio": True,
                       "json_config": config}).encode()
    req = urllib.request.Request(f"{GRADIUM_BASE}/post/speech/tts", body,
                                 {"x-api-key": GRADIUM_KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        audio = r.read()
    with tts_lock:
        tts_cache[key] = audio
    return audio

def gradium_stt(wav_bytes):
    q = urllib.parse.quote(json.dumps({"language": "any"}))   # auto-detect: learners mix German and English
    req = urllib.request.Request(f"{GRADIUM_BASE}/post/speech/asr?json_config={q}", wav_bytes,
                                 {"x-api-key": GRADIUM_KEY, "Content-Type": "audio/wav"})
    parts = []
    end_text = None
    with urllib.request.urlopen(req, timeout=60) as r:
        for raw in r:
            line = raw.decode("utf-8", "replace").strip()
            if not line:
                continue
            msg = json.loads(line)
            if msg.get("type") == "text":
                parts.append(msg.get("text", ""))
            elif msg.get("type") == "end_text":
                end_text = (msg.get("text") or "").strip() or end_text
            elif msg.get("type") == "error":
                raise RuntimeError(msg.get("message", "stt error"))
    if end_text:
        return end_text
    return " ".join(p.strip() for p in parts if p.strip())


# ---------- Scene agent (Gemini): judges whether what the learner said makes sense in the scene ----------
# The browser sends the scene context (place, persona, level, what was asked, what the learner said);
# Gemini answers with a strict JSON verdict. The key never leaves the server.
GEMINI_KEY = next((ENV[k].strip() for k in ("GEMINI_API_KEY", "GEMINI_API", "GOOGLE_API_KEY", "gemini_api_key", "gemini_api") if ENV.get(k, "").strip()), "")
GEMINI_MODEL = ENV.get("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()   # ~1.2 s per turn: real-time conversation
GEMINI_BASE = safe_upstream(ENV.get("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com/v1beta"),
                            {"generativelanguage.googleapis.com"})
AGENT_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "valid":     {"type": "BOOLEAN", "description": "true if the utterance makes sense for the learner's purpose in this scene"},
        "verdict":   {"type": "STRING", "enum": ["correct", "onPurpose", "deviation", "wrong"]},
        "reason":    {"type": "STRING", "description": "one short English sentence for the learner"},
        "item":      {"type": "STRING", "description": "the object the learner asked for, in German, or empty"},
        "itemEnglish": {"type": "STRING", "description": "short English description of the item for drawing it, or empty"},
        "sizeCm":    {"type": "NUMBER", "description": "real-world width of the item in cm, or 0"},
        "reply":     {"type": "STRING", "description": "the character's reply: very simple German, like to a 5-year-old, max 2 sentences of max 6 words"},
        "expr":      {"type": "STRING", "enum": ["neutral", "happy", "confused", "surprised", "sorry", "thinking"]},
    },
    "required": ["valid", "verdict", "reason", "item", "itemEnglish", "sizeCm", "reply", "expr"],
}
# Bounded LRU: the context is caller-controlled, so an unbounded dict would grow with every distinct request.
# Keys are fixed-size digests (not the full serialized context) and the byte budget counts key plus value.
def _agent_cache():
    def _int(name, default):
        try: return max(1, int(ENV.get(name, default)))
        except (TypeError, ValueError): return default
    return BoundedAudioCache(_int("F13_AGENT_CACHE_ENTRIES", 512), _int("F13_AGENT_CACHE_BYTES", 4 * 1024 * 1024),
                             sizer=lambda v: len(json.dumps(v, ensure_ascii=False)) + 64)
agent_cache, agent_lock = _agent_cache(), threading.Lock()

def _gemini_agent(task, ctx):
    system = (
        "You are the scene agent of a German language-learning game. You judge one learner utterance in a scene "
        "and write the character's reaction. Judge by common sense about the real place, not by a fixed list: "
        "if a real customer could reasonably say this here (e.g. ordering a latte or a croissant in a bakery), it is valid. "
        "Asking for something the place would not have (eggs at a bakery, a pizza, a cat), off-topic talk, rudeness or English is a deviation. "
        "A grammar mistake in otherwise sensible German is 'wrong'. "
        "If the character is sarcastic or grumpy, the reply is sarcastic but not cruel. "
        "The reply must stay in character. " + "LANGUAGE RULE (most important): talk like you are talking to a 5-year-old child. Very simple German only: at most 6 words per sentence, at most 2 sentences. Only the most common everyday words (ja, nein, gut, Brot, haben, wollen, das, hier…). Present tense only. No subordinate clauses, no idioms, no slang, no rare words, no long compound words. Say things directly and slowly, e.g. 'Nein. Kein Bär. Hier ist Brot.'"
    )
    user = json.dumps({"task": task, **ctx}, ensure_ascii=False)
    import hashlib
    key = hashlib.sha256(user.encode("utf-8")).digest()   # user already embeds the task
    with agent_lock:
        if key in agent_cache:
            return agent_cache[key]
    out = gemini_generate(system, user, AGENT_SCHEMA, 0.5)
    with agent_lock:
        agent_cache[key] = out
    return out

def draw(prompt):
    return single_flight(("draw", prompt), lambda: _draw(prompt), wait_timeout=None)

def gemini_agent(task, ctx):
    return single_flight(("agent", task, json.dumps(ctx, sort_keys=True, ensure_ascii=False)), lambda: _gemini_agent(task, ctx))


# ---------- Boss voice (ElevenLabs): Frau Krüger's anger rises with every mistake in the fight ----------
def env_any(*names, default=""):
    for n in names:
        for k in (n, n.lower(), n.upper()):
            if ENV.get(k, "").strip(): return ENV[k].strip()
    return default

ELEVEN_KEY = env_any("ELEVENLABS_API_KEY")
ELEVEN_AGENT = env_any("ELEVENLABS_AGENT_ID")
ELEVEN_VOICE = env_any("ELEVENLABS_VOICE_ID")           # optional: overrides the agent's voice
ELEVEN_MODEL = env_any("ELEVENLABS_MODEL", default="eleven_v3")
ELEVEN_BASE = safe_upstream(env_any("ELEVENLABS_BASE_URL", default="https://api.elevenlabs.io"),
                            {"api.elevenlabs.io", "api.us.elevenlabs.io", "api.eu.residency.elevenlabs.io"})

# anger ladder: level 0 = first line of the fight, +1 for every mistake (capped at 4)
# lower stability = wider emotional range; higher style = stronger delivery; a bit faster when furious.
# v3 reads [bracket] audio cues in the text; the words themselves also get more forceful.
ANGER = [
    {"tags": "[annoyed]",                    "stability": 0.5, "style": 0.25, "speed": 1.00},
    {"tags": "[angry]",                      "stability": 0.4, "style": 0.45, "speed": 1.03},
    {"tags": "[angry] [shouting]",           "stability": 0.3, "style": 0.65, "speed": 1.06},
    {"tags": "[furious] [shouting]",         "stability": 0.15, "style": 0.85, "speed": 1.10},
    {"tags": "[furious] [shouting] [roars]", "stability": 0.0, "style": 1.0,  "speed": 1.15},
]
eleven_cache, eleven_lock, eleven_voice_cache = _audio_cache(), threading.Lock(), {}

def eleven_req(method, path, body=None, accept="application/json"):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{ELEVEN_BASE}{path}", data, method=method,
                                 headers={"xi-api-key": ELEVEN_KEY, "Content-Type": "application/json", "Accept": accept})
    return urllib.request.urlopen(req, timeout=20)

def eleven_voice_id():
    if ELEVEN_VOICE: return ELEVEN_VOICE
    if "id" in eleven_voice_cache: return eleven_voice_cache["id"]
    if not ELEVEN_AGENT: raise RuntimeError("set ELEVENLABS_VOICE_ID or ELEVENLABS_AGENT_ID")
    with eleven_req("GET", f"/v1/convai/agents/{urllib.parse.quote(ELEVEN_AGENT)}") as r:
        cfg = json.load(r)
    vid = (((cfg.get("conversation_config") or {}).get("tts") or {}).get("voice_id"))
    if not vid: raise RuntimeError("the agent has no voice configured")
    eleven_voice_cache["id"] = vid
    return vid

def intensify(text, level):
    t = text.strip()
    if level >= 2: t = t.replace(".", "!")
    if level >= 3 and not t.endswith("!"): t = t.rstrip("?") + "!"
    if level >= 4: t = t.replace("!", "!!")
    return t

def _eleven_boss(text, level):
    level = max(0, min(int(level), len(ANGER) - 1))
    a = ANGER[level]
    voice = eleven_voice_id()
    model = ELEVEN_MODEL
    spoken = (a["tags"] + " " if model.startswith("eleven_v") else "") + intensify(text, level)
    settings = {"stability": a["stability"], "similarity_boost": 0.75, "style": a["style"], "use_speaker_boost": True, "speed": a["speed"]}
    body = {"text": spoken, "model_id": model, "voice_settings": settings}
    path = f"/v1/text-to-speech/{urllib.parse.quote(voice)}?output_format=mp3_44100_128"
    try:
        with eleven_req("POST", path, body, accept="audio/mpeg") as r: return r.read()
    except urllib.error.HTTPError as e:
        if e.code not in (400, 422): raise
        # some models only accept stability 0.0 / 0.5 / 1.0, or no style: retry with safe settings, then the v2 model
        safe = dict(settings, stability=min((0.0, 0.5, 1.0), key=lambda v: abs(v - a["stability"])))
        try:
            with eleven_req("POST", path, dict(body, voice_settings=safe), accept="audio/mpeg") as r: return r.read()
        except urllib.error.HTTPError:
            v2 = {"text": intensify(text, level), "model_id": "eleven_multilingual_v2", "voice_settings": dict(settings, speed=min(a["speed"], 1.1))}
            with eleven_req("POST", path, v2, accept="audio/mpeg") as r: return r.read()

def eleven_boss(text, level):
    key = (text, int(level))
    with eleven_lock:
        if key in eleven_cache: return eleven_cache[key]
    audio = single_flight(("eleven",) + key, lambda: _eleven_boss(text, level))
    with eleven_lock: eleven_cache[key] = audio
    return audio


# ---------- Character agent: one conversational turn for a character (persona + memory + mood) ----------
CONVERSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "reply":     {"type": "STRING", "description": "what the character says: very simple German, like to a 5-year-old, max 2 sentences of max 6 words"},
        "emotion":   {"type": "STRING", "enum": ["neutral", "happy", "amused", "annoyed", "angry", "surprised", "sorry", "thinking"]},
        "intensity": {"type": "NUMBER", "description": "0.0 calm … 1.0 extreme"},
        "judgement": {"type": "OBJECT", "properties": {
            "answersTask":   {"type": "BOOLEAN", "description": "the learner did what the current task asks"},
            "sensible":      {"type": "BOOLEAN", "description": "a real person could reasonably say this here (even if not the task)"},
            "grammarIssue":  {"type": "STRING", "description": "short English note on the main grammar mistake, or empty"},
            "category":      {"type": "STRING", "enum": ["correct", "on_topic", "grammar", "silly", "rude", "off_topic", "english", "unclear"]},
        }, "required": ["answersTask", "sensible", "grammarIssue", "category"]},
        "patienceDelta": {"type": "NUMBER", "description": "-30 … +15: how this turn changes the character's patience"},
        "item":      {"type": "STRING", "description": "an object the learner asked for or mentioned that should appear on the counter, in German, or empty"},
        "itemEnglish": {"type": "STRING", "description": "English description of that object for drawing, or empty"},
        "itemValid": {"type": "BOOLEAN", "description": "true if this place would actually have that object"},
        "itemSizeCm": {"type": "NUMBER", "description": "real-world width of the object in cm, or 0"},
        "feedback":  {"type": "STRING", "description": "one short English sentence for the learner explaining the reaction"},
    },
    "required": ["reply", "emotion", "intensity", "judgement", "patienceDelta", "item", "itemEnglish", "itemValid", "itemSizeCm", "feedback"],
}
CONVERSE_SYSTEM = (
    "You play one character in a German language-learning game and answer one learner turn. "
    "Stay fully in character (personality, mood, the place). React like a real person would to what was actually said: "
    "answer questions, comment on odd requests with humour, show feelings. Do NOT repeat generic stock phrases; vary your wording "
    "and refer to what the learner said. Keep the German simple (A2): short sentences, common words. "
    "Use the conversation history and the character's current patience: low patience means shorter, sharper replies. "
    "If the learner made a grammar mistake but meant something sensible, react to the meaning and hint at the mistake in character. "
    "If they asked for something the place would have, it is fine; if not, react with surprise or sarcasm, never cruelty. "
    "In a boss fight the character is furious and sarcastic, no polite fillers, but still never insulting or vulgar. "
    "Judge honestly in 'judgement'. Use only the allowed emotions. "
    + "LANGUAGE RULE (most important): talk like you are talking to a 5-year-old child. Very simple German only: at most 6 words per sentence, at most 2 sentences. Only the most common everyday words (ja, nein, gut, Brot, haben, wollen, das, hier…). Present tense only. No subordinate clauses, no idioms, no slang, no rare words, no long compound words. Say things directly and slowly, e.g. 'Nein. Kein Bär. Hier ist Brot.'"
)


def gemini_generate(system, user_text, schema, temperature):
    """One Gemini call with JSON output. Brief thinking where the model supports it (faster), retried without if refused."""
    cfg = {"temperature": temperature, "responseMimeType": "application/json", "responseSchema": schema, "maxOutputTokens": 2048}
    def call(c):
        body = json.dumps({"systemInstruction": {"parts": [{"text": system}]},
                           "contents": [{"role": "user", "parts": [{"text": user_text}]}], "generationConfig": c}).encode()
        req = urllib.request.Request(f"{GEMINI_BASE}/models/{urllib.parse.quote(GEMINI_MODEL)}:generateContent", body,
                                     {"x-goog-api-key": GEMINI_KEY, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=8) as r:
            data = json.load(r)
        return json.loads(data["candidates"][0]["content"]["parts"][0]["text"])
    if "lite" in GEMINI_MODEL:
        return call(cfg)
    try:
        return call(dict(cfg, thinkingConfig={"thinkingBudget": 0}))
    except urllib.error.HTTPError as e:
        if e.code != 400: raise
        return call(cfg)

def _gemini_converse(ctx):
    return gemini_generate(CONVERSE_SYSTEM, json.dumps(ctx, ensure_ascii=False), CONVERSE_SCHEMA, 0.9)

def gemini_converse(ctx):
    return single_flight(("converse", json.dumps(ctx, sort_keys=True, ensure_ascii=False)), lambda: _gemini_converse(ctx))

# Gradium boss voice: anger 0–4 → faster, more clipped pacing and more forceful punctuation.
# (Temperature is kept steady: raising it only made delivery random, not angrier.)
BOSS_PACE = [0.0, -0.5, -1.0, -1.5, -2.0]
def _gradium_boss(text, anger):
    anger = max(0, min(int(anger), 4))
    body = json.dumps({"text": intensify(text, anger), "voice_id": VOICES["krueger_boss"], "output_format": "wav", "only_audio": True,
                       "json_config": {"rewrite_rules": "de", "temp": 1.0, "padding_bonus": BOSS_PACE[anger]}}).encode()
    req = urllib.request.Request(f"{GRADIUM_BASE}/post/speech/tts", body, {"x-api-key": GRADIUM_KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()
boss_cache, boss_lock = _audio_cache(), threading.Lock()
def gradium_boss(text, anger):
    key = (text, int(anger))
    with boss_lock:
        if key in boss_cache: return boss_cache[key]
    audio = single_flight(("gboss",) + key, lambda: _gradium_boss(text, anger))
    with boss_lock: boss_cache[key] = audio
    return audio


# ---------- Boss voice provider switch ----------
# BOSS_VOICE_PROVIDER = gemini (default) | gradium | elevenlabs
#   gemini     → Gemini TTS, elderly woman's voice, anger directed in plain language per level
#   gradium    → Gradium "Angry Matriarch" voice, anger via pacing + browser pitch/volume boost
#   elevenlabs → ElevenLabs voice (agent's voice or ELEVENLABS_VOICE_ID), anger via voice settings + audio tags
BOSS_VOICE_PROVIDER = env_any("BOSS_VOICE_PROVIDER", default="gemini").lower()
GEMINI_TTS_MODEL = env_any("GEMINI_TTS_MODEL", default="gemini-3.8-flash-tts")
GEMINI_TTS_VOICE = env_any("GEMINI_TTS_VOICE", default="Gacrux")      # a mature female prebuilt voice
GEMINI_ANGER = [
    "a stern elderly German woman, a baker, mildly annoyed and impatient",
    "a stern elderly German woman, clearly irritated, sharp and cold",
    "an elderly German woman who is angry and raising her voice",
    "an elderly German woman who is furious and shouting",
    "an elderly German woman who is absolutely enraged, yelling at the top of her lungs",
]

def _pcm_to_wav(pcm, rate=24000):
    import struct
    return b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16) + b"data" + struct.pack("<I", len(pcm)) + pcm

def _gemini_boss(text, anger):
    import base64
    anger = max(0, min(int(anger), 4))
    # "director's notes" format: the model acts the style but only speaks the transcript (tested: a plain
    # "Say …:" prefix gets read aloud, and system instructions are not allowed for TTS models)
    prompt = "### DIRECTOR'S NOTES" + chr(10) + f"Voice: {GEMINI_ANGER[anger]}. Speak German." + chr(10) + chr(10) + "### TRANSCRIPT" + chr(10) + intensify(text, anger)
    body = json.dumps({"contents": [{"parts": [{"text": prompt}]}],
                       "generationConfig": {"responseModalities": ["AUDIO"],
                                            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": GEMINI_TTS_VOICE}}}}}).encode()
    req = urllib.request.Request(f"{GEMINI_BASE}/models/{urllib.parse.quote(GEMINI_TTS_MODEL)}:generateContent", body,
                                 {"x-goog-api-key": GEMINI_KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=40) as r:
        d = json.load(r)
    part = d["candidates"][0]["content"]["parts"][0]["inlineData"]
    audio = base64.b64decode(part["data"])
    mime = part.get("mimeType", "")
    if "wav" in mime: return audio
    rate = 24000
    if "rate=" in mime:
        try: rate = int(mime.split("rate=")[1].split(";")[0])
        except ValueError: pass
    return _pcm_to_wav(audio, rate)                       # raw PCM (audio/L16) → playable WAV

gem_boss_cache, gem_boss_lock = _audio_cache(), threading.Lock()
def gemini_boss(text, anger):
    key = (text, int(anger))
    with gem_boss_lock:
        if key in gem_boss_cache: return gem_boss_cache[key]
    audio = single_flight(("gemboss",) + key, lambda: _gemini_boss(text, anger))
    with gem_boss_lock: gem_boss_cache[key] = audio
    return audio

def boss_voice(text, anger):
    """Speak a boss line with the configured provider; fall back to the others if it fails."""
    order = {"gemini": ["gemini", "gradium", "elevenlabs"], "gradium": ["gradium", "gemini", "elevenlabs"],
             "elevenlabs": ["elevenlabs", "gemini", "gradium"]}.get(BOSS_VOICE_PROVIDER, ["gemini", "gradium", "elevenlabs"])
    last = None
    for prov in order:
        try:
            if prov == "gemini" and GEMINI_KEY:                         return gemini_boss(text, anger), "audio/wav", "gemini"
            if prov == "gradium" and GRADIUM_KEY and VOICES.get("krueger_boss"): return gradium_boss(text, anger), "audio/wav", "gradium"
            if prov == "elevenlabs" and ELEVEN_KEY:                     return eleven_boss(text, anger), "audio/mpeg", "elevenlabs"
        except Exception as e:
            last = e
    raise last or RuntimeError("no boss voice provider configured")


# ---------- Gemini Live (real-time voice conversation) ----------
# The browser never sees the API key: it gets a short-lived, single-use token for one live session.
LIVE_MODEL = env_any("GEMINI_LIVE_MODEL", default="gemini-3.8-live")
LIVE_VOICE = env_any("GEMINI_LIVE_VOICE", default="Gacrux")           # mature female voice

def live_token():
    from datetime import datetime, timedelta, timezone
    now = datetime.now(timezone.utc)
    fmt = lambda t: t.strftime("%Y-%m-%dT%H:%M:%SZ")
    model_name = LIVE_MODEL if LIVE_MODEL.startswith("models/") else f"models/{LIVE_MODEL}"
    # Provider-side constraints: the token can only open a Live session with the configured model,
    # audio output and voice; a client-supplied setup that deviates from these is rejected by Gemini.
    body = json.dumps({"uses": 1, "expireTime": fmt(now + timedelta(minutes=30)),
                       "newSessionExpireTime": fmt(now + timedelta(minutes=2)),
                       "bidiGenerateContentSetup": {
                           "model": model_name,
                           "generationConfig": {
                               "responseModalities": ["AUDIO"],
                               "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": LIVE_VOICE}}},
                           },
                       }}).encode()
    req = urllib.request.Request(f"{GEMINI_BASE}/auth_tokens", body, {"x-goog-api-key": GEMINI_KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        tok = json.load(r)
    return {"token": tok["name"], "model": LIVE_MODEL, "voice": LIVE_VOICE}


# ---------- Understanding agent: what exactly did the learner say? (language, corrected wording, translation, objects) ----------
UNDERSTAND_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "language":  {"type": "STRING", "enum": ["de", "en", "mixed", "other", "unclear"]},
        "heard":     {"type": "STRING", "description": "the transcript exactly as given"},
        "meant":     {"type": "STRING", "description": "what the learner most likely said, in their own language, with obvious speech-recognition errors fixed using the context (e.g. 'ein bar' → 'ein Bär'). Do NOT fix grammar mistakes."},
        "german":    {"type": "STRING", "description": "the meaning in German"},
        "english":   {"type": "STRING", "description": "the meaning in English"},
        "corrected": {"type": "BOOLEAN", "description": "true if 'meant' differs from 'heard' because of a likely mishearing"},
        "objects":   {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "german":  {"type": "STRING"}, "english": {"type": "STRING", "description": "short description to draw it"},
            "emoji":   {"type": "STRING", "description": "one emoji that best shows the object, shown instantly while the drawing loads"},
            "plausible": {"type": "BOOLEAN", "description": "would this place realistically have it"},
            "sizeCm":  {"type": "NUMBER"}}, "required": ["german", "english", "plausible", "sizeCm"]}},
    },
    "required": ["language", "heard", "meant", "german", "english", "corrected", "objects"],
}
UNDERSTAND_SYSTEM = (
    "You interpret one utterance from a learner of German in a role-play scene. The transcript comes from speech recognition "
    "and may contain mishearings. Decide the language actually spoken (German, English or mixed). Fix only obvious "
    "speech-recognition errors using the scene context (e.g. 'ein bar' said to a baker is most likely 'ein Bär' = a bear; "
    "'brutchen' = 'Brötchen'), never the learner's grammar. Translate the meaning to German and English. List every physical "
    "object the learner asks for or mentions, and whether the place would realistically have it."
)
def _understand(ctx):
    audio = ctx.pop("audio_b64", None)
    if not audio:
        return gemini_generate(UNDERSTAND_SYSTEM, json.dumps(ctx, ensure_ascii=False), UNDERSTAND_SCHEMA, 0.2)
    # listen to the actual recording: Gemini hears the sounds ("Bär" vs "Bar"), not just a lossy transcript
    instruction = (UNDERSTAND_SYSTEM + " You are given the learner's RECORDING. Put exactly what they said into 'heard' "
                   "(transcribe it yourself from the audio, in the language they used), then fill the other fields.")
    body = json.dumps({
        "systemInstruction": {"parts": [{"text": instruction}]},
        "contents": [{"role": "user", "parts": [
            {"inlineData": {"mimeType": "audio/wav", "data": audio}},
            {"text": json.dumps(ctx, ensure_ascii=False)}]}],
        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json", "responseSchema": UNDERSTAND_SCHEMA, "maxOutputTokens": 1024},
    }).encode()
    req = urllib.request.Request(f"{GEMINI_BASE}/models/{urllib.parse.quote(GEMINI_MODEL)}:generateContent", body,
                                 {"x-goog-api-key": GEMINI_KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        data = json.load(r)
    return json.loads(data["candidates"][0]["content"]["parts"][0]["text"])
def understand(ctx):
    import hashlib
    key = hashlib.sha256(json.dumps(ctx, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    return single_flight(("understand", key), lambda: _understand(dict(ctx)))

# Concurrency cap for /api/stt (upload + Gradium round trip, up to 60 s each); excess requests get an immediate 503.
MAX_STT_CONCURRENT = max(1, _env_int("F13_MAX_STT", 4))
_stt_slots = threading.BoundedSemaphore(MAX_STT_CONCURRENT)

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        # always re-check pages, scripts and styles, so code updates show up without a hard refresh
        if self.command == "GET" and self.path.split("?")[0].endswith((".html", ".js", ".css", "/")):
            self.send_header("Cache-Control", "no-cache")
        # defence in depth: a directly navigated SVG must never execute script in the app origin
        if self.command in ("GET", "HEAD") and self.path.split("?")[0].lower().endswith(".svg"):
            self.send_header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:")
            self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_json(self, obj, code=200):
        payload = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _targets_env_file(self):
        """True if the request, after URL-decoding and dot-segment normalisation, resolves to ROOT/.env."""
        env_path = os.path.join(ROOT, ".env")
        try:
            target = self.translate_path(self.path)
            if os.path.realpath(target) == os.path.realpath(env_path):
                return True
            return os.path.exists(target) and os.path.exists(env_path) and os.path.samefile(target, env_path)
        except Exception:
            # fail closed: any path that cannot be resolved safely (e.g. embedded NUL bytes) is refused
            return True

    def send_head(self):
        # single enforcement point for static GET and HEAD: check the resolved filesystem path, not the raw string
        if self._targets_env_file():
            self.send_error(404)
            return None
        return super().send_head()

    def _authorized(self):
        """True if the request carries the session cookie issued for the operator's access token."""
        try:
            jar = SimpleCookie(self.headers.get("Cookie", ""))
        except Exception:
            return False
        morsel = jar.get(SESSION_COOKIE)
        return bool(morsel) and _token_ok(morsel.value)

    def _require_auth(self):
        """Reject unauthenticated callers of /api/* before any provider-backed work happens."""
        if urllib.parse.urlparse(self.path).path.startswith("/api/") and not self._authorized():
            self.send_json({"error": "unauthorized"}, 401)
            return False
        return True

    def _try_login(self):
        """Exchange ?access_token=… for the session cookie, then redirect to the same URL without the token."""
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
        supplied = qs.get("access_token")
        if not supplied or not _token_ok(supplied[0]):
            return False
        rest = urllib.parse.urlencode([(k, v) for k, vs in qs.items() if k != "access_token" for v in vs])
        location = "/" + parsed.path.lstrip("/") + ("?" + rest if rest else "")
        self.send_response(302)
        self.send_header("Set-Cookie", f"{SESSION_COOKIE}={ACCESS_TOKEN}; Path=/; HttpOnly; SameSite=Strict")
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        return True

    def do_GET(self):
        if self.path.startswith("/.env") or self._targets_env_file():
            return self.send_error(404)
        if self._try_login():
            return
        if not self._require_auth():
            return
        if self.path == "/api/voice/status":
            return self.send_json({"gradium": bool(GRADIUM_KEY), "agent": bool(GEMINI_KEY), "bossVoice": bool(GEMINI_KEY or ELEVEN_KEY or (GRADIUM_KEY and VOICES.get("krueger_boss"))), "bossProvider": BOSS_VOICE_PROVIDER})
        if self.path == "/api/voice/test":
            # plays a short line with Frau Krüger's voice: open http://localhost:8642/api/voice/test to verify Gradium
            if not GRADIUM_KEY:
                return self.send_json({"error": "no GRADIUM_API_KEY configured"}, 503)
            try:
                audio = gradium_tts("Guten Morgen! Herzlich willkommen in der Bäckerei.", "krueger")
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
        return super().do_GET()

    # a stalled client can hold a handler thread for at most this many seconds per socket operation
    timeout = 30

    # maximum accepted request body (bytes) per POST endpoint
    POST_BODY_LIMITS = {
        "/api/boss-tts": 4000,
        "/api/understand": 6_000_000,
        "/api/character": 30000,
        "/api/agent": 20000,
        "/api/tts": 20000,
        "/api/stt": 8_000_000,
        "/api/draw": 20000,
    }

    def _check_body_length(self, limit):
        """Validate Content-Length before any body byte is read; returns the length or None after replying with an error."""
        raw = self.headers.get("Content-Length")
        if raw is None:
            self._body_len = 0
            return 0
        raw = raw.strip()
        if not (raw.isascii() and raw.isdigit()):        # rejects negative, signed, empty and non-numeric values
            self.close_connection = True
            self.send_json({"error": "invalid Content-Length"}, 400)
            return None
        n = int(raw)
        if n > limit:
            self.close_connection = True
            self.send_json({"error": "request body too large"}, 413)
            return None
        self._body_len = n
        return n

    # overall wall-clock budget (seconds) for receiving one request body; the per-operation socket timeout alone
    # would let a client that trickles one byte at a time hold a handler thread indefinitely
    BODY_READ_DEADLINE = 60

    def _read_body(self):
        """Read exactly the validated Content-Length bytes, bounded by an overall deadline (never read-until-EOF)."""
        remaining = self._body_len
        deadline = time.monotonic() + self.BODY_READ_DEADLINE
        chunks = []
        try:
            while remaining > 0:
                left = deadline - time.monotonic()
                if left <= 0:
                    raise TimeoutError("request body not received in time")
                self.connection.settimeout(min(left, self.timeout))
                chunk = self.rfile.read1(min(remaining, 65536))
                if not chunk:
                    break                                   # client closed early: return what arrived
                chunks.append(chunk)
                remaining -= len(chunk)
        except OSError:
            self.close_connection = True                    # the stream state is unknown after a timeout/reset
            raise
        finally:
            try:
                self.connection.settimeout(self.timeout)
            except OSError:
                pass
        return b"".join(chunks)

    def do_POST(self):
        if not self._authorized():
            return self.send_json({"error": "unauthorized"}, 401)
        limit = self.POST_BODY_LIMITS.get(self.path)
        if limit is not None and self._check_body_length(limit) is None:
            return
        if self.path == "/api/boss-tts":
            if not ELEVEN_KEY:
                return self.send_json({"error": "no ElevenLabs key configured"}, 503)
            try:
                data = json.loads(self._read_body())
                text = str(data.get("text", "")).strip()[:400]
                if not text: raise ValueError("empty text")
                audio, ctype, provider = boss_voice(text, data.get("anger", 0))
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"elevenlabs {e.code}: {e.read()[:300].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e) or type(e).__name__}, 500)
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("X-Boss-Voice", provider)
            self.send_header("Content-Length", str(len(audio)))
            self.end_headers()
            self.wfile.write(audio)
            return
        if self.path == "/api/live/token":
            if not GEMINI_KEY:
                return self.send_json({"error": "no GEMINI_API_KEY configured"}, 503)
            try:
                return self.send_json(live_token())
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gemini {e.code}: {e.read()[:300].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e) or type(e).__name__}, 500)
        if self.path == "/api/understand":
            if not GEMINI_KEY:
                return self.send_json({"error": "no GEMINI_API_KEY configured"}, 503)
            try:
                ctx = json.loads(self._read_body())   # a short recording fits
                if not str(ctx.get("heard", "")).strip() and not ctx.get("audio_b64"): raise ValueError("nothing heard")
                return self.send_json(understand(ctx))
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gemini {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e) or type(e).__name__}, 500)
        if self.path == "/api/character":
            if not GEMINI_KEY:
                return self.send_json({"error": "no GEMINI_API_KEY configured"}, 503)
            try:
                ctx = json.loads(self._read_body())
                if not isinstance(ctx, dict) or not str(ctx.get("learnerSaid", "")).strip():
                    raise ValueError("bad request")
                return self.send_json(gemini_converse(ctx))
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gemini {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e) or type(e).__name__}, 500)
        if self.path == "/api/agent":
            if not GEMINI_KEY:
                return self.send_json({"error": "no GEMINI_API_KEY configured"}, 503)
            try:
                data = json.loads(self._read_body())
                task = str(data.get("task", ""))[:20]
                ctx = data.get("context") or {}
                if task not in ("request", "turn") or not isinstance(ctx, dict):
                    raise ValueError("bad task")
                return self.send_json(gemini_agent(task, ctx))
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gemini {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e) or type(e).__name__}, 500)
        if self.path == "/api/tts":
            if not GRADIUM_KEY:
                return self.send_json({"error": "no GRADIUM_API_KEY configured"}, 503)
            try:
                data = json.loads(self._read_body())
                audio = gradium_tts(str(data.get("text", ""))[:400], str(data.get("who", "krueger")), str(data.get("mood", "")))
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
            # admission control before any body byte is read: a bounded number of STT requests may be in flight
            # (receiving the upload or waiting on Gradium); further requests are rejected instead of holding a thread
            if not _stt_slots.acquire(blocking=False):
                self.close_connection = True
                payload = json.dumps({"error": "server busy, retry shortly", "code": "busy"}).encode()
                self.send_response(503)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Retry-After", "5")
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(payload)
                return
            try:
                n = self._body_len
                if n > 8_000_000:
                    raise ValueError("recording too long")
                return self.send_json({"text": gradium_stt(self._read_body())})
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gradium {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e)}, 500)
            finally:
                _stt_slots.release()
        if self.path != "/api/draw":
            return self.send_error(404)
        try:
            data = json.loads(self._read_body())
            prompt = str(data.get("prompt", "")).strip()[:600]
            if not prompt:
                raise ValueError("empty prompt")
            try:
                out, code = {"svg": draw(prompt)}, 200
            except NotDrawable:
                out, code = {"error": "nothing drawable in that request", "code": "unsupported_request"}, 422
            except DrawBusy:
                out, code = {"error": "server busy, retry shortly", "code": "busy"}, 503
        except urllib.error.HTTPError as e:
            out, code = {"error": f"upstream {e.code}: {e.read()[:300].decode(errors='replace')}"}, 502
        except Exception as e:
            out, code = {"error": str(e) or type(e).__name__}, 500
        payload = json.dumps(out).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        if code == 503:
            self.send_header("Retry-After", "5")
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, fmt, *args):
        if "/api/draw" in str(args[0] if args else ""):
            super().log_message(fmt, *args)

class BoundedThreadingHTTPServer(ThreadingHTTPServer):
    """ThreadingHTTPServer with a hard cap on concurrently active handler threads.
    Connections over the cap receive an immediate 503 and are closed without spawning a thread."""
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, *args, max_threads=64, **kwargs):
        self._thread_slots = threading.BoundedSemaphore(max_threads)
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        if not self._thread_slots.acquire(blocking=False):
            try:
                request.settimeout(1)
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nRetry-After: 5\r\n"
                                b"Content-Length: 0\r\nConnection: close\r\n\r\n")
            except OSError:
                pass
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._thread_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._thread_slots.release()

if __name__ == "__main__":
    if not KEY:
        raise SystemExit("Missing F13_API_KEY or ESPRESSO_API_KEY")
    port = int(os.environ.get("PORT", 8642))
    print(f"Scene Table running at http://localhost:{port}")
    print(f"Open this URL once to sign in (keep it private): http://localhost:{port}/?access_token={ACCESS_TOKEN}")
    # every request on its own thread (slow upstream calls never block others), but the thread count is capped
    srv = BoundedThreadingHTTPServer(("127.0.0.1", port), Handler, max_threads=_env_int("F13_MAX_CONNECTIONS", 64))
    srv.serve_forever()
