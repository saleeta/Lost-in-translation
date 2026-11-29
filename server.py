"""Local game server and authenticated provider proxy.
Run python server.py and open the local connection link printed in the terminal.
"""
import re
import json, os, threading, time, urllib.request, urllib.error, urllib.parse
import xml.etree.ElementTree as ET
from local_http import BodyError, LocalHandler, LocalServer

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
    try:
        root = ET.fromstring(svg)
    except (ET.ParseError, ValueError):
        return False
    ns = "{http://www.w3.org/2000/svg}"
    shapes = {ns + tag for tag in ("path", "rect", "circle", "ellipse", "line", "polygon", "polyline", "text", "use")}
    return root.tag == ns + "svg" and any(node.tag in shapes for node in root.iter())

def call_api(prompt):
    body = json.dumps({"model": MODEL, "messages": [{"role": "user", "content": prompt}],
                       "labels": False, "photo": False}).encode()
    req = urllib.request.Request(f"{BASE}/chat/completions", body,
                                 {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    _space_requests()
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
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

# Live drawings are also saved to disk, so every new object is only ever drawn once (survives restarts).
DRAW_CACHE_DIR = os.path.join(ROOT, "assets", "live-cache")
def _disk_path(prompt):
    import hashlib
    return os.path.join(DRAW_CACHE_DIR, hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:24] + ".svg")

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
    with cache_lock:
        cache[prompt] = svg
    if "<svg" in svg and "<script" not in svg.lower():
        try:
            os.makedirs(DRAW_CACHE_DIR, exist_ok=True)
            with open(dp, "w", encoding="utf-8") as f:
                f.write(svg)
        except OSError:
            pass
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
tts_cache, tts_lock = {}, threading.Lock()
# Gradium has no emotion parameter; mood is built from delivery controls:
# higher temperature = more dramatic, less flat delivery; negative padding_bonus = sharper, punchier pacing.
MOODS = {
    "boss": {"temp": 1.2, "padding_bonus": -0.8},
    "happy": {"temp": 1.05, "padding_bonus": 0.2},
    "sad": {"temp": 0.8, "padding_bonus": 0.6},
    # her annoyance without a prompt-able voice: faster, more clipped delivery with every mistake
    "annoyed1": {"temp": 1.05, "padding_bonus": -0.25},
    "annoyed2": {"temp": 1.1, "padding_bonus": -0.5},
    "annoyed3": {"temp": 1.15, "padding_bonus": -0.75},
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
agent_cache, agent_lock = {}, threading.Lock()

def _gemini_agent(task, ctx):
    system = (
        "You are the scene agent of a German language-learning game. You judge one learner utterance in a scene "
        "and write the character's reaction. Judge by common sense about the real place, not by a fixed list: "
        "if a real customer could reasonably say this here (e.g. ordering a latte or a croissant in a bakery), it is valid. "
        "Asking for something the place would not have (eggs at a bakery, a pizza, a cat), off-topic talk, rudeness or English is a deviation. "
        "A grammar mistake in otherwise sensible German is 'wrong'. "
        "If the character is sarcastic or grumpy, the reply is sarcastic but not cruel. "
        "The reply must stay in character. " + "LANGUAGE RULE (most important): talk like you are talking to a 5-year-old child. Very simple German only: at most 6 words per sentence, at most 2 sentences. Only the most common everyday words (ja, nein, gut, Brot, haben, wollen, das, hier…). Present tense only. No subordinate clauses, no idioms, no slang, no rare words, no long compound words. Say things directly. PERSONALITY stays: you are busy and impatient, you hate wasted time, and you are dry, sarcastic and funny. If the request is absurd, make a short sarcastic joke in those simple words, e.g. 'Ein Bär? Hier? Ich bin kein Zoo.' or 'Ein Auto? Es passt nicht in die Tüte.' If they waste time: 'Schnell, bitte. Ich habe Kunden.' Funny but never mean."
    )
    user = json.dumps({"task": task, **ctx}, ensure_ascii=False)
    key = (task, user)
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
# v3 uses discrete stability values and interprets inline delivery tags.
ANGER = [
    {"tags": "[angry]",          "stability": 0.5, "style": 0.45, "speed": 1.00},
    {"tags": "[angry] [shouts]", "stability": 0.5, "style": 0.60, "speed": 1.02},
    {"tags": "[furious] [shouts]", "stability": 0.0, "style": 0.75, "speed": 1.04},
    {"tags": "[furious] [shouts]", "stability": 0.0, "style": 0.90, "speed": 1.06},
    {"tags": "[furious] [shouts]", "stability": 0.0, "style": 1.00, "speed": 1.07},
]
eleven_cache, eleven_lock, eleven_voice_cache = {}, threading.Lock(), {}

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
    if level >= 2 and not t.endswith(("!", "?")):
        t = t.rstrip(".") + "!"
    return t

def _eleven_boss(text, level):
    level = max(0, min(int(level), len(ANGER) - 1))
    a = ANGER[level]
    voice = eleven_voice_id()
    model = ELEVEN_MODEL
    expressive = model.startswith(("eleven_v3", "eleven_v4"))
    settings = {"stability": a["stability"], "similarity_boost": 0.75, "style": a["style"], "use_speaker_boost": True, "speed": a["speed"]}
    spoken = intensify(text, level)
    body = {"text": f'{a["tags"]} {spoken}' if expressive else spoken, "model_id": model,
            "language_code": "de", "voice_settings": {"stability": a["stability"]} if expressive else settings}
    path = f"/v1/text-to-speech/{urllib.parse.quote(voice)}?output_format=mp3_44100_128"
    try:
        with eleven_req("POST", path, body, accept="audio/mpeg") as r: return r.read()
    except urllib.error.HTTPError as e:
        if e.code not in (400, 422): raise
        if model == "eleven_multilingual_v2": raise
        v2 = dict(body, text=spoken, model_id="eleven_multilingual_v2", voice_settings=settings)
        with eleven_req("POST", path, v2, accept="audio/mpeg") as r: return r.read()

# ---------- Lesson voices on ElevenLabs Flash: ~0.2 s per line, a real conversation pace ----------
# LESSON_VOICE_PROVIDER = elevenlabs (default when a key is set) | other (Gemini/Gradium as before)
LESSON_VOICE_PROVIDER = env_any("LESSON_VOICE_PROVIDER", default="elevenlabs" if ELEVEN_KEY else "").lower()
LESSON_MODEL = env_any("ELEVENLABS_LESSON_MODEL", default="eleven_flash_v2_5")
LESSON_VOICES = {   # who → ElevenLabs voice id
    "krueger": env_any("ELEVENLABS_KRUEGER_VOICE", default="JCI9VPoN9V5VXKYAHRff"),   # "old woma": an elderly woman
    "jonas":   env_any("ELEVENLABS_JONAS_VOICE",   default="bIHbv24MWmeRgasZH58o"),   # "Will": relaxed young man
}
# her annoyance 0-3: steadier/calmer → sharper, more emphatic and quicker
LESSON_ANNOY = [
    {"stability": 0.55, "style": 0.25, "speed": 1.0},
    {"stability": 0.42, "style": 0.45, "speed": 1.05},
    {"stability": 0.32, "style": 0.65, "speed": 1.1},
    {"stability": 0.25, "style": 0.85, "speed": 1.15},
]
lesson_cache, lesson_lock = {}, threading.Lock()
def eleven_lesson(text, who, annoy=0):
    """One lesson line from ElevenLabs Flash. Jonas: relaxed and friendly. Krüger: annoyance via voice settings."""
    annoy = max(0, min(int(annoy or 0), 3)) if who == "krueger" else 0
    key = (who, text, annoy)
    with lesson_lock:
        if key in lesson_cache: return lesson_cache[key]
    a = LESSON_ANNOY[annoy] if who == "krueger" else {"stability": 0.4, "style": 0.35, "speed": 1.0}
    lang = "de" if who == "krueger" else ("de" if re.search(r"[äöüß]|\b(ich|und|bitte|danke|nicht|der|die|das)\b", text, re.I) and not re.search(r"\b(the|you|and|is|my|I)\b", text) else "en")
    body = {"text": intensify(text, annoy) if who == "krueger" else text, "model_id": LESSON_MODEL, "language_code": lang,
            "voice_settings": {"stability": a["stability"], "similarity_boost": 0.8, "style": a["style"], "use_speaker_boost": True, "speed": a["speed"]}}
    path = f"/v1/text-to-speech/{urllib.parse.quote(LESSON_VOICES[who])}?output_format=mp3_44100_128"
    def fetch():
        with eleven_req("POST", path, body, accept="audio/mpeg") as r: return r.read()
    audio = single_flight(("lesson",) + key, fetch)
    with lesson_lock: lesson_cache[key] = audio
    return audio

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
        "emotion":   {"type": "STRING", "enum": ["neutral", "happy", "amused", "confused", "annoyed", "grumpy", "angry", "surprised", "sorry", "thinking"]},
        "intensity": {"type": "NUMBER", "description": "0.0 calm … 1.0 extreme"},
        "judgement": {"type": "OBJECT", "properties": {
            "answersTask":   {"type": "BOOLEAN", "description": "the learner did what the current task asks"},
            "sensible":      {"type": "BOOLEAN", "description": "a real person could reasonably say this here (even if not the task)"},
            "grammarIssue":  {"type": "STRING", "description": "short English note on the main grammar mistake, or empty"},
            "category":      {"type": "STRING", "enum": ["correct", "on_topic", "grammar", "small_talk", "silly", "rude", "off_topic", "english", "unclear"]},
            "negative":      {"type": "BOOLEAN", "description": "true if your reply is negative, sarcastic, impatient, annoyed or a refusal (the learner loses health for it); false only if it is plainly friendly or neutral"},
        }, "required": ["answersTask", "sensible", "grammarIssue", "category", "negative"]},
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
    "SARCASM EVERYWHERE (Frau Krüger): outside the boss fight she is just as sarcastic, only milder: every reply has a dry, teasing, "
    "witty twist. A right answer gets a backhanded compliment ('Oh! Richtig. Überraschung!', 'Wow. Sogar richtig!'), a wrong one a "
    "funny jab, an ordinary request a teasing remark. Never answer with a plain 'Gut.' or 'Ja.' alone. "
    "IMPATIENCE (Frau Krüger): she is busy, there is a queue behind the customer, and she wants this sale done fast. "
    "She pushes to finish: after anything that is not the order, steer straight back to it ('Und? Was noch?', 'Schnell, bitte.'). "
    "Small talk (how are you, the weather, her family, her day, her hobbies, chit-chat questions) annoys her: cut it short with a dry, "
    "sarcastic line and ask for the order; category small_talk, emotion annoyed or grumpy, negative true. "
    "The more mistakes the learner already made (see 'event' and patience), the shorter and crosser she gets. "
    "Set judgement.negative honestly: true whenever your reply is sarcastic, impatient, annoyed or a refusal. "
    "SARCASM STYLE: every sarcastic remark is quirky, playful and safe to say to a 5-year-old: silly bakery pictures instead of put-downs (the bread is crying, the pretzel is grumpy, the oven says no, the rolls are hungry, the toast can do it better, the coffee is already cold). Never insult the learner, nothing scary or adult. Never reuse a joke or image you already used in 'history': each remark must be new and different. "
    "Judge honestly in 'judgement'. Use only the allowed emotions. "
    + "LANGUAGE RULE (most important): talk like you are talking to a 5-year-old child. Very simple German only: at most 6 words per sentence, at most 2 sentences. Only the most common everyday words (ja, nein, gut, Brot, haben, wollen, das, hier…). Present tense only. No subordinate clauses, no idioms, no slang, no rare words, no long compound words. Say things directly. PERSONALITY stays: you are busy and impatient, you hate wasted time, and you are dry, sarcastic and funny. If the request is absurd, make a short sarcastic joke in those simple words, e.g. 'Ein Bär? Hier? Ich bin kein Zoo.' or 'Ein Auto? Es passt nicht in die Tüte.' If they waste time: 'Schnell, bitte. Ich habe Kunden.' Funny but never mean."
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

# ---------- live translation (toggle in the HUD): every line in English; the learner's wrong German literally ----------
TRANSLATE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "english":   {"type": "STRING", "description": "natural English translation of what was meant"},
        "wrong":     {"type": "BOOLEAN", "description": "learner lines only: true if the German has a grammar or word mistake"},
        "literal":   {"type": "STRING", "description": "if wrong: a word-for-word English rendering that is broken in the SAME way, so it sounds as wrong as the German does (wrong case/article → wrong English article or form, wrong word order → same odd order). Empty if not wrong."},
        "corrected": {"type": "STRING", "description": "if wrong: the correct German sentence. Empty if not wrong."},
    },
    "required": ["english", "wrong", "literal", "corrected"],
}
TRANSLATE_SYSTEM = (
    "You translate lines from a German language-learning game set in a Berlin bakery into English. "
    "For character lines: give a natural English translation; wrong is false. "
    "For the learner's lines (speaker 'learner'): if the German is correct, translate naturally and set wrong false. "
    "If it has mistakes, set wrong true, give the natural meaning in 'english', and in 'literal' translate word by word so the "
    "English carries the same mistake and sounds just as wrong to an English speaker. Examples: "
    "'Ich möchte ein Kaffee' (wrong article) → literal 'I would like a-the coffee' or 'I would like one coffee-thing'; "
    "'Ich habe kein Kaffee' → 'I have no-a coffee'; 'Ich gestern Brötchen kaufen' → 'I yesterday rolls to buy'; "
    "'Ich bin Brot' (meant 'Ich habe Brot') → 'I am bread'. Keep it short and funny, never mean. Give the correct German in 'corrected'."
)
translate_cache, translate_lock = {}, threading.Lock()
def translate_line(text, speaker):
    key = (text, speaker)
    with translate_lock:
        if key in translate_cache: return translate_cache[key]
    out = single_flight(("translate",) + key, lambda: gemini_generate(
        TRANSLATE_SYSTEM, json.dumps({"speaker": speaker, "text": text}, ensure_ascii=False), TRANSLATE_SCHEMA, 0.3))
    with translate_lock: translate_cache[key] = out
    return out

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
boss_cache, boss_lock = {}, threading.Lock()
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
#   gradium    → Gradium "Angry Matriarch" voice, anger via pacing
#   elevenlabs → ElevenLabs voice (agent's voice or ELEVENLABS_VOICE_ID), anger via voice settings + audio tags
BOSS_VOICE_PROVIDER = env_any("BOSS_VOICE_PROVIDER", default="gemini").lower()
GEMINI_TTS_MODEL = env_any("GEMINI_TTS_MODEL", default="gemini-3.8-flash-tts")
GEMINI_TTS_VOICE = env_any("GEMINI_TTS_VOICE", default="Gacrux")      # a mature female prebuilt voice
GEMINI_ANGER = [
    "Angry female action-game boss, low and coiled, with punchy stressed syllables and clear German.",
    "A sharp, explosive bark with a rising pitch and fiercely playful energy. Clear German.",
    "Furious, full-chested battle shout with a bright, gritty edge and crisp German consonants.",
    "A huge, rising battle yell from the chest, then fiercely punched-out German words. Go all out.",
    "A full-throttle power-up yell, surging from low grit into a fearless, ringing belt. Keep the German words clear.",
]

def _pcm_to_wav(pcm, rate=24000):
    import struct
    return b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, rate, rate * 2, 2, 16) + b"data" + struct.pack("<I", len(pcm)) + pcm

def _gemini_tts(text, style, timeout=20, voice=None):
    """Gemini TTS with a plain-language delivery prompt ("director's notes")."""
    import base64
    headers = {"x-goog-api-key": GEMINI_KEY, "Content-Type": "application/json"}
    if GEMINI_TTS_MODEL.startswith("gemini-3.8"):
        body = {
            "model": GEMINI_TTS_MODEL,
            "input": [{"type": "user_input", "content": [{
                "type": "text", "text": text,
                "annotations": [{"type": "speech_metadata", "style": style}],
            }]}],
            "response_format": {"type": "audio"},
            "generation_config": {"speech_config": [{"voice": voice or GEMINI_TTS_VOICE}]},
        }
        req = urllib.request.Request(f"{GEMINI_BASE}/interactions", json.dumps(body).encode(), headers)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.load(r)
        audio_parts = [part for step in data.get("steps", []) if step.get("type") == "model_output"
                       for part in step.get("content", []) if part.get("type") == "audio"]
        if not audio_parts: raise RuntimeError("Gemini returned no boss audio")
        part = audio_parts[-1]
    else:
        prompt = f"### DIRECTOR'S NOTES\n{style}\n\n### TRANSCRIPT\n{text}"
        body = {"contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"responseModalities": ["AUDIO"],
                                     "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice or GEMINI_TTS_VOICE}}}}}
        req = urllib.request.Request(f"{GEMINI_BASE}/models/{urllib.parse.quote(GEMINI_TTS_MODEL)}:generateContent",
                                     json.dumps(body).encode(), headers)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            part = json.load(r)["candidates"][0]["content"]["parts"][0]["inlineData"]
    audio = base64.b64decode(part["data"])
    mime = part.get("mime_type", part.get("mimeType", ""))
    if audio.startswith(b"RIFF") or "wav" in mime: return audio
    rate = 24000
    if "rate=" in mime:
        try: rate = int(mime.split("rate=")[1].split(";")[0])
        except ValueError: pass
    return _pcm_to_wav(audio, rate)                       # raw PCM (audio/L16) → playable WAV

def _gemini_boss(text, anger):
    return _gemini_tts(text, GEMINI_ANGER[max(0, min(int(anger), 4))])

# ---------- Frau Krüger's lesson voice: prompted annoyance ----------
# Every mistake since the last boss raises her annoyance (0 → 3; the 3rd mistake starts the boss fight).
# Gemini TTS takes the delivery as plain language, so the same older woman's voice sounds more fed up each time.
# KRUEGER_VOICE = gemini (default when a Gemini key exists) | gradium (her original voice, annoyance via pacing only)
# gradium (default): ~1.6 s per line, real conversation pace, annoyance via faster/clipped delivery
# gemini: prompted annoyed voice, but ~3.5 s per line (too slow for back-and-forth)
KRUEGER_VOICE = env_any("KRUEGER_VOICE", default="gradium").lower()
GEMINI_ANNOYED = [
    "A busy, no-nonsense older German baker woman in her sixties. Dry, matter-of-fact and a little impatient, but polite. Clear, simple German at a natural pace.",
    "The same older baker woman, now slightly annoyed: a small sigh before she speaks, a tired, dry, unimpressed tone. Clear German.",
    "The same older baker woman, clearly irritated: clipped, sharp words, a sarcastic edge and an exasperated huff. Clear German.",
    "The same older baker woman, completely fed up and about to lose her temper: tense and loud, through gritted teeth, on the edge of shouting. Clear German.",
]
annoy_cache, annoy_lock = {}, threading.Lock()
def krueger_voice(text, annoy):
    """Her lesson line at annoyance 0-3: Gemini with the prompt, falling back to Gradium with sharper pacing."""
    annoy = max(0, min(int(annoy), 3))
    if KRUEGER_VOICE == "gemini" and GEMINI_KEY:
        key = (text, annoy)
        with annoy_lock:
            if key in annoy_cache: return annoy_cache[key], "gemini"
        try:
            audio = single_flight(("annoy",) + key, lambda: _gemini_tts(text, GEMINI_ANNOYED[annoy], timeout=8))
            with annoy_lock: annoy_cache[key] = audio
            return audio, "gemini"
        except Exception as e:
            print("[voice] Gemini lesson voice failed, using Gradium:", e)
    return gradium_tts(text, "krueger", f"annoyed{annoy}" if annoy else ""), "gradium"

# ---------- Jonas: a natural, human voice for his (mostly English) lines ----------
# Gradium's German voice reading English sounded robotic; Gemini TTS speaks both languages naturally and takes direction.
JONAS_VOICE = env_any("JONAS_VOICE", default="Puck")   # an upbeat young male prebuilt voice
JONAS_STYLE = ("A cheerful, laid-back flatmate in his twenties in Berlin, always a bit hungry, joking with a friend. "
               "Warm, relaxed, natural and casual, with real human rhythm and small smiles in the voice. "
               "Speak in the language of the text: natural native English for English lines, clear German for German words.")
jonas_cache, jonas_lock = {}, threading.Lock()
def jonas_voice(text):
    if GEMINI_KEY:
        with jonas_lock:
            if text in jonas_cache: return jonas_cache[text]
        try:
            audio = single_flight(("jonas", text), lambda: _gemini_tts(text, JONAS_STYLE, timeout=8, voice=JONAS_VOICE))
            with jonas_lock: jonas_cache[text] = audio
            return audio
        except Exception as e:
            print("[voice] Gemini Jonas voice failed, using Gradium:", e)
    return gradium_tts(text, "jonas", "")

gem_boss_cache, gem_boss_lock = {}, threading.Lock()
def gemini_boss(text, anger):
    key = (text, int(anger))
    with gem_boss_lock:
        if key in gem_boss_cache: return gem_boss_cache[key]
    audio = single_flight(("gemboss",) + key, lambda: _gemini_boss(text, anger))
    with gem_boss_lock: gem_boss_cache[key] = audio
    return audio

def has_boss_voice():
    return bool(GEMINI_KEY or (ELEVEN_KEY and (ELEVEN_VOICE or ELEVEN_AGENT)) or
                (GRADIUM_KEY and VOICES.get("krueger_boss")))


def boss_voice(text, anger):
    """Speak a boss line with the configured provider; fall back to the others if it fails."""
    order = {"gemini": ["gemini", "gradium", "elevenlabs"], "gradium": ["gradium", "gemini", "elevenlabs"],
             "elevenlabs": ["elevenlabs", "gemini", "gradium"]}.get(BOSS_VOICE_PROVIDER, ["gemini", "gradium", "elevenlabs"])
    last = None
    for prov in order:
        try:
            if prov == "gemini" and GEMINI_KEY:                         return gemini_boss(text, anger), "audio/wav", "gemini"
            if prov == "gradium" and GRADIUM_KEY and VOICES.get("krueger_boss"): return gradium_boss(text, anger), "audio/wav", "gradium"
            if prov == "elevenlabs" and ELEVEN_KEY and (ELEVEN_VOICE or ELEVEN_AGENT):
                return eleven_boss(text, anger), "audio/mpeg", "elevenlabs"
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
    body = json.dumps({"uses": 1, "expireTime": fmt(now + timedelta(minutes=30)),
                       "newSessionExpireTime": fmt(now + timedelta(minutes=2))}).encode()
    req = urllib.request.Request(f"{GEMINI_BASE}/auth_tokens", body, {"x-goog-api-key": GEMINI_KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        tok = json.load(r)
    return {"token": tok["name"], "model": LIVE_MODEL, "voice": LIVE_VOICE}


# ---------- Understanding agent: what exactly did the learner say? (language, corrected wording, translation, objects) ----------
UNDERSTAND_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "language":  {"type": "STRING", "enum": ["de", "en", "mixed", "other", "unclear"]},
        "heard":     {"type": "STRING", "description": "VERBATIM: exactly what the learner said, in the language they used, spelled the way it SOUNDED (a mispronounced 'Brötchen' that sounded like 'Brutschen' is written 'Brutschen'; English stays English). Never correct anything here."},
        "meant":     {"type": "STRING", "description": "the words the learner was trying to say, in their own language (e.g. 'Brötchen' for a mispronounced 'Brutschen'). Do NOT fix grammar mistakes."},
        "german":    {"type": "STRING", "description": "the meaning in German"},
        "english":   {"type": "STRING", "description": "the meaning in English"},
        "corrected": {"type": "BOOLEAN", "description": "true if 'meant' differs from 'heard'"},
        "pronunciation": {"type": "ARRAY", "description": "German words the learner clearly mispronounced (only real, noticeable mistakes; ignore accent)", "items": {"type": "OBJECT", "properties": {
            "said": {"type": "STRING", "description": "how it sounded, spelled as heard"},
            "word": {"type": "STRING", "description": "the German word they meant"},
            "tip":  {"type": "STRING", "description": "one short English tip, e.g. 'ö is like the vowel in \"bird\" with rounded lips'"}}, "required": ["said", "word", "tip"]}},
        "objects":   {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "german":  {"type": "STRING"}, "english": {"type": "STRING", "description": "short description to draw it"},
            "emoji":   {"type": "STRING", "description": "one emoji that best shows the object, shown instantly while the drawing loads"},
            "plausible": {"type": "BOOLEAN", "description": "would this place realistically have it"},
            "sizeCm":  {"type": "NUMBER"}}, "required": ["german", "english", "plausible", "sizeCm"]}},
    },
    "required": ["language", "heard", "meant", "german", "english", "corrected", "pronunciation", "objects"],
}
UNDERSTAND_SYSTEM = (
    "You interpret one utterance from a learner of German in a role-play scene. The learner may speak German, English or a mix, "
    "and their pronunciation may be wrong. Decide the language ACTUALLY spoken from the sounds and words (English stays English, "
    "even if a speech recogniser guessed German words). 'heard' is a faithful, verbatim transcript of what was said, spelled the "
    "way it sounded: never fix pronunciation, word choice or grammar there. 'meant' is what they were trying to say (fix only "
    "pronunciation/mishearing, never grammar). List clearly mispronounced German words in 'pronunciation' (not accents, only "
    "mistakes a German would notice). Translate the meaning to German and English. List every physical object the learner asks "
    "for or mentions, and whether the place would realistically have it."
)
def _understand(ctx):
    audio = ctx.pop("audio_b64", None)
    if not audio:
        return gemini_generate(UNDERSTAND_SYSTEM, json.dumps(ctx, ensure_ascii=False), UNDERSTAND_SCHEMA, 0.2)
    # listen to the actual recording: Gemini hears the sounds ("Bär" vs "Bar"), not just a lossy transcript
    # the browser/Gradium transcript ALWAYS assumes German and auto-corrects pronunciation: never let the model copy it
    ctx["recogniserGuess_untrusted"] = ctx.pop("heard", "")
    instruction = (UNDERSTAND_SYSTEM + " You are given the learner's RECORDING. Transcribe 'heard' yourself, from the AUDIO ONLY, "
                   "in the language they actually used and spelled the way it sounded. 'recogniserGuess_untrusted' is a speech "
                   "recogniser's guess: it always assumes German and silently fixes pronunciation, so it is often wrong (English "
                   "turned into German words, 'Brutschen' turned into 'Brötchen'). Do NOT copy it; use it only as a weak hint. "
                   "Decide 'language' from the audio. Then fill the other fields.")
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

POST_LIMITS = {
    "/api/boss-tts": 4000, "/api/live/token": 0, "/api/understand": 6_000_000,
    "/api/character": 30000, "/api/agent": 20000, "/api/translate": 4000,
    "/api/tts": 4000, "/api/stt": 8_000_000, "/api/draw": 4000,
}
CONNECT_PAGE = b"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect to Sprachwelt</title>
<h1>Connect to Sprachwelt</h1><p id="status">Open the connection link printed by the local server.</p>
<script src="/js/local-connect.js" defer></script></html>"""


class Handler(LocalHandler):
    # the vendored Rive runtime streams its WebAssembly only with the right type
    extensions_map = {**LocalHandler.extensions_map, ".wasm": "application/wasm", ".riv": "application/octet-stream"}
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        if self.path.startswith("/api/") or self.path == "/connect":
            self.send_header("Cache-Control", "no-store")
        elif self.command == "GET" and self.path.split("?")[0].endswith((".html", ".js", ".css", ".riv", "/")):
            self.send_header("Cache-Control", "no-cache")
        static_file = getattr(self, "static_file", None)
        if static_file and static_file.suffix.lower() == ".svg":
            self.send_header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_json(self, obj, code=200, headers=()):
        payload = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        self.read_timer.cancel()
        if self.path == "/connect":
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(CONNECT_PAGE)))
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            self.wfile.write(CONNECT_PAGE)
            return
        if self.path == "/api/voice/status":
            connected = self.authorized()
            return self.send_json({"gradium": connected and bool(GRADIUM_KEY), "agent": connected and bool(GEMINI_KEY),
                                   "bossVoice": connected and has_boss_voice(), "bossProvider": BOSS_VOICE_PROVIDER,
                                   "connected": connected})
        if self.path == "/api/voice/test":
            if not self.authorized():
                return self.session_required()
            with self.server.provider_slot() as denied:
                return self.overloaded(denied) if denied else self._voice_test()
        return super().do_GET()

    def _voice_test(self):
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

    def overloaded(self, status):
        return self.send_json({"error": "Local provider capacity reached. Try again shortly."}, status, (("Retry-After", "3"),))

    def session_required(self):
        return self.send_json({"error": "Open the connection link printed by the local server."}, 401)

    def do_POST(self):
        try:
            if self.path == "/connect":
                if not self.same_origin():
                    return self.send_error(403)
                data = self.json_object(self.read_body(128, "application/json"))
                if not self.matches_secret(data.get("token"), self.server.connection_code):
                    return self.session_required()
                cookie = f"{self.server.cookie_name}={self.server.api_token}; Path=/api; HttpOnly; SameSite=Strict"
                return self.send_json({"connected": True}, headers=(("Set-Cookie", cookie),))

            limit = POST_LIMITS.get(self.path)
            if limit is None:
                return self.send_error(404)
            if not self.authorized():
                return self.session_required()
            is_audio = self.path == "/api/stt"
            body = self.read_body(limit, "audio/wav" if is_audio else "application/json" if limit else None)
            data = body if is_audio else self.json_object(body) if limit else {}
        except BodyError as error:
            return self.send_json({"error": str(error)}, error.status)

        with self.server.provider_slot(draw=self.path == "/api/draw", live=self.path == "/api/live/token") as denied:
            return self.overloaded(denied) if denied else self._provider_post(data)

    def _provider_post(self, data):
        if self.path == "/api/boss-tts":
            if not has_boss_voice():
                return self.send_json({"error": "no boss voice provider configured"}, 503)
            try:
                text = str(data.get("text", "")).strip()[:400]
                if not text: raise ValueError("empty text")
                anger = max(0, min(int(data.get("anger", 0)), 4))
            except (ValueError, TypeError) as e:
                return self.send_json({"error": str(e)}, 400)
            try:
                audio, ctype, provider = boss_voice(text, anger)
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
                ctx = data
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
                ctx = data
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
                task = str(data.get("task", ""))[:20]
                ctx = data.get("context") or {}
                if task not in ("request", "turn") or not isinstance(ctx, dict):
                    raise ValueError("bad task")
                return self.send_json(gemini_agent(task, ctx))
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gemini {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e) or type(e).__name__}, 500)
        if self.path == "/api/translate":
            if not GEMINI_KEY:
                return self.send_json({"error": "no GEMINI_API_KEY configured"}, 503)
            try:
                text = str(data.get("text", "")).strip()[:300]
                if not text: raise ValueError("empty text")
                speaker = "learner" if data.get("speaker") == "learner" else "character"
                return self.send_json(translate_line(text, speaker))
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gemini {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e) or type(e).__name__}, 500)
        if self.path == "/api/tts":
            if not GRADIUM_KEY:
                return self.send_json({"error": "no GRADIUM_API_KEY configured"}, 503)
            try:
                text, who, mood = str(data.get("text", ""))[:400], str(data.get("who", "krueger")), str(data.get("mood", ""))
                ctype = "audio/wav"
                # Frau Krüger in the lesson: her voice gets more annoyed with every mistake (prompted delivery)
                lesson_line = who == "krueger" and mood != "boss"   # Jonas keeps his natural Gemini voice (his lines are fixed and prepared in advance)
                if LESSON_VOICE_PROVIDER == "elevenlabs" and lesson_line:
                    try:
                        audio = eleven_lesson(text, who, data.get("annoy") or 0)   # fast: ~0.2 s
                        ctype = "audio/mpeg"
                    except Exception as e:
                        print("[voice] ElevenLabs lesson voice failed, using the fallback:", e)
                        audio = None
                else:
                    audio = None
                if audio is not None:
                    pass
                elif who == "krueger" and mood != "boss" and "annoy" in data:
                    audio = krueger_voice(text, data.get("annoy") or 0)[0]
                elif who == "jonas":
                    audio = jonas_voice(text)         # natural human voice for Jonas
                else:
                    audio = gradium_tts(text, who, mood)
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gradium {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e)}, 500)
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(audio)))
            self.end_headers()
            self.wfile.write(audio)
            return
        if self.path == "/api/stt":
            if not GRADIUM_KEY:
                return self.send_json({"error": "no GRADIUM_API_KEY configured"}, 503)
            try:
                return self.send_json({"text": gradium_stt(data)})
            except urllib.error.HTTPError as e:
                return self.send_json({"error": f"gradium {e.code}: {e.read()[:200].decode(errors='replace')}"}, 502)
            except Exception as e:
                return self.send_json({"error": str(e)}, 500)
        if self.path != "/api/draw":
            return self.send_error(404)
        try:
            prompt = str(data.get("prompt", "")).strip()[:600]
            if not prompt:
                raise ValueError("empty prompt")
            try:
                out, code = {"svg": draw(prompt)}, 200
            except NotDrawable:
                out, code = {"error": "nothing drawable in that request", "code": "unsupported_request"}, 422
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
        raise SystemExit("Missing F13_API_KEY or ESPRESSO_API_KEY")
    port = int(os.environ.get("PORT", 8642))
    srv = LocalServer(("127.0.0.1", port), Handler, root=ROOT, draw_workers=max(1, min(MAX_UPSTREAM, 4)))
    port = srv.server_address[1]
    print(f"Open this local link to enable drawing and voice: http://localhost:{port}/connect#{srv.connection_code}", flush=True)
    srv.serve_forever()
