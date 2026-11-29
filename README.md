# Sprachwelt

A language-learning arcade game. Characters and scenes are SVGs drawn by the F13 *espresso* model, rigged so they react to your answers. First lesson: German A2 (Goethe-Zertifikat), **"Die Bäckerei um die Ecke"**.

## Run it

```
cp .env.example .env      # add your F13 key (and optionally a Gradium key)
python server.py          # open the connection link printed in the terminal
```

| Page | What it is |
|---|---|
| `game.html` | The game: 5 quests, hearts, XP, combo, skill bars, boss fight, end screen |
| `director.html` | Scene Director demo: who's on stage, objects, expressions, with a decision log |
| `lab.html` | Reactions Lab: ways to animate espresso characters |

The connection link enables the local provider session for live drawing and voice. Open the new link after restarting the server. Use the same hostname and port from that link when opening the other pages.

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

## Voice

Characters speak through Gradium (natural German voices) when a key is configured; otherwise the game falls back to the best German voice the browser has. The current voice mode is shown as a badge in the header ("Voice: Gradium" / "Voice: browser").

**Setup (Big Berlin Hack):**
1. Sign in to [Gradium Studio](https://studio.gradium.ai) with your hackathon email, redeem the coupon in **Billing** (100k credits), then create an API key under **API Keys**.
2. Put it in `.env`:
   ```
   GRADIUM_API_KEY=gsk_...
   ```
3. Restart `python server.py` and open the printed connection link. Then open `/api/voice/test` on the same local origin to hear Frau Krüger's greeting.

Defaults: **Marlene** (`GRADIUM_VOICE_KRUEGER`) for Frau Krüger, **Mats** (`GRADIUM_VOICE_JONAS`) for Jonas — both German flagship voices from the Gradium catalog. Swap them by setting the vars in `.env`; browse more at https://studio.gradium.ai/voices/library. The key stays on the server (the browser only talks to `/api/tts`), and without a key the game still works with the browser's German voice and typing.

**Moods:** Gradium has no emotion parameter, so the server builds mood from its delivery controls. In the boss fight Krüger speaks with `mood:"boss"` → `temp: 1.2` (more dramatic, less flat) + `padding_bonus: -0.8` (sharper, punchier pacing); the browser fallback lowers the pitch instead. Want a completely different monster voice? Set `GRADIUM_VOICE_KRUEGER_BOSS` in `.env` to a German **character** voice from the voice library (filter: German + Character), or design a custom angry German voice with **Voice Design** and put its ID there.

**Free talk:** every question has a 🎤 button — talk directly to Frau Krüger in German (Gradium STT, browser recognition as fallback). She reacts to what she hears: clean German → she nods ("Verstanden: …"); English → she frowns and scolds you auf Deutsch; filler words or stutters ("ähm…", "ich ich…") → she gets mad, and during a boss fight she **punches** you for it.

## Boss fight

Triggered after 3 mistakes or at 0 health: the bakery clears out for a **1-vs-1 fight** — played with your ears and your voice, like the rest of the game.

- **The transformation:** the counter props physically slide away, Jonas leaves, the room darkens, and Frau Krüger slowly morphs into a bigger **monster baker** (`assets/cast/baker/monster.svg` — same face, wild hair, angry eyes, muscles, fists raised).
- **Three rounds** of grammar/listening questions. Win: back to the lesson with +2 health. Lose all your Mut: a retry round.
- **Audio duel (`js/battle.js`):** every mistake triggers her counter-attack — she SPEAKS German at you and you defend OUT LOUD (Gradium STT; quick buttons or typing if there is no mic):
  - *"Brezel. Essen oder nein?"* → answer **essen / nein** by ear
  - *"Das heißt: der Brötchen. Richtig oder falsch?"* → answer **richtig / falsch**
  - *"Sprich mir nach: Ich hätte gern drei Brötchen."* → **repeat it aloud** (stutters and „ähm“ count as hits)
  - Every wrong answer or silence = one hit (Mut −1). Sound waves visualize her voice (red) and yours (green); your SOUL heart pulses while you speak.
- **Audio:** the boss theme fades in and ducks under every spoken line (30% base, 12% while talking). The lesson music-box fades out for the fight and back in afterwards.

## Scoring

Grades depend only on answers, never on animation or voice timing. See the header of `js/scoring.js`:
- First-try correct gives full mastery and 10 XP plus a combo bonus; a correct answer after a mistake gives 40% mastery and 4 XP.
- 3 errors in one skill, or 0 hearts, triggers the boss fight. A win gives +2 hearts; a loss gives a practice round and restores you to at least 3 hearts.
- ★★★ needs at least 80% first try and no boss losses. ★★ needs at least 50% and at most 1 boss loss. Otherwise ★.
