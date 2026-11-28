/* Boss encounter: "Frau Krüger und die letzte Brezel".
   Triggered by the game after 3 errors in one skill, or when hearts hit 0.
   Three short phases; the one that trains the triggering skill comes first.
   The learner has 3 "Mut" (courage) in the fight instead of hearts, so it can't drain the lesson.
   Win: +2 hearts, back to the quest. Lose: a short targeted practice round, then retry or continue (never trapped). */
(function(){
  const $ = s => document.querySelector(s);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if(cls) e.className = cls; if(html!=null) e.innerHTML = html; return e; };
  const esc = s => String(s).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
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
    const r = el('div','receipt', `<h4>BÄCKEREI KRÜGER</h4>
      <div class="r"><span>3× Brötchen</span><span>1,80</span></div>
      <div class="r"><span>1× Kaffee</span><span>2,40</span></div>
      <div class="r"><span>2× Sesambrötchen</span><span>1,60</span></div>
      <div class="r"><span>1× Roggenbrot</span><span>4,20</span></div>
      <div class="r"><span>1× Kuchen</span><span>3,50</span></div>
      <div class="r sum"><span>SUMME</span><span id="rsum">??,?? €</span></div>`);
    fx().append(r); return r;
  }
  function confetti(){ for(let i=0;i<3;i++) setTimeout(puff, i*250); }

  /* ---------- boss HUD ---------- */
  function bar(shields, mut){
    $('#shields').innerHTML = [0,1,2].map(i=>`<span class="${i>=shields?'broken':''}">🥨</span>`).join('');
    $('#mut').innerHTML = 'Mut ' + [0,1,2].map(i=>`<span class="${i>=mut?'lost':''}">💪</span>`).join('');
  }
  function timerStart(seconds, onEnd){
    const t = $('#timer'); t.getAnimations().forEach(a=>a.cancel());
    const a = t.animate([{width:'100%'},{width:'0%'}], {duration:seconds*1000, fill:'forwards'});
    a.onfinish = onEnd; return a;
  }
  function timerStop(a){ a?.cancel(); $('#timer').style.width = '0'; }
  async function titleCard(title, sub){
    const t = $('#titlecard'); t.innerHTML = `<div><div class="k">⚔ BOSS ⚔</div><h1>${esc(title)}</h1><p>${esc(sub)}</p></div>`;
    t.classList.add('show'); await wait(2600); t.classList.remove('show');
  }
  async function banner(title, blurb){
    const b = el('div','phasebanner', `<b>${esc(title)}</b><span>${esc(blurb)}</span>`); $('#stage').append(b);
    await wait(2000); b.remove();
  }

  /* ---------- the fight ---------- */
  async function run(o){
    const {lesson, contract, runStep} = o, B = lesson.boss, game = o.run;
    const sub = o.reason==='hearts' ? 'Out of hearts! Win this to get back in the game.' : `Three ${SKILL_LABEL[o.skill]||o.skill} mistakes. Frau Krüger has had enough.`;
    await titleCard(B.title, sub);
    document.body.classList.add('boss-mode');
    o.setCurQuest?.(null); $('#curquest').innerHTML = `<small>Boss</small>${esc(B.title)}`;
    let shields = 3, mut = 3; bar(shields, mut);
    for(const n of B.intro){ if(n.enter) await contract.enter(n.who); await contract.showLine(n.who, n.text); }

    const first = B.phaseForSkill[o.skill] || 'rush';
    const phases = [first, ...ORDER.filter(p=>p!==first)];
    let taunt = 0, jon = 0, defeated = false;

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
          // the clock only runs while the learner can answer: not during her lines or the taunts
          let timedOut = false, t = null;
          const startClock = ()=>{ timerStop(t); t = timerStart(ph.seconds, ()=>{ timedOut = true; signal.abort(); }); };
          r = await runStep(step, {mode:'boss', signal, onReady: startClock, onWrong: async ()=>{
            timerStop(t);
            mut--; bar(shields, mut);
            $('#stage').classList.add('shake'); setTimeout(()=>$('#stage').classList.remove('shake'), 500);
            await contract.showLine('krueger', B.taunts[taunt++ % B.taunts.length]);
            if(jon % 2 === 0) contract.showLine('jonas', B.jonas[(jon/2|0) % B.jonas.length]);
            jon++;
            if(mut <= 0) signal.abort(); else startClock();
            return false;
          }});
          timerStop(t);
          if(r==='aborted' && timedOut && mut > 0){
            mut--; bar(shields, mut);
            await contract.showLine('krueger', 'Zu langsam! Die Brötchen werden kalt!');
          }
          if(mut <= 0){ defeated = true; break; }
        } while(r !== 'done');
        if(defeated) break;
      }
      if(key==='rush') stopRush();
      if(defeated){ receipt?.remove(); break; }
      if(receipt){ const s = receipt.querySelector('#rsum'); if(s) s.textContent = '13,50 €'; }
      shields--; bar(shields, mut); Scoring.bossPhaseWon(game); o.hud(false, 15);
      contract.react('krueger', 'surprised');
      await wait(900); receipt?.remove();
    }
    fx().replaceChildren(); stopRush();

    if(!defeated){
      Scoring.bossResult(game, true); o.hud(true, 25);
      confetti();
      await contract.showLine(B.victory.who, B.victory.text);
      await contract.showLine('jonas', 'Wow. Ich bin beeindruckt. Und hungrig.');
      await contract.leave('jonas');
      document.body.classList.remove('boss-mode');
      return true;
    }
    Scoring.bossResult(game, false); o.hud(true);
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
      m.innerHTML = `<div class="kicker">Kurz üben</div><h1>Quick practice</h1>
        <p class="lead">Frau Krüger won this round. Here's what tripped you up. Get these right, then try again or go back to your quest.</p>
        <div class="merken">${list.map((p,i)=>`<div><b>${esc(lesson.points[p]?.title||p)}</b>${esc(lesson.points[p]?.rule||'')}
          ${drills[i] ? `<div style="margin-top:8px"><i>${esc(drills[i].q)}</i><div class="choices" style="margin-top:6px" data-i="${i}">${drills[i].opts.map(o=>`<button data-ok="${o.ok?1:0}">${esc(o.t)}</button>`).join('')}</div></div>` : ''}</div>`).join('') || '<div>Take a breath and have another go.</div>'}</div>
        <div class="row"><button class="primary" id="fightAgain">Nochmal kämpfen</button><button id="backQuest">Zurück zur Quest</button></div>`;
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
