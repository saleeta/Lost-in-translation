import http.client
import json
from pathlib import Path
import socket
import tempfile
import threading
import unittest
from unittest.mock import patch

from local_http import LocalServer, RateLimit
import server


class LocalHTTPTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        (root / "game.html").write_text("Game fixture", encoding="utf-8")
        (root / ".env").write_text("Private fixture", encoding="utf-8")
        (root / "assets").mkdir()
        (root / "assets" / "test.svg").write_text("<svg/>", encoding="utf-8")
        (root / "assets" / "notes.txt").write_text("Internal fixture", encoding="utf-8")
        self.server = LocalServer(("127.0.0.1", 0), server.Handler, root=root,
                                  workers=3, draw_workers=1, providers=1, read_deadline=0.5)
        self.port = self.server.server_address[1]
        self.bearer = {"Authorization": f"Bearer {self.server.api_token}"}
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()
        self.addCleanup(self.stop_server, thread)

    def stop_server(self, thread):
        self.server.shutdown()
        thread.join()
        self.server.server_close()

    def request(self, method, url, *, body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=2)
        try:
            connection.request(method, url, body=body, headers=headers or {})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def post_json(self, url, data, headers=None):
        return self.request("POST", url, body=json.dumps(data),
                            headers={"Content-Type": "application/json", **(headers or {})})

    def test_only_public_files_are_served(self):
        self.assertEqual(self.request("GET", "/game.html?version=1")[2], b"Game fixture")
        status, headers, _ = self.request("HEAD", "/assets/%74est.svg")
        self.assertEqual(status, 200)
        self.assertIn("sandbox", headers["Content-Security-Policy"])
        self.assertEqual(self.request("GET", "/assets/notes.txt")[0], 404)
        for method in ("GET", "HEAD"):
            self.assertEqual(self.request(method, "/.env")[0], 404)
            self.assertEqual(self.request(method, "/assets/")[0], 404)
        self.assertEqual(self.request("GET", "/game.html", headers={"Host": "example.invalid"})[0], 400)

    def test_connection_enables_provider_calls(self):
        self.assertFalse(json.loads(self.request("GET", "/api/voice/status")[2])["connected"])
        self.assertEqual(self.request("GET", "/api/voice/test")[0], 401)
        self.assertEqual(self.post_json("/api/draw", {"prompt": "a bread roll"})[0], 401)
        code = self.server.connection_code
        self.assertEqual(self.post_json("/api/draw", {"prompt": "a bread roll"},
                                        {"Authorization": f"Bearer {code}"})[0], 401)
        status, headers, _ = self.post_json("/connect", {"token": code})
        self.assertEqual(status, 200)
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        self.assertIn("SameSite=Strict", headers["Set-Cookie"])
        cookie = {"Cookie": headers["Set-Cookie"].split(";", 1)[0]}
        self.assertEqual(self.post_json("/api/draw", {"prompt": "a bread roll"}, cookie)[0], 401)
        session = {**cookie, "Sec-Fetch-Site": "same-origin"}
        self.assertTrue(json.loads(self.request("GET", "/api/voice/status", headers=session)[2])["connected"])
        with patch.object(server, "draw", return_value="<svg/>") as draw:
            self.assertEqual(self.post_json("/api/draw", {"prompt": "a bread roll"}, session)[0], 200)
            self.assertEqual(self.post_json("/api/draw", {"prompt": "a bread roll"},
                                            {**session, "Origin": "https://example.invalid"})[0], 401)
            draw.assert_called_once_with("a bread roll")

    def test_provider_body_and_concurrency_limits(self):
        with patch.object(server, "draw", return_value="<svg/>") as draw:
            self.assertEqual(self.post_json("/api/draw", {"prompt": "a" * 4096}, self.bearer)[0], 413)
            with self.server.draw_workers:
                self.assertEqual(self.post_json("/api/draw", {"prompt": "a bread roll"}, self.bearer)[0], 503)
                self.assertEqual(self.request("GET", "/game.html")[0], 200)
            with self.server.providers:
                self.assertEqual(self.request("GET", "/api/voice/test", headers=self.bearer)[0], 503)
            self.server.draw_rate = RateLimit(1, 0)
            self.assertEqual(self.post_json("/api/draw", {"prompt": "a bread roll"}, self.bearer)[0], 200)
            self.assertEqual(self.post_json("/api/draw", {"prompt": "a cake"}, self.bearer)[0], 429)
            draw.assert_called_once_with("a bread roll")

    def test_worker_capacity_and_idle_deadline(self):
        with self.server.workers, self.server.workers, self.server.workers:
            # Some TCP stacks reset a connection closed with unread request bytes.
            try:
                status = self.request("GET", "/game.html")[0]
            except ConnectionError:
                pass
            else:
                self.assertEqual(status, 503)
        with socket.create_connection(("127.0.0.1", self.port), timeout=2) as idle:
            self.assertEqual(idle.recv(1), b"")
        self.assertEqual(self.request("GET", "/game.html")[0], 200)

    def test_authorized_voice_and_empty_live_token_request(self):
        with patch.object(server, "GRADIUM_KEY", "fixture"), patch.object(server, "GEMINI_KEY", "fixture"), \
                patch.object(server, "gradium_stt", return_value="Hallo") as stt, \
                patch.object(server, "live_token", return_value={"token": "fixture"}) as live:
            audio = {"Content-Type": "audio/wav", **self.bearer}
            response = self.request("POST", "/api/stt", body=b"audio fixture", headers=audio)
            self.assertEqual(json.loads(response[2]), {"text": "Hallo"})
            stt.assert_called_once_with(b"audio fixture")
            self.assertEqual(self.request("POST", "/api/live/token", headers=self.bearer)[0], 200)
            live.assert_called_once()

    def test_all_provider_posts_require_authentication(self):
        for endpoint in server.POST_LIMITS:
            with self.subTest(endpoint=endpoint):
                self.assertEqual(self.request("POST", endpoint)[0], 401)

    def test_only_loopback_can_be_bound(self):
        with self.assertRaises(ValueError):
            LocalServer(("0.0.0.0", 0), server.Handler, root=self.server.root)
