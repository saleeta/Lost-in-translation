"""Generate the fixed expression sets + bakery props for the Scene Director demo.
Usage: python tools/gen_director.py [group]   group = baker | jonas | props | all (default)
Writes assets/cast/<character>/<expression>.svg and assets/de-a2-l1/*.svg; skips files that exist.
"""
import json, os, sys, time, re, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
env = dict(l.strip().split("=", 1) for l in open(os.path.join(ROOT, ".env"), encoding="utf-8") if "=" in l)
KEY, BASE, MODEL = env["F13_API_KEY"], env["F13_BASE_URL"].rstrip("/"), env.get("F13_MODEL", "espresso")

# One fixed pose + exact colors per character keeps the six drawings looking like the same person.
CAST = {
    "baker": "a friendly middle-aged German baker woman, red headscarf, white blouse, blue apron, brown hair, "
             "upper body, facing forward, arms relaxed at her sides, flat vector illustration",
    "jonas": "a young man in his twenties, messy bright blond hair (blond, not dark), green hoodie, clean-shaven, "
             "upper body, facing forward, arms relaxed at his sides, flat vector illustration",
}
EXPRESSIONS = {
    "neutral":   "calm friendly neutral expression, mouth closed",
    "happy":     "big happy smile, eyes bright and cheerful",
    "confused":  "confused, frowning, one eyebrow raised, mouth slightly crooked",
    "surprised": "surprised, eyebrows raised high, mouth open in an O",
    "sorry":     "looking sad and sorry, apologizing, worried eyebrows, small frown",
    "thinking":  "pondering quietly, eyes glancing upward, mouth closed in a small line, arms down by her sides",
}
PROPS = {
    "bakery": "interior of a cozy German bakery with a long wooden counter in the foreground and shelves of bread behind, wide view, flat vector illustration",
    "broetchen": "a single crusty German bread roll, flat vector illustration",
    "brezel": "a single soft German pretzel, flat vector illustration",
    "laugenstange": "a long straight thin brown bread stick with coarse salt on top, like a small baguette, lying horizontally, flat vector illustration",
    "roggenbrot": "a round loaf of dark rye bread, flat vector illustration",
    "kuchen": "a slice of cake on a small plate, flat vector illustration",
    "tasche": "a canvas tote bag, flat vector illustration",
}

def call(prompt):
    body = json.dumps({"model": MODEL, "messages": [{"role": "user", "content": prompt}]}).encode()
    req = urllib.request.Request(f"{BASE}/chat/completions", body, {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=240) as r:
        return json.load(r)["choices"][0]["message"]["content"]

def gen(rel, prompt):
    path = os.path.join(ROOT, rel)
    if os.path.exists(path):
        print("skip", rel); return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for attempt in range(5):
        try:
            t = time.time(); svg = call(prompt)
            open(path, "w", encoding="utf-8").write(svg)
            labels = list(dict.fromkeys(re.findall(r"<!--(.*?)-->", svg)))
            print(f"ok   {rel:38s} {time.time()-t:5.1f}s  {labels[:10]}"); return
        except Exception as e:
            print(f"retry {rel}: {e}"); time.sleep(4 * (attempt + 1))

group = sys.argv[1] if len(sys.argv) > 1 else "all"
for who, desc in CAST.items():
    if group in (who, "all"):
        for ex, txt in EXPRESSIONS.items():
            gen(f"assets/cast/{who}/{ex}.svg", f"{desc}, {txt}")
if group in ("props", "all"):
    for name, prompt in PROPS.items():
        gen(f"assets/de-a2-l1/{name}.svg", prompt)
