/* Scoring: pure functions only. Grades depend on answers, never on animation or voice timing.

   FORMULA (per lesson)
   - Every step is worth 1.0 mastery in each skill it trains.
       first-try correct            → 1.0 mastery, 10 XP + combo bonus (2 XP per combo level above 1, max +10)
       correct after ≥1 mistake      → 0.4 mastery,  4 XP, combo resets
       each mistake costs health (100 HP), by how bad it is:
         silly / off-topic (off-menu item, English, nonsense)  → −20 HP
         wrong answer (wrong choice, didn't understand)        → −25 HP
         grammar mistake (the step trains grammar)             → −34 HP
         small talk (she is busy: weather, how are you, chit-chat) → −20 HP
         keeping her waiting (no answer for a long time)       → −10 HP
       Rule of thumb: anything that gets a negative or sarcastic reaction from her costs health.
       the error is counted for each of the step's skills and its grammar point is added to review
   - Skill bar = earned mastery ÷ possible mastery for that skill in this lesson (demonstrated, not attempted).
   - Boss: each phase won +15 XP, victory +25 XP and +50 HP. A boss loss is recorded (HP refilled to at least 60).
   - Stars (needs every quest complete; completion always gives at least 1):
       accuracy = first-try-correct steps ÷ total steps
       ★★★  accuracy ≥ 0.80 and no boss losses
       ★★   accuracy ≥ 0.50 and at most 1 boss loss
       ★    otherwise
   - Boss trigger: the 3rd mistake since the last boss (three grammar mistakes also empty the bar, HP 0).
     After every boss the mistake count starts again. */
(function(root){
  const SKILLS = ['grammar','listening','speaking','vocab'];
  const MAX_HP = 100;
  const MAX_MISTAKES = 3;
  const COST = {silly:20, smalltalk:20, waiting:10, umm:20, pronunciation:15, wrong:25, grammar:34};
  const MAX_HINTS = 2;
  const HINT_COST = 3;

  function newRun(lesson){
    const possible = Object.fromEntries(SKILLS.map(s=>[s,0]));
    lesson.quests.forEach(q=>q.steps.forEach(st=>(st.skills||[]).forEach(s=>possible[s]+=1)));
    return {
      hp: MAX_HP, mistakes: 0, xp: 0, combo: 0, bestCombo: 0, hintsUsed: 0,
      steps: {},                       // stepId -> {wrong, done, firstTry}
      earned: Object.fromEntries(SKILLS.map(s=>[s,0])), possible,
      errors: Object.fromEntries(SKILLS.map(s=>[s,0])),
      bossTriggered: {}, bossLosses: 0, bossWins: 0,
      review: [],                      // grammar point ids, in order of first mistake
      questsDone: {},
    };
  }

  function useHint(run, step){
    if(!step.hint || run.hintsUsed>=MAX_HINTS) return false;
    const s = run.steps[step.id] || (run.steps[step.id] = {wrong:0, done:false});
    if(s.done || s.hinted) return false;
    s.hinted = true;
    run.hintsUsed++;
    return true;
  }

  // how bad a mistake is: 'silly' (deviation), 'grammar' (a grammar step with a known rule), else 'wrong'
  function mistakeKind(step, pointId, kind){
    if(kind === 'small_talk' || kind === 'smalltalk' || kind === 'smallTalk') return 'smalltalk';
    if(kind === 'waiting') return 'waiting';
    if(kind === 'umm') return 'umm';
    if(kind === 'pronunciation') return 'pronunciation';
    if(kind === 'deviation' || kind === 'silly') return 'silly';
    if((step.skills||[]).includes('grammar') && (pointId || step.point)) return 'grammar';
    return 'wrong';
  }
  // a loss outside a lesson step (small talk, waiting, sarcasm in live talk, off-menu request): {cost, kind}
  function penalize(run, kind){
    const k = COST[kind] ? kind : mistakeKind({}, null, kind), cost = COST[k];
    run.hp = Math.max(0, run.hp - cost);
    run.mistakes++;
    run.combo = 0;
    return {cost, kind:k};
  }
  // returns {cost, kind}
  function wrong(run, step, pointId, kind){
    const s = run.steps[step.id] || (run.steps[step.id] = {wrong:0, done:false});
    s.wrong++;
    const k = mistakeKind(step, pointId, kind), cost = COST[k];
    run.hp = Math.max(0, run.hp - cost);
    run.mistakes++;
    run.combo = 0;
    (step.skills||[]).forEach(k=>run.errors[k]++);
    const p = pointId || step.point;
    if(p && !run.review.includes(p)) run.review.push(p);
    return {cost, kind:k};
  }

  function correct(run, step){
    const s = run.steps[step.id] || (run.steps[step.id] = {wrong:0, done:false});
    if(s.done) return {xp:0};
    s.done = true; s.firstTry = s.wrong===0;
    const m = s.firstTry ? 1 : .4;
    (step.skills||[]).forEach(k=>run.earned[k]+=m);
    let xp;
    if(s.firstTry){ run.combo++; run.bestCombo = Math.max(run.bestCombo, run.combo); xp = 10 + Math.min(10, 2*(run.combo-1)); }
    else { run.combo = 0; xp = 4; }
    if(s.hinted) xp -= HINT_COST;
    run.xp += xp;
    return {xp, firstTry:s.firstTry};
  }

  // which boss to start, if any: returns {reason, skill} or null
  function bossCheck(run){
    if(run.hp <= 0) return {reason:'hp', skill: topErrorSkill(run)};
    if(run.mistakes >= MAX_MISTAKES) return {reason:'mistakes', skill: topErrorSkill(run)};
    return null;
  }
  function topErrorSkill(run){ return SKILLS.reduce((a,b)=>run.errors[b]>run.errors[a]?b:a, 'grammar'); }

  function bossPhaseWon(run){ run.xp += 15; }
  function bossResult(run, won){
    run.mistakes = 0;   // a fresh countdown to the next boss
    if(won){ run.bossWins++; run.xp += 25; run.hp = Math.min(MAX_HP, run.hp + 50); }
    else { run.bossLosses++; run.hp = Math.max(run.hp, 60); }   // never trap a learner at 0 HP
  }

  function mastery(run){
    return Object.fromEntries(SKILLS.map(k=>[k, run.possible[k] ? Math.round(run.earned[k]/run.possible[k]*100) : null]));
  }

  function stars(run, lesson){
    const ids = lesson.quests.flatMap(q=>q.steps.map(s=>s.id));
    const complete = ids.every(id=>run.steps[id]?.done);
    if(!complete) return 0;
    const firstTry = ids.filter(id=>run.steps[id].firstTry).length;
    const accuracy = firstTry / ids.length;
    if(accuracy >= .8 && run.bossLosses === 0) return 3;
    if(accuracy >= .5 && run.bossLosses <= 1) return 2;
    return 1;
  }
  function accuracy(run, lesson){
    const ids = lesson.quests.flatMap(q=>q.steps.map(s=>s.id));
    return ids.length ? ids.filter(id=>run.steps[id]?.firstTry).length / ids.length : 0;
  }

  /* ---------- answer checking for typed/spoken answers ---------- */
  // fold umlauts to ASCII (ä→ae, ß→ss) so typed "haette" and spoken "hätte" match the same rule;
  // accept/mistake patterns are written in this folded form
  function norm(t){
    return (t||'').toLowerCase()
      .replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/ß/g,'ss')
      .replace(/[.,!?;:"'„“«»–—-]/g,' ').replace(/\s+/g,' ').trim();
  }
  // step.accept: [regex string...]; step.mistakes: [{re, fb, point}]  (authored rules: meaning + grammar)
  function checkFree(step, answer){
    const a = norm(answer);
    if(!a) return {ok:false, fb:'Ich habe nichts gehört. Try again, or type your answer.'};
    for(const m of step.mistakes||[]) if(new RegExp(m.re,'i').test(a)) return {ok:false, fb:m.fb, point:m.point};
    for(const r of step.accept) if(new RegExp(r,'i').test(a)) return {ok:true};
    return {ok:false, fb: step.fallbackFb || `Not quite. Something like: „${step.model}“`, point: step.point};
  }

  // hesitation in a spoken/typed answer: filler sounds or a stuttered repeat. Returns feedback text or null.
  // ("um" alone is a real German word, so only drawn-out "umm"/"uhm" count.)
  function hesitation(t){
    const raw = (t||'').toLowerCase();
    if(/(^|[\s,.])(ä+h+m*|äh+m*|ö+h+m*|e+h+m+|u+h+m+|u+m{2,}|h+m{2,}|ähm+)(?=$|[\s,.!?])/.test(raw)) return 'Kein „Ähm“! Say it in one go, without filler sounds.';
    if(/\b(\p{L}{2,})[\s,.-]+\1\b/u.test(raw)) return 'Stotter nicht! You repeated a word. Say it once, smoothly.';
    if(/\b(\p{L})-\1/u.test(raw)) return 'Stotter nicht! Start the word cleanly.';
    return null;
  }
  function hesitationCount(t){
    const raw = (t||'').toLowerCase();
    let n = (raw.match(/(^|[\s,.])(ä+h+m*|äh+m*|ö+h+m*|e+h+m+|u+h+m+|u+m{2,}|h+m{2,}|ähm+)(?=$|[\s,.!?])/g)||[]).length;
    n += (raw.match(/\b(\p{L}{2,})[\s,.-]+\1\b/gu)||[]).length;
    n += (raw.match(/\b(\p{L})-\1/gu)||[]).length;
    return n;
  }

  /* ---------- language detection for free talk ---------- */
  // Word-list heuristic: umlauts and German function words vs. English function words.
  // Ambiguous words that exist in both languages ("in", "was", "will") are left out.
  const DE_WORDS = new Set(['ich','du','er','sie','es','wir','ihr','und','oder','aber','nicht','kein','keine','keinen','keiner',
    'der','die','das','ein','eine','einen','einem','mit','fuer','für','auf','aus','bei','von','zu','nach',
    'ist','sind','habe','hast','hat','haben','bin','bist','ja','nein','bitte','danke','hallo','guten','morgen','tag','abend',
    'wie','wo','wann','warum','wer','welche','welcher','welches','noch','auch','schon','sehr','gut','gerne','gern','haette','hätte','moechte','möchte',
    'kann','koennen','können','muss','muessen','müssen','will','wollen','weiss','weiß','glaube','denke','machen','kaufen','essen','trinken',
    'gehen','kommen','sprechen','deutsch','broetchen','brötchen','brot','brezel','brezeln','kaffee','kuchen','tasche','tuete','tüte','euro']);
  const EN_WORDS = new Set(['i','you','he','she','it','we','they','the','a','an','and','or','but','not','is','are','was','were',
    'have','has','had','do','does','did','please','thanks','thank','hello','hi','good','morning','yes','no','what','where','when','why','who','how',
    'can','could','would','should','want','wants','like','likes','buy','bread','rolls','coffee','bag','cake','water','this','that','with','for','from','to','of','my','your','english','german']);
  function detectLanguage(t){
    if(/[äöüß]/.test(t||'')) return 'de';               // umlauts are strong German evidence
    const words = norm(t).split(/\s+/).filter(w=>/^[a-z]{2,}$/.test(w));
    if(!words.length) return null;
    let de = 0, en = 0;
    for(const w of words){ if(DE_WORDS.has(w)) de++; else if(EN_WORDS.has(w)) en++; }
    if(de > en && de >= 1) return 'de';
    if(en > de && en >= 2) return 'en';
    return null;
  }

  const api = {SKILLS, MAX_HP, MAX_MISTAKES, COST, MAX_HINTS, HINT_COST, hesitation, hesitationCount, detectLanguage, newRun, useHint, mistakeKind, penalize, wrong, correct, bossCheck, bossPhaseWon, bossResult, mastery, stars, accuracy, norm, checkFree};
  if(typeof module !== 'undefined') module.exports = api; else root.Scoring = api;
})(this);
