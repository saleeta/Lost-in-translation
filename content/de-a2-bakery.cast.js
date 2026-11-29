/* Characters of Level 1 (German A2, bakery): personality, voice mood, and every line they may say.
   Rules:
   - Characters only speak authored lines from these banks. Nothing they say is generated.
   - Every line uses only the level's own German (checked by tools/check_language.js).
   - A situation maps to one of the nine Rive emotions, chosen by personality.
   Use:  Cast.line('krueger','offMenu',{item:'Ei'})  →  {who, text, expr, mood} */
window.CAST_DE_A2_BAKERY = (function(){
  const cast = {
    krueger: {
      name: 'Frau Krüger',
      personality: 'grumpy',          // strict, short-tempered about grammar, secretly warm
      summary: 'Strict old-school baker. Short sentences, little patience for mistakes, proud of her bread. Warms up when you try hard.',
      voice: {mood:'firm', rate:.9, pitch:.95},
      expr: {greet:'neutral', correct:'happy', wrong:'confused', offMenu:'annoyed', offMenuSilly:'surprised', soldOut:'sorry', bossTaunt:'angry', thanks:'happy', available:'happy', umm:'annoyed', english:'grumpy',
             pronunciation:'annoyed', smallTalk:'annoyed', waiting:'annoyed', waitingAgain:'grumpy'},
      lines: {
        greet:        ['Guten Morgen. Was darf es sein? Schnell, bitte.', 'Ja, bitte? Was möchten Sie? Ich habe nicht ewig Zeit.'],
        available:    ['Ja, das haben wir. Überraschung: Brot in der Bäckerei!', 'Natürlich. Wir sind ja eine Bäckerei.', 'Gerne. Und sonst noch etwas? Schnell, bitte.'],
        correct:      ['Oh! Richtig. Überraschung!', 'Wow. Sogar richtig!', 'Toll! Und das schon heute.', 'Super. Das war ja fast schnell.', 'Interessant. Das war ja richtig!', 'Richtig? Wirklich? Ja, wirklich.'],
        wrong:        ['Huch! Mein Brot weint jetzt.', 'Oh nein! Meine Brezel ist sauer.', 'Fast richtig. Mein Toast kann das besser.', 'Aua! Das war nicht richtig.', 'Haha! Fast. Noch einmal, bitte.', 'Mein Brötchen hat das besser gemacht.'],
        umm:          ['Ähm, ähm! Das Brot ist schon kalt.', 'Kein Ähm! Mein Ofen ist warm.', 'Ähm? Langsam ist gut. Ähm ist nicht gut.', 'Stopp! Ein sauberer Satz, bitte.'],
        english:      ['Englisch? Mein Brot hört nur Deutsch.', 'Huch, Englisch! Bitte auf Deutsch.', 'Englisch? Nein! Hier ist Berlin.', 'Mein Toast ist sauer. Bitte Deutsch!'],
        offMenu:      ['{item}? Haha! Hier gibt es nur Brot.', '{item}? Nein. Aber ich habe Brötchen!', '{item}? Lustig! Hier ist eine Bäckerei.', '{item}? In meinem Ofen? Nein, danke!'],
        offMenuSilly: ['{item}?! Haha! Das ist kein Brötchen.', '{item}?! In meinem Ofen? Nein, nein!', '{item}? Huch! Mein Brot weint.'],
        soldOut:      ['Tut mir leid. Das ist leider schon ausverkauft.'],
        thanks:       ['Danke. Bis morgen. Und üben Sie!', 'Danke schön. Bis morgen, Profi.'],
        bossTaunt:    ['Zu langsam! Mein Kaffee ist schon kalt!', 'Ist das alles? Wirklich?', 'Kein Ähm in der Bäckerei!', 'Fast! Aber nur fast.'],
        // she is busy: chit-chat and waiting make her impatient (and cost health)
        pronunciation: ['Wie bitte? Noch einmal. Langsam und laut.', 'Fast! Aber das war kein Deutsch.', 'Oh! Fast richtig. Noch einmal, bitte.'],
        smallTalk:    ['Mein Tag? Gut. Und jetzt Brot?', 'Haha, schön. Aber was möchten Sie?', 'Keine Zeit! Mein Ofen ist warm.', 'Schön! Und? Brot oder kein Brot?'],
        waiting:      ['Hallo? Mein Kaffee ist schon kalt.', 'Und? Ich warte. Mein Ofen auch.', 'Schnell, bitte. Die Brötchen haben Hunger.'],
        waitingAgain: ['Ich warte. Und warte. Und warte.', 'Hallo?! Mein Kuchen ist schon sauer.', 'Schnell! Mein Ofen hat keine Zeit.'],
      },
    },
    jonas: {
      name: 'Jonas',
      personality: 'jolly',           // cheerful, lazy, always hungry, unhelpful jokes
      summary: 'Your flatmate. Always hungry, always joking, never helpful. Loves cake, says he does sport.',
      voice: {mood:'cheerful', rate:1.05, pitch:1.05},
      expr: {greet:'happy', correct:'happy', wrong:'surprised', offMenu:'surprised', offMenuSilly:'happy', soldOut:'sorry', bossTaunt:'happy', thanks:'happy', available:'happy', umm:'surprised', english:'surprised'},
      lines: {
        greet:        ['Hallo! Hast du Hunger? Ich habe immer Hunger.'],
        available:    ['Super! Jetzt habe ich Hunger.'],
        correct:      ['Super! Du bist ein Profi!', 'Wow, sehr gut!'],
        wrong:        ['Oh nein. Das ist nicht gut.', 'Psst, noch einmal!'],
        umm:          ['Ähm? Ich glaube, das war nicht flüssig.', 'Kein Ähm! Du schaffst das.'],
        english:      ['Englisch? Frau Krüger hört das nicht gern!', 'Psst! Auf Deutsch, bitte!'],
        offMenu:      ['{item}? In einer Bäckerei? Du bist lustig!', 'Haha, {item}! Ich möchte nur Frühstück.'],
        offMenuSilly: ['{item}?! Ich hole Popcorn.'],
        soldOut:      ['Schade! Dann nehme ich Kuchen. Morgen mache ich Sport.'],
        thanks:       ['Danke! Bis morgen!'],
        bossTaunt:    ['Du schaffst das! Vielleicht.', 'Ich hätte einfach Kuchen genommen.'],
        smallTalk:    ['Psst! Frau Krüger hat keine Zeit.'],
        waiting:      ['Psst! Frau Krüger hat keine Zeit.'],
        waitingAgain: ['Schnell! Sie ist sauer.'],
      },
    },
  };

  // The world every character lives in. Anything not on MENU is not sold here → frown + off-menu line.
  const world = {
    place: 'Bäckerei Krüger, a small bakery in Berlin-Neukölln',
    level: 'German A2 (Goethe-Zertifikat A2)',
    menu: ['Brötchen', 'Roggenbrot', 'Brezel', 'Laugenstange', 'Kuchen', 'Mohnbrötchen', 'Sesambrötchen'],
    // not in this lesson, but a real German bakery sells them, so asking for them makes sense
    plausible: ['Latte', 'Latte Macchiato', 'Cappuccino', 'Kaffee', 'Espresso', 'Tee', 'Kakao', 'Heiße Schokolade', 'Orangensaft', 'Wasser',
                'Croissant', 'Muffin', 'Berliner', 'Donut', 'Zimtschnecke', 'Käsekuchen', 'Apfelstrudel', 'Apfelkuchen', 'Plätzchen', 'Kekse',
                'Baguette', 'Toast', 'Vollkornbrot', 'Brot', 'Belegtes Brötchen', 'Sandwich', 'Laugenbrezel', 'Torte', 'Schokocroissant'],
    rules: [
      'This is a bakery. It sells what is on the menu and the usual bakery things (coffee, latte, croissant, cake…).',
      'Anything a bakery would not sell (eggs, pizza, animals, objects) makes no sense here: react sarcastically and frown.',
      'When the learner makes a grammar mistake, point it out sarcastically, but stay friendly enough to keep them going.',
      'Speak only German at A2 level, using the words of this level.',
      'Short sentences. Stay in character.',
    ],
  };
  const EXPRESSION_SET = ['neutral','happy','confused','surprised','sorry','thinking','annoyed','grumpy','angry'];
  const onMenu = item => world.menu.some(m => m.toLowerCase() === String(item||'').toLowerCase().trim());
  const isPlausible = item => { const k = String(item||'').toLowerCase().trim();
    return world.plausible.some(p => { const q = p.toLowerCase(); return q === k || k === q + 's' || k === q + 'n' || (q.length > 4 && k.startsWith(q)); }); };

  // Level vocabulary (same rules as tools/check_level.js): words from this level's dialogue + a small core list.
  let vocab = null;
  function levelVocab(){
    if(vocab) return vocab;
    vocab = new Set();
    const add = t => (String(t||'').toLowerCase().match(/\p{L}+/gu)||[]).forEach(w=>vocab.add(w));
    const L = window.LESSON_DE_A2_BAKERY;
    if(L){
      const steps = [...L.quests.flatMap(q=>q.steps), ...Object.values(L.boss.phases).flatMap(p=>p.steps)];
      steps.forEach(s=>{ (s.npc||[]).forEach(n=>add(n.text)); (s.choices||[]).forEach(c=>add(c.t)); [s.note?.text, s.sentence, s.answer, s.model, typeof s.say==='string'?s.say:''].forEach(add); });
      [...L.intro, ...L.outro, ...L.boss.intro, L.boss.victory, L.boss.defeat].forEach(n=>add(n.text));
      [...L.boss.taunts.flat().map(taunt=>taunt.text), ...L.boss.jonas].forEach(add);
    }
    Object.values(cast).forEach(c=>Object.values(c.lines).flat().forEach(t=>add(t.replace(/\{item\}/g,''))));
    world.menu.forEach(add);
    return vocab;
  }

  /* For the Gemini-powered agents later: the system instructions for one character,
     and a validator that every model reply must pass before it is spoken or shown. */
  function promptFor(who){
    const c = cast[who];
    return [
      `You are ${c.name} in ${world.place}. Personality: ${c.personality}. ${c.summary}`,
      `Level: ${world.level}. ${world.rules.join(' ')}`,
      `Menu: ${world.menu.join(', ')}.`,
      `Reply as JSON: {"text": "<one or two short German sentences>", "expr": one of ${JSON.stringify(EXPRESSION_SET)}}.`,
      `Examples of how you talk: ${Object.values(c.lines).flat().slice(0,6).map(t=>'"'+t.replace(/\{item\}/g,'Ei')+'"').join(' ')}`,
    ].join('\n');
  }
  // returns {ok, reasons[]}; extraWords = e.g. the item the learner just named
  function validate(reply, extraWords=[]){
    const reasons = [];
    if(!reply || typeof reply.text!=='string' || !reply.text.trim()) reasons.push('empty text');
    if(!EXPRESSION_SET.includes(reply?.expr)) reasons.push('expression not in the fixed set');
    if(reply?.text && reply.text.length > 140) reasons.push('too long');
    const v = levelVocab(), extra = new Set(extraWords.map(w=>String(w).toLowerCase()));
    const unknown = (String(reply?.text||'').toLowerCase().match(/\p{L}+/gu)||[]).filter(w=>!v.has(w) && !extra.has(w));
    if(unknown.length) reasons.push('words outside the level: '+[...new Set(unknown)].join(', '));
    return {ok: !reasons.length, reasons};
  }

  // Words that make an off-menu request "silly" (animals, objects, people) → bigger reaction
  const SILLY = /^(katze|hund|maus|auto|fahrrad|handy|computer|baby|pferd|kuh|elefant|lehrer|polizei|tisch|stuhl)/i;

  // random line from the bank, never the same one twice in a row for that situation
  const lastPick = {};
  function line(who, situation, vars={}){
    const c = cast[who]; if(!c) throw new Error('unknown character '+who);
    if(situation==='offMenu' && vars.item && SILLY.test(vars.item)) situation = 'offMenuSilly';
    const bank = c.lines[situation] || c.lines.wrong, key = who + '|' + situation;
    let i = Math.floor(Math.random() * bank.length);
    if(bank.length > 1 && i === lastPick[key]) i = (i + 1 + Math.floor(Math.random() * (bank.length - 1))) % bank.length;
    lastPick[key] = i;
    const text = bank[i].replace(/\{item\}/g, vars.item || '');
    return {who, text, expr: c.expr[situation] || 'neutral', mood: c.voice.mood, situation};
  }
  return {cast, world, line, SILLY, onMenu, isPlausible, promptFor, validate, levelVocab, EXPRESSION_SET};
})();
window.Cast = window.CAST_DE_A2_BAKERY;
