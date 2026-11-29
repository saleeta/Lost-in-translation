# 🥨 Lost in Translation

> *A speaking adventure in any language. Order your bread. Survive the baker.*

You walk into a Berlin bakery. Behind the counter stands **Frau Krüger**: sixty-something, flour on her apron, zero patience for your grammar. Your flatmate Jonas gave you a shopping list. All you have to do is ask for four bread rolls.

You say *"Ich will Brötchen"* without a *bitte*, and she raises an eyebrow. You say *"ähm… ähm…"* and she tells you her oven is getting cold. You say it in English and she sighs so hard the pretzels tremble. Make a third mistake and she **powers up into a golden-haired, rolling-pin-wielding super-baker** and starts throwing bread at you.

That's the lesson. You learn because you'd honestly rather not get hit by a Roggenbrot.

**Lost in Translation** is a voice-first language game. You don't tap multiple-choice buttons; you **talk**. The characters listen, judge, get annoyed, get sarcastic (in a way that's safe to say to a five-year-old), and react on screen and in their voice. It's built for every language and every level. German is simply the first country we got lost in.

---

## Why it's fun (and why it works)

- **You speak, they answer.** The whole game is one conversation box at the bottom of the screen. The character's line, then yours, then theirs, with your words appearing live as you speak.
- **Mistakes have consequences you can hear.** 100 HP. Small talk or silly requests cost 20, making her wait costs 10, getting stuck in *ähm* costs 20, mispronouncing costs 15, a wrong word costs 25 and a grammar mistake costs 34. Her face goes annoyed → grumpy → angry, and her voice gets sharper with every mistake.
- **Three strikes and it's a boss fight.** The cheerful shop music dies into silence. Then the fight theme hits as she transforms: hair rising strand by strand and turning gold, golden baking utensils in her fists, a Street Fighter guard, bouncing from foot to foot. Answer by voice to block her bread barrage.
- **She's sarcastic, never mean.** *"Wow. Sogar richtig!"* (Wow. Even correct!) is about as rude as it gets. Every line is short, simple and at your level.
- **Honest feedback.** If you said *"Brutschen"*, the game heard *"Brutschen"*, not a politely auto-corrected *"Brötchen"*. You get a pronunciation tip, not a participation trophy.
- **A translate toggle.** Flip it on and every line gets an English translation. Your *wrong* German gets a literal translation that sounds exactly as wrong as it was.

---

## Built for every language, every level

The game engine has no idea it's teaching German. Everything language-specific lives in **content files**:

| File | What it holds |
|---|---|
| `content/<lang>-<level>-<scene>.js` | The scene, quests, expected answers, known mistakes, the boss fight, and the CEFR level |
| `content/<lang>-<level>-<scene>.cast.js` | The characters: personality, voice mood, every authored line, the world (what the shop sells) |
| `content/<lang>-<level>-<scene>.assets.js` | Which F13 drawings the scene uses |

A new language or level is a new set of content files, not a new app. The first course is German, from **A0** (animal silhouettes and animal fusions) through **A1** (prepositions: *Wo ist der Hund?*) to **A2** (the bakery). The lesson map already shows the next stories: the flat viewing, the doctor, the U-Bahn, the birthday party and the first day at work.

---

## Under the hood: a small team of agents

Every turn you take is handled by a pipeline of specialised agents. Each has one job, a hard time budget and a fallback, so the conversation never stalls.

```
 you speak
    │
    ▼
 🎧 Listener (in the browser) ── speech or noise? finished talking? stuck in "ähm"?
    │  recording + metrics
    ▼
 👂 Understanding agent ─────── what you *actually* said: language, exact words, pronunciation slips
    │
    ▼
 ⚖️ Grammar referee ─────────── exact answer or a known mistake? graded instantly, no AI needed
    │  (anything unexpected ↓)
    ▼
 🧑‍🍳 Character agent ─────────── Frau Krüger herself: persona, memory, mood, what she asked you
    │  reply + emotion + judgement
    ▼
 🛡️ Level guard ─────────────── is every word inside your level? if not: simplify, or use an authored line
    │
    ▼
 🎬 Director ─── 🗣️ Voice (Gradium) · 😠 Face (Rive) · 🥐 Props (F13) · 🌍 Translator · ❤️ Health
```

| Agent | Where | What it decides |
|---|---|---|
| **Listener** | `js/listen.js` | Turn-taking, hesitation and noise rejection, entirely in the browser |
| **Understanding agent** | `/api/understand` (Gemini) | Hears your recording: language, verbatim words, intended words, mispronounced words with tips |
| **Grammar referee** | `js/turn.js` | Deterministic grading of the lesson's expected answers and known mistakes: fair, repeatable, instant |
| **Scene agent** | `/api/agent` (Gemini) | Does your request make sense *here*? (A latte in a bakery? Fine. A giraffe? Sarcasm.) |
| **Character agent** | `js/character-agent.js` → `/api/character` (Gemini) | Frau Krüger's reply, emotion and intensity, a judgement of your turn, and her patience (0–100) |
| **Level guard** | `content/*.cast.js` `validate()` | Unchecked text is never spoken: every word must belong to the level |
| **Translator** | `/api/translate` (Gemini) | English for everyone; a literal (and wrong-sounding) translation for your mistakes |
| **Director** | `director.js` | Who's on stage, which face, which prop, when to speak, how annoyed everyone is |
| **Image agent** | `stage.js` + `/api/draw` (F13) | Prepared art when we have it, a live F13 drawing when you ask for something unexpected |
| **Voice** | `js/voice.js` → `/api/tts` (Gradium) | Every spoken line, with delivery that matches the character's mood |

**Orchestration rules** (the boring part that makes it feel fast):
- **Time budgets everywhere.** The character gets about 1.5 s to be witty; if the model is slower, a hand-written sarcastic line takes its place. Nobody waits on an AI.
- **Instant paths first.** Silence, noise, exact answers and known mistakes never touch a model.
- **Single-flight and caching.** Identical requests in flight share one upstream call, and every voice line, translation and agent answer is cached.
- **Warm-up.** While you're on the title page, the game quietly prepares the characters' scripted lines and stock reactions, so the first real line plays immediately.
- **Graceful fallback.** No model key or no network? Rule-based judging and authored lines keep the game fully playable, just less chatty.

---

## Staying inside your level

A beginner shouldn't meet the subjunctive in their first bakery. Three layers keep every line at your level:

1. **The brief.** The character agent is told her level, place and style: very simple German, at most two sentences of at most six words, like talking to a five-year-old.
2. **The guard.** Every generated reply is checked word by word against the level's vocabulary: every word in the lesson's dialogue and answers, the characters' authored lines and the shop's menu. Any word outside that set means the agent is asked once to *"say it simpler"*. If it still misses, an authored line from the cast file is spoken instead.
3. **The checker.** `npm --prefix tools run check:level` verifies offline that every authored line in the content files uses only the level's language (the lesson's own words plus a small A1/A2 core list), and that every planned drawing exists and is valid.

---

## How it listens

Speech recognition that politely "fixes" your mistakes is useless for learning, so listening is split into two jobs.

**In the browser (`js/listen.js`, Web Audio, no server):**
- **Calibrates** to your room's noise floor first.
- Tells **speech from noise**: energy above the adaptive floor, energy in the voice band, low spectral flatness and a periodic pitch. Fans, traffic, clicks and music fail these tests.
- Detects the **end of your turn** (0.8 s of silence after speech), so conversation flows without a push-to-talk button.
- Spots **hesitation**: filled pauses (*ähhh*: steady pitch with an unchanging spectrum for ≥ 0.4 s), long pauses mid-sentence, and not starting at all.
- Shows a **live caption** while you talk.

**On the server:**
- **Gradium speech-to-text** produces the transcript.
- The **understanding agent** then listens to the *recording itself*. It decides from the sounds whether you spoke English or German, and writes down **what you actually said, spelled the way it sounded**. Your intended words go in a separate field, and mispronounced words come back with a tip. The recogniser's guess is treated as untrusted, because recognisers love to assume the right answer.

The outcome: English is caught as English, "Brutschen" stays "Brutschen", and grammar is judged on what you *meant* while the transcript shows what you *said*.

---

## Voices: all Gradium

Every character speaks through **Gradium**:

| Who | Voice | Personality in the delivery |
|---|---|---|
| Frau Krüger | Marlene (German, female) | Calm at first, then faster and more clipped with each mistake (`annoyed1-3`) |
| Jonas | Mats (German, male) | Sparky, laid-back flatmate |
| Boss Krüger | Angry Matriarch (older German woman) | Sharper, punchier pacing as her anger climbs through 5 levels |

Gradium has no emotion knob, so the server builds moods from delivery controls: temperature for drama, `padding_bonus` for punch. The API key never leaves the server.

## Art: all F13, animated in Rive

- **Every image** (characters, the bakery, the breads, the props) is drawn by the **F13 *espresso*** model as clean SVG. Anything you ask for that isn't prepared gets drawn live.
- Characters are rigged in **Rive** with nine emotions: neutral, happy, confused, surprised, sorry, thinking, annoyed, grumpy and angry. They have state machines for talking, blinking and rage.
- The **boss** is Frau Krüger herself, not a different drawing. Her hair strands rise one by one and turn gold, her arms are a two-bone Rive rig holding golden utensils in a fighting guard, and the gloom, embers, cracks and red-eyed fury are all driven by a single `rage` input.
- Build pipeline: `tools/rive_build_*.mjs` → `rive-mcp-server` → `assets/rive/*.riv`.

## Memory: ClickHouse

Every answer you give, every bit of health you lose, every boss fight and every agent call streams into **ClickHouse**:

- **Learning analytics.** Where your health goes (grammar? *ähm*? making her wait?), which words you keep mispronouncing, how often you slip into English, and your boss record. Open **📊 Learning stats** on the lesson page to see it.
- **Agent observability.** Every call to every agent is timed, so the stats show calls, p50 and p95 latency, and success rate per agent. That's how we keep the conversation real-time.
- **Never in the way.** Events are queued in memory and written in batches (`JSONEachRow` over ClickHouse's HTTP interface) by a background thread. If ClickHouse is down or not configured, the game plays exactly the same.
- **Schema:** one `MergeTree` table, `events`, partitioned by month and ordered by `(kind, lesson, ts)`, with a 180-day TTL. Mispronounced words are an `Array(String)` that `ARRAY JOIN` turns into a practice list, and latencies come from `quantile()`.

Configure it with `CLICKHOUSE_URL`, `CLICKHOUSE_USER` and `CLICKHOUSE_PASSWORD` in `.env` (ClickHouse Cloud: `https://<host>:8443`), or run one locally with `docker compose up -d clickhouse`. The database and table are created automatically.

## Brains: Gemini, for the agents only

Gemini is the language model behind the agents (understanding, scene judgement, Frau Krüger's replies, translation), using structured JSON output for every call. It doesn't draw and it doesn't speak.

---

## Run it

```bash
cp .env.example .env     # add your F13, Gradium and Gemini keys
python server.py         # then open the connection link it prints
```

| Page | What it is |
|---|---|
| `game.html` | The game: title screen → lesson map → lessons → boss fights |
| `director.html` | Scene Director demo, with a decision log of who's on stage and why |
| `lab.html` | Reactions Lab: experiments in animating F13 characters |

The local server serves the game, keeps every API key on the server, and only answers browser pages that opened its one-time connection link (HttpOnly cookie, same-origin checks).

**Checks**

```bash
python -m pytest tests/                          # server (auth, limits, endpoints) + ClickHouse pipeline
npm --prefix tools ci --ignore-scripts
npm --prefix tools run check:level               # content: level vocabulary + drawings
```

---

## Project map

| Path | Owns |
|---|---|
| `js/game.js` | Lesson flow, title and lesson pages, health, impatience, conversation turns |
| `js/scoring.js` | Pure scoring: HP costs per mistake type, the three-strike boss trigger, stars |
| `js/listen.js` | Turn-taking, noise rejection, hesitation detection (Web Audio) |
| `js/agents.js` · `js/character-agent.js` · `js/turn.js` | The agent team and its time budgets |
| `js/boss.js` · `js/boss-fx.js` | The boss fight: transformation, music, bread barrage, K.O. |
| `js/voice.js` · `js/translate.js` · `js/dialogue.js` | Voices, the translate toggle, the conversation box |
| `director.js` · `stage.js` | What happens on stage, where props go and how big they are |
| `content/` | Everything language- and level-specific |
| `server.py` · `analytics.py` | Static files, auth, the provider endpoints (F13, Gradium, Gemini), and the ClickHouse event pipeline |
| `tools/` | Asset generation (F13), Rive rig builders, the level checker |

---

## Coming soon

Things we're building next. They're not in the game yet:

- **More languages.** Spanish, French and Italian courses on the same engine.
- **The locked Berlin stories.** The flat viewing, the doctor, the U-Bahn, the party, the first day at work.
- **B1 and up.** Longer conversations and a pickier Frau Krüger.
- **Progress across sessions.** Your weak spots follow you to the next lesson.

---

*Made with flour, sarcasm and a suspicious amount of bread at the Big Berlin Hack.* 🥖
