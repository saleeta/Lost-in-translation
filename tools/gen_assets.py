"""Pre-generate level art with the espresso model so the game loads instantly.
Usage: python tools/gen_assets.py          (skips files that already exist)
"""
import json, os, sys, time, urllib.request, urllib.error

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ROOT, f13_urlopen, load_env, safe_base_url, safe_path, validate_svg
env = load_env()
KEY, BASE, MODEL = env["F13_API_KEY"], safe_base_url(env.get("F13_BASE_URL")), env.get("F13_MODEL", "espresso")

STYLE = "flat vector illustration"
ASSETS = {
    "assets/de-a2-l1/bakery.svg": "interior of a cozy German bakery with a long wooden counter and shelves full of bread and pretzels, wide view, " + STYLE,
    "assets/de-a2-l1/baker.svg": "a friendly middle-aged German baker woman with an apron and a headscarf, smiling, upper body, facing forward, " + STYLE,
    "assets/de-a2-l1/jonas.svg": "a young man with messy hair and a hoodie, smiling, upper body, facing forward, " + STYLE,
    "assets/de-a2-l1/broetchen.svg": "four crusty German bread rolls, " + STYLE,
    "assets/de-a2-l1/brezel.svg": "a soft German pretzel, " + STYLE,
    "assets/de-a2-l1/laugenstange.svg": "two pretzel sticks, " + STYLE,
    "assets/de-a2-l1/roggenbrot.svg": "a round loaf of dark rye bread, " + STYLE,
    "assets/de-a2-l1/kuchen.svg": "a slice of cake on a plate, " + STYLE,
    "assets/de-a2-l1/tasche.svg": "a canvas tote bag, " + STYLE,
}

def draw(prompt):
    body = json.dumps({"model": MODEL, "messages": [{"role": "user", "content": prompt}]}).encode()
    req = urllib.request.Request(f"{BASE}/chat/completions", body, {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    with f13_urlopen(req, timeout=240) as r:
        return json.load(r)["choices"][0]["message"]["content"]

for rel, prompt in ASSETS.items():
    path = safe_path(rel)
    if os.path.exists(path) and "--force" not in sys.argv:
        print("skip", rel); continue
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for attempt in range(5):
        try:
            t = time.time(); svg = validate_svg(draw(prompt))
            with open(path, "w", encoding="utf-8") as f: f.write(svg)
            print(f"ok   {rel}  {time.time()-t:.1f}s  {len(svg)//1024}KB"); break
        except Exception as e:
            print(f"retry {rel}: {e}"); time.sleep(4 * (attempt + 1))
