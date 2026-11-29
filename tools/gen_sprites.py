"""Generate the face-source sprite sets for the bakery level with the Espresso model.

Architecture (deterministic where Espresso is random):
  - full-body standing BASES already exist: assets/cast/<who>/standing.svg
  - every expression here is an UPPER-BODY PORTRAIT. Only the labeled face parts
    are ever used: the rig composes them onto the standing body (palette-locked
    and face-aligned), so the whole game shows one consistent full-body character
    with swappable, clearly readable expressions.
  - the boss morph is the full-body monster drawing (same identity: red headscarf,
    blue apron, same face but furious).

Every output is probed (headless-Chrome render + content bounds). Portraits must
be wide/bust shots; if Espresso returns a full body instead, the prompt is
re-issued. This is the inverse of the earlier gate and matches what Espresso
actually draws reliably.

Usage: python tools/gen_sprites.py [baker|jonas|all] [--force]
"""
from base64 import b64encode
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request

from PIL import Image
from common import ROOT, load_env, safe_base_url, safe_path, sanitize_svg, write_svg

ENV = load_env()
ENV.update({k: v for k, v in os.environ.items() if k.startswith("F13_")})
KEY = ENV["F13_API_KEY"]
BASE = safe_base_url(ENV.get("F13_BASE_URL", "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1"))
MODEL = ENV.get("F13_MODEL", "espresso")

CHROME = os.environ.get("CHROME_PATH") or r"C:\Program Files\Google\Chrome\Application\chrome.exe"
if not os.path.exists(CHROME):
    CHROME = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"

STYLE = ("flat vector storybook game art, precise clean dark outlines, limited warm cozy palette, "
         "no text")

BAKER = ("a friendly middle-aged German baker woman with a red headscarf, brown hair, white blouse and "
         "blue apron. Exact colors: red headscarf, white blouse, blue apron, brown hair, warm skin")
JONAS = ("a young German man in his twenties with messy BRIGHT BLOND hair (light yellow-blond, definitely not "
         "brown, not dark) and a green hoodie. Exact colors: bright yellow-blond hair, green hoodie, warm skin")

EXPRESSIONS = {
    "neutral":   "calm friendly smile, eyes open",
    "happy":     "very happy: big open smile, cheerful squinted eyes",
    "confused":  "clearly confused: strong frown, one eyebrow raised high, mouth crooked",
    "surprised": "very surprised: eyes wide open, eyebrows raised high, mouth open in an O",
    "sorry":     "clearly sad and apologetic: worried eyebrows, small frown",
    "thinking":  "clearly thinking: eyes glancing up and to the side, small flat mouth",
}

PORTRAIT = ("Composition: an upper-body portrait from the waist up, the face clearly visible and large in the "
            "frame, facing the viewer. No legs, no feet. ")


def call(prompt):
    body = json.dumps({"model": MODEL, "messages": [{"role": "user", "content": prompt}]}).encode()
    req = urllib.request.Request(f"{BASE}/chat/completions", body,
                                 {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=240) as r:
        return json.load(r)["choices"][0]["message"]["content"]


def probe_aspect(rel):
    raw = Path(safe_path(rel)).read_text(encoding="utf-8")
    drawing = b64encode(sanitize_svg(raw).encode("utf-8")).decode("ascii")
    html = ("<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" "
            "content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\"></head>"
            '<body style="margin:0;background:transparent">'
            f'<img src="data:image/svg+xml;base64,{drawing}" style="width:512px;display:block"></body></html>')
    with tempfile.TemporaryDirectory(prefix="sprites-") as folder:
        page, png = Path(folder) / "probe.html", Path(folder) / "probe.png"
        page.write_text(html, encoding="utf-8")
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars",
                        "--window-size=512,512", "--default-background-color=00000000",
                        f"--screenshot={png}", page.as_uri()],
                       capture_output=True, timeout=60, check=True)
        with Image.open(png) as image:
            bbox = image.convert("RGBA").getbbox()
    if not bbox:
        return None
    return (bbox[3] - bbox[1]) / max(1, bbox[2] - bbox[0])


def gen_portrait(rel, base, expr_desc, force):
    path = safe_path(rel)
    if os.path.exists(path) and not force:
        print("skip", rel)
        return
    prompt = (f"{base}. {expr_desc}. {PORTRAIT} The SAME character and SAME colors; ONLY the facial "
              f"expression changes, the head, headscarf/hair and clothes stay identical. {STYLE}")
    stronger = prompt
    for attempt in range(6):
        try:
            svg = call(stronger)
            write_svg(rel, svg)
            aspect = probe_aspect(rel)
            # a portrait is wider than tall (or squarish); full-body drawings are tall
            if aspect is not None and aspect > 1.4:
                print(f"fullbody {rel} (aspect {aspect:.2f}) - retrying as portrait")
                stronger = ("IMPORTANT: an UPPER-BODY PORTRAIT from the waist up only, the face large in the "
                            "frame, no legs, no feet, nothing below the waist. ") + prompt
                continue
            print(f"ok   {rel:34s} aspect {aspect if aspect else '?'}")
            return
        except Exception as e:
            print(f"retry {rel}: {e}")
            time.sleep(4)
    print("FAILED", rel)


def gen_base(rel, base, force):
    """Full-body standing base from the SAME prompt family as the portraits,
    so composed faces match the body style."""
    path = safe_path(rel)
    if os.path.exists(path) and not force:
        print("skip", rel)
        return
    prompt = (f"{base}. Standing upright, facing the viewer, arms relaxed at the sides. Composition: a WIDE SHOT "
              f"of the FULL BODY from head to feet, the head near the top and both feet near the bottom of the "
              f"frame, legs fully visible, nothing cropped. {STYLE}")
    stronger = prompt
    for attempt in range(8):
        try:
            svg = call(stronger)
            write_svg(rel, svg)
            aspect = probe_aspect(rel)
            if aspect is None or aspect < 1.4:
                print(f"short {rel} (aspect {aspect}) - retrying")
                stronger = ("IMPORTANT: a WIDE SHOT of the ENTIRE full body, standing upright and straight with "
                            "a tall narrow silhouette, arms close to the body, head near the top, both feet near "
                            "the bottom of the frame, legs and feet fully visible, occupying the full height of "
                            "the canvas, nothing cropped. ") + prompt
                continue
            print(f"ok   {rel:34s} aspect {aspect:.2f}")
            return
        except Exception as e:
            print(f"retry {rel}: {e}")
            time.sleep(4)
    print("FAILED", rel)


if __name__ == "__main__":
    if sys.argv[1:2] == ["--probe"]:
        import glob
        for p in sorted(glob.glob(os.path.join(ROOT, "assets", "cast", "*", "*.svg"))):
            rel = Path(p).relative_to(ROOT).as_posix()
            print(f"{rel:44s} aspect {probe_aspect(rel)}")
        sys.exit(0)
    group = sys.argv[1] if len(sys.argv) > 1 else "all"
    force = "--force" in sys.argv
    for who, base, outdir in (("baker", BAKER, "assets/cast/baker"), ("jonas", JONAS, "assets/cast/jonas")):
        if group not in ("all", who):
            continue
        gen_base(f"{outdir}/standing.svg", base, force)
        for ex, desc in EXPRESSIONS.items():
            gen_portrait(f"{outdir}/{ex}.svg", base, desc, force)
    # boss morph: reuse the verified full-body monster (same baker identity); regenerate only if missing
    monster_src = Path(safe_path("assets/game/baker-monster.svg"))
    monster_rel = "assets/cast/baker/monster.svg"
    monster_out = safe_path(monster_rel)
    if group in ("all", "baker"):
        if os.path.exists(monster_out) and not force:
            print("skip", "assets/cast/baker/monster.svg")
        elif os.path.exists(monster_src):
            write_svg(monster_rel, monster_src.read_text(encoding="utf-8"))
            print("ok   assets/cast/baker/monster.svg       (copied full-body monster, aspect %.2f)" % probe_aspect(monster_rel))
        else:
            print("WARN: no monster source at assets/game/baker-monster.svg")
    print("done")
