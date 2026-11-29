/* Boss encounter: "Frau Krüger und die letzte Brezel".
   Triggered by the game on the 3rd mistake since the last boss (or when HP hits 0).
   Three short phases; the one that trains the triggering skill comes first.
   The learner has 3 "Mut" (courage) in the fight instead of hearts, so it can't drain the lesson.
   Win: +50 HP, back to the quest. Lose: a short targeted practice round, then retry or continue (never trapped). */
(function(){
  const $ = s => document.querySelector(s);
  // all markup goes through SafeDOM: html`` escapes every interpolated value, el() sets plain text unless given html``
  const { html, setHTML, el } = SafeDOM;
  const esc = s => html`${s}`;   // escaped text that can be placed inside html``
  const wait = ms => new Promise(r=>setTimeout(r, ms));
  const cue = name => window.GameAudio?.play(name);
  const SKILL_LABEL = {grammar:'grammar', listening:'listening', speaking:'speaking', vocab:'vocabulary'};
  const ORDER = ['rush','ausverkauft','receipt'];

  /* ---------- arcade effects ---------- */
  function fx(){ let f = $('#stage .fx'); if(!f){ f = el('div','fx'); $('#stage').append(f); } return f; }
  function startRush(){
    stopRush();
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for(const left of [true, false]){
      const img = el('img','fly');
      img.src = 'assets/de-a2-l1/broetchen.svg';
      img.alt = '';
      img.style.left = left ? '9%' : '83%';
      img.style.top = left ? '38%' : '48%';
      img.style.setProperty('--sx', left ? '-140%' : '140%');
      img.style.setProperty('--sy', '-170%');
      img.style.setProperty('--r', left ? '160deg' : '-160deg');
      img.style.animationDelay = left ? '0s' : '.45s';
      img.addEventListener('animationend', ()=>img.remove(), {once:true});
      fx().append(img);
    }
  }
  function stopRush(){ document.querySelectorAll('#stage .fx .fly').forEach(img=>img.remove()); }
  function puff(){
    for(let i=0;i<18;i++){
      const p = el('div','puff'); const s = 30+Math.random()*60;
      Object.assign(p.style,{left:(40+Math.random()*20)+'%', top:(38+Math.random()*12)+'%', width:s+'px', height:s+'px', animationDelay:(Math.random()*.25)+'s'});
      p.style.setProperty('--px', (Math.random()*160-80)+'px'); p.style.setProperty('--py', (-Math.random()*120)+'px');
      fx().append(p); setTimeout(()=>p.remove(), 1800);
    }
  }
  function showReceipt(){
    const r = el('details','receipt', html`<summary>Kassenbon · Bäckerei Krüger</summary>
      <div class="r"><span>3× Brötchen</span><span>1,80</span></div>
      <div class="r"><span>1× Kaffee</span><span>2,40</span></div>
      <div class="r"><span>2× Sesambrötchen</span><span>1,60</span></div>
      <div class="r"><span>1× Roggenbrot</span><span>4,20</span></div>
      <div class="r"><span>1× Kuchen</span><span>3,50</span></div>
      <div class="r sum"><span>SUMME</span><span id="rsum">??,?? €</span></div>`);
    $('#lessonDialogue').after(r);
    return r;
  }
  function confetti(){ for(let i=0;i<3;i++) setTimeout(puff, i*250); }

  /* ---------- boss HUD ---------- */
  const KO_HITS = 3;          // 3 punches = knocked out
  const QUESTION_ANGER = 1;   // powered-up voice, with room to escalate on later hits
  const STUCK_SECONDS = 7;    // no input for this long while answering = "stuck in ähm" = punch

  function bar(shields, hits){
    setHTML($('#shields'), html`${[0,1,2].map(i=>html`<span class="${i>=shields?'broken':''}">🥨</span>`)}`);
    setHTML($('#mut'), html`Hits ${[0,1,2].map(i=>html`<span class="${i<hits?'hit':''}">${i<hits?'💥':'⚪'}</span>`)}`);
  }
  function timerStart(seconds, onEnd){
    const t = $('#timer'); t.getAnimations().forEach(a=>a.cancel());
    const a = t.animate([{width:'100%'},{width:'0%'}], {duration:seconds*1000, fill:'forwards'});
    const warnings = [3, 2, 1].filter(left=>left < seconds)
      .map(left=>setTimeout(()=>cue('clock'), (seconds-left)*1000));
    const clearWarnings = ()=>warnings.forEach(id=>clearTimeout(id));
    a.onfinish = ()=>{ clearWarnings(); cue('timeout'); onEnd(); };
    return {cancel(){ clearWarnings(); a.cancel(); }};
  }
  function timerStop(a){ a?.cancel(); $('#timer').style.width = '0'; }
  /* ---------- fight music (assets/audio/boss-theme.mp3) ----------
     Talking is the point of the game, so the music stays in the background:
     a low base level, lower while a character speaks, almost silent while the learner records. */
  const LEVEL = {base:.75, talk:.4, mic:.08};   // clearly audible, dialogue always on top
  const music = {
    src: 'assets/audio/boss-theme.mp3', el: null, routed:false, talking:false, mic:false, fadeId:0,
    target(){ return this.routed ? LEVEL.base : (window.Voice?.isMuted() ? 0 : this.mic ? LEVEL.mic : this.talking ? LEVEL.talk : LEVEL.base); },
    start(){
      try {
        const a = this.el = new Audio(this.src); a.loop = true; a.volume = 0;
        this.routed = !!window.BossFX?.attachMusic(a);
        a.play().then(()=>{ if(this.el===a) this.fade(this.target(), 1200); }).catch(()=>{
          if(this.el!==a) return;
          this.el = null;
          window.Music?.useBossFallback();
        });
      } catch(e){ this.el = null; window.Music?.useBossFallback(); }
    },
    // timer-based fade (animation frames pause in background tabs, timers keep going)
    fade(to, ms){ const a = this.el; if(!a) return Promise.resolve(); const id = ++this.fadeId, from = a.volume, t0 = Date.now();
      return new Promise(res=>{ const iv = setInterval(()=>{ if(id!==this.fadeId || !this.el){ clearInterval(iv); return res(); }
        const k = Math.min(1,(Date.now()-t0)/ms); a.volume = Math.max(0, Math.min(1, from+(to-from)*k)); if(k>=1){ clearInterval(iv); res(); } }, 30); }); },
    stop(){ const a = this.el; if(!a) return; this.el = null; this.fadeId++; const from = a.volume, t0 = Date.now();
      const iv = setInterval(()=>{ const k = Math.min(1,(Date.now()-t0)/800); a.volume = from*(1-k); if(k>=1){ clearInterval(iv); a.pause(); } }, 30); },
    duck(on){ this.talking = on; if(this.el && !this.routed) this.fade(this.target(), 250); },
    micOn(on){ this.mic = on; if(this.el && !this.routed) this.fade(this.target(), 200); },
  };
  window.addEventListener('sprachwelt-mute', ()=>{ if(music.el && !music.routed) music.fade(music.target(), 70); });
  window.addEventListener('sprachwelt-mic', e=>music.micOn(!!e.detail));
  window.addEventListener('sprachwelt-speaking', e=>music.duck(!!e.detail));

  /* ---------- the punch ---------- */
  function blood(level){
    let b = $('#blood'); if(!b){ b = el('div','blood'); b.id = 'blood'; document.body.append(b); }
    b.dataset.level = level;
  }
  async function punch(hits){
    const stage = $('#stage');
    const ch = stage.querySelector('.dir-char[data-id="krueger"] .dir-holder');
    ch?.animate([{transform:'none'},{transform:'translateY(3%) scale(1.12)',offset:.35},{transform:'none'}],{duration:520,easing:'cubic-bezier(.3,1.4,.5,1)'});
    const fist = el('div','fist','👊'); fist.style.setProperty('--fx', (40+Math.random()*20)+'%');
    document.body.append(fist);
    await wait(260);
    cue('impact');
    const pow = el('div','pow', ['POW!','BAM!','WUMMS!'][hits-1] || 'POW!'); document.body.append(pow);
    const flash = el('div','hitflash'); document.body.append(flash);
    document.body.classList.add('hit-shake'); setTimeout(()=>document.body.classList.remove('hit-shake'), 520);
    blood(hits);
    setTimeout(()=>{ fist.remove(); pow.remove(); flash.remove(); }, 900);
    await wait(500);
  }
  async function koScreen(){
    const k = el('div','ko', html`<div><div class="ko-big">K.O.</div><h2>Knocked out!</h2>
      <p>Three hits. Frau Krüger is the master of endings.</p><button class="primary" id="koBtn">Continue</button></div>`);
    document.body.append(k);
    cue('knockout');
    await new Promise(res=>{ k.querySelector('#koBtn').onclick = res; });
    k.remove();
  }

  function warmVoice(lesson){
    const b = lesson.boss;
    const audio = 'assets/audio/boss/';
    const questions = Object.values(b.phases).flatMap(phase=>phase.steps.flatMap(step=>[
      ...(step.npc || []).flatMap((line, i)=>line.who==='krueger'
        ? [[line.text, QUESTION_ANGER, audio+`${step.id}-line-${i + 1}.mp3`]] : []),
      ...(step.ask ? [[step.ask, QUESTION_ANGER, audio+`${step.id}-ask.mp3`]] : []),
    ]));
    window.Voice?.prefetchBoss?.([
      [b.intro.find(line=>line.who==='krueger').text, 0, audio+'entrance.mp3'],
      [b.powerUp, 4, audio+'power-up.mp3'],
      ...b.taunts.flatMap((pool, i)=>pool.map(({text, clip})=>[text, i + 1, audio+clip])),
      ...questions,
    ]);
  }

  /* ---------- taunts: a shuffled deck, refilled only when every line has been used ---------- */
  let tauntDeck = [], lastTaunt = null;
  function nextTaunt(){
    if(!tauntDeck.length){
      const all = (window.LESSON_DE_A2_BAKERY?.boss?.taunts || []).flatMap((pool, i)=>pool.map(t=>({...t, anger:i + 1})));
      for(let i = all.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }   // fair shuffle
      tauntDeck = all;
      if(tauntDeck.length > 1 && tauntDeck[0].text === lastTaunt) tauntDeck.push(tauntDeck.shift());   // no repeat across a refill
    }
    const t = tauntDeck.shift();
    lastTaunt = t.text;
    return t;
  }

  /* ---------- the fight ---------- */
  async function run(o){
    const {lesson, contract, runStep} = o, B = lesson.boss, game = o.run;
    const sub = o.reason==='hp' ? 'Out of health! Win this to get back in the game.' : 'Three mistakes. Frau Krüger has had enough.';
    window.dispatchEvent(new CustomEvent('sprachwelt-boss',{detail:true}));   // the shop music is silent from here
    window.Analytics?.boss('started', game.hp);
    window.Dialogue?.log('narrator', B.title, 'Boss fight', {lang:'de'});
    window.Dialogue?.narrate(sub);
    cue('bossEnter');
    await wait(2600);
    document.body.classList.add('boss-mode');
    o.setCurQuest?.(null); setHTML($('#curquest'), html`<small>Boss</small>${B.title}`);
    let shields = 3, hits = 0; bar(shields, hits); blood(0);
    window.Voice?.setBossAnger?.(0);
    const say = (who, text)=>contract.showLine(who, text, {noProps:true});
    for(const n of B.intro){ if(n.enter) await contract.enter(n.who); await say(n.who, n.text); }
    // clear the bakery: a 1-vs-1 fight with Monster-Krüger
    await contract.leave('jonas');
    if(o.scene?.arena) await o.scene.arena(true);
    const st = $('#stage');
    st.classList.add('morphing');
    music.start();   // pure silence until now: the fight theme kicks in as she transforms
    try { if(o.scene?.morph) await o.scene.morph('krueger', true); }
    finally { st.classList.remove('morphing'); }
    if(!window.RiveActors?.active) window.BossFX?.powerUp();
    window.Voice?.setBossAnger?.(4);
    await say('krueger', B.powerUp);
    window.Voice?.setBossAnger?.(QUESTION_ANGER);

    const first = B.phaseForSkill[o.skill] || 'rush';
    const phases = [first, ...ORDER.filter(p=>p!==first)];
    let defeated = false;

    for(const key of phases){
      const ph = B.phases[key];
      window.Dialogue?.log('narrator', ph.title, 'Round', {lang:ph.lang, english:ph.lang==='de' ? '' : ph.title});
      window.Dialogue?.narrate(ph.blurb);
      cue('bossRound');
      await wait(2000);
      let receipt = null;
      if(key==='rush') startRush();
      if(key==='ausverkauft') puff();
      if(key==='receipt') receipt = showReceipt();

      for(const step of ph.steps){
        let r;
        do {
          const signal = {aborted:false, onabort:null, abort(){ if(!this.aborted){ this.aborted = true; this.onabort?.(); } }};
          // clocks only run while the learner can answer: not during her lines, taunts or punches
          let timedOut = false, t = null, idle = null, busy = false;
          const panel = $('#panel');
          const stopClocks = ()=>{ timerStop(t); clearTimeout(idle); };
          const armIdle = ()=>{ clearTimeout(idle); if(!busy && !signal.aborted) idle = setTimeout(onStuck, STUCK_SECONDS*1000); };
          const startClocks = ()=>{ timerStop(t); t = timerStart(ph.seconds, ()=>{ timedOut = true; signal.abort(); }); armIdle(); };
          const activity = ()=>armIdle();
          panel.addEventListener('pointerdown', activity); panel.addEventListener('keydown', activity); panel.addEventListener('input', activity);
          const takeHit = async ()=>{
            if(busy) return;
            busy = true; stopClocks();
            hits++; bar(shields, hits);
            if(window.RiveActors?.active){
              // Super-Krüger hurls the next F13 bread at you and her aura grows with every hit
              window.RiveActors.bossThrow();
              window.RiveActors.bossRage(hits);
              // BossFX plays the impact when the bread lands and darkens the screen edges (subtle, no shake)
            } else {
              void punch(hits);
            }
            // a random taunt from ALL of them, never the same one twice in a fight; it is spoken at the anger
            // it was recorded with, so its prerecorded clip (assets/audio/boss/) plays instantly
            const taunt = nextTaunt();
            window.Voice?.setBossAnger?.(taunt.anger);
            await say('krueger', taunt.text);
            window.Voice?.setBossAnger?.(QUESTION_ANGER);
            busy = false;
            if(hits >= KO_HITS){ signal.abort(); return; }
          };
          async function onStuck(){ if(busy || signal.aborted) return; await takeHit(); if(!signal.aborted) startClocks(); }
          r = await runStep(step, {mode:'boss', signal, onReady: startClocks, onWrong: async ()=>{
            await takeHit();
            if(!signal.aborted) startClocks();
            return false;
          }});
          stopClocks();
          panel.removeEventListener('pointerdown', activity); panel.removeEventListener('keydown', activity); panel.removeEventListener('input', activity);
          if(r==='aborted' && timedOut && hits < KO_HITS) await takeHit();
          if(hits >= KO_HITS){ defeated = true; break; }
        } while(r !== 'done');
        if(defeated) break;
      }
      if(key==='rush') stopRush();
      if(defeated){ receipt?.remove(); break; }
      if(receipt){ const s = receipt.querySelector('#rsum'); if(s) s.textContent = '13,50 €'; }
      shields--; bar(shields, hits);
      if(shields) cue('shield');
      Scoring.bossPhaseWon(game); o.hud(false, 15);
      contract.react('krueger', 'surprised');
      if(receipt?.open) await wait(900);
      receipt?.remove();
    }
    fx().replaceChildren(); stopRush();
    if(!window.RiveActors?.active) window.BossFX?.reset();
    window.Voice?.setBossAnger?.(null);

    if(!defeated){
      if(o.scene?.morph) await o.scene.morph('krueger', false);
      if(o.scene?.arena) await o.scene.arena(false);
      music.stop();
      window.dispatchEvent(new CustomEvent('sprachwelt-boss',{detail:false}));
      Scoring.bossResult(game, true); o.hud(true, 25);
      window.Analytics?.boss('won', game.hp);
      cue('victory');
      confetti();
      await say(B.victory.who, B.victory.text);
      await say('jonas', 'Wow. I am impressed. And hungry.');
      await contract.leave('jonas');
      blood(0);
      document.body.classList.remove('boss-mode');
      return true;
    }
    Scoring.bossResult(game, false); o.hud(true);
    window.Analytics?.boss('lost', game.hp);
    music.stop();
    await koScreen();
    blood(0);
    if(o.scene?.morph) await o.scene.morph('krueger', false);
    if(o.scene?.arena) await o.scene.arena(false);
    window.dispatchEvent(new CustomEvent('sprachwelt-boss',{detail:false}));
    await contract.showLine(B.defeat.who, B.defeat.text);
    await contract.leave('jonas');
    document.body.classList.remove('boss-mode');
    const again = await practice(lesson, game, o.skill);
    if(again) return run(o);
    return false;
  }

  /* ---------- targeted practice after a lost fight ---------- */
  function practice(lesson, game, skill){
    return new Promise(resolve=>{
      // the grammar points from this lesson's mistakes in that skill (latest first), max 3
      const stepsBySkill = lesson.quests.flatMap(q=>q.steps).filter(s=>(s.skills||[]).includes(skill));
      const pts = [...game.review].reverse().filter(p=>stepsBySkill.some(s=>s.point===p)).slice(0,3);
      const list = (pts.length ? pts : [...game.review].reverse().slice(0,3));
      // one quick check per point, built from a lesson step that trains it
      const drills = list.map(p=>{
        const s = lesson.quests.flatMap(q=>q.steps).find(x=>x.point===p && x.choices);
        if(!s) return null;
        const right = s.choices.find(c=>c.ok), wrong = s.choices.find(c=>!c.ok);
        return {p, q: s.sentence ? s.sentence : s.prompt, opts: [right, wrong].sort(()=>Math.random()-.5)};
      });
      const m = $('#modal');
      setHTML(m, html`<div class="kicker">Quick practice</div><h1>Quick practice</h1>
        <p class="lead">Frau Krüger won this round. Here's what tripped you up. Get these right, then try again or go back to your quest.</p>
        <div class="merken">${list.length ? list.map((p,i)=>html`<div><b>${lesson.points[p]?.title||p}</b>${lesson.points[p]?.rule||''}
          ${drills[i] ? html`<div style="margin-top:8px"><i>${drills[i].q}</i><div class="choices" style="margin-top:6px" data-i="${i}">${drills[i].opts.map(o=>html`<button data-ok="${o.ok?1:0}">${o.t}</button>`)}</div></div>` : ''}</div>`) : html`<div>Take a breath and have another go.</div>`}</div>
        <div class="row"><button class="primary" id="fightAgain">Fight again</button><button id="backQuest">Back to the quest</button></div>`);
      m.querySelectorAll('.choices button').forEach(b=>b.onclick=()=>{
        const ok = b.dataset.ok==='1'; b.classList.add(ok?'right':'wrong');
        if(ok) b.parentElement.querySelectorAll('button').forEach(x=>x.disabled = true);
      });
      $('#overlay').classList.add('show');
      m.querySelector('#fightAgain').onclick = ()=>{ $('#overlay').classList.remove('show'); resolve(true); };
      m.querySelector('#backQuest').onclick = ()=>{ $('#overlay').classList.remove('show'); resolve(false); };
    });
  }

  window.Boss = { run, warmVoice };
})();
