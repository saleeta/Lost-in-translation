"""Shared, hardened helpers for the asset-generation scripts.

- load_env():      reads only the project's own .env (fixed path)
- safe_base_url(): outbound requests may only go to HTTPS hosts on an allowlist (prevents SSRF via a tampered .env)
- safe_path():     every file read/write must stay inside the project's assets/ folder (prevents path traversal)
"""
import os
from pathlib import Path
import re
import stat
import tempfile
import urllib.parse
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = Path(ROOT).resolve() / "assets"
PATH_COMPONENT = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*")
WINDOWS_DEVICE = re.compile(r"(?i)(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)")


def linked(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    )

# hosts the scripts are allowed to call
ALLOWED_HOSTS = {
    "ls-espresso-openai-yezmxbhcwq-ew.a.run.app",   # F13 espresso
}
ALLOWED_SUFFIXES = (".a.run.app",)                 # other F13 Cloud Run endpoints


def load_env():
    env = {}
    source = Path(ROOT) / ".env"
    if linked(source):
        raise ValueError("Refusing a linked .env file")
    with source.open(encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    return env


def safe_base_url(url):
    p = urllib.parse.urlparse((url or "").strip())
    host = (p.hostname or "").lower()
    if p.scheme != "https" or not host or p.username or p.password:
        raise SystemExit("Refusing base URL: must be HTTPS with no credentials")
    if host not in ALLOWED_HOSTS and not host.endswith(ALLOWED_SUFFIXES):
        raise SystemExit(f"Refusing base URL host {host!r}: not on the allowlist in tools/common.py")
    return f"https://{host}{p.path.rstrip('/')}"


def safe_path(rel):
    """Accept only conventional project-relative paths under the real assets directory."""
    parts = str(rel).split("/")
    if len(parts) < 2 or parts[0] != "assets" or any(
        not PATH_COMPONENT.fullmatch(part) or part.endswith(".") or WINDOWS_DEVICE.match(part) for part in parts
    ):
        raise ValueError("Expected a project-relative asset path")
    target = ASSETS
    if linked(target):
        raise ValueError("The assets directory must not be linked")
    for part in parts[1:]:
        target /= part
        if linked(target):
            raise ValueError("Asset paths must not contain links or junctions")
    resolved = target.resolve()
    if not resolved.is_relative_to(ASSETS):
        raise ValueError("Asset path resolves outside assets/")
    return str(resolved)


SVG_NS = "http://www.w3.org/2000/svg"
SVG_TAGS = frozenset("svg g path rect circle ellipse line polyline polygon defs linearGradient radialGradient stop text tspan title desc".split())
SVG_TEXT = frozenset(("text", "tspan", "title", "desc"))
SVG_GRADIENT = frozenset(("linearGradient", "radialGradient"))
SVG_NUMERIC = frozenset("viewBox x y x1 x2 y1 y2 cx cy r rx ry fx fy fr dx dy width height offset opacity fill-opacity stroke-opacity stop-opacity stroke-width stroke-dasharray stroke-dashoffset stroke-miterlimit points font-size".split())
SVG_ID = re.compile(r"[A-Za-z_][\w.-]{0,127}", re.ASCII)
SVG_COLOR = re.compile(r"(?:#[0-9a-f]{3,8}|[a-z]{1,24}|(?:rgba?|hsla?)\([\d.%\s+,/-]+\))", re.I)
SVG_PAINT = re.compile(r"url\(\s*#([A-Za-z_][\w.-]{0,127})\s*\)", re.ASCII)
SVG_TRANSFORM = re.compile(r"(?:\s*(?:matrix|translate|scale|rotate|skewX|skewY)\([\d.eE+,\s-]+\)\s*,?)+")
SVG_ENUMS = {
    "fill-rule": ("evenodd", "nonzero"),
    "stroke-linecap": ("butt", "round", "square"),
    "stroke-linejoin": ("miter", "round", "bevel"),
    "gradientUnits": ("userSpaceOnUse", "objectBoundingBox"),
    "spreadMethod": ("pad", "reflect", "repeat"),
    "text-anchor": ("start", "middle", "end"),
}


def drawing_attribute(name, value, tag):
    if name in SVG_NUMERIC:
        return re.fullmatch(r"[\d.eE+,%\s-]+", value)
    if name == "d":
        return re.fullmatch(r"[MmZzLlHhVvCcSsQqTtAa\d.,eE+\s-]+", value)
    if name in ("transform", "gradientTransform"):
        return len(value) <= 512 and SVG_TRANSFORM.fullmatch(value)
    if name == "data-component-id":
        return tag == "g" and re.fullmatch(r"[\w.-]{1,128}", value, re.ASCII)
    if name == "preserveAspectRatio":
        return re.fullmatch(r"none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?", value)
    return value in SVG_ENUMS.get(name, ())


def sanitize_svg(raw):
    """Rebuild SVG as passive artwork before persisting or opening it in a browser."""
    if not isinstance(raw, str) or len(raw) > 1_500_000 or re.search(r"<!\s*(?:DOCTYPE|ENTITY)", raw, re.I):
        raise ValueError("Invalid or oversized SVG")
    parser = ET.XMLParser(target=ET.TreeBuilder(insert_comments=True))
    root = ET.fromstring(raw, parser=parser)
    prefix = "{" + SVG_NS + "}"
    if root.tag != prefix + "svg":
        raise ValueError("Expected an SVG document")
    ids, references = {}, []

    def copy(source, depth=0):
        if depth > 48:
            raise ValueError("SVG is nested too deeply")
        if not isinstance(source.tag, str) or not source.tag.startswith(prefix):
            return None
        tag = source.tag[len(prefix):]
        if tag not in SVG_TAGS:
            return None
        target = ET.Element(tag)
        if tag in SVG_TEXT:
            target.text = source.text
        name = source.get("id", "")
        if tag in SVG_GRADIENT and SVG_ID.fullmatch(name) and name not in ids:
            ids[name] = f"gradient-{len(ids)}"
            target.set("id", ids[name])
        for name, value in source.attrib.items():
            if name in ("fill", "stroke", "stop-color"):
                color = SVG_COLOR.fullmatch(value)
                reference = SVG_PAINT.fullmatch(value) if name != "stop-color" else None
                if color:
                    target.set(name, value)
                elif reference:
                    references.append((target, name, reference[1]))
            elif drawing_attribute(name, value, tag):
                target.set(name, value)
        for child in source:
            if child.tag is ET.Comment and target.get("data-component-id") and child.text:
                label = child.text.strip()[:160]
                if label and "--" not in label and not label.endswith("-"):
                    target.append(ET.Comment(label))
                continue
            safe = copy(child, depth + 1)
            if safe is not None:
                if tag in SVG_TEXT:
                    safe.tail = child.tail
                target.append(safe)
        return target

    result = copy(root)
    result.set("xmlns", SVG_NS)
    for node, attr, name in references:
        if name in ids:
            node.set(attr, f"url(#{ids[name]})")
    if not any(node.tag in ("path", "rect", "ellipse", "circle", "line", "polygon", "polyline", "text") for node in result.iter()):
        raise ValueError("SVG contains no drawing")
    return ET.tostring(result, encoding="unicode")


def write_svg(rel, raw):
    target = Path(safe_path(rel))
    if target.suffix.lower() != ".svg":
        raise ValueError("Expected an .svg output file")
    svg = sanitize_svg(raw)
    target.parent.mkdir(parents=True, exist_ok=True)
    target = Path(safe_path(rel))
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            file.write(svg)
            file.close()
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)
