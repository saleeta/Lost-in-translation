"""Generate the fixed expression sets + bakery props for the Scene Director demo.
Usage: python tools/gen_director.py [group]
Groups: baker, jonas, props, boss, full-baker, full-jonas, full-boss, all (default).
Writes assets/cast/<character>/<expression>.svg and assets/de-a2-l1/*.svg; skips files that exist.
"""
import json, os, sys, time, re, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ROOT, f13_urlopen, load_env, safe_base_url, safe_path, validate_svg
env = load_env()
KEY, BASE, MODEL = env["F13_API_KEY"], safe_base_url(env["F13_BASE_URL"]), env.get("F13_MODEL", "espresso")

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
# Boss form: the same character, transformed into a whimsical monster (same face, wild hair, muscles)
MONSTER = {
    "baker": "a friendly middle-aged German baker woman transformed into a whimsical MONSTER for a cartoon boss fight, "
             "red headscarf, brown hair now huge wild and spiky, angry glowing yellow eyes, thick angry eyebrows, fierce open-mouth scowl, "
             "white blouse and blue apron torn over big cartoon muscles, huge muscled arms with big fists raised ready to punch, "
             "upper body, facing forward, flat vector illustration",
}

def call(prompt):
    body = json.dumps({"model": MODEL, "messages": [{"role": "user", "content": prompt}]}).encode()
    req = urllib.request.Request(f"{BASE}/chat/completions", body, {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    with f13_urlopen(req, timeout=240) as r:
        return json.load(r)["choices"][0]["message"]["content"]

def gen(rel, prompt, required_labels=()):
    path = safe_path(rel)
    if os.path.exists(path):
        print("skip", rel); return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for attempt in range(5):
        try:
            t = time.time(); svg = call(prompt[attempt % len(prompt)] if isinstance(prompt, tuple) else prompt)
            labels = list(dict.fromkeys(re.findall(r"<!--(.*?)-->", svg)))
            if not svg.lstrip().startswith("<svg") or not svg.rstrip().endswith("</svg>"):
                raise ValueError("incomplete SVG")
            if any(not re.search(pattern, "\n".join(labels), re.I) for pattern in required_labels):
                raise ValueError(f"drawing is missing required components: {', '.join(labels)}")
            validate_svg(svg)
            with open(path, "w", encoding="utf-8") as f: f.write(svg)
            print(f"ok   {rel:38s} {time.time()-t:5.1f}s  {labels[:10]}"); return
        except Exception as e:
            print(f"retry {rel}: {e}"); time.sleep(4 * (attempt + 1))

group = sys.argv[1] if len(sys.argv) > 1 else "all"
FULL_POSE = (
    "Zoomed-out full-length standing character sprite, camera far away, whole figure from hair to soles in the center of a wide canvas, "
    "both separate legs and both shoes completely visible, space above the head and below the feet, no background, no furniture, "
    "no shadow, no text, clean simple warm flat vector illustration. "
)
FULL_BODIES = {
    "full-baker": ("assets/cast/baker/standing.svg", "A woman baker, grandmother wearing a red headscarf tied over her brown hair, blue apron with a large front pocket and white blouse, with both short black boots entirely visible below the apron. She stands in a relaxed front view, arms by her side."),
    "full-jonas": ("assets/cast/jonas/standing.svg", "Young man Jonas standing upright: tousled blond hair, olive green hoodie, indigo jeans and white sneakers, arms relaxed at his sides."),
    "full-boss": ("assets/cast/baker/monster-standing.svg", "Cartoon monster baker standing upright in a wide stance: red headscarf, spiky brown hair, angry yellow eyes, white shirt, torn blue apron, charcoal trousers and black boots, fists raised."),
}
if group in FULL_BODIES:
    rel, description = FULL_BODIES[group]
    prompts = (
        "Two entire black shoes planted on the ground with space underneath them, attached to two long trouser legs. Above them is the rest of one standing character. " + description + " Full-length flat vector isolated game character on a wide canvas.",
        description + " A tiny entire doll standing in the middle of an empty canvas, both shoes and long legs visible. A wide establishing shot, seen from a distance. Minimal clean flat vector silhouette with separate parts.",
        "A full-length flat vector illustration of a person walking. The foremost shoe and the rear shoe are both entirely visible and connected to the straight legs. " + description,
        FULL_POSE + description + " Character concept sheet front-view miniature on a large blank canvas.",
    )
    required = (r"\b(legs?|trousers?|pants?|jeans|skirt|hem)\b", r"\b(shoes?|sneakers?|boots?|feet|foot|soles?|laces?)\b")
    if group.startswith('full-baker'):
        required += (r"\bapron\b", r"\b(scarf|headscarf|kerchief|bandana|bonnet)\b")
        prompts = (
            description + " An isolated paper-doll sprite, top of head to bottom of boots on the page. Wide long-distance camera, white margin all around, no background. Flat vector character art.",
            "A full-length dress-up paper doll of a red-headscarf baker grandmother, modest blue apron down to her knees, white sleeves, dark trouser legs and two black shoes, on a blank sheet. Show the entire standing little figure in a wide shot, from feet to head. Flat vector, isolated.",
            "Wide view of a little stationary shopkeeper figurine on invisible base. " + description + " Draw her entire head, hands, legs and feet. Small center figure surrounded by blank canvas. Flat vector cutout.",
            "Whole standing person from far away, red headscarf woman in a blue baker apron and white shirt, black trousers and shoes. From tip of the head to both complete flat feet. Game sprite, blank background, flat vector illustration.",
            FULL_POSE + description,
        )
    if group=='full-boss':
        prompts = (FULL_POSE + description,) + prompts
    gen(rel, prompts, required)
for who, desc in CAST.items():
    if group in (who, "all"):
        for ex, txt in EXPRESSIONS.items():
            gen(f"assets/cast/{who}/{ex}.svg", f"{desc}, {txt}")
if group in ("props", "all"):
    for name, prompt in PROPS.items():
        gen(f"assets/de-a2-l1/{name}.svg", prompt)
if group in ("boss", "all"):
    for who, desc in MONSTER.items():
        gen(f"assets/cast/{who}/monster.svg", desc)
