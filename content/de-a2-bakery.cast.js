/* Characters of Level 1 (German A2, bakery): personality, voice mood, and every line they may say.
   Rules:
   - Characters only speak authored lines from these banks. Nothing they say is generated.
   - Every line uses only the level's own German (checked by tools/check_language.js).
   - A situation maps to one of the six fixed expressions, chosen by personality.
   Use:  Cast.line('krueger','offMenu',{item:'Ei'})  →  {who, text, expr, mood} */
window.CAST_DE_A2_BAKERY = (function(){
  const cast = {
    krueger: {
      name: 'Frau Krüger',
      personality: 'grumpy',          // strict, short-tempered about grammar, secretly warm
      summary: 'Strict old-school baker. Short sentences, little patience for mistakes, proud of her bread. Warms up when you try hard.',
      voice: {mood:'firm', rate:.9, pitch:.95},
      expr: {greet:'neutral', correct:'happy', wrong:'confused', offMenu:'confused', offMenuSilly:'surprised', soldOut:'sorry', bossTaunt:'confused', thanks:'happy', available:'happy'},
      lines: {
        greet:        ['Guten Morgen. Was darf es sein?', 'Ja, bitte? Was möchten Sie?'],
        available:    ['Ja, das haben wir. Und sonst noch etwas?', 'Gerne. Noch etwas?'],
        correct:      ['Gut.', 'Richtig. Weiter.', 'Sehr gut. Weiter.', 'Genau so.'],
        wrong:        ['Wie bitte?', 'Nein, nein, nein.', 'Noch einmal, bitte. Langsam.', 'Das ist nicht richtig.'],
        offMenu:      ['{item}? Nein! Das verkaufen wir hier nicht.', 'Das ist eine Bäckerei. {item} gibt es hier nicht.', '{item}? Nicht bei mir. Ich habe Brötchen und Kuchen.'],
        offMenuSilly: ['{item}?! Sind Sie sicher, dass Sie in einer Bäckerei sind?', '{item}? Nein! Das gibt es hier nicht. Hier gibt es Brötchen.'],
        soldOut:      ['Tut mir leid. Das ist leider schon ausverkauft.'],
        thanks:       ['Danke. Bis morgen.', 'Danke schön. Bis morgen.'],
        bossTaunt:    ['Zu langsam! Schnell, bitte!', 'Ist das alles?', 'Kein Ähm in der Bäckerei!'],
      },
    },
    jonas: {
      name: 'Jonas',
      personality: 'jolly',           // cheerful, lazy, always hungry, unhelpful jokes
      summary: 'Your flatmate. Always hungry, always joking, never helpful. Loves cake, says he does sport.',
      voice: {mood:'cheerful', rate:1.05, pitch:1.05},
      expr: {greet:'happy', correct:'happy', wrong:'surprised', offMenu:'surprised', offMenuSilly:'happy', soldOut:'sorry', bossTaunt:'happy', thanks:'happy', available:'happy'},
      lines: {
        greet:        ['Hallo! Hast du Hunger? Ich habe immer Hunger.'],
        available:    ['Super! Jetzt habe ich Hunger.'],
        correct:      ['Super! Du bist ein Profi!', 'Wow, sehr gut!'],
        wrong:        ['Oh nein. Das ist nicht gut.', 'Psst, noch einmal!'],
        offMenu:      ['{item}? In einer Bäckerei? Du bist lustig!', 'Haha, {item}! Ich möchte nur Frühstück.'],
        offMenuSilly: ['{item}?! Ich hole Popcorn.'],
        soldOut:      ['Schade! Dann nehme ich Kuchen. Morgen mache ich Sport.'],
        thanks:       ['Danke! Bis morgen!'],
        bossTaunt:    ['Du schaffst das! Vielleicht.', 'Ich hätte einfach Kuchen genommen.'],
      },
    },
  };

  // The world every character lives in. Anything not on MENU is not sold here → frown + off-menu line.
  const world = {
    place: 'Bäckerei Krüger, a small bakery in Berlin-Neukölln',
    level: 'German A2 (Goethe-Zertifikat A2)',
    menu: ['Brötchen', 'Roggenbrot', 'Brezel', 'Laugenstange', 'Kuchen', 'Mohnbrötchen', 'Sesambrötchen'],
    rules: [
      'This is a bakery. It only sells what is on the menu.',
      'Anything else (eggs, pizza, coffee, animals, objects) is not sold here: frown and say so.',
      'Speak only German at A2 level, using the words of this level.',
      'Short sentences. Stay in character.',
    ],
  };
  const EXPRESSION_SET = ['neutral','happy','confused','surprised','sorry','thinking'];
  const onMenu = item => world.menu.some(m => m.toLowerCase() === String(item||'').toLowerCase().trim());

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
      [...L.boss.taunts, ...L.boss.jonas].forEach(add);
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

  let turn = 0;
  function line(who, situation, vars={}){
    const c = cast[who]; if(!c) throw new Error('unknown character '+who);
    if(situation==='offMenu' && vars.item && SILLY.test(vars.item)) situation = 'offMenuSilly';
    const bank = c.lines[situation] || c.lines.wrong;
    const text = bank[(turn++) % bank.length].replace(/\{item\}/g, vars.item || '');
    return {who, text, expr: c.expr[situation] || 'neutral', mood: c.voice.mood, situation};
  }
  return {cast, world, line, SILLY, onMenu, promptFor, validate, levelVocab, EXPRESSION_SET};
})();
window.Cast = window.CAST_DE_A2_BAKERY;
