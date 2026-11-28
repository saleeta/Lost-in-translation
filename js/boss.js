/* Boss encounter: "Frau Krüger und die letzte Brezel".
   Triggered by the game after 3 errors in one skill, or when hearts hit 0.
   Three short phases; the one that trains the triggering skill comes first.
   The learner has 3 "Mut" (courage) in the fight instead of hearts, so it can't drain the lesson.
   Win: +2 hearts, back to the quest. Lose: a short targeted practice round, then retry or continue (never trapped). */
(function(){
  const $ = s => document.querySelector(s);
  // all markup goes through SafeDOM: html`` escapes every interpolated value, el() sets plain text unless given html``
  const { html, setHTML, el } = SafeDOM;
  const esc = s => html`${s}`;   // escaped text that can be placed inside html``
  const wait = ms => new Promise(r=>setTimeout(r, ms));
  const SKILL_LABEL = {grammar:'grammar', listening:'listening', speaking:'speaking', vocab:'vocabulary'};
  const ORDER = ['rush','ausverkauft','receipt'];

  /* ---------- arcade effects ---------- */
  function fx(){ let f = $('#stage .fx'); if(!f){ f = el('div','fx'); $('#stage').append(f); } return f; }
  let flyTimer = null;
  function startRush(){
    const spawn = ()=>{
      for(let i=0;i<5;i++){
        const img = el('img','fly'); img.src = 'assets/de-a2-l1/broetchen.svg'; img.alt = '';
        const endX = 15 + Math.random()*70, endY = 38 + Math.random()*10;
        img.style.left = endX+'%'; img.style.top = endY+'%';
        img.style.setProperty('--sx', (Math.random()<.5?-1:1)*(300+Math.random()*300)+'px');
        img.style.setProperty('--sy', -(200+Math.random()*250)+'px');
        img.style.setProperty('--d', (1.6+Math.random()*1.2)+'s');
        img.style.setProperty('--r', (Math.random()<.5?-1:1)*(360+Math.random()*360)+'deg');
        img.style.animationDelay = (i*.25)+'s';
        fx().append(img); setTimeout(()=>img.remove(), 4200);
      }
    };
    spawn(); flyTimer = setInterval(spawn, 3200);
  }
  function stopRush(){ clearInterval(flyTimer); flyTimer = null; }
  function puff(){
    for(let i=0;i<18;i++){
      const p = el('div','puff'); const s = 30+Math.random()*60;
      Object.assign(p.style,{left:(40+Math.random()*20)+'%', top:(38+Math.random()*12)+'%', width:s+'px', height:s+'px', animationDelay:(Math.random()*.25)+'s'});
      p.style.setProperty('--px', (Math.random()*160-80)+'px'); p.style.setProperty('--py', (-Math.random()*120)+'px');
      fx().append(p); setTimeout(()=>p.remove(), 1800);
    }
  }
  function showReceipt(){
    const r = el('div','receipt', html`<h4>BÄCKEREI KRÜGER</h4>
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
  const STUCK_SECONDS = 7;    // no input for this long while answering = "stuck in ähm" = punch

  function bar(shields, hits){
    setHTML($('#shields'), html`${[0,1,2].map(i=>html`<span class="${i>=shields?'broken':''}">🥨</span>`)}`);
    setHTML($('#mut'), html`Hits ${[0,1,2].map(i=>html`<span class="${i<hits?'hit':''}">${i<hits?'💥':'⚪'}</span>`)}`);
  }
  function timerStart(seconds, onEnd){
    const t = $('#timer'); t.getAnimations().forEach(a=>a.cancel());
    const a = t.animate([{width:'100%'},{width:'0%'}], {duration:seconds*1000, fill:'forwards'});
    a.onfinish = onEnd; return a;
  }
  function timerStop(a){ a?.cancel(); $('#timer').style.width = '0'; }
  async function titleCard(title, sub){
    const t = $('#titlecard'); setHTML(t, html`<div><div class="k">⚔ BOSS ⚔</div><h1>${title}</h1><p>${sub}</p></div>`);
    t.classList.add('show'); await wait(2600); t.classList.remove('show');
  }
  async function banner(title, blurb){
    const b = el('div','phasebanner', html`<b>${title}</b><span>${blurb}</span>`); $('#stage').append(b);
    await wait(2000); b.remove();
  }

  /* ---------- fight music (assets/audio/boss-theme.mp3) ----------
     Talking is the point of the game, so the music stays in the background:
     a low base level, lower while a character speaks, almost silent while the learner records. */
  const LEVEL = {base:.30, talk:.12, mic:.05};   // clearly audible, dialogue always on top
  const music = {
    src: 'assets/audio/boss-theme.mp3', el: null, talking:false, mic:false, fadeId:0,
    target(){ return this.mic ? LEVEL.mic : this.talking ? LEVEL.talk : LEVEL.base; },
    start(){
      if(window.Voice && Voice.isMuted && Voice.isMuted()) return;
      try {
        const a = this.el = new Audio(this.src); a.loop = true; a.volume = 0;
        a.play().then(()=>this.fade(this.target(), 1200)).catch(()=>{ this.el = null; });   // no file / autoplay blocked: fight goes on silently
      } catch(e){ this.el = null; }
    },
    // timer-based fade (animation frames pause in background tabs, timers keep going)
    fade(to, ms){ const a = this.el; if(!a) return Promise.resolve(); const id = ++this.fadeId, from = a.volume, t0 = Date.now();
      return new Promise(res=>{ const iv = setInterval(()=>{ if(id!==this.fadeId || !this.el){ clearInterval(iv); return res(); }
        const k = Math.min(1,(Date.now()-t0)/ms); a.volume = Math.max(0, Math.min(1, from+(to-from)*k)); if(k>=1){ clearInterval(iv); res(); } }, 30); }); },
    stop(){ const a = this.el; if(!a) return; this.el = null; this.fadeId++; const from = a.volume, t0 = Date.now();
      const iv = setInterval(()=>{ const k = Math.min(1,(Date.now()-t0)/800); a.volume = from*(1-k); if(k>=1){ clearInterval(iv); a.pause(); } }, 30); },
    duck(on){ this.talking = on; if(this.el) this.fade(this.target(), 250); },
    micOn(on){ this.mic = on; if(this.el) this.fade(this.target(), 200); },
  };
  window.addEventListener('sprachwelt-mute', e=>{ if(!music.el) return; if(e.detail) music.el.pause(); else music.el.play().catch(()=>{}); });
  window.addEventListener('sprachwelt-mic', e=>music.micOn(!!e.detail));
  window.addEventListener('sprachwelt-speaking', e=>music.duck(!!e.detail));

  /* ---------- punch sound (assets/audio/punch.mp3) ---------- */
  const punchSfx = { src:'assets/audio/punch.mp3', volume:.45 };
  function playPunch(){
    if(window.Voice && Voice.isMuted && Voice.isMuted()) return;
    try { const a = new Audio(punchSfx.src); a.volume = punchSfx.volume; a.play().catch(()=>{}); } catch(e){}
  }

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
    playPunch();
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
    await new Promise(res=>{ k.querySelector('#koBtn').onclick = res; });
    k.remove();
  }

  /* ---------- the fight ---------- */
  async function run(o){
    const {lesson, contract, runStep} = o, B = lesson.boss, game = o.run;
    const sub = o.reason==='hearts' ? 'Out of hearts! Win this to get back in the game.' : `Three ${SKILL_LABEL[o.skill]||o.skill} mistakes. Frau Krüger has had enough.`;
    music.start();
    await titleCard(B.title, sub);
    document.body.classList.add('boss-mode');
    o.setCurQuest?.(null); setHTML($('#curquest'), html`<small>Boss</small>${B.title}`);
    let shields = 3, hits = 0; bar(shields, hits); blood(0);
    // ElevenLabs boss voice: anger starts at 0 and rises with every mistake; her known lines are prefetched
    if(window.Voice?.hasBossVoice?.()){
      Voice.setBossAnger(0);
      const known = [...B.intro.filter(n=>n.who==='krueger').map(n=>n.text), ...B.taunts, B.victory.text, B.defeat.text,
                     ...Object.values(B.phases).flatMap(ph=>ph.steps.flatMap(st=>(st.npc||[]).filter(n=>n.who==='krueger').map(n=>n.text)))];
      const lines = [...new Set(known)];
      Voice.prefetchBoss(lines.slice(0, 12), [0,1]);                  // what she is likely to say first
      setTimeout(()=>Voice.prefetchBoss(lines, [2,3,4]), 1500);        // angrier versions in the background
    }
    const say = async (who, text)=>{ music.duck(true); await contract.showLine(who, text); music.duck(false); };
    for(const n of B.intro){ if(n.enter) await contract.enter(n.who); await say(n.who, n.text); }
    // clear the bakery: a 1-vs-1 fight with Monster-Krüger
    await contract.leave('jonas');
    if(o.scene?.arena) await o.scene.arena(true);
    const st = $('#stage');
    st.classList.add('morphing');
    try { if(o.scene?.morph) await o.scene.morph('krueger', true); }
    finally { st.classList.remove('morphing'); }
    window.dispatchEvent(new CustomEvent('sprachwelt-boss',{detail:true}));

    const first = B.phaseForSkill[o.skill] || 'rush';
    const phases = [first, ...ORDER.filter(p=>p!==first)];
    let taunt = 0, jon = 0, defeated = false;
    const PUNCH_LINES = {
      stuck:['Ähm? Ähm?! Raus damit!', 'Hallo? Ich warte!', 'Schlaf nicht ein!'],
      filler:['Kein „Ähm“ in meiner Bäckerei!', 'Ä-ä-äh? Nochmal, aber flüssig!', 'Stotter nicht, bestell!'],
      slow:['Zu langsam! Die Brötchen werden kalt!'],
    };

    for(const key of phases){
      const ph = B.phases[key];
      await banner(ph.title, ph.blurb);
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
          const takeHit = async (kind)=>{
            busy = true; stopClocks();
            hits++; bar(shields, hits);
            window.Voice?.setBossAnger?.(hits);   // every mistake makes her angrier (ElevenLabs anger 0 → 4)
            const written = kind==='wrong' ? B.taunts[taunt++ % B.taunts.length] : PUNCH_LINES[kind][Math.floor(Math.random()*PUNCH_LINES[kind].length)];
            const EVENT = {wrong:'the learner answered wrong, you just punched them', filler:'the learner said ähm / stuttered, you just punched them',
                           stuck:'the learner was silent for 7 seconds, you just punched them', slow:'the learner ran out of time, you just punched them'}[kind] || 'you just punched the learner';
            if(window.CharacterAgents){
              // both agents think at the same time: her taunt and Jonas' comment from the side
              const kr = CharacterAgents.get('krueger').react(EVENT + ` (hit ${hits} of 3)`, {mode:'boss', fallback:written});
              const jo = jon % 2 === 0 ? CharacterAgents.get('jonas').react(`Frau Krüger just punched the learner (${kind}). Comment from the side.`,
                           {mode:'boss', role:'cheeky flatmate watching from the side, unhelpful but supportive', fallback: B.jonas[(jon/2|0) % B.jonas.length], fallbackExpr:'happy'}) : null;
              const k = await kr; await say('krueger', k.text);
              if(jo) jo.then(j=>j.text && contract.showLine('jonas', j.text));
            } else {
              await say('krueger', written);
              if(jon % 2 === 0) contract.showLine('jonas', window.Cast ? Cast.line('jonas','bossTaunt').text : B.jonas[(jon/2|0) % B.jonas.length]);
            }
            jon++;
            busy = false;
            if(hits >= KO_HITS){ signal.abort(); return; }
          };
          async function onStuck(){ if(busy || signal.aborted) return; await takeHit('stuck'); if(!signal.aborted) startClocks(); }
          r = await runStep(step, {mode:'boss', signal, onReady: startClocks, onWrong: async (st, point, kind)=>{
            await takeHit(kind==='filler' ? 'filler' : 'wrong');
            if(!signal.aborted) startClocks();
            return false;
          }});
          stopClocks();
          panel.removeEventListener('pointerdown', activity); panel.removeEventListener('keydown', activity); panel.removeEventListener('input', activity);
          if(r==='aborted' && timedOut && hits < KO_HITS) await takeHit('slow');
          if(hits >= KO_HITS){ defeated = true; break; }
        } while(r !== 'done');
        if(defeated) break;
      }
      if(key==='rush') stopRush();
      if(defeated){ receipt?.remove(); break; }
      if(receipt){ const s = receipt.querySelector('#rsum'); if(s) s.textContent = '13,50 €'; }
      shields--; bar(shields, hits);
      Scoring.bossPhaseWon(game); o.hud(false, 15);
      contract.react('krueger', 'surprised');
      await wait(900); receipt?.remove();
    }
    fx().replaceChildren(); stopRush();

    if(!defeated){
      if(o.scene?.morph) await o.scene.morph('krueger', false);
      if(o.scene?.arena) await o.scene.arena(false);
      window.dispatchEvent(new CustomEvent('sprachwelt-boss',{detail:false}));
      Scoring.bossResult(game, true); o.hud(true, 25);
      confetti();
      await say(B.victory.who, B.victory.text);
      await say('jonas', 'Wow. I am impressed. And hungry.');
      await contract.leave('jonas');
      music.stop();
      blood(0);
      document.body.classList.remove('boss-mode'); window.Voice?.setBossAnger?.(null);
      return true;
    }
    Scoring.bossResult(game, false); o.hud(true);
    music.stop();
    await koScreen();
    blood(0);
    if(o.scene?.morph) await o.scene.morph('krueger', false);
    if(o.scene?.arena) await o.scene.arena(false);
    window.dispatchEvent(new CustomEvent('sprachwelt-boss',{detail:false}));
    await contract.showLine(B.defeat.who, B.defeat.text);
    await contract.leave('jonas');
    document.body.classList.remove('boss-mode'); window.Voice?.setBossAnger?.(null);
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

  window.Boss = { run };
})();
