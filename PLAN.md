# Sprachwelt: level plan

A language-learning game. You pick a language and a CEFR level (A1–C2), then play through a story-driven map of levels. Each level is one real-life scenario made of **mini quests**. Characters and scenes are SVGs drawn by the espresso model, and the people in them **react** to your answers.

First course: **German, A2**, aligned with the **Goethe-Zertifikat A2**.

---

## How A2 is mapped to Goethe

The Goethe-Zertifikat A2 tests four modules, and every level trains at least two of them:

| Module | Exam task (simplified) | In-game mechanic |
|---|---|---|
| **Lesen** | short texts: notes, ads, signs, emails | read a note, flyer or sign in the scene, then answer |
| **Hören** | announcements, short dialogues, phone messages | the character speaks (browser text-to-speech); the text stays hidden until you answer |
| **Schreiben** | short messages (SMS, email) | sentence building with word tiles |
| **Sprechen** | asking and answering in everyday situations, planning together | picking what to say in dialogue; later: microphone input |

Goethe A2 topic areas covered: Einkaufen, Essen & Trinken, Wohnen, Gesundheit, Verkehr & Orientierung, Freizeit & Feste, Arbeit.

A2 grammar covered: Akkusativ/Dativ, Wechselpräpositionen, Perfekt (haben/sein), Modalverben, Komparativ, Nebensätze mit *weil/dass*, reflexive Verben, trennbare Verben.

---

## Story frame: "Neu in Berlin"

You just moved into a WG (flat share) in Berlin-Neukölln. Your flatmate **Jonas** keeps sending you on errands. Each level is a place in the Kiez, and each place has its own character who reacts to you.

## The A2 map

| # | Level | Goethe topic | Grammar focus | Mini quests | Fun mechanic |
|---|---|---|---|---|---|
| 1 | **Die Bäckerei um die Ecke** 🥨 *(playable)* | Einkaufen, Essen | Akkusativ (ein/eine/einen, kein-), *hätte gern*, Komparativ *gern → lieber*, Perfekt | 1. Jonas' note (Lesen) · 2. Order like a pro · 3. Sold out! (Hören) · 4. Pay the exact amount · 5. Small talk | Items appear on the counter as you order them. Count real coins. Frau Krüger frowns or nods. |
| 2 | **Die WG-Besichtigung** 🛋 | Wohnen | Wechselpräpositionen (Dativ vs. Akkusativ), Adjektivendungen | 1. Decode a flat ad (WG, qm, NK, warm) · 2. Tour the room: *Wo steht…?* · 3. Move the furniture *wohin?* · 4. Write a reply to the landlord | Drag furniture into the room as the new flatmate tells you. Wrong spot = she sighs. |
| 3 | **Hatschi! Beim Arzt** 🤒 | Gesundheit | *Mir tut … weh*, Modalverben *sollen/dürfen*, reflexive Verben | 1. Phone the practice for an appointment (Hören) · 2. Fill the patient form · 3. Tap where it hurts on your body · 4. Understand the instructions | Tap body parts on the character (the SVG parts are labeled). The doctor's reactions vary. |
| 4 | **Verloren in der U-Bahn** 🚇 | Verkehr, Orientierung | Dativ-Präpositionen (*mit, zu, von, an … vorbei*), Uhrzeiten | 1. Platform announcement: delay! (Hören) · 2. Ask a stranger the way · 3. Read the ticket machine · 4. Follow directions on a map | Route-finding on a mini map. A grumpy Berliner reacts to your politeness level. |
| 5 | **Die Geburtstagsparty** 🎉 | Freizeit, Feste | *weil/dass* clauses, Dativ with *schenken*, Perfekt storytelling | 1. Accept or decline an invitation (Schreiben) · 2. Pick gifts that match the guests' hobbies · 3. Party small-talk chain · 4. Tell what you did last weekend | The conversation gets awkward with each wrong answer. Guests drift away or laugh along. |
| 6 | **Der erste Arbeitstag** 💼 | Arbeit | Perfekt (experience), formal register, Termine | Boss level: one mini task per Goethe module, Lesen → Hören → Schreiben → Sprechen | Pass it to earn an **"A2 geschafft"** badge and unlock B1. |

Each level has:
- **5 hearts.** A wrong answer costs one, and the character reacts. You retry the same step, so every mistake turns into a lesson.
- **Stars** based on mistakes, and **XP** that is higher for first-try answers.
- **A "Merken" review** at the end: the grammar rule behind each mistake you made.

## Characters that react

espresso draws people with labeled parts (`eye`, `eyebrow`, `mouth`, `face`, `hair`, `arm`, …). The game rigs those parts at runtime:
- **Idle:** breathing and blinking.
- **Talking:** the mouth moves while text-to-speech plays.
- **Correct:** nod, raised eyebrows, a little bounce, and a line such as "Genau!".
- **Wrong:** head shake, frowning eyebrows, a flat mouth, and a line such as "Wie bitte?".

**Rive path (later):** for main characters, import the generated SVG into the Rive editor, add bones and a state machine with `talk`, `correct` and `wrong` inputs, and swap it into the character adapter (`createCharacter` in `app.js`). The game only calls `idle / talk / react`, so nothing else changes.

## Next languages

The same engine and level format can host other courses: Spanish (DELE), French (DELF) and Italian (CELI). Each needs its own authored content, because quests are handwritten so the answers are reliably correct.
