"""Learning analytics and agent observability in ClickHouse.

Every conversation turn, every lost bit of health, every boss fight and every agent call becomes one row in
ClickHouse. The game never waits for it: events are queued in memory and a background thread writes them in
batches over ClickHouse's HTTP interface (JSONEachRow). If ClickHouse is not configured or unreachable, the game
plays exactly the same and the events are dropped.

Configuration (.env):
    CLICKHOUSE_URL=http://localhost:8123     # ClickHouse HTTP endpoint (ClickHouse Cloud: https://<host>:8443)
    CLICKHOUSE_USER=default
    CLICKHOUSE_PASSWORD=
    CLICKHOUSE_DATABASE=lost_in_translation
"""
import base64, json, queue, threading, time, urllib.parse, urllib.request
from datetime import datetime, timezone

TABLE = "events"
SCHEMA = f"""
CREATE TABLE IF NOT EXISTS {{db}}.{TABLE} (
    ts             DateTime64(3, 'UTC'),
    session        String,
    lesson         LowCardinality(String),
    language       LowCardinality(String),
    level          LowCardinality(String),
    kind           LowCardinality(String),       -- turn | loss | boss | agent
    verdict        LowCardinality(String),       -- correct | wrong | deviation | unclear | silence | ...
    mistake        LowCardinality(String),       -- grammar | wrong | pronunciation | umm | waiting | smalltalk | silly
    hp             Int16,
    cost           Int16,
    said           String,                       -- what the learner said (verbatim)
    meant          String,                       -- what they meant to say
    detected_lang  LowCardinality(String),       -- language heard in the recording
    mispronounced  Array(String),                -- words said wrongly
    agent          LowCardinality(String),       -- which agent / endpoint answered
    latency_ms     UInt32,
    ok             UInt8,
    detail         String
) ENGINE = MergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (kind, lesson, ts)
TTL toDateTime(ts) + INTERVAL 180 DAY
"""
FIELDS = {"session": str, "lesson": str, "language": str, "level": str, "kind": str, "verdict": str, "mistake": str,
          "hp": int, "cost": int, "said": str, "meant": str, "detected_lang": str, "mispronounced": list,
          "agent": str, "latency_ms": int, "ok": int, "detail": str}
KINDS = {"turn", "loss", "boss", "agent"}


class ClickHouse:
    def __init__(self, url, user="default", password="", database="lost_in_translation", flush_s=2.0, max_queue=5000):
        self.url, self.db = url.rstrip("/"), database
        self.auth = "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()
        self.q = queue.Queue(maxsize=max_queue)
        self.flush_s = flush_s
        self.ready = False
        self.error = ""
        threading.Thread(target=self._run, name="clickhouse-writer", daemon=True).start()

    # ---- raw HTTP ----
    def query(self, sql, body=None, timeout=5, use_db=True):
        params = urllib.parse.urlencode({"query": sql, **({"database": self.db} if use_db else {})})
        req = urllib.request.Request(f"{self.url}/?{params}", data=body if body is not None else b"", method="POST",
                                     headers={"Authorization": self.auth, "Content-Type": "text/plain; charset=utf-8"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read().decode("utf-8")

    def select(self, sql, timeout=5):
        """Run a SELECT and return rows as dicts."""
        out = self.query(sql.rstrip().rstrip(";") + " FORMAT JSON", timeout=timeout)
        return json.loads(out).get("data", [])

    def setup(self):
        self.query(f"CREATE DATABASE IF NOT EXISTS {_sql_str(self.db)}", use_db=False)
        self.query(SCHEMA.format(db=_sql_str(self.db)))
        self.ready, self.error = True, ""

    # ---- events ----
    def track(self, **event):
        """Queue one event; never blocks and never raises."""
        row = {"ts": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]}
        for k, cast in FIELDS.items():
            v = event.get(k)
            if v is None: continue
            try:
                row[k] = [str(x)[:60] for x in v][:20] if cast is list else cast(v)
            except (TypeError, ValueError):
                continue
            if isinstance(row[k], str): row[k] = row[k][:400]
        if row.get("kind") not in KINDS: return
        try: self.q.put_nowait(row)
        except queue.Full: pass

    def _run(self):
        while True:
            if not self.ready:
                try: self.setup()
                except Exception as e:
                    self.error = str(e) or type(e).__name__
                    time.sleep(10); continue
            batch = []
            try: batch.append(self.q.get(timeout=self.flush_s))
            except queue.Empty: continue
            while len(batch) < 1000:
                try: batch.append(self.q.get_nowait())
                except queue.Empty: break
            body = "\n".join(json.dumps(r, ensure_ascii=False) for r in batch).encode("utf-8")
            try:
                self.query(f"INSERT INTO {TABLE} FORMAT JSONEachRow", body=body, timeout=10)
            except Exception as e:
                self.error, self.ready = str(e) or type(e).__name__, False   # reconnect (and re-create the schema) next round

    # ---- the questions the game asks ----
    def stats(self, session=""):
        """Learning analytics for one session (or everyone) plus how fast each agent is."""
        where = f"session = '{_sql_str(session)}'" if session else "1"
        return {
            "turns": self.select(f"SELECT verdict, count() AS n FROM {TABLE} WHERE kind = 'turn' AND {where} GROUP BY verdict ORDER BY n DESC"),
            "mistakes": self.select(f"SELECT mistake, count() AS n, sum(cost) AS hp_lost FROM {TABLE} WHERE kind = 'loss' AND {where} "
                                    f"GROUP BY mistake ORDER BY hp_lost DESC LIMIT 8"),
            "mispronounced": self.select(f"SELECT word, count() AS n FROM {TABLE} ARRAY JOIN mispronounced AS word "
                                         f"WHERE kind = 'turn' AND {where} GROUP BY word ORDER BY n DESC LIMIT 8"),
            "english_slips": self.select(f"SELECT count() AS n FROM {TABLE} WHERE kind = 'turn' AND detected_lang = 'en' AND {where}"),
            "bosses": self.select(f"SELECT verdict AS result, count() AS n FROM {TABLE} WHERE kind = 'boss' AND {where} GROUP BY verdict"),
            "agents": self.select(f"SELECT agent, count() AS calls, round(quantile(0.5)(latency_ms)) AS p50_ms, "
                                  f"round(quantile(0.95)(latency_ms)) AS p95_ms, round(avg(ok) * 100, 1) AS success_pct "
                                  f"FROM {TABLE} WHERE kind = 'agent' AND ts > now() - INTERVAL 1 DAY GROUP BY agent ORDER BY calls DESC"),
        }


def _sql_str(s):
    """Keep only what a session id / database name can contain (letters, digits, single dashes, underscores)."""
    out = "".join(ch for ch in str(s)[:64] if (ch.isascii() and ch.isalnum()) or ch in "-_")
    while "--" in out: out = out.replace("--", "-")
    return out


def from_env(env_get):
    url = env_get("CLICKHOUSE_URL")
    if not url: return None
    return ClickHouse(url, env_get("CLICKHOUSE_USER") or "default", env_get("CLICKHOUSE_PASSWORD") or "",
                      env_get("CLICKHOUSE_DATABASE") or "lost_in_translation")
