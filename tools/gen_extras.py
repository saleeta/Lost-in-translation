"""Pre-generate art for things a bakery plausibly sells (not part of the lesson), so requests show instantly.
Usage: python tools/gen_extras.py [animals]
Skips existing files. The animals group prepares the A0 silhouette art.
"""
import json, os, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import f13_urlopen, load_env, safe_base_url, safe_path, validate_svg

env = load_env()
KEY, BASE, MODEL = env["F13_API_KEY"], safe_base_url(env["F13_BASE_URL"]), env.get("F13_MODEL", "espresso")
STYLE = "single object only, flat vector illustration, warm bakery palette, clean dark outline, front three-quarter view, isolated on a plain background, no people, no lettering"
EXTRAS = {
    "latte": "a tall glass of latte macchiato with milk foam layers",
    "cappuccino": "a cappuccino in a white cup on a saucer with foam",
    "kaffee": "a cup of black coffee on a saucer",
    "espresso": "a small espresso cup on a saucer",
    "tee": "a cup of tea with a tea bag string",
    "kakao": "a mug of hot chocolate with whipped cream",
    "orangensaft": "a glass of orange juice",
    "wasser": "a glass bottle of water",
    "croissant": "a golden butter croissant",
    "muffin": "a chocolate muffin in a paper case",
    "berliner": "a round German Berliner doughnut with powdered sugar",
    "donut": "a pink glazed donut with sprinkles",
    "zimtschnecke": "a cinnamon roll swirl pastry",
    "kaesekuchen": "a slice of German cheesecake",
    "apfelstrudel": "a slice of apple strudel with powdered sugar",
    "kekse": "three round butter cookies",
    "baguette": "a long French baguette",
    "sandwich": "a filled bread roll sandwich with cheese and lettuce",
    # silly things people ask a baker for: shown tiny in a crossed-out speech bubble
    "elefant": "a cute grey elephant",
    "auto": "a small red car",
    "katze": "a sitting cat",
    "hund": "a sitting dog",
    "fahrrad": "a bicycle",
    "handy": "a smartphone",
    "pizza": "a whole pizza",
    "ei": "a single white egg",
}

def call(prompt):
    body = json.dumps({"model": MODEL, "messages": [{"role": "user", "content": prompt}]}).encode()
    req = urllib.request.Request(f"{BASE}/chat/completions", body, {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    with f13_urlopen(req, timeout=240) as r:
        return json.load(r)["choices"][0]["message"]["content"]

animals = sys.argv[1:] == ['animals']
subjects = {
    'ente': 'a single duck standing in side profile, with a broad duck bill and webbed feet',
    'kaninchen': 'a single sitting rabbit in side profile with long upright ears and a round tail',
    'pferd': 'a single standing horse in side profile, with a mane, four hooves and a long tail',
} if animals else EXTRAS
folder = 'assets/de-a0-animals' if animals else 'assets/de-a2-l1/extras'
style = 'one complete animal, isolated on a transparent background, clear recognizable side profile, flat warm vector game sprite, no ground, no shadows, no text' if animals else STYLE

for slug, what in subjects.items():
    path = safe_path(f"{folder}/{slug}.svg")
    if os.path.exists(path): print("skip", slug); continue
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for attempt in range(4):
        try:
            t = time.time(); svg = call(f"{what}, {style}")
            if not svg.lstrip().startswith('<svg') or not svg.rstrip().endswith('</svg>'):
                raise ValueError('incomplete SVG')
            validate_svg(svg)
            with open(path, "w", encoding="utf-8") as f: f.write(svg)
            print(f"ok   {slug:14s} {time.time()-t:5.1f}s", flush=True); break
        except Exception as e:
            print(f"retry {slug}: {e}", flush=True); time.sleep(4 * (attempt + 1))
