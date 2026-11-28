"""Pre-generate level art with the espresso model so the game loads instantly.
Usage: python tools/gen_assets.py          (skips files that already exist)
"""
import json, os, sys, time, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
env = dict(l.strip().split("=", 1) for l in open(os.path.join(ROOT, ".env"), encoding="utf-8") if "=" in l)
KEY, BASE, MODEL = env["F13_API_KEY"], env.get("F13_BASE_URL").rstrip("/"), env.get("F13_MODEL", "espresso")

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
    with urllib.request.urlopen(req, timeout=240) as r:
        return json.load(r)["choices"][0]["message"]["content"]

for rel, prompt in ASSETS.items():
    path = os.path.join(ROOT, rel)
    if os.path.exists(path) and "--force" not in sys.argv:
        print("skip", rel); continue
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for attempt in range(5):
        try:
            t = time.time(); svg = draw(prompt)
            open(path, "w", encoding="utf-8").write(svg)
            print(f"ok   {rel}  {time.time()-t:.1f}s  {len(svg)//1024}KB"); break
        except Exception as e:
            print(f"retry {rel}: {e}"); time.sleep(4 * (attempt + 1))
