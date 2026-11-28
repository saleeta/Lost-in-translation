/* Game layer: lesson flow, quests, hearts/XP/combo, side panel, end screen.
   Talks to the scene only through a small event contract:
     showLine(who, text, opts) · react(who, expression) · enter(who) / leave(who) · questResult(quest, outcome)
   The Director/Stage Manager decide what that looks like on screen. */
(function(){
  const L = window.LESSON_DE_A2_BAKERY;
  const $ = s => document.querySelector(s);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if(cls) e.className = cls; if(html!=null) e.innerHTML = html; return e; };
  const esc = s => String(s).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const wait = ms => new Promise(r=>setTimeout(r, ms));
  const shuffle = a => { a = [...a]; for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; };
  const SKILL_LABEL = {grammar:'Grammatik', listening:'Hören', speaking:'Sprechen', vocab:'Wortschatz'};
  const SKILL_COLOR = {grammar:'var(--grammar)', listening:'var(--listening)', speaking:'var(--speaking)', vocab:'var(--vocab)'};
  const WRONG_LINES = ['Wie bitte?', 'Hm… nicht ganz.', 'Äh… was meinen Sie?', 'Das habe ich nicht verstanden.'];
  const SAVE_KEY = 'sprachwelt.' + L.id;

  /* ---------- event bus (the contract) ---------- */
  const bus = {};
  const on = (e, f) => (bus[e] = bus[e] || []).push(f);
  const emit = (e, ...a) => (bus[e]||[]).forEach(f=>f(...a));

  let scene, run, wrongIx = 0, curQuest = null;

  const contract = {
    showLine(who, text, opts={}){ emit('showLine', who, text, opts); return scene.line({speaker:who, text, result:opts.result, cues:opts.cues, hideText:opts.hide}); },
    react(who, expr){ emit('react', who, expr); return scene.express(who, expr); },
    enter(who){ return scene.enter(who); },
    leave(who){ return scene.leave(who); },
    questResult(q, outcome){ emit('questResult', q, outcome); },
  };

  /* ---------- HUD ---------- */
  function renderHearts(anim){
    const h = $('#hearts'); const prev = [...h.children].map(c=>!c.classList.contains('lost'));
    h.replaceChildren();
    for(let i=0;i<Scoring.MAX_HEARTS;i++){
      const s = el('span','heart','❤️'); const alive = i < run.hearts;
      if(!alive) s.classList.add('lost');
      if(anim && prev[i] && !alive) s.classList.add('pop');
      if(anim && prev.length && !prev[i] && alive) s.classList.add('gain');
      h.append(s);
    }
  }
  function renderXp(gain){
    const x = $('#xp'); x.innerHTML = `${run.xp}<small>XP</small>`;
    if(gain){ const f = el('span','float','+'+gain); x.append(f); setTimeout(()=>f.remove(), 1200); }
    const c = $('#combo'); c.textContent = `×${run.combo} Combo`; c.classList.toggle('show', run.combo >= 2);
  }
  function renderQuests(){
    const ul = $('#quests'); ul.replaceChildren();
    L.quests.forEach((q,i)=>{
      const done = run.questsDone[q.id], active = curQuest===q;
      const li = el('li', done ? 'done' : active ? 'active' : '');
      li.innerHTML = `<span class="ic">${done?'✓':i+1}</span><div><div class="t">${esc(q.title)}</div><div class="g">${esc(q.goal)}</div>
        <div class="sk">${q.skills.map(s=>`<span class="dot" title="${SKILL_LABEL[s]}" style="background:${SKILL_COLOR[s]}"></span>`).join('')}</div></div>`;
      ul.append(li);
    });
  }
  function renderSkills(){
    const m = Scoring.mastery(run), box = $('#skills'); box.replaceChildren();
    Scoring.SKILLS.forEach(k=>{
      if(m[k]==null) return;
      const d = el('div','skill', `<div class="row"><span>${SKILL_LABEL[k]}</span><small>${m[k]}%</small></div><div class="bar"><i style="background:${SKILL_COLOR[k]}"></i></div>`);
      box.append(d); requestAnimationFrame(()=>d.querySelector('i').style.width = m[k]+'%');
    });
  }
  function hud(anim, gain){ renderHearts(anim); renderXp(gain); renderSkills(); renderQuests(); }
  function setCurQuest(q){ curQuest = q; $('#curquest').innerHTML = q ? `<small>Quest ${L.quests.indexOf(q)+1} / ${L.quests.length}</small>${esc(q.title)}` : `<small>Lektion</small>${esc(L.title)}`; renderQuests(); }
  function toast(t){ const d = el('div','toast',t); document.body.append(d); setTimeout(()=>d.remove(), 2500); }

  /* ---------- task panel: one step ---------- */
  // ctx: {mode:'lesson'|'boss', onWrong(step, point), signal:{aborted}}  → resolves 'done' | 'aborted'
  function runStep(step, ctx={mode:'lesson'}){
    return new Promise(async resolve=>{
      const panel = $('#panel'); panel.replaceChildren(el('p','waiting','…'));
      let finished = false, mistakes = 0;
      const finish = r => { if(finished) return; finished = true; resolve(r); };
      if(ctx.signal) ctx.signal.onabort = ()=>finish('aborted');

      // NPC lines first (voice + bubble); listening steps hide the text
      const speakNpc = async (slow) => { for(const n of step.npc||[]) await contract.showLine(n.who, n.text, {hide:n.hide}); };
      await speakNpc();
      if(finished) return;

      panel.replaceChildren();
      panel.append(el('p','prompt', esc(step.prompt)));
      const meta = el('div','meta'); (step.skills||[]).forEach(s=>meta.append(el('span','skill-chip', SKILL_LABEL[s]))); meta.querySelectorAll('.skill-chip').forEach((c,i)=>{ c.style.color = c.style.borderColor = SKILL_COLOR[step.skills[i]]; });
      panel.append(meta);
      const body = el('div'); panel.append(body);
      const fb = el('div','feedback'); panel.append(fb);
      if(step.type==='note'){ const n = step.note || L.quests[0].steps[0].note; body.append(el('div','note', `<b>Zettel von ${esc(n.from)}</b>${esc(n.text)}`)); }
      if(step.npc?.some(n=>n.hide)){
        const lb = el('div','listenbar');
        const again = el('button','', '🔊 Nochmal hören'); again.onclick = async ()=>{ again.disabled = true; await speakNpc(); again.disabled = false; };
        lb.append(again); body.append(lb);
      }

      const showFeedback = (ok, text, hint) => {
        fb.className = 'feedback show ' + (ok ? 'good' : 'bad');
        fb.innerHTML = esc(text) + (hint ? `<span class="hint">Tipp: <b>${esc(hint)}</b></span>` : '');
      };

      async function onWrong(given, fbText, point, kind='wrong'){
        mistakes++;
        if(ctx.mode==='lesson'){ Scoring.wrong(run, step, point); hud(true); }
        showFeedback(false, fbText || 'Nicht ganz. Try again.', step.hint);
        panel.classList.add('shake'); setTimeout(()=>panel.classList.remove('shake'), 500);
        await contract.showLine('you', given, {result:'wrong'});
        const npc = (step.npc && step.npc[0]?.who) || 'krueger';
        if(ctx.mode==='lesson') await contract.showLine(npc, WRONG_LINES[wrongIx++ % WRONG_LINES.length]);
        // a boss fight may take over the panel; afterwards the step restarts cleanly
        if(await ctx.onWrong?.(step, point || step.point, kind)) finish('retry');
      }
      async function onRight(sayText){
        let gain = 0;
        if(ctx.mode==='lesson'){ gain = Scoring.correct(run, step).xp; hud(false, gain); }
        showFeedback(true, mistakes ? 'Richtig! Weiter geht\'s.' : ['Super!','Genau!','Perfekt!','Sehr gut!'][Math.floor(Math.random()*4)]);
        body.querySelectorAll('button').forEach(b=>b.disabled = true);
        if(sayText) await contract.showLine('you', sayText, {result:'correct', cues:step.cues});
        else contract.react((step.npc && step.npc[0]?.who) || 'krueger', 'happy');
        await wait(500);
        finish('done');
      }

      /* --- choice-like steps --- */
      if(['note','choice','listen','gap'].includes(step.type)){
        if(step.type==='gap') body.append(el('div','gapline', esc(step.sentence).replace('___','<span class="blank">?</span>')));
        const box = el('div','choices'); body.append(box);
        shuffle(step.choices).forEach(c=>{
          const b = el('button','', esc(c.t)); box.append(b);
          b.onclick = async ()=>{
            box.querySelectorAll('button').forEach(x=>x.disabled = true);
            const filled = step.sentence ? step.sentence.replace('___', c.t) : c.t;
            if(c.ok){
              b.classList.add('right');
              const blank = body.querySelector('.blank'); if(blank) blank.textContent = c.t;
              await onRight(step.say===true ? filled : (typeof step.say==='string' ? step.say : null));
            } else {
              b.classList.add('wrong');
              await onWrong(step.type==='choice' || step.type==='gap' ? filled : c.t, c.fb, c.point);
              if(!finished) box.querySelectorAll('button:not(.wrong)').forEach(x=>x.disabled = false);
            }
          };
        });
      }

      /* --- sentence building --- */
      if(step.type==='tiles'){
        const words = step.answer.split(' '), ans = el('div','tiles-answer'), bank = el('div','tiles-bank');
        const tiles = shuffle([...words, ...(step.extra||[])]).map(w=>{
          const t = el('button','tile', esc(w)); t.dataset.w = w;
          t.onclick = ()=>{ if(t.classList.contains('used')) return; t.classList.add('used'); const p = el('button','tile', esc(w)); p.onclick = ()=>{ p.remove(); t.classList.remove('used'); }; p.dataset.w = w; ans.append(p); };
          return t;
        });
        bank.append(...tiles);
        const check = el('button','primary','Prüfen'), clear = el('button','','Zurücksetzen');
        clear.onclick = ()=>{ ans.replaceChildren(); tiles.forEach(t=>t.classList.remove('used')); };
        check.onclick = async ()=>{
          const said = [...ans.children].map(c=>c.dataset.w).join(' ');
          if(!said) return;
          if(said === step.answer) return onRight(step.say || said + '.');
          check.disabled = clear.disabled = true;
          const m = (step.mistakes||[]).find(m=>(' '+said+' ').includes(' '+m.has+' '));
          await onWrong(said + '.', m ? m.fb : 'The words or their order aren\'t right yet.', m?.point);
          if(!finished){ check.disabled = clear.disabled = false; clear.onclick(); }
        };
        body.append(ans, bank, el('div','row'));
        body.lastChild.style.cssText = 'display:flex;gap:8px'; body.lastChild.append(check, clear);
      }

      /* --- paying with coins --- */
      if(step.type==='pay'){
        const coins = [[5,'5 €','note5'],[2,'2 €',''],[1,'1 €',''],[.5,'50 ct',''],[.2,'20 ct',''],[.1,'10 ct','copper']];
        const tray = el('div','tray'), list = el('div'), total = el('span','total','0,00 €'); tray.append(list, total);
        let paid = [];
        const fmt = v => v.toFixed(2).replace('.',',') + ' €';
        const sum = () => Math.round(paid.reduce((a,b)=>a+b,0)*100)/100;
        const redraw = () => { list.replaceChildren(...paid.map((v,i)=>{ const c = el('span','c', fmt(v)); c.title='take back'; c.onclick=()=>{ paid.splice(i,1); redraw(); }; return c; })); total.textContent = fmt(sum()); };
        const row = el('div','coins');
        coins.forEach(([v,label,cls])=>{ const c = el('button','coin '+(cls|| (v>=1?'':'silver')), label); c.onclick=()=>{ paid.push(v); redraw(); }; row.append(c); });
        const payBtn = el('button','primary','Bezahlen'), clr = el('button','','Zurücknehmen'); clr.onclick = ()=>{ paid = []; redraw(); };
        payBtn.onclick = async ()=>{
          const s = sum(); if(!s) return;
          if(Math.abs(s - step.amount) < .001) return onRight(`Hier, bitte: ${fmt(s)}.`);
          payBtn.disabled = true;
          await onWrong(`Hier, bitte: ${fmt(s)}.`, s < step.amount ? `Das ist zu wenig: ${fmt(s)} instead of ${fmt(step.amount)}.` : `Das ist zu viel: try to pay exactly ${fmt(step.amount)}.`);
          if(!finished){ payBtn.disabled = false; paid = []; redraw(); }
        };
        const r2 = el('div'); r2.style.cssText='display:flex;gap:8px'; r2.append(payBtn, clr);
        body.append(row, tray, r2);
      }

      /* --- speaking (or typing) --- */
      if(step.type==='speak'){
        const row = el('div','speakrow');
        const input = el('input'); input.placeholder = 'Sag es laut 🎤 oder tippe hier…'; input.autocomplete='off';
        const mic = el('button','mic','🎤'); mic.title = 'Speak your answer';
        const check = el('button','primary','Prüfen');
        let rec = null;
        if(!Voice.canListen()){ mic.disabled = true; mic.title = 'Speech input not available here: type your answer'; }
        mic.onclick = async ()=>{
          const micState = on => window.dispatchEvent(new CustomEvent('sprachwelt-mic', {detail:on}));   // music drops while you speak
          if(rec){ mic.classList.remove('rec'); mic.textContent='…'; micState(false); try{ input.value = await rec.stop(); } catch(e){ showFeedback(false, e.message); } rec = null; mic.textContent='🎤'; if(input.value) check.onclick(); return; }
          try { micState(true); rec = await Voice.listen(()=>panel.dispatchEvent(new Event('input'))); mic.classList.add('rec'); mic.textContent='■'; fb.className='feedback show good'; fb.textContent='Ich höre zu… tap ■ when you\'re done.'; }
          catch(e){ micState(false); showFeedback(false, e.message); rec = null; }
        };
        check.onclick = async ()=>{
          const said = input.value.trim(); if(!said) return;
          if(ctx.mode==='boss'){
            const h = Scoring.hesitation(said);
            if(h){ check.disabled = true; await onWrong(said, h, null, 'filler'); if(!finished){ check.disabled = false; input.select(); } return; }
          }
          const r = Scoring.checkFree(step, said);
          if(r.ok) return onRight(said.replace(/[.!?]*$/,'') + '.');
          check.disabled = true;
          await onWrong(said, r.fb, r.point);
          if(!finished){ check.disabled = false; input.select(); }
        };
        input.addEventListener('keydown', e=>{ if(e.key==='Enter') check.onclick(); });
        row.append(mic, input, check); body.append(row);
        setTimeout(()=>input.focus(), 50);
      }
      ctx.onReady?.();   // the learner can answer from now on (boss timers start here)
    });
  }

  /* ---------- lesson flow ---------- */
  async function playLesson(){
    run = Scoring.newRun(L); wrongIx = 0; hud(false); setCurQuest(null);
    for(const n of L.intro){
      if(n.enter) await contract.enter(n.who);
      await contract.showLine(n.who, n.text);
      if(n.leave) await contract.leave(n.who);
    }
    for(const q of L.quests){
      setCurQuest(q);
      for(const step of q.steps){
        let r;
        do {
          r = await runStep(step, {mode:'lesson', onWrong: async ()=>{
            const b = Scoring.bossCheck(run);
            if(!b) return false;
            run.bossTriggered[b.skill] = true;
            await Boss.run({lesson:L, run, contract, scene, runStep, skill:b.skill, reason:b.reason, hud, setCurQuest});
            setCurQuest(q); hud(true);
            return true;
          }});
        } while(r === 'retry');
      }
      run.questsDone[q.id] = true;
      contract.questResult(q, 'done');
      toast(`✓ Quest geschafft: ${q.title}`);
      hud(false);
    }
    setCurQuest(null);
    for(const n of L.outro) await contract.showLine(n.who, n.text);
    endScreen();
  }

  /* ---------- overlays ---------- */
  function overlay(html){ $('#modal').innerHTML = html; $('#overlay').classList.add('show'); return $('#modal'); }
  function closeOverlay(){ $('#overlay').classList.remove('show'); }

  function startScreen(){
    const best = load();
    const m = overlay(`
      <div class="kicker">Deutsch · ${L.level} · Goethe-Zertifikat · Level 1</div>
      <h1>${esc(L.title)}</h1>
      <p class="lead">Your flatmate Jonas needs breakfast. Go to Frau Krüger's bakery, order everything on his list, and survive her grammar. Five quests, five hearts.</p>
      <div class="qlist">${L.quests.map((q,i)=>`<div>${i+1}. ${esc(q.title)}<small>${q.skills.map(s=>SKILL_LABEL[s]).join(' · ')}</small></div>`).join('')}</div>
      ${best ? `<p class="lead" style="margin-top:14px">Best so far: ${'★'.repeat(best.bestStars)}${'☆'.repeat(3-best.bestStars)} · ${best.bestXp} XP</p>` : ''}
      <p class="lead" style="margin-top:14px">🔊 Voice: <b>${{gradium:'Gradium (natural German voices + speech input)', browser:'your browser\'s German voice', text:'text only (no German voice found)'}[Voice.mode()]}</b></p>
      <div class="row"><button class="primary" id="goBtn">Los geht's!</button></div>`);
    m.querySelector('#goBtn').onclick = ()=>{ closeOverlay(); playLesson(); };
  }

  function endScreen(){
    const stars = Scoring.stars(run, L), acc = Math.round(Scoring.accuracy(run, L)*100), mastery = Scoring.mastery(run);
    const prev = load();
    const save = { bestStars: Math.max(stars, prev?.bestStars||0), bestXp: Math.max(run.xp, prev?.bestXp||0),
                   last: {stars, xp:run.xp, accuracy:acc, mastery, date:new Date().toISOString()} };
    store(save);
    const m = overlay(`
      <div class="kicker">Lektion geschafft</div>
      <h1>${esc(L.title)}</h1>
      <div class="stars"><span>★</span><span>★</span><span>★</span></div>
      <div class="stats"><div><b>${run.xp}</b><small>XP</small></div><div><b>${acc}%</b><small>first try</small></div><div><b>${run.bestCombo}</b><small>best combo</small></div><div><b>${run.bossWins}/${run.bossWins+run.bossLosses}</b><small>boss fights won</small></div></div>
      <p class="lead" style="margin-top:10px">Best result: ${'★'.repeat(save.bestStars)}${'☆'.repeat(3-save.bestStars)} · ${save.bestXp} XP</p>
      <h2>Skills</h2><div class="skills">${Scoring.SKILLS.filter(k=>mastery[k]!=null).map(k=>`<div class="skill"><div class="row"><span>${SKILL_LABEL[k]}</span><small>${mastery[k]}%</small></div><div class="bar"><i style="background:${SKILL_COLOR[k]};width:${mastery[k]}%"></i></div></div>`).join('')}</div>
      <h2>Merken</h2>
      <div class="merken">${run.review.length ? run.review.map(p=>`<div><b>${esc(L.points[p]?.title||p)}</b>${esc(L.points[p]?.rule||'')}</div>`).join('') : '<div><b>Nothing to review!</b>Every answer was right the first time.</div>'}</div>
      <div class="nextloc"><span class="lock">🔒</span><div><b>Next: ${esc(L.next)}</b><br><small>Wechselpräpositionen and furniture. Coming soon.</small></div></div>
      <div class="row"><button class="primary" id="againBtn">Nochmal spielen</button></div>`);
    m.querySelectorAll('.stars span').forEach((s,i)=>setTimeout(()=>s.classList.toggle('on', i<stars), 400+i*350));
    m.querySelector('#againBtn').onclick = restart;
  }

  function load(){ try{ return JSON.parse(localStorage.getItem(SAVE_KEY)||'null'); }catch(e){ return null; } }
  function store(v){ try{ localStorage.setItem(SAVE_KEY, JSON.stringify(v)); }catch(e){} }
  function restart(){ location.reload(); }

  /* ---------- boot ---------- */
  async function boot(){
    await Voice.init();
    $('#vmode').textContent = {gradium:'Gradium voice', browser:'browser voice', text:'text only'}[Voice.mode()];
    scene = Director.create($('#stage'), {...L.scene, voice: Voice});
    await scene.ready;
    // boss HUD + timer live inside the stage
    $('#stage').append(el('div','bossbar','<span>🥨 Boss</span><span class="shields" id="shields"></span><span class="mut" id="mut"></span>'), el('div','timer'));
    $('#stage').querySelector('.timer').id = 'timer';
    $('#muteBtn').onclick = ()=>{ const m = $('#muteBtn').textContent==='🔊'; Voice.setMuted(m); $('#muteBtn').textContent = m ? '🔇' : '🔊'; };   // also mutes the fight music
    $('#restartBtn').onclick = restart;
    run = Scoring.newRun(L); hud(false);
    $('#panel').replaceChildren(el('p','waiting','Press „Los geht\'s!“ to start.'));
    startScreen();
  }

  window.Game = { on, emit, runStep, contract, get run(){ return run; } };
  boot();
})();
