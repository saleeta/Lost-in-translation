/* Turn judge: what did a spoken (or typed) turn mean in this setting, and how should the character react?

   Verdicts, checked in this order:
   noise      only background noise, no human speech     → "Wie bitte?"      no penalty, listen again
   silence    nothing said (stuck)                        → she prompts you    no penalty in the lesson (the boss punches)
   unclear    speech heard but no words recognised        → ask again          no penalty
   correct    the expected answer (or a choice that's right) → happy          normal reward (less XP if you hesitated a lot)
   wrong      a known grammar mistake / a wrong choice    → confused + rule    −1 heart
   onPurpose  not the expected answer, but fits the scene (ordering from the menu, polite bakery talk, level German)
                                                          → neutral, re-ask   no penalty
   deviation  off-menu items, off-topic talk, small talk, English → upset    costs health (js/scoring.js), −5 XP
   Hesitation (many "ähm", long pauses, slow start) is flagged on every verdict and makes her impatient. */
(function(){
  const norm = t => (window.Scoring ? Scoring.norm(t) : String(t||'').toLowerCase()).trim();
  const words = t => norm(t).split(/\s+/).filter(Boolean);
  const ENGLISH = new Set(('the a an i you want would like please hello hi yes no thanks thank coffee bread roll rolls cake one two three four ' +
                           'can have give me some and with is it this that do not dont what how much price okay ok sorry good morning bye').split(' '));
  // chit-chat she has no time for (folded spelling: ä→ae, ö→oe, ü→ue, ß→ss)
  const SMALLTALK = /\b(wie geht(s| es)|geht es ihnen|wie gehts|wetter|wie heissen sie|woher kommen sie|wie alt|haben sie kinder|ihre familie|wochenende|urlaub|hobby|hobbys|seit wann|wie war ihr|was machen sie (gern|heute|am)|sind sie verheiratet|wo wohnen sie|schoener tag|lange nicht gesehen)\b/;
  const POLITE = /\b(bitte|danke|haette gern|haetten gern|moechte|moechten|guten (morgen|tag|abend)|hallo|tschuess|auf wiedersehen|entschuldigung|ja gern)\b/;
  const ORDERING = /\b(?:haette gern|moechte|nehme|haben sie|gibt es|ich brauche|ich kaufe)\s+(?:ein|eine|einen|zwei|drei|vier|fuenf|sechs|\d+)?\s*([a-z]{3,})/;
  const FUNC = new Set('ich du sie er es wir ihr der die das den dem ein eine einen und oder aber bitte danke ja nein nicht kein keine noch auch gern gerne haette moechte habe haben ist sind'.split(' '));

  // German lines (level words only) for situations the cast bank doesn't cover
  const LESSON_LINES = {
    noise:     'Wie bitte? Noch einmal, bitte.',
    silence:   'Ja, bitte? Was möchten Sie?',
    unclear:   'Wie bitte? Noch einmal, bitte. Langsam.',
    hesitant:  'Langsam. Noch einmal, bitte.',
    onPurpose: 'Ja, gut. Und sonst?',
    english:   'Bitte auf Deutsch!',
    offTopic:  'Was? Das ist eine Bäckerei!',
  };

  // the same situations, in the boss fight: angry and sarcastic, but never insulting, no polite fillers
  const BOSS_LINES = {
    noise:     'Was? Ich höre nur Lärm!',
    silence:   'Hallo? Ich warte!',
    unclear:   'Was? Noch einmal. Laut und klar!',
    hesitant:  'Ähm, ähm, ähm! Raus damit!',
    onPurpose: 'Schön. Aber das war nicht die Frage!',
    english:   'Englisch? In meiner Bäckerei? Mutig!',
    offTopic:  'Was? Das ist eine Prüfung, kein Kaffeeklatsch!',
  };

  function similarity(a, b){
    const A = new Set(words(a).filter(w=>!FUNC.has(w))), B = new Set(words(b).filter(w=>!FUNC.has(w)));
    if(!A.size || !B.size){ const x = norm(a), y = norm(b); return x && x === y ? 1 : 0; }
    let inter = 0; A.forEach(w=>{ if(B.has(w) || [...B].some(v=>v.length>3 && (v.startsWith(w)||w.startsWith(v)))) inter++; });
    return 2*inter/(A.size + B.size);
  }
  function hesitationOf(m, transcript){
    m = m || {};
    const textFillers = window.Scoring?.hesitationCount ? Scoring.hesitationCount(transcript) : 0;
    const score = (m.fillers||0) + textFillers + (m.longPauses||0) + ((m.startLatencyMs||0) > 4000 ? 1 : 0);
    return {score, heavy: score >= 2, fillers:(m.fillers||0)+textFillers, longPauses:m.longPauses||0, slowStart:(m.startLatencyMs||0) > 4000};
  }

  // Did the turn stay in the scene? (only used when it isn't the expected answer)
  function purpose(transcript, step){
    const ws = words(transcript); if(!ws.length) return {kind:'unclear'};
    if(SMALLTALK.test(norm(transcript))) return {kind:'smallTalk'};
    const eng = ws.filter(w=>ENGLISH.has(w)).length / ws.length;
    if(eng >= .4 && !ws.some(w=>/ae|oe|ue|ss/.test(w))) return {kind:'english'};
    const vocab = window.Cast?.levelVocab ? Cast.levelVocab() : new Set();
    const fold = w => norm(w);
    const folded = new Set([...vocab].map(fold));
    const known = ws.filter(w=>folded.has(w) || FUNC.has(w)).length / ws.length;
    const menu = (window.Cast?.world?.menu || []).map(fold);
    const menuHit = ws.some(w=>menu.some(m=>w.startsWith(m.slice(0, Math.max(4, m.length-2)))));
    const om = norm(transcript).match(ORDERING);
    if(om){
      const item = om[1];
      const onMenu = menu.some(m=>item.startsWith(m.slice(0, Math.max(4, m.length-2))));
      if(!onMenu && !folded.has(item)) return {kind:'offMenu', item: item.charAt(0).toUpperCase()+item.slice(1)};
    }
    const expected = [step?.model, step?.answer, ...(step?.choices||[]).filter(c=>c.ok).map(c=>c.t)].filter(Boolean).join(' ');
    const related = expected ? similarity(transcript, expected) : 0;
    if(known >= .6 && (menuHit || POLITE.test(norm(transcript)) || related >= .3)) return {kind:'onPurpose'};
    return {kind:'offTopic'};
  }

  // a spoken amount of money → euros: "sieben Euro achtzig", "sieben achtzig", "7,80", "7 Euro 80"
  const NUMW = {null:0,ein:1,eins:1,eine:1,einen:1,zwei:2,drei:3,vier:4,fuenf:5,sechs:6,sieben:7,acht:8,neun:9,zehn:10,elf:11,zwoelf:12,
                dreizehn:13,vierzehn:14,fuenfzehn:15,sechzehn:16,siebzehn:17,achtzehn:18,neunzehn:19,zwanzig:20,dreissig:30,
                vierzig:40,fuenfzig:50,sechzig:60,siebzig:70,achtzig:80,neunzig:90};
  function numWord(w){
    if(/^\d+$/.test(w)) return +w;
    if(w in NUMW) return NUMW[w];
    const m = w.match(/^(\w+?)und(\w+)$/);   // einundzwanzig
    return m && (m[1] in NUMW) && (m[2] in NUMW) ? NUMW[m[1]] + NUMW[m[2]] : null;
  }
  function euros(t){
    const raw = String(t||'').toLowerCase(), d = raw.match(/(\d+)\s*[,.]\s*(\d{1,2})/);
    if(d) return +d[1] + +(d[2].padEnd(2,'0'))/100;
    const nums = [];
    norm(t).split(/\s+/).forEach(w=>{ if(w==='euro' || w==='eur') nums.push('€'); else { const n = numWord(w); if(n!=null) nums.push(n); } });
    const vals = nums.filter(n=>n!=='€');
    if(!vals.length) return null;
    return vals[0] + (vals.length > 1 && vals[1] < 100 ? vals[1]/100 : 0);
  }
  const fmtEuro = v => v.toFixed(2).replace('.', ',') + ' €';

  /* judge({step, transcript, metrics, status}) → {verdict, ok, heart, xpDelta, expr, line, fb, choice, hesitation} */
  function judge({step, transcript='', metrics=null, status='speech', mode='lesson'}){
    const LINES = mode === 'boss' ? BOSS_LINES : LESSON_LINES;
    const h = hesitationOf(metrics, transcript);
    const base = {hesitation:h, heart:false, xpDelta:0, ok:false};
    if(status==='noise')   return {...base, verdict:'noise',   expr:'confused', line:LINES.noise,   fb:'Only background noise: no one spoke. Try again a bit closer to the microphone.'};
    if(status==='silence') return {...base, verdict:'silence', expr:'thinking', line:LINES.silence, fb:'You didn\'t say anything. Take a breath and answer: one sentence is enough.'};
    if(!norm(transcript))  return {...base, verdict:'unclear', expr:'confused', line:LINES.unclear, fb:'I heard you, but couldn\'t make out words. Say it again, a little slower.'};

    // 1) is it the expected answer?
    let res = null;
    if(step.type==='speak' && window.Scoring){
      const r = Scoring.checkFree(step, transcript);
      if(r.ok) res = {verdict:'correct'};
      else if((step.mistakes||[]).some(m=>new RegExp(m.re,'i').test(norm(transcript)))) res = {verdict:'wrong', fb:r.fb, point:r.point};
    } else if(step.choices){
      const scored = step.choices.map(c=>({c, s:similarity(transcript, step.sentence ? step.sentence.replace('___', c.t) : c.t)})).sort((a,b)=>b.s-a.s);
      const top = scored[0];
      if(top && top.s >= .6 && (scored.length < 2 || top.s - scored[1].s >= .1)) res = top.c.ok ? {verdict:'correct', choice:top.c} : {verdict:'wrong', choice:top.c, fb:top.c.fb, point:top.c.point};
    } else if(step.type==='tiles'){
      const s = similarity(transcript, step.answer);
      if(norm(transcript).replace(/[^a-z ]/g,'') === norm(step.answer)) res = {verdict:'correct'};
      else { const m = (step.mistakes||[]).find(m=>(' '+norm(transcript)+' ').includes(' '+norm(m.has)+' ')); if(m) res = {verdict:'wrong', fb:m.fb, point:m.point}; else if(s >= .95) res = {verdict:'correct'}; }
    }

    else if(step.type==='pay' && step.amount){
      const said = euros(transcript);
      if(said != null) res = Math.abs(said - step.amount) < .001 ? {verdict:'correct'}
        : {verdict:'wrong', fb: said < step.amount ? `That is too little: ${fmtEuro(said)} instead of ${fmtEuro(step.amount)}.` : `That is too much: say exactly ${fmtEuro(step.amount)}.`};
    }

    if(res?.verdict==='correct'){
      return {...base, ...res, ok:true, expr: h.heavy ? 'thinking' : 'happy', xpDelta: h.heavy ? -3 : 0,
              line: h.heavy ? LINES.hesitant : null, fb: h.heavy ? 'Right, but with a lot of „ähm“ and pauses. Next time, say it in one go.' : null};
    }
    if(res?.verdict==='wrong') return {...base, ...res, heart:true, expr:'confused', line:null};

    // 2) not the answer: does it still fit the scene?
    const p = purpose(transcript, step);
    if(p.kind==='onPurpose') return {...base, verdict:'onPurpose', expr:'neutral', line:LINES.onPurpose,
      fb:'That fits the bakery, but it isn\'t what she asked. Answer her question.'};
    if(p.kind==='unclear') return {...base, verdict:'unclear', expr:'confused', line:LINES.unclear, fb:'Say it again, a little slower.'};
    const cast = window.Cast;
    if(p.kind==='offMenu'){
      const l = cast ? cast.line('krueger','offMenu',{item:p.item}) : {text:LINES.offTopic, expr:'confused'};
      return {...base, verdict:'deviation', reason:'offMenu', item:p.item, heart:true, xpDelta:-5, expr:l.expr||'confused', line:l.text,
              fb:`„${p.item}“ isn't sold in a bakery. Stay in the scene: order from the menu.`};
    }
    if(p.kind==='smallTalk'){
      const l = cast ? cast.line('krueger','smallTalk') : {text:'Ich habe keine Zeit. Was kaufen Sie?', expr:'annoyed'};
      return {...base, verdict:'deviation', reason:'smallTalk', heart:true, xpDelta:-5, expr:l.expr||'annoyed', line:l.text,
              fb:'She is busy and has no time for small talk. Order something.'};
    }
    if(p.kind==='english') return {...base, verdict:'deviation', reason:'english', heart:true, xpDelta:-5, expr:'confused', line:LINES.english,
      fb:'That was English. Answer in German.'};
    return {...base, verdict:'deviation', reason:'offTopic', heart:true, xpDelta:-5, expr:'confused', line:LINES.offTopic,
      fb:'That has nothing to do with the bakery or her question. Stay on topic.'};
  }

  window.Turn = { judge, similarity, purpose, hesitationOf, LINES: LESSON_LINES, BOSS_LINES };
})();
