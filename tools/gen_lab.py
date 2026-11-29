"""Generate the Reactions Lab art: one character in many expressions, plus follow-up consistency tests.
Usage: python tools/gen_lab.py   (skips files that exist; writes assets/lab/*.svg and assets/lab/manifest.json)
"""
import json, os, sys, time, re, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ROOT, f13_urlopen, load_env, safe_base_url, asset_exists, asset_makedirs, asset_read, asset_write, validate_svg
env = load_env()
KEY, BASE, MODEL = env["F13_API_KEY"], safe_base_url(env["F13_BASE_URL"]), env.get("F13_MODEL", "espresso")
asset_makedirs("assets/lab")

BASE_CHAR = "a friendly middle-aged German baker woman with an apron and a headscarf, upper body, facing forward, flat vector illustration"
EXPRESSIONS = [
    ("neutral", "Neutral", "smiling gently"),
    ("laughing", "Laughing", "laughing joyfully, eyes squeezed shut"),
    ("confused", "Confused", "confused, frowning, one eyebrow raised"),
    ("surprised", "Surprised", "surprised, mouth wide open, eyebrows raised"),
    ("sad", "Sad", "sad and disappointed, looking down"),
    ("angry", "Annoyed", "annoyed, arms crossed"),
    ("thinking", "Thinking", "thinking, hand on chin"),
    ("thumbsup", "Thumbs up", "giving a thumbs up, big smile"),
    ("waving", "Waving", "waving hello with one hand"),
    ("facepalm", "Facepalm", "facepalm, hand covering her face"),
]
FOLLOWUPS = [("fu_confused", "Confused"), ("fu_laughing", "Laughing"), ("fu_surprised", "Surprised")]

def call(messages):
    body = json.dumps({"model": MODEL, "messages": messages}).encode()
    req = urllib.request.Request(f"{BASE}/chat/completions", body, {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    with f13_urlopen(req, timeout=240) as r:
        return json.load(r)["choices"][0]["message"]["content"]

def gen(name, messages):
    rel = f"assets/lab/{name}.svg"
    if asset_exists(rel):
        print("skip", name)
        return asset_read(rel)
    for attempt in range(5):
        try:
            t = time.time(); svg = call(messages)
            validate_svg(svg)
            asset_write(rel, svg)
            labels = list(dict.fromkeys(re.findall(r"<!--(.*?)-->", svg)))
            print(f"ok   {name:14s} {time.time()-t:5.1f}s  {labels[:12]}"); return svg
        except Exception as e:
            print(f"retry {name}: {e}"); time.sleep(4 * (attempt + 1))

manifest = {"base": BASE_CHAR, "expressions": [], "followups": []}
for key, label, expr in EXPRESSIONS:
    prompt = f"{BASE_CHAR}, {expr}"
    gen(key, [{"role": "user", "content": prompt}])
    manifest["expressions"].append({"file": f"{key}.svg", "label": label, "prompt": prompt})

neutral = asset_read("assets/lab/neutral.svg")
for key, label in FOLLOWUPS:
    ask = f"The same woman, same clothes and colors, but now {dict((k, e) for k, _, e in EXPRESSIONS)[key[3:]]}."
    gen(key, [{"role": "user", "content": f"{BASE_CHAR}, smiling gently"}, {"role": "assistant", "content": neutral}, {"role": "user", "content": ask}])
    manifest["followups"].append({"file": f"{key}.svg", "label": label, "prompt": ask})

asset_write("assets/lab/manifest.json", json.dumps(manifest, indent=1))
print("manifest written")
