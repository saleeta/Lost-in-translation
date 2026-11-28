/* Game layer: lesson flow, quests, hearts/XP/combo, side panel, end screen.
   Talks to the scene only through a small event contract:
     showLine(who, text, opts) · react(who, expression) · enter(who) / leave(who) · questResult(quest, outcome)
   The Director/Stage Manager decide what that looks like on screen. */
(function(){
  const L = window.LESSON_DE_A2_BAKERY;
  const $ = s => document.querySelector(s);
  // all markup goes through SafeDOM: html`` escapes every interpolated value, el() sets plain text unless given html``
  const { html, setHTML, el } = SafeDOM;
  const esc = s => html`${s}`;   // escaped text that can be placed inside html``
  const wait = ms => new Promise(r=>setTimeout(r, ms));
  const shuffle = a => { a = [...a]; for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; };
  const QUEST_EN = {q1:'Jonas’ shopping note', q2:'Order like a pro', q3:'Sold out!', q4:'That’ll be…', q5:'A little small talk'};
  const questName = q => QUEST_EN[q.id] || q.goal || q.title;
  const SKILL_LABEL = {grammar:'Grammar', listening:'Listening', speaking:'Speaking', vocab:'Vocabulary'};
  const SKILL_COLOR = {grammar:'var(--grammar)', listening:'var(--listening)', speaking:'var(--speaking)', vocab:'var(--vocab)'};
  const WRONG_LINES = ['Wie bitte?', 'Hm… nicht ganz.', 'Äh… was meinen Sie?', 'Das habe ich nicht verstanden.'];
  const ENGLISH_LINES = ['Englisch? Wir sind in Berlin! Auf Deutsch, bitte.', 'No English! Hier wird Deutsch gesprochen.', 'Das war Englisch… nochmal auf Deutsch, bitte!'];
  const UMM_LINES = ['Ähm, ähm, ähm! Sprich in ganzen Sätzen!', 'Zu viele „Ähms“! Tief durchatmen und nochmal.', 'Hör auf zu stottern! Ein sauberer Satz, bitte.'];
  const SAVE_KEY = 'sprachwelt.' + L.id;

  /* ---------- event bus (the contract) ---------- */
  const bus = {};
  const on = (e, f) => (bus[e] = bus[e] || []).push(f);
  const emit = (e, ...a) => (bus[e]||[]).forEach(f=>f(...a));

  let scene, run, wrongIx = 0, curQuest = null, hintStep = null;

  const contract = {
    showLine(who, text, opts={}){ emit('showLine', who, text, opts); return scene.line({speaker:who, text, result:opts.result, cues:opts.cues, hideText:opts.hide, noProps:opts.noProps}); },
    react(who, expr){ emit('react', who, expr); return scene.express(who, expr); },
    enter(who){ return scene.enter(who); },
    leave(who){ return scene.leave(who); },
    questResult(q, outcome){ emit('questResult', q, outcome); },
  };

  /* ---------- HUD ---------- */
  let hurtCtx = null;
  function hurtSound(){   // a small downward "ow" blip whenever a heart is lost
    try{ if(window.Voice?.isMuted?.()) return;
      hurtCtx = hurtCtx || new (window.AudioContext||window.webkitAudioContext)();
      if(hurtCtx.state==='suspended') hurtCtx.resume();
      const t = hurtCtx.currentTime;
      const o = hurtCtx.createOscillator(), g = hurtCtx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(240, t);
      o.frequency.exponentialRampToValueAtTime(70, t + .28);
      g.gain.setValueAtTime(.1, t);
      g.gain.exponentialRampToValueAtTime(.0001, t + .38);
      o.connect(g); g.connect(hurtCtx.destination);
      o.start(t); o.stop(t + .42);
    }catch(e){}
  }
  function renderHearts(anim){
    const meter = $('#hearts');
    const max = Scoring.MAX_HEARTS;
    const previous = Number(meter.getAttribute('aria-valuenow'));
    meter.setAttribute('aria-valuemax', max);
    meter.setAttribute('aria-valuenow', run.hearts);
    meter.querySelector('.health-value').textContent = `${run.hearts}/${max}`;
    meter.style.setProperty('--health-fill', `${100 * run.hearts / max}%`);
    meter.style.setProperty('--health-tick', `${100 / max}%`);
    meter.classList.toggle('is-low', run.hearts <= 2);
    if(anim && run.hearts < previous){ hurtSound(); lossFx('heart', run.hearts - previous); }
  }
  // every loss is seen and heard: the bar flashes red and shakes, a red "−1" floats off it
  function lossFx(kind, n, reason){
    const host = kind === 'heart' ? $('#hearts') : $('#xp'); if(!host) return;
    host.classList.remove('is-hurt'); void host.offsetWidth; host.classList.add('is-hurt');
    setTimeout(()=>host.classList.remove('is-hurt'), 700);
    const f = el('span', 'float loss', (kind==='heart' ? '−' + Math.abs(n) + ' ♥' : '−' + Math.abs(n) + ' XP') + (reason ? ' · ' + reason : ''));
    host.append(f); setTimeout(()=>f.remove(), 1500);
    if(kind !== 'heart') hurtSound();
  }
  function renderXp(gain){
    const x = $('#xp'); setHTML(x, html`${run.xp}<small>XP</small>`);
    if(gain){ const f = el('span','float','+'+gain); x.append(f); setTimeout(()=>f.remove(), 1200); }
    const c = $('#combo'); c.textContent = `×${run.combo} Combo`; c.classList.toggle('show', run.combo >= 2);
  }
  function renderQuests(){
    const ul = $('#quests'); ul.replaceChildren();
    $('#questProgress').textContent = `${L.quests.filter(q=>run.questsDone[q.id]).length} of ${L.quests.length} complete`;
    L.quests.forEach((q,i)=>{
      const done = run.questsDone[q.id], active = curQuest===q;
      const li = el('li', done ? 'done' : active ? 'active' : '');
      if(active) li.setAttribute('aria-current','step');
      setHTML(li, html`<span class="ic">${done?'✓':i+1}</span><div><div class="t">${q.goal}</div>
        <div class="sk">${q.skills.map(s=>html`<span class="dot" title="${SKILL_LABEL[s]}" style="background:${SKILL_COLOR[s]}"></span>`)}</div></div>`);
      ul.append(li);
    });
  }
  function renderSkills(){
    const m = Scoring.mastery(run), box = $('#skills'); box.replaceChildren();
    Scoring.SKILLS.forEach(k=>{
      if(m[k]==null) return;
      const d = el('div','skill', html`<div class="row"><span>${SKILL_LABEL[k]}</span><small>${m[k]}%</small></div><div class="bar"><i style="background:${SKILL_COLOR[k]}"></i></div>`);
      box.append(d); requestAnimationFrame(()=>d.querySelector('i').style.width = m[k]+'%');
    });
  }
  function renderHint(){
    const used = hintStep && run.steps[hintStep.id]?.hinted;
    const left = Scoring.MAX_HINTS-run.hintsUsed;
    $('#hintCount').textContent = `${left} left`;
    $('#hintBtn').disabled = !hintStep?.hint || !!used || left===0;
    $('#hintText').hidden = !used;
    $('#hintText').textContent = used ? hintStep.hint : '';
  }
  function hud(anim, gain){ renderHearts(anim); renderXp(gain); renderSkills(); renderQuests(); renderHint(); }
  function setCurQuest(q){ curQuest = q; if(!q){ hintStep=null; renderHint(); } setHTML($('#curquest'), q ? html`<small>Quest ${L.quests.indexOf(q)+1} / ${L.quests.length}</small>${questName(q)}` : html`<small>Lesson</small>${L.title}`); renderQuests(); }
  function toast(t){ const d = el('div','toast',t); document.body.append(d); setTimeout(()=>d.remove(), 2500); }

  /* ---------- task panel: one step ---------- */
  // ctx: {mode:'lesson'|'boss', onWrong(step, point), signal:{aborted}}  → resolves 'done' | 'aborted'
  function runStep(step, ctx={mode:'lesson'}){
    return new Promise(async resolve=>{
      const panel = $('#panel'); panel.replaceChildren(el('p','waiting','…'));
      hintStep = null;
      renderHint();
      let finished = false, mistakes = 0;
      const finish = r => { if(finished) return; finished = true; resolve(r); };
      if(ctx.signal) ctx.signal.onabort = ()=>finish('aborted');

      // NPC lines first (voice + bubble); listening steps hide the text
      const speakNpc = async (slow) => { for(const n of step.npc||[]) await contract.showLine(n.who, n.text, {hide:n.hide}); if(step.ask) await contract.showLine('krueger', step.ask, {noProps:true}); };   // a question never puts items on the counter
      await speakNpc();
      if(finished) return;
      if(ctx.mode==='lesson'){ hintStep = step; renderHint(); }

      panel.replaceChildren();
      // the question comes from Frau Krüger (German); the English instruction is a small hint underneath
      const herQ = step.ask || [...(step.npc||[])].reverse().find(n=>n.who==='krueger' && !n.hide)?.text;
      if(herQ){ panel.append(el('p','ask', html`<b>Frau Krüger</b>„${herQ}“`)); panel.append(el('p','prompt hint-en', step.prompt)); }
      else panel.append(el('p','prompt', step.prompt));
      const meta = el('div','meta'); (step.skills||[]).forEach(s=>meta.append(el('span','skill-chip', SKILL_LABEL[s]))); meta.querySelectorAll('.skill-chip').forEach((c,i)=>{ c.style.color = c.style.borderColor = SKILL_COLOR[step.skills[i]]; });
      panel.append(meta);
      const body = el('div'); panel.append(body);
      const fb = el('div','feedback'); panel.append(fb);
      if(step.npc?.some(n=>n.hide)){
        const lb = el('div','listenbar');
        const again = el('button','', '🔊 Nochmal hören'); again.onclick = async ()=>{ again.disabled = true; await speakNpc(); again.disabled = false; };
        lb.append(again); body.append(lb);
      }

      const showFeedback = (ok, text, hint) => {
        fb.className = 'feedback show ' + (ok ? 'good' : 'bad');
        setHTML(fb, html`${text}${hint ? html`<span class="hint">Tipp: <b>${hint}</b></span>` : ''}`);
      };

      async function onWrong(given, fbText, point, kind='wrong', react=null){
        mistakes++;
        if(ctx.mode==='lesson'){ Scoring.wrong(run, step, point); hud(true); }
        showFeedback(false, fbText || 'Not quite. Try again.');
        panel.classList.add('shake'); setTimeout(()=>panel.classList.remove('shake'), 500);
        await contract.showLine('you', given, {result:'wrong'});
        const npc = (step.npc && step.npc[0]?.who) || 'krueger';
        if(react?.expr) contract.react(npc, react.expr);
        if(ctx.mode==='lesson'){
          let line = react?.line;
          if(!line){
            const written = window.Cast ? Cast.line(npc,'wrong').text : WRONG_LINES[wrongIx++ % WRONG_LINES.length];
            if(window.CharacterAgents){
              const task = {asked:(step.npc||[]).map(n=>n.text).join(' '), prompt:step.prompt, step,
                            expected:[step.model, step.answer, ...(step.choices||[]).filter(c=>c.ok).map(c=>c.t)].filter(Boolean)};
              const r = await CharacterAgents.get(npc).react('the learner gave a wrong answer', {learnerSaid:given, task, mode:'lesson', fallback:written});
              line = r.text; if(r.expr) contract.react(npc, r.expr);
            } else line = written;
          }
          await contract.showLine(npc, line);
        }
        // a boss fight may take over the panel; afterwards the step restarts cleanly
        if(await ctx.onWrong?.(step, point || step.point, kind)) finish('retry');
      }
      async function onRight(sayText){
        let gain = 0;
        if(ctx.mode==='lesson'){ hintStep = null; gain = Scoring.correct(run, step).xp; hud(false, gain); }
        showFeedback(true, mistakes ? 'Correct! On we go.' : ['Great!','Exactly!','Perfect!','Well done!'][Math.floor(Math.random()*4)]);
        body.querySelectorAll('button').forEach(b=>b.disabled = true);
        if(sayText) await contract.showLine('you', sayText, {result:'correct', cues:step.cues});
        else contract.react((step.npc && step.npc[0]?.who) || 'krueger', 'happy');
        await wait(500);
        finish('done');
      }

      /* --- one-to-one conversation (js/listen.js + js/turn.js) ---
             The mic listens hands-free: it tells speech from background noise, notices when you've finished
             and when you're stuck in "ähm". Each turn is judged in the setting:
             correct / fits the scene → fine · grammar mistake → −1 heart · deviation (off-menu, off-topic, English) → upset, −1 heart, −5 XP */
      const npcOf = () => (step.npc && step.npc[0]?.who) || 'krueger';
      let talkUI = null, talking = null, relistens = 0;
      async function handleTurn(res, opts={}){
        if(finished || !window.Turn) return;
        // the understanding agent listens to the recording: exact words, language, translation, objects
        let u = null;
        if(window.Agents?.understand && res.status === 'speech' && (res.wav || res.transcript)){
          talkUI && (talkUI.state.textContent = '👂 Understanding…');
          u = await Agents.understand({heard: res.transcript || '', wav: res.wav || null, step});
          if(u){ res = {...res, transcript: u.heard || u.meant || res.transcript}; if(talkUI?.input) talkUI.input.value = res.transcript; }
        }
        if(u){ Agents.rejectObjects(u); Agents.pendingUnderstanding = u; }   // the transcript line gets language + translation
        const v = window.Agents ? await Agents.judgeTurn({step, transcript:res.transcript, metrics:res.metrics, status:res.status, who:npcOf(), mode:ctx.mode, understood:u})
                                : Turn.judge({step, transcript:res.transcript, metrics:res.metrics, status:res.status, mode:ctx.mode});
        const npc = npcOf();
        const heard = res.transcript || '';
        if(ctx.mode==='boss' && v.hesitation.heavy && v.verdict!=='correct'){ await onWrong(heard || '…', 'Ähm, ähm, ähm! Say it in one go.', null, 'filler'); return; }
        switch(v.verdict){
          case 'noise': case 'silence': case 'unclear':
            showFeedback(false, v.fb);
            contract.react(npc, v.expr); await contract.showLine(npc, v.line);
            if(opts.auto && relistens++ < 2) startTalk(true);
            return;
          case 'correct':
            if(v.choice){ const b = [...body.querySelectorAll('.choices button')].find(x=>x.textContent===v.choice.t && !x.disabled); if(b){ b.click(); return; } }
            if(v.xpDelta && ctx.mode==='lesson'){ run.xp += v.xpDelta; }
            if(v.line){ contract.react(npc, v.expr); contract.showLine(npc, v.line); }
            await onRight((step.type==='tiles' ? step.say || step.answer + '.' : heard.replace(/[.!?]*$/,'') + '.'));
            return;
          case 'wrong':
            if(v.choice){ const b = [...body.querySelectorAll('.choices button')].find(x=>x.textContent===v.choice.t && !x.disabled); if(b){ b.click(); return; } }
            await onWrong(heard, v.fb, v.point);
            if(!finished && opts.auto) startTalk(true);
            return;
          case 'onPurpose':
            showFeedback(false, v.fb);
            await contract.showLine('you', heard, {});
            contract.react(npc, v.expr); await contract.showLine(npc, v.line);
            if(opts.auto) startTalk(true);
            return;
          case 'deviation':
            if(ctx.mode==='lesson' && v.xpDelta){ run.xp += v.xpDelta; lossFx('xp', v.xpDelta, v.reason==='silly' ? 'that makes no sense here' : 'off topic'); }
            await onWrong(heard, v.fb, null, 'deviation', {line:v.line, expr:v.expr});
            if(!finished && opts.auto) startTalk(true);
            return;
        }
      }
      async function startTalk(auto){
        if(finished || talking || !talkUI) return;
        if(!(window.Listen && Listen.supported())){ talkUI.state.textContent = 'Microphone not available: type instead.'; return; }
        const micState = on => window.dispatchEvent(new CustomEvent('sprachwelt-mic', {detail:on}));
        try{
          micState(true);
          talking = await Listen.turn({ gradium: Voice.mode()==='gradium',
            onState: st => { talkUI.root.dataset.state = st; talkUI.state.textContent = {listening:'🎧 Listening… just start talking', speech:'🗣 Hearing you…', pause:'… (pause)', filler:'Ähm? Say it in one go!', done:'⏳ Thinking…', calibrating:'🎧 One moment…'}[st] || st; },
            onLevel: (lv, sp) => { talkUI.meter.style.width = Math.round(lv*100)+'%'; talkUI.meter.classList.toggle('speech', sp); if(sp) panel.dispatchEvent(new Event('input')); } });
          talkUI.btn.textContent = '■'; talkUI.btn.classList.add('rec');
          const res = await talking.done;
          talking = null; micState(false); talkUI.btn.textContent = '🎤'; talkUI.btn.classList.remove('rec'); talkUI.meter.style.width = '0';
          if(res.status === 'cancelled' || finished) return;
          if(res.transcript && talkUI.input) talkUI.input.value = res.transcript;
          await handleTurn(res, {auto});
          if(!talking && talkUI){ talkUI.root.dataset.state = 'idle'; talkUI.state.textContent = 'Tap 🎤 and speak'; }
        } catch(e){ talking = null; micState(false); showFeedback(false, e.message); talkUI.btn.textContent = '🎤'; talkUI.btn.classList.remove('rec'); }
      }
      function buildTalk(withInput){
        const root = el('div','talk'), btn = el('button','mic','🎤'), state = el('span','talk-state','Tap 🎤 and speak'), bar = el('div','talk-meter'), meter = el('i');
        btn.type = 'button'; bar.append(meter); root.append(btn, state, bar);
        btn.onclick = ()=>{ if(talking) talking.stop(); else { relistens = 0; startTalk(true); } };
        let input = null;
        if(withInput){
          input = el('input'); input.placeholder = '…or type here'; input.autocomplete = 'off';
          const check = el('button','primary','Check');
          const send = ()=>{ const t = input.value.trim(); if(t) handleTurn({status:'speech', transcript:t, metrics:null}); };
          check.onclick = send; input.addEventListener('keydown', e=>{ if(e.key==='Enter') send(); });
          const row = el('div','speakrow'); row.append(input, check); root.append(row);
        }
        if(!(window.Listen && Listen.supported())){ btn.disabled = true; state.textContent = withInput ? 'Type your answer' : ''; }
        talkUI = {root, btn, state, meter, input};
        return root;
      }
            /* --- choice-like steps --- */
      if(['note','choice','listen','gap'].includes(step.type)){
        if(step.type==='gap'){ const [pre, post=''] = step.sentence.split('___'); body.append(el('div','gapline', html`${pre}<span class="blank">?</span>${post}`)); }
        const box = el('div','choices'); body.append(box);
        shuffle(step.choices).forEach(c=>{
          const b = el('button','', c.t); box.append(b);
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

      if(step.type==='note'){
        const note = step.note || L.quests[0].steps[0].note;
        const details = el('details','note-reference');
        details.append(el('summary','',`Read ${note.from}’ full note`), el('p','note',note.text));
        body.append(details);
      }

      /* --- sentence building --- */
      if(step.type==='tiles'){
        const words = step.answer.split(' '), ans = el('div','tiles-answer'), bank = el('div','tiles-bank');
        const tiles = shuffle([...words, ...(step.extra||[])]).map(w=>{
          const t = el('button','tile', w); t.dataset.w = w;
          t.onclick = ()=>{ if(t.classList.contains('used')) return; t.classList.add('used'); const p = el('button','tile', w); p.onclick = ()=>{ p.remove(); t.classList.remove('used'); }; p.dataset.w = w; ans.append(p); };
          return t;
        });
        bank.append(...tiles);
        const check = el('button','primary','Check'), clear = el('button','','Reset');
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
        const payBtn = el('button','primary','Pay'), clr = el('button','','Take back'); clr.onclick = ()=>{ paid = []; redraw(); };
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
        body.append(buildTalk(true));
        if(window.Listen && Listen.supported()) setTimeout(()=>startTalk(true), 350);   // hands-free: just start talking
        else setTimeout(()=>talkUI.input?.focus(), 50);
      } else if(['note','choice','listen','gap','tiles'].includes(step.type)){
        body.append(buildTalk(false));   // answer by voice too: say the option out loud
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
      toast(`✓ Quest complete: ${questName(q)}`);
      hud(false);
    }
    setCurQuest(null);
    for(const n of L.outro) await contract.showLine(n.who, n.text);
    endScreen();
  }

  /* ---------- overlays ---------- */
  function overlay(markup){ setHTML($('#modal'), markup); $('#overlay').classList.add('show'); return $('#modal'); }
  function closeOverlay(){ $('#overlay').classList.remove('show'); }

  function startScreen(){
    const best = load();
    const LESSONS = [
      {n:0, emoji:'🐾', title:'Welches Tier ist das?', sub:'A0 · Animal silhouettes', locked:false},
      {n:'fusion', emoji:'🦋', title:'Tier-Mix', sub:'A0 · Animal fusions', locked:false},
      {n:1, emoji:'🥨', title:'Die Bäckerei um die Ecke', sub:'Einkaufen · Essen', locked:false},
      {n:2, emoji:'🛋', title:'Die WG-Besichtigung', sub:'Wohnen', locked:true},
      {n:3, emoji:'🤒', title:'Hatschi! Beim Arzt', sub:'Gesundheit', locked:true},
      {n:4, emoji:'🚇', title:'Verloren in der U-Bahn', sub:'Verkehr', locked:true},
      {n:5, emoji:'🎉', title:'Die Geburtstagsparty', sub:'Feste', locked:true},
      {n:6, emoji:'💼', title:'Der erste Arbeitstag', sub:'Arbeit · Boss', locked:true},
    ];
    const m = overlay(html`
      <div class="kicker">Deutsch · ${L.level} · Goethe-Zertifikat</div>
      <h1>Sprachwelt</h1>
      <p class="lead">Choose a lesson. Each one is a little story in Berlin — order bread, rent a room, see a doctor, ride the U-Bahn.</p>
      <div class="lesson-grid">
        ${LESSONS.map(ls=>html`
          <button class="lesson-card ${ls.locked ? 'locked' : ''}" ${ls.locked ? 'disabled' : ''} data-n="${ls.n}">
            <span class="lesson-emoji">${ls.emoji}</span>
            <b>${typeof ls.n==='number' && ls.n ? ls.n+'. ' : ''}${ls.title}</b>
            <small>${ls.locked ? '🔒 Coming soon' : ls.sub}</small>
            ${ls.n===1 && best ? html`<span class="lesson-best">Best: ${'★'.repeat(best.bestStars)}${'☆'.repeat(3-best.bestStars)} · ${best.bestXp} XP</span>` : ''}
          </button>`)}
      </div>
      <p class="lead" style="margin-top:14px">🔊 Voice: <b>${{gradium:'Gradium (natural German voices + speech input)', browser:'your browser\'s German voice', text:'text only (no German voice found)'}[Voice.mode()]}</b></p>`);
    m.querySelector('[data-n="0"]').onclick = ()=>AnimalLesson.start(m,startScreen);
    m.querySelector('[data-n="fusion"]').onclick = ()=>AnimalLesson.start(m,startScreen,{fusion:true});
    m.querySelector('[data-n="1"]').onclick = ()=>{ closeOverlay(); if(window.Music) Music.start(); playLesson(); };
  }

  function endScreen(){
    if(window.Music) Music.stop();
    const stars = Scoring.stars(run, L), acc = Math.round(Scoring.accuracy(run, L)*100), mastery = Scoring.mastery(run);
    const prev = load();
    const save = { bestStars: Math.max(stars, prev?.bestStars||0), bestXp: Math.max(run.xp, prev?.bestXp||0),
                   last: {stars, xp:run.xp, accuracy:acc, mastery, date:new Date().toISOString()} };
    store(save);
    const m = overlay(html`
      <div class="kicker">Lesson complete</div>
      <h1>${L.title}</h1>
      <div class="stars"><span>★</span><span>★</span><span>★</span></div>
      <div class="stats"><div><b>${run.xp}</b><small>XP</small></div><div><b>${acc}%</b><small>first try</small></div><div><b>${run.bestCombo}</b><small>best combo</small></div><div><b>${run.bossWins}/${run.bossWins+run.bossLosses}</b><small>boss fights won</small></div></div>
      <p class="lead" style="margin-top:10px">Best result: ${'★'.repeat(save.bestStars)}${'☆'.repeat(3-save.bestStars)} · ${save.bestXp} XP</p>
      <h2>Skills</h2><div class="skills">${Scoring.SKILLS.filter(k=>mastery[k]!=null).map(k=>html`<div class="skill"><div class="row"><span>${SKILL_LABEL[k]}</span><small>${mastery[k]}%</small></div><div class="bar"><i style="background:${SKILL_COLOR[k]};width:${mastery[k]}%"></i></div></div>`)}</div>
      <h2>Review</h2>
      <div class="merken">${run.review.length ? run.review.map(p=>html`<div><b>${L.points[p]?.title||p}</b>${L.points[p]?.rule||''}</div>`) : html`<div><b>Nothing to review!</b>Every answer was right the first time.</div>`}</div>
      <div class="nextloc"><span class="lock">🔒</span><div><b>Next: ${L.next}</b><br><small>Wechselpräpositionen and furniture. Coming soon.</small></div></div>
      <div class="row"><button class="primary" id="againBtn">Play again</button></div>`);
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
    scene = Director.create($('#stage'), {...L.scene, voice: Voice, dialogue: $('#lessonDialogue')});
    await scene.ready;
    // Keep the boss status above the art so it cannot hide the monster's face.
    $('#stage').before(el('div','bossbar', html`<span>🥨 Boss</span><span class="shields" id="shields"></span><span class="mut" id="mut"></span>`));
    $('#stage').append(el('div','timer'));
    $('#stage').querySelector('.timer').id = 'timer';
    $('#muteBtn').onclick = ()=>{ const m = $('#muteBtn').textContent==='🔊'; Voice.setMuted(m); $('#muteBtn').textContent = m ? '🔇' : '🔊'; };   // also mutes the fight music
    $('#transcriptBtn').onclick = ()=> document.body.classList.toggle('show-chat');
    const toolsButton = $('#lessonToolsBtn');
    const setToolsOpen = open => {
      document.body.classList.toggle('show-lesson-tools', open);
      toolsButton.setAttribute('aria-expanded', String(open));
    };
    toolsButton.onclick = ()=>setToolsOpen(toolsButton.getAttribute('aria-expanded')==='false');
    document.addEventListener('keydown', event=>{
      if(event.key==='Escape' && toolsButton.getAttribute('aria-expanded')==='true'){
        setToolsOpen(false);
        toolsButton.focus();
      }
    });
    $('#restartBtn').onclick = restart;
    run = Scoring.newRun(L); hud(false);
    $('#hintBtn').onclick = ()=>{ if(hintStep && Scoring.useHint(run,hintStep)) renderHint(); };
    $('#panel').replaceChildren(el('p','waiting','Press “Let’s go!” to start.'));
    startScreen();
    if(location.hash === '#scene') closeOverlay();   // QA: screenshot the bare scene
  }

  // points from outside the quest flow (live talk): +/- XP with a short reason shown to the learner
  function addXp(n, reason){
    if(!run) return;
    run.xp = run.xp + n;            // live-talk penalties may take XP below zero so they are always visible
    hud(false, n > 0 ? n : 0);
    if(n < 0) lossFx('xp', n);
    if(reason) toast((n >= 0 ? '+' : '−') + Math.abs(n) + ' XP · ' + reason);
  }
  window.Game = { on, emit, runStep, contract, addXp, get run(){ return run; } };
  boot();
})();
