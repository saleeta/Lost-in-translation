/* Scoring: pure functions only. Grades depend on answers, never on animation or voice timing.

   FORMULA (per lesson)
   - Every step is worth 1.0 mastery in each skill it trains.
       first-try correct            → 1.0 mastery, 10 XP + combo bonus (2 XP per combo level above 1, max +10)
       correct after ≥1 mistake      → 0.4 mastery,  4 XP, combo resets
       each wrong attempt            → −1 heart, error counted for each of the step's skills, grammar point added to review
   - Skill bar = earned mastery ÷ possible mastery for that skill in this lesson (demonstrated, not attempted).
   - Boss: each phase won +15 XP, victory +25 XP and +2 hearts (max 5). A boss loss is recorded.
   - Stars (needs every quest complete; completion always gives at least 1):
       accuracy = first-try-correct steps ÷ total steps
       ★★★  accuracy ≥ 0.80 and no boss losses
       ★★   accuracy ≥ 0.50 and at most 1 boss loss
       ★    otherwise
   - Boss trigger: 3 errors in the same skill within a lesson (once per skill), or hearts reaching 0. */
(function(root){
  const SKILLS = ['grammar','listening','speaking','vocab'];
  const MAX_HEARTS = 5;

  function newRun(lesson){
    const possible = Object.fromEntries(SKILLS.map(s=>[s,0]));
    lesson.quests.forEach(q=>q.steps.forEach(st=>(st.skills||[]).forEach(s=>possible[s]+=1)));
    return {
      hearts: MAX_HEARTS, xp: 0, combo: 0, bestCombo: 0,
      steps: {},                       // stepId -> {wrong, done, firstTry}
      earned: Object.fromEntries(SKILLS.map(s=>[s,0])), possible,
      errors: Object.fromEntries(SKILLS.map(s=>[s,0])),
      bossTriggered: {}, bossLosses: 0, bossWins: 0,
      review: [],                      // grammar point ids, in order of first mistake
      questsDone: {},
    };
  }

  function wrong(run, step, pointId){
    const s = run.steps[step.id] || (run.steps[step.id] = {wrong:0, done:false});
    s.wrong++;
    run.hearts = Math.max(0, run.hearts-1);
    run.combo = 0;
    (step.skills||[]).forEach(k=>run.errors[k]++);
    const p = pointId || step.point;
    if(p && !run.review.includes(p)) run.review.push(p);
    return run;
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
    run.xp += xp;
    return {xp, firstTry:s.firstTry};
  }

  // which boss to start, if any: returns {reason, skill} or null
  function bossCheck(run){
    if(run.hearts === 0) return {reason:'hearts', skill: topErrorSkill(run)};
    for(const k of SKILLS){ if(run.errors[k] >= 3 && !run.bossTriggered[k]) return {reason:'errors', skill:k}; }
    return null;
  }
  function topErrorSkill(run){ return SKILLS.reduce((a,b)=>run.errors[b]>run.errors[a]?b:a, 'grammar'); }

  function bossPhaseWon(run){ run.xp += 15; }
  function bossResult(run, won){
    if(won){ run.bossWins++; run.xp += 25; run.hearts = Math.min(MAX_HEARTS, run.hearts+2); }
    else { run.bossLosses++; run.hearts = Math.max(run.hearts, 3); }   // never trap a learner at 0 hearts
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

  const api = {SKILLS, MAX_HEARTS, hesitation, newRun, wrong, correct, bossCheck, bossPhaseWon, bossResult, mastery, stars, accuracy, norm, checkFree};
  if(typeof module !== 'undefined') module.exports = api; else root.Scoring = api;
})(this);
