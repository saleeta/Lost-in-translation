# Conversation architecture

```
 learner speaks/types
        │
        ▼
 js/listen.js ── speech vs noise, end of turn, hesitation (ähm, pauses)
        │  {status, transcript, metrics}
        ▼
 js/agents.js · judgeTurn ──────────────────────────────────────────────┐
        │                                                                │
        ├─ js/turn.js (instant, deterministic)                           │
        │    noise / silence / unclear → reply without a model call      │
        │    exact lesson answer or known grammar mistake → graded here  │
        │                                                                │
        └─ js/character-agent.js · CharacterAgent('krueger')             │
             persona   ← content/de-a2-bakery.cast.js (personality, style, examples)
             world     ← place, what it sells, what is typical there
             memory    ← last 8 exchanges, what is on the counter
             mood      ← patience 0–100 (drops off-track, recovers on good turns)
             task      ← what she asked, what is expected
                 │ POST /api/character  (server.py → Gemini, structured JSON)
                 ▼
             {reply, emotion, intensity, judgement{answersTask, sensible, grammarIssue, category},
              patienceDelta, item, itemValid, itemSizeCm, feedback}
                 │ guardrails: German, short, allowed emotion; too hard → asked once to simplify
                 ▼
        verdict (correct · onPurpose · wrong · deviation · unclear) + her line, emotion, mood
        │
        ├─ js/game.js       hearts / XP / feedback for the learner (English)
        ├─ director.js      speaks the line, swaps her expression (emotion → 6 drawings)
        ├─ stage.js         shows the item she talks about (prepared art or live espresso drawing)
        └─ js/voice.js      every voice is Gradium: her annoyance and the boss anger come from Gradium delivery settings
```

## Who decides what

| Decision | Owner | Why |
|---|---|---|
| Was anything said? Noise? Done talking? Stuck? | `listen.js` | Signal processing, instant |
| Exact lesson answer / known grammar mistake | `turn.js` | Fair, repeatable scoring |
| Everything else said (free talk, odd requests, jokes, rudeness) | `CharacterAgent` (model) | Needs understanding, not rules |
| What she says and how she feels | `CharacterAgent` (model) | In character, refers to what you said, varies |
| Her mood over the conversation | `CharacterAgent` state | Patience changes every turn |
| Item validity and size | `CharacterAgent` (model) → `stage.js` | "A latte in a bakery? Fine." |

## Fallback

Without a model key, or if the model doesn't answer within 3.5 s, `CharacterAgent.fallback()` uses the rule judge and the
written lines from the cast file, in the same output shape, so the game behaves the same, only less varied.

## Configuration (`.env`)

```
GEMINI_API_KEY=...          # the agents (language model only: judging, understanding, her replies, translation)
GEMINI_MODEL=gemini-3.5-flash-lite
GRADIUM_API_KEY=...         # all voices (Frau Krüger, Jonas, the boss) + speech-to-text
F13_API_KEY=...             # all images (prepared art and live drawings)
```

## Adding a character or a level

New character: add persona + example lines to the level's cast file; `CharacterAgents.get('<id>')` does the rest.
New level: new content, cast and assets files with the same shape; the agents read the place, menu and level from them.
