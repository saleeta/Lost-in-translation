"""analytics.py against a stand-in ClickHouse HTTP endpoint: schema setup, batched JSONEachRow inserts, stats queries."""
import json, threading, time, unittest, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import analytics


class FakeClickHouse(BaseHTTPRequestHandler):
    log = []

    def do_POST(self):
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
        FakeClickHouse.log.append({"query": q.get("query", [""])[0], "database": q.get("database", [""])[0],
                                   "body": body, "auth": self.headers.get("Authorization", "")})
        out = json.dumps({"data": [{"verdict": "correct", "n": "3"}]}) if "FORMAT JSON" in q.get("query", [""])[0] else ""
        self.send_response(200); self.end_headers(); self.wfile.write(out.encode())

    def log_message(self, *a): pass


class AnalyticsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), FakeClickHouse)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.srv.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def wait_for(self, pred, timeout=5):
        end = time.time() + timeout
        while time.time() < end:
            if pred(): return True
            time.sleep(0.05)
        return False

    def test_schema_then_batched_inserts(self):
        FakeClickHouse.log.clear()
        ch = analytics.ClickHouse(self.url, "default", "secret", "lit_test", flush_s=0.2)
        self.assertTrue(self.wait_for(lambda: ch.ready))
        ch.track(kind="turn", session="s1", verdict="correct", said="Ich hätte gern vier Brutschen", meant="Ich hätte gern vier Brötchen",
                 detected_lang="de", mispronounced=["Brutschen"], hp=100)
        ch.track(kind="loss", session="s1", mistake="grammar", cost=34, hp=66)
        ch.track(kind="nonsense", session="s1")           # unknown kinds are dropped
        self.assertTrue(self.wait_for(lambda: any("INSERT" in r["query"] for r in FakeClickHouse.log)))
        create_db, create_table = FakeClickHouse.log[0], FakeClickHouse.log[1]
        self.assertIn("CREATE DATABASE IF NOT EXISTS lit_test", create_db["query"])
        self.assertIn("ENGINE = MergeTree", create_table["query"])
        self.assertTrue(create_db["auth"].startswith("Basic "))
        insert = next(r for r in FakeClickHouse.log if "INSERT" in r["query"])
        self.assertEqual(insert["database"], "lit_test")
        rows = [json.loads(line) for line in insert["body"].splitlines()]
        self.assertEqual([r["kind"] for r in rows], ["turn", "loss"])
        self.assertEqual(rows[0]["mispronounced"], ["Brutschen"])
        self.assertEqual(rows[1]["cost"], 34)

    def test_stats_queries_and_session_sanitising(self):
        FakeClickHouse.log.clear()
        ch = analytics.ClickHouse(self.url, database="lit_test", flush_s=0.2)
        out = ch.stats("abc'; DROP TABLE events; --")
        self.assertEqual(out["turns"], [{"verdict": "correct", "n": "3"}])
        selects = [r["query"] for r in FakeClickHouse.log if "FORMAT JSON" in r["query"]]
        self.assertTrue(any("quantile(0.95)(latency_ms)" in q for q in selects))
        self.assertTrue(any("ARRAY JOIN mispronounced" in q for q in selects))
        scoped = [q for q in selects if "session =" in q]
        self.assertTrue(scoped and all("session = 'abcDROPTABLEevents-'" in q and "';" not in q and "--" not in q for q in scoped))

    def test_off_without_url(self):
        self.assertIsNone(analytics.from_env(lambda k: ""))


if __name__ == "__main__":
    unittest.main()
