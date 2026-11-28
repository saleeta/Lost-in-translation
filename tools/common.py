"""Shared, hardened helpers for the asset-generation scripts.

- load_env():      reads only the project's own .env (fixed path)
- safe_base_url(): outbound requests may only go to HTTPS hosts on an allowlist (prevents SSRF via a tampered .env)
- safe_path():     every file read/write must stay inside the project's assets/ folder (prevents path traversal)
"""
import os
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.realpath(os.path.join(ROOT, "assets"))

# hosts the scripts are allowed to call
ALLOWED_HOSTS = {
    "ls-espresso-openai-yezmxbhcwq-ew.a.run.app",   # F13 espresso
}
ALLOWED_SUFFIXES = (".a.run.app",)                 # other F13 Cloud Run endpoints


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
    if host not in ALLOWED_HOSTS and not host.endswith(ALLOWED_SUFFIXES):
        raise SystemExit(f"Refusing base URL host {host!r}: not on the allowlist in tools/common.py")
    return f"https://{host}{p.path.rstrip('/')}"


def safe_path(rel):
    """Resolve a project-relative path and make sure it stays inside assets/."""
    full = os.path.realpath(os.path.join(ROOT, rel))
    if os.path.commonpath([full, ASSETS]) != ASSETS:
        raise SystemExit(f"Refusing path outside assets/: {rel!r}")
    return full
