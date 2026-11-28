# Sprachwelt

A language-learning arcade game. Characters and scenes are SVGs drawn by the F13 *espresso* model, rigged so they react to your answers. First lesson: German A2 (Goethe-Zertifikat), **"Die Bäckerei um die Ecke"**.

## Run it

```
cp .env.example .env      # add your F13 key (and optionally a Gradium key)
python server.py          # → http://localhost:8642/game.html
```

| Page | What it is |
|---|---|
| `game.html` | The game: 5 quests, hearts, XP, combo, skill bars, boss fight, end screen |
| `director.html` | Scene Director demo: who's on stage, objects, expressions, with a decision log |
| `lab.html` | Reactions Lab: ways to animate espresso characters |

## How it fits together

| File | Owns |
|---|---|
| `js/game.js` | Lesson flow, quest steps (note, choice, gap, tiles, listen, pay, speak), HUD, side panel, end screen |
| `js/scoring.js` | Pure scoring: hearts, XP, mastery, stars, boss triggers, answer checking (formula documented at the top) |
| `js/boss.js` | "Frau Krüger und die letzte Brezel": three arcade phases, fight music, punches, K.O. screen, practice round |
| `js/voice.js` | Gradium TTS/STT through the server, falling back to the browser's voice, then text only |
| `content/de-a2-bakery.js` | All lesson content: scene, quests, grammar points, boss lines. Add new levels as new content files |
| `director.js` | Decides what happens on stage per line (cast, objects, expressions) |
| `stage.js` | Decides where objects go, how big, how they move |
| `rig.js` | Animates characters from their labeled SVG parts; keeps expressions consistent |
| `server.py` | Static files plus `/api/draw` (espresso), `/api/tts` and `/api/stt` (Gradium) |

The game talks to the scene only through `showLine`, `react`, `enter`/`leave` and `questResult`.

## Voice (optional)

Set `GRADIUM_API_KEY` in `.env` and restart the server. Characters then speak with Gradium's German voices (Jule for Frau Krüger, Arne for Jonas), and spoken answers are transcribed by Gradium. The key never reaches the browser. The game's own rules grade what you said; a transcript isn't treated as a pronunciation score. Without a key, the browser's German voice and speech recognition are used, and typing always works.

## Boss fight

- **Audio:** `assets/audio/boss-theme.mp3` loops during the fight and `assets/audio/punch.mp3` plays on every punch (both git-ignored; add your own files). The music stays in the background so the talking comes first: 18% volume normally, 6% while a character speaks, 2% while you record. It fades out at the end and follows the mute button.
- **Punches:** Frau Krüger punches you if you're stuck (7 s with no input while answering; talking into the mic counts as input), say a filler word or stutter ("äh", "ähm", "umm", "ich ich"), answer wrong, or run out of time. Each punch adds a little cartoon blood at the screen edges.
- **3 punches = K.O.:** a K.O. screen, then a short practice round on your mistakes, then fight again or go back to the quest.

## Scoring

Grades depend only on answers, never on animation or voice timing. See the header of `js/scoring.js`:
- First-try correct gives full mastery and 10 XP plus a combo bonus; a correct answer after a mistake gives 40% mastery and 4 XP.
- 3 errors in one skill, or 0 hearts, triggers the boss fight. A win gives +2 hearts; a loss gives a practice round and restores you to at least 3 hearts.
- ★★★ needs at least 80% first try and no boss losses. ★★ needs at least 50% and at most 1 boss loss. Otherwise ★.
