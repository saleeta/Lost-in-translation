"""Bounded loopback HTTP transport and local browser sessions."""

from contextlib import contextmanager
from http.cookies import CookieError, SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
from pathlib import Path
import re
import secrets
import socket
import threading
from time import monotonic
from urllib.parse import unquote


PUBLIC_TOP_LEVEL = frozenset({
    "index.html", "game.html", "lab.html", "director.html", "director-safe.html",
    "rig.js", "stage.js", "stage-safe.js", "director.js", "scene-template.js", "animal-lesson.css",
})
PUBLIC_TYPES = {
    "assets": frozenset({".svg", ".png", ".gif", ".jpg", ".jpeg", ".webp", ".mp3", ".wav", ".ogg", ".riv", ".json"}),
    "content": frozenset({".js"}),
    "js": frozenset({".js"}),
    "vendor": frozenset({".js", ".wasm"}),
}
COMPONENT = re.compile(r"[\w.-]+", re.ASCII)
COOKIE = "sprachwelt_session"


def public_file(root, url_path):
    """Decode once, reject ambiguous paths, and validate the resolved target."""
    path = unquote(url_path.partition("?")[0], errors="strict")
    parts = ("index.html",) if path == "/" else tuple(path.removeprefix("/").split("/"))

    def allowed(parts):
        if not parts or any(not COMPONENT.fullmatch(p) or p.startswith(".") or p.endswith(".") for p in parts):
            return False
        if len(parts) == 1:
            return parts[0] in PUBLIC_TOP_LEVEL
        return (Path(parts[-1]).suffix.lower() in PUBLIC_TYPES.get(parts[0], ())
                and tuple(p.lower() for p in parts[:2]) != ("assets", "live-cache"))

    if not path.startswith("/") or not allowed(parts):
        raise ValueError("Not a public path")
    file = root.joinpath(*parts).resolve(strict=True)
    if not allowed(file.relative_to(root).parts) or not file.is_file():
        raise ValueError("Not a public file")
    return file


class RateLimit:
    def __init__(self, burst, per_minute):
        self.capacity = self.tokens = burst
        self.per_second = per_minute / 60
        self.last = monotonic()
        self.lock = threading.Lock()

    def spend(self):
        with self.lock:
            now = monotonic()
            self.tokens = min(self.capacity, self.tokens + (now - self.last) * self.per_second)
            self.last = now
            if self.tokens < 1:
                return False
            self.tokens -= 1
            return True


class LocalServer(ThreadingHTTPServer):
    request_queue_size = 24
    daemon_threads = True

    def __init__(self, address, handler, *, root, workers=24, draw_workers=2, providers=8, read_deadline=10):
        if address[0] != "127.0.0.1":
            raise ValueError("The game server must bind to IPv4 loopback")
        self.root = Path(root).resolve()
        self.connection_code = secrets.token_urlsafe(32)
        self.api_token = secrets.token_urlsafe(32)
        self.workers = threading.BoundedSemaphore(workers)
        self.draw_workers = threading.BoundedSemaphore(draw_workers)
        self.providers = threading.BoundedSemaphore(providers)
        self.draw_rate = RateLimit(6, 24)
        self.provider_rate = RateLimit(24, 120)
        self.live_rate = RateLimit(3, 6)
        self.read_deadline = read_deadline
        super().__init__(address, handler)
        port = self.server_address[1]
        self.hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}
        if port == 80:
            self.hosts.update({"localhost", "127.0.0.1"})
        self.cookie_name = f"{COOKIE}_{port}"

    def process_request(self, request, address):
        if not self.workers.acquire(blocking=False):
            try:
                request.settimeout(0.1)
                request.sendall(b"HTTP/1.0 503 Service Unavailable\r\nConnection: close\r\nRetry-After: 1\r\nContent-Length: 0\r\n\r\n")
            except OSError:
                pass
            finally:
                self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.workers.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.workers.release()

    @contextmanager
    def provider_slot(self, *, draw=False, live=False):
        slots, rate = (self.draw_workers, self.draw_rate) if draw else (self.providers, self.provider_rate)
        if not slots.acquire(blocking=False):
            yield 503
            return
        try:
            allowed = rate.spend() and (not live or self.live_rate.spend())
            yield None if allowed else 429
        finally:
            slots.release()


class BodyError(ValueError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class LocalHandler(SimpleHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(5)
        super().setup()
        self.read_timer = threading.Timer(self.server.read_deadline, self.expire_read)
        self.read_timer.daemon = True
        self.read_timer.start()

    def expire_read(self):
        try:
            self.request.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def finish(self):
        self.read_timer.cancel()
        super().finish()

    def handle(self):
        try:
            super().handle()
        except (ConnectionError, TimeoutError):
            # A timed-out or disconnected client has no response channel.
            pass

    def parse_request(self):
        if not super().parse_request():
            return False
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1 or hosts[0].lower() not in self.server.hosts:
            self.send_error(400, "Only local hosts are allowed")
            return False
        return True

    def send_head(self):
        self.read_timer.cancel()
        try:
            self.static_file = public_file(self.server.root, self.path)
        except (OSError, ValueError, RuntimeError):
            self.send_error(404)
            return None
        if self.path.partition("?")[0] == "/":
            self.path = "/index.html"
        return super().send_head()

    def translate_path(self, path):
        return str(self.static_file)

    def same_origin(self):
        origin = self.headers.get("Origin")
        site = self.headers.get("Sec-Fetch-Site")
        return (origin is None or origin == f"http://{self.headers['Host'].lower()}") and site in (None, "same-origin", "none")

    def token_matches(self, supplied):
        return self.matches_secret(supplied, self.server.api_token)

    @staticmethod
    def matches_secret(supplied, secret):
        return isinstance(supplied, str) and supplied.isascii() and hmac.compare_digest(supplied, secret)

    def authorized(self):
        if not self.same_origin():
            return False
        auth = self.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            return self.token_matches(auth[7:])
        # Cookies are sent automatically. Require browser evidence of a local navigation or fetch.
        if self.headers.get("Origin") is None and self.headers.get("Sec-Fetch-Site") not in ("same-origin", "none"):
            return False
        try:
            cookie = SimpleCookie(self.headers.get("Cookie", "")).get(self.server.cookie_name)
        except CookieError:
            return False
        return cookie is not None and self.token_matches(cookie.value)

    def read_body(self, limit, content_type=None):
        lengths = self.headers.get_all("Content-Length", [])
        if self.headers.get("Transfer-Encoding") is not None or len(lengths) > 1:
            raise BodyError(400, "Invalid request framing")
        if not lengths:
            if limit == 0:
                self.read_timer.cancel()
                return b""
            raise BodyError(411, "Content-Length is required")
        if not re.fullmatch(r"[0-9]{1,9}", lengths[0]):
            raise BodyError(400, "Invalid Content-Length")
        length = int(lengths[0])
        if length > limit:
            raise BodyError(413, "Request body is too large")
        if content_type and self.headers.get_content_type() != content_type:
            raise BodyError(415, "Unsupported content type")
        body = self.rfile.read(length)
        self.read_timer.cancel()
        if len(body) != length:
            raise BodyError(400, "Incomplete request body")
        return body

    @staticmethod
    def json_object(body):
        try:
            data = json.loads(body)
        except (ValueError, RecursionError):
            raise BodyError(400, "Invalid JSON") from None
        if not isinstance(data, dict):
            raise BodyError(400, "Expected a JSON object")
        return data
