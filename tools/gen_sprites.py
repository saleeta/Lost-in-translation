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
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import (f13_urlopen, safe_base_url, validate_svg,
                    asset_exists, asset_mkparents, asset_read, asset_write)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV = {}
for line in open(os.path.join(ROOT, ".env"), encoding="utf-8"):
    if "=" in line and not line.strip().startswith("#"):
        k, v = line.strip().split("=", 1)
        ENV[k] = v
ENV.update({k: v for k, v in os.environ.items() if k.startswith("F13_")})
KEY = ENV["F13_API_KEY"]
BASE = safe_base_url(ENV.get("F13_BASE_URL", "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1"))
MODEL = ENV.get("F13_MODEL", "espresso")

CHROME = os.environ.get("CHROME_PATH") or r"C:\Program Files\Google\Chrome\Application\chrome.exe"
if not os.path.exists(CHROME):
    CHROME = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
TMP = tempfile.mkdtemp(prefix="sprites")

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
    with f13_urlopen(req, timeout=240) as r:
        return json.load(r)["choices"][0]["message"]["content"]


def probe_aspect(path):
    html = (f'<!doctype html><html><body style="margin:0;background:transparent">'
            f'<img src="file:///{path.replace(chr(92), "/")}" style="width:512px;display:block"></body></html>')
    page = os.path.join(TMP, "probe.html")
    png = os.path.join(TMP, "probe.png")
    open(page, "w", encoding="utf-8").write(html)
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars",
                    "--window-size=512,512", "--default-background-color=00000000",
                    f"--screenshot={png}", "file:///" + page.replace("\\", "/")],
                   capture_output=True, timeout=60)
    im = Image.open(png).convert("RGBA")
    bbox = im.getbbox()
    if not bbox:
        return None
    return (bbox[3] - bbox[1]) / max(1, bbox[2] - bbox[0])


def save_svg(rel, svg):
    start, end = svg.find("<svg"), svg.rfind("</svg>")
    if start < 0 or end < start:
        raise ValueError("model did not return SVG")
    svg = validate_svg(svg[start:end + 6])
    asset_write(rel, svg)


def gen_portrait(rel, base, expr_desc, force):
    path = os.path.join(ROOT, rel)
    if asset_exists(rel) and not force:
        print("skip", rel)
        return
    asset_mkparents(rel)
    prompt = (f"{base}. {expr_desc}. {PORTRAIT} The SAME character and SAME colors; ONLY the facial "
              f"expression changes, the head, headscarf/hair and clothes stay identical. {STYLE}")
    stronger = prompt
    for attempt in range(6):
        try:
            svg = call(stronger)
            save_svg(rel, svg)
            aspect = probe_aspect(path)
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
    path = os.path.join(ROOT, rel)
    if asset_exists(rel) and not force:
        print("skip", rel)
        return
    asset_mkparents(rel)
    prompt = (f"{base}. Standing upright, facing the viewer, arms relaxed at the sides. Composition: a WIDE SHOT "
              f"of the FULL BODY from head to feet, the head near the top and both feet near the bottom of the "
              f"frame, legs fully visible, nothing cropped. {STYLE}")
    stronger = prompt
    for attempt in range(8):
        try:
            svg = call(stronger)
            save_svg(rel, svg)
            aspect = probe_aspect(path)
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
            print(f"{os.path.relpath(p, ROOT):44s} aspect {probe_aspect(p)}")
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
    monster_src_rel = "assets/game/baker-monster.svg"
    monster_out_rel = "assets/cast/baker/monster.svg"
    monster_out = os.path.join(ROOT, monster_out_rel)
    if group in ("all", "baker"):
        if asset_exists(monster_out_rel) and not force:
            print("skip", "assets/cast/baker/monster.svg")
        elif asset_exists(monster_src_rel):
            asset_mkparents(monster_out_rel)
            asset_write(monster_out_rel, asset_read(monster_src_rel))
            print("ok   assets/cast/baker/monster.svg       (copied full-body monster, aspect %.2f)" % probe_aspect(monster_out))
        else:
            print("WARN: no monster source at assets/game/baker-monster.svg")
    print("done")
