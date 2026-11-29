"""Shared, hardened helpers for the asset-generation scripts.

- load_env():      reads only the project's own .env (fixed path)
- safe_base_url(): outbound requests may only go to HTTPS hosts on an allowlist (prevents SSRF via a tampered .env)
- safe_path():     every file read/write must stay inside the project's assets/ folder (prevents path traversal)
"""
import os
import re
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.realpath(os.path.join(ROOT, "assets"))

# hosts the scripts are allowed to call
ALLOWED_HOSTS = {
    "ls-espresso-openai-yezmxbhcwq-ew.a.run.app",   # F13 espresso
}
# No suffix matching: ".a.run.app" is a shared namespace and does not prove ownership by the F13 operator.


def load_env():
    env = {}
    with open(os.path.join(ROOT, ".env"), encoding="utf-8") as f:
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
        raise SystemExit(f"Refusing base URL {url!r}: must be https with no credentials")
    if host not in ALLOWED_HOSTS:
        raise SystemExit(f"Refusing base URL host {host!r}: not on the allowlist in tools/common.py")
    return f"https://{host}{p.path.rstrip('/')}"


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow redirects: returning None makes urllib surface the 3xx response as an HTTPError."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_F13_OPENER = urllib.request.build_opener(_NoRedirect)


def f13_urlopen(req, timeout):
    """urlopen for requests carrying the F13 bearer key.

    safe_base_url() only vets the initial URL. Redirects are refused so the Authorization header can
    never be replayed to a host outside the allowlist (e.g. a 307 Location to an attacker origin).
    """
    return _F13_OPENER.open(req, timeout=timeout)


_SVG_NS = "http://www.w3.org/2000/svg"
_MAX_SVG_BYTES = 1_500_000


def validate_svg(svg):
    """Return `svg` unchanged if it is a passive SVG drawing; otherwise raise ValueError.

    Provider output is untrusted: the files are served same-origin as image/svg+xml, where inline
    script would execute on direct navigation. Reject anything that can run code or load content.
    """
    if not isinstance(svg, str) or len(svg) > _MAX_SVG_BYTES:
        raise ValueError("SVG missing or too large")
    low = svg.lower()
    if "<!doctype" in low or "<!entity" in low or "<?xml-stylesheet" in low:
        raise ValueError("SVG contains a DTD, entity or stylesheet declaration")
    if "<script" in low or "javascript:" in low:
        raise ValueError("SVG contains script content")
    try:
        root = ET.fromstring(svg)
    except (ET.ParseError, ValueError) as e:
        raise ValueError(f"SVG is not well-formed XML: {e}")
    if root.tag != f"{{{_SVG_NS}}}svg":
        raise ValueError("root element is not an SVG element")
    blocked = {"script", "foreignobject", "iframe", "object", "embed", "image", "audio", "video",
               "canvas", "link", "meta", "base", "handler", "listener"}
    for node in root.iter():
        if not isinstance(node.tag, str):
            continue
        ns, _, local = node.tag[1:].rpartition("}") if node.tag.startswith("{") else ("", "", node.tag)
        if ns != _SVG_NS or local.lower() in blocked:
            raise ValueError(f"disallowed SVG element: {node.tag}")
        if local.lower() == "style" and re.search(r"@import|url\s*\(|expression\s*\(", node.text or "", re.I):
            raise ValueError("SVG stylesheet loads external content")
        for key, value in node.attrib.items():
            name, val = key.rpartition("}")[2].lower(), str(value).strip()
            if name.startswith("on"):
                raise ValueError("SVG contains an event-handler attribute")
            if name == "href" and not val.startswith("#"):
                raise ValueError("SVG contains an external reference")
            if name in ("attributename",) and val.lower().rpartition(":")[2].startswith(("href", "on")):
                raise ValueError("SVG animates a reference or event-handler attribute")
            if re.search(r"url\s*\(\s*['\"]?\s*(?!#)", val, re.I):
                raise ValueError("SVG attribute references external content")
    return svg


def safe_path(rel):
    """Resolve a project-relative path and make sure it stays inside assets/.

    The result is only a point-in-time snapshot. Do NOT use it for later filesystem access: use the
    asset_* helpers below, which re-resolve every component without following symlinks.
    """
    full = os.path.realpath(os.path.join(ROOT, rel))
    if os.path.commonpath([full, ASSETS]) != ASSETS:
        raise SystemExit(f"Refusing path outside assets/: {rel!r}")
    return full


# ---------------------------------------------------------------------------------------------
# TOCTOU-safe asset access. Validation and use happen in one step: the path is walked component by
# component from a pinned descriptor of assets/ with O_NOFOLLOW, so a directory swapped for a symlink
# after an earlier check is refused instead of redirecting the read/write outside assets/.
# ---------------------------------------------------------------------------------------------
_NOFOLLOW = getattr(os, "O_NOFOLLOW", 0)
_DIRFD_OK = (_NOFOLLOW != 0 and hasattr(os, "O_DIRECTORY") and os.open in os.supports_dir_fd
             and os.stat in os.supports_dir_fd and os.mkdir in os.supports_dir_fd)
_ROOT_FD = None


def _assets_fd():
    global _ROOT_FD
    if _ROOT_FD is None:
        _ROOT_FD = os.open(ASSETS, os.O_RDONLY | os.O_DIRECTORY | _NOFOLLOW)
    return _ROOT_FD


def _parts(rel):
    """Lexically validate `rel` (project-relative) and return its components below assets/."""
    base = os.path.normpath(os.path.join(ROOT, "assets"))
    full = os.path.normpath(os.path.join(ROOT, rel))
    try:
        inside = os.path.commonpath([full, base]) == base
    except ValueError:
        inside = False
    if not inside:
        raise SystemExit(f"Refusing path outside assets/: {rel!r}")
    rest = os.path.relpath(full, base)
    return [] if rest == "." else rest.split(os.sep)


def _refuse(rel, err):
    return SystemExit(f"Refusing asset path {rel!r}: symlink or non-directory component ({err})")


def _is_link(p):
    return os.path.islink(p) or (hasattr(os.path, "isjunction") and os.path.isjunction(p))


def _walk(rel, parts, create):
    """Return a descriptor for the directory `parts` below assets/ (POSIX path)."""
    fd = os.dup(_assets_fd())
    try:
        for name in parts:
            try:
                nfd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | _NOFOLLOW, dir_fd=fd)
            except FileNotFoundError:
                if not create:
                    raise
                try:
                    os.mkdir(name, 0o777, dir_fd=fd)
                except FileExistsError:
                    pass
                try:
                    nfd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | _NOFOLLOW, dir_fd=fd)
                except OSError as e:
                    raise _refuse(rel, e)
            except OSError as e:
                raise _refuse(rel, e)
            os.close(fd)
            fd = nfd
        return fd
    except BaseException:
        os.close(fd)
        raise


def _walk_fallback(rel, parts, create):
    """Best-effort variant for platforms without dir_fd/O_NOFOLLOW: refuse links, then use the path."""
    cur = ASSETS
    if _is_link(cur):
        raise _refuse(rel, "assets root is a link")
    for name in parts:
        cur = os.path.join(cur, name)
        if _is_link(cur):
            raise _refuse(rel, "link")
        if not os.path.lexists(cur):
            if not create:
                raise FileNotFoundError(cur)
            os.mkdir(cur)
    return cur


def asset_makedirs(rel):
    """Create the directory `rel` (inside assets/) without following symlinks."""
    parts = _parts(rel)
    if _DIRFD_OK:
        os.close(_walk(rel, parts, True))
    else:
        _walk_fallback(rel, parts, True)


def asset_mkparents(rel):
    """Create the parent directories of the file `rel` (inside assets/) without following symlinks."""
    parts = _parts(rel)
    if not parts:
        raise SystemExit(f"Refusing asset file path {rel!r}")
    asset_makedirs("/".join(["assets"] + parts[:-1]))


def asset_exists(rel):
    """True if the file `rel` (inside assets/) exists; symlinked directory components are refused."""
    parts = _parts(rel)
    if not parts:
        raise SystemExit(f"Refusing asset file path {rel!r}")
    if _DIRFD_OK:
        try:
            fd = _walk(rel, parts[:-1], False)
        except FileNotFoundError:
            return False
        try:
            os.stat(parts[-1], dir_fd=fd, follow_symlinks=False)
            return True
        except FileNotFoundError:
            return False
        finally:
            os.close(fd)
    try:
        d = _walk_fallback(rel, parts[:-1], False)
    except FileNotFoundError:
        return False
    return os.path.lexists(os.path.join(d, parts[-1]))


def _open_asset(rel, write):
    parts = _parts(rel)
    if not parts:
        raise SystemExit(f"Refusing asset file path {rel!r}")
    if _DIRFD_OK:
        fd = _walk(rel, parts[:-1], write)
        try:
            flags = (os.O_WRONLY | os.O_CREAT | os.O_TRUNC) if write else os.O_RDONLY
            try:
                ffd = os.open(parts[-1], flags | _NOFOLLOW, 0o666, dir_fd=fd)
            except FileNotFoundError:
                raise
            except OSError as e:
                raise _refuse(rel, e)
        finally:
            os.close(fd)
        return os.fdopen(ffd, "w" if write else "r", encoding="utf-8")
    d = _walk_fallback(rel, parts[:-1], write)
    target = os.path.join(d, parts[-1])
    if _is_link(target):
        raise _refuse(rel, "link")
    return open(target, "w" if write else "r", encoding="utf-8")


def asset_write(rel, text):
    """Write `text` to the file `rel` (inside assets/), never following symlinks."""
    with _open_asset(rel, True) as f:
        f.write(text)


def asset_read(rel):
    """Read the text file `rel` (inside assets/), never following symlinks."""
    with _open_asset(rel, False) as f:
        return f.read()
