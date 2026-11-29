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
  const cue = name => window.GameAudio?.play(name);
  const shuffle = a => { a = [...a]; for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; };
  const QUEST_EN = {q2:'Order like a pro', q3:'Sold out!', q4:'That’ll be…', q5:'A little small talk'};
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
    showLine(who, text, opts={}){ if(who==='you') document.querySelectorAll('#chatlog .live-caption').forEach(n=>n.remove()); emit('showLine', who, text, opts); return scene.line({speaker:who, text, result:opts.result, cues:opts.cues, hideText:opts.hide, noProps:opts.noProps, feedback:opts.feedback, caption:opts.caption}); },
    react(who, expr){ emit('react', who, expr); return scene.express(who, expr); },
    enter(who){ return scene.enter(who); },
    leave(who){ return scene.leave(who); },
    questResult(q, outcome){ emit('questResult', q, outcome); },
  };

  /* ---------- HUD ---------- */
  function renderHearts(anim){
    const meter = $('#hearts');
    const mini = document.body.classList.contains('is-mini');
    const max = Scoring.MAX_HP, left = Scoring.MAX_MISTAKES - run.mistakes;
    const previous = Number(meter.getAttribute('aria-valuenow'));
    meter.setAttribute('aria-valuemax', max);
    meter.setAttribute('aria-valuenow', run.hp);
    meter.setAttribute('aria-valuetext', `${run.hp} of ${max} health` + (mini ? '' : `, ${left} mistakes before the boss`));
    // game HUD: ♥ HP number and three mistake pips (a pip cracks with every mistake; the 3rd starts the boss)
    const hv = meter.querySelector('.health-value');
    const pips = el('span','pips');
    for(let i = 0; i < Scoring.MAX_MISTAKES; i++) pips.append(el('i', 'pip' + (i < run.mistakes ? ' used' : '')));
    hv.replaceChildren(el('span','hp-num', `♥ ${run.hp}`));
    if(!mini) hv.append(pips);
    meter.title = mini ? `${run.hp} / ${max} health` : `${left} mistake${left===1?'':'s'} left before Frau Krüger loses it (boss fight)`;
    meter.style.setProperty('--health-fill', `${100 * run.hp / max}%`);
    meter.style.setProperty('--health-tick', `${100 / Scoring.MAX_MISTAKES}%`);
    meter.classList.toggle('is-low', run.hp <= 40 || (!mini && left <= 1));
    if(anim && run.hp < previous){ cue('incorrect'); lossFx('heart', run.hp - previous, lastLoss); }
  }
  let lastLoss = '';
  const MOODS = ['annoyed','grumpy','angry'];
  const moodNow = () => MOODS[Math.min(Math.max(run?.mistakes || 1, 1), MOODS.length) - 1];
  // a reaction to a mistake must look cross: friendly faces from the model/rules are replaced by her current mood
  const crossFace = expr => ['annoyed','grumpy','angry'].includes(expr) ? (MOODS.indexOf(expr) >= MOODS.indexOf(moodNow()) ? expr : moodNow()) : moodNow();
  const LOSS_LABEL = {pronunciation:'pronunciation', silly:'that makes no sense here', smalltalk:'no time for chit-chat', waiting:'you kept her waiting', umm:'ähm, ähm…', wrong:'wrong', grammar:'grammar'};

  /* ---------- health: anything that gets a negative or sarcastic reaction from her costs HP ----------
     One loss per learner turn (a wrong answer and her sarcastic reply to it are charged once).
     Losses from outside a question (live talk, the request box, keeping her waiting) go through penalize();
     if one of them is the 3rd mistake, the current question stops and the boss fight starts. */
  let lastPenalty = 0, stepSignal = null, bossPending = false, lessonActive = false;
  const ONE_LOSS_MS = 3500;
  function afterLoss(loss, label){
    lastPenalty = Date.now();
    lastLoss = label || LOSS_LABEL[loss.kind];
    hud(true);
    window.Voice?.setAnnoyance?.(run.mistakes);      // her voice gets more annoyed with every mistake (js/voice.js)
    scene?.setPatience?.(run.mistakes);             // and her face: annoyed → grumpy → angry
    if(run.mistakes >= 2) window.Music?.stop?.();   // one step from the boss: the cheerful music stops, silence
  }
  const GameHealth = {
    resetPractice(){
      if(!document.body.classList.contains('is-mini')) return;
      run = Scoring.newRun(L);
      renderHearts(false);
    },
    practiceMistake(kind, label){
      if(!run || !document.body.classList.contains('is-mini')) return;
      const hp = run.hp;
      Scoring.penalize(run, kind);
      lastLoss = label;
      renderHearts(true);
      if(hp === run.hp) cue('incorrect');
    },
    penalize(kind, label){
      if(!run || !lessonActive || document.body.classList.contains('boss-mode')) return false;
      if(Date.now() - lastPenalty < ONE_LOSS_MS) return false;
      const hpBefore = run.hp;
      afterLoss(Scoring.penalize(run, kind), label);
      window.Analytics?.loss({mistake:kind, cost:hpBefore - run.hp, hp:run.hp, label});
      if(Scoring.bossCheck(run) && stepSignal){ bossPending = true; stepSignal.abort(); }
      return true;
    },
    // a negative / sarcastic reaction from her that the game did not grade itself
    negative(reason, label){ return GameHealth.penalize(/small/.test(reason||'') ? 'small_talk' : reason === 'waiting' ? 'waiting' : reason === 'grammar' ? 'grammar' : 'silly', label); },
  };
  window.GameHealth = GameHealth;
  // every loss is seen and heard: the bar flashes red and shakes, a red "−1" floats off it
  function lossFx(kind, n, reason){
    const host = kind === 'heart' ? $('#hearts') : $('#xp'); if(!host) return;
    host.classList.remove('is-hurt'); void host.offsetWidth; host.classList.add('is-hurt');
    setTimeout(()=>host.classList.remove('is-hurt'), 700);
    const f = el('span', 'float loss', (kind==='heart' ? '−' + Math.abs(n) + ' HP' : '−' + Math.abs(n) + ' XP') + (reason ? ' · ' + reason : ''));
    host.append(f); setTimeout(()=>f.remove(), 1500);
    if(kind !== 'heart') cue('incorrect');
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
      const panel = $('#panel'); panel.replaceChildren();
      hintStep = null;
      renderHint();
      let finished = false, mistakes = 0, talking = null, arming = false;
      let impatience = null;   // her waiting/nagging timer for this question (lesson only)
      const micState = on => window.dispatchEvent(new CustomEvent('sprachwelt-mic', {detail:on}));
      const cancelTalk = ()=>{
        if(talking){
          talking.cancel(); talking = null; micState(false);
          talkUI.btn.textContent = '🎤';
          talkUI.btn.classList.remove('rec');
        }
      };
      let finish = r => { if(finished) return; finished = true; cancelTalk(); resolve(r); };   // let: the waiting timer wraps it
      if(ctx.signal) ctx.signal.onabort = ()=>finish('aborted');

      // NPC lines first (voice + bubble); listening steps hide the text
      const speakNpc = async (slow) => { for(const n of step.npc||[]) await contract.showLine(n.who, n.text, {hide:n.hide}); if(step.ask) await contract.showLine('krueger', step.ask, {noProps:true}); };   // a question never puts items on the counter
      await speakNpc();
      if(finished) return;
      if(ctx.mode==='lesson'){ hintStep = step; renderHint(); }

      panel.replaceChildren();
      // the question comes from Frau Krüger (German); the English instruction is a small hint underneath
      if(window.Dialogue) Dialogue.narrate(step.prompt);
      else panel.append(el('p','prompt', step.prompt));
      const body = el('div'); panel.append(body);
      const fb = el('div','feedback'); panel.append(fb);
      if(step.npc?.some(n=>n.hide)){
        const lb = el('div','listenbar');
        const again = el('button','', '🔊 Nochmal hören'); again.onclick = async ()=>{ cue('select'); again.disabled = true; await speakNpc(); again.disabled = false; };
        lb.append(again); body.append(lb);
      }

      const showFeedback = (ok, text, hint) => {
        fb.className = 'feedback show ' + (ok ? 'good' : 'bad');
        setHTML(fb, html`${text}${hint ? html`<span class="hint">Tipp: <b>${hint}</b></span>` : ''}`);
      };

      async function onWrong(given, fbText, point, kind='wrong', react=null){
        cancelTalk();
        mistakes++;
        if(ctx.mode==='lesson'){
          // a mistake already charged this turn (e.g. her sarcastic reply came first) is not charged twice
          if(Date.now() - lastPenalty >= ONE_LOSS_MS) afterLoss(Scoring.wrong(run, step, point, kind));
        }
        if(window.Dialogue && given) fb.className = 'feedback';
        else showFeedback(false, fbText || 'Not quite. Try again.');
        panel.classList.add('shake'); setTimeout(()=>panel.classList.remove('shake'), 500);
        const shown = contract.showLine('you', given, {result:'wrong', feedback:{
          type: ['waiting','small_talk','smalltalk'].includes(kind) ? 'minor' : 'major',
          reason:fbText || 'Try this step again.',
        }});
        if(ctx.mode==='boss'){
          await ctx.onWrong?.(step, point || step.point, kind);
          await shown;
          return;
        }
        await shown;
        const npc = (step.npc && step.npc[0]?.who) || 'krueger';
        let face = ctx.mode==='lesson' ? crossFace(react?.expr) : react?.expr;
        if(face) contract.react(npc, face);
        if(ctx.mode==='lesson'){
          let line = react?.line;
          if(!line){
            const written = window.Cast ? Cast.line(npc,'wrong').text : WRONG_LINES[wrongIx++ % WRONG_LINES.length];
            if(window.CharacterAgents){
              const task = {asked:(step.npc||[]).map(n=>n.text).join(' '), prompt:step.prompt, step,
                            expected:[step.model, step.answer, ...(step.choices||[]).filter(c=>c.ok).map(c=>c.t)].filter(Boolean)};
              // the agent knows how close she is to losing it: mistake 1, 2 or 3 (3 = the boss fight starts)
              const patience = `mistake ${run.mistakes} of ${Scoring.MAX_MISTAKES} before you lose your temper: sound ${['slightly annoyed','clearly annoyed','completely fed up'][Math.min(run.mistakes, 3) - 1] || 'annoyed'}`;
              const r = await CharacterAgents.get(npc).react(`the learner gave a wrong answer (${patience}); answer with a short, quirky, sarcastic joke about it`, {learnerSaid:given, task, mode:'lesson', fallback:written});
              line = r.text; face = crossFace(r.expr); contract.react(npc, face);
            } else line = written;
          }
          // the line carries her face, so the scene director can't turn a sarcastic "Toll!" into a smile
          await contract.showLine(npc, line, {cues:{expr:{[npc]: face}}});
        }
        // a boss fight may take over the panel; afterwards the step restarts cleanly
        if(await ctx.onWrong?.(step, point || step.point, kind)) finish('retry');
      }
      async function onRight(sayText, caption=sayText, reply){
        cancelTalk();
        let gain = 0;
        if(ctx.mode==='lesson'){ hintStep = null; gain = Scoring.correct(run, step).xp; hud(false, gain); }
        cue(step.type==='pay' ? 'checkout' : ctx.mode==='lesson' && run.combo>=2 ? 'combo' : 'correct');
        showFeedback(true, mistakes ? 'Correct! On we go.' : ['Great!','Exactly!','Perfect!','Well done!'][Math.floor(Math.random()*4)]);
        body.querySelectorAll('button').forEach(b=>b.disabled = true);
        if(sayText) await contract.showLine('you', sayText, {result:'correct', cues:step.cues, caption});
        else {
          if(caption && window.Dialogue){
            const row = Dialogue.log('you', caption, undefined, {feedback:{type:'correct'}});
            if(window.Agents?.pendingUnderstanding){
              Agents.annotate(Agents.pendingUnderstanding, row);
              Agents.pendingUnderstanding = null;
            }
          }
          contract.react((step.npc && step.npc[0]?.who) || 'krueger', 'happy');
        }
        // she is sarcastic even when you're right: a short backhanded compliment ("Oh! Richtig. Überraschung!")
        const praiser = (step.npc && step.npc[0]?.who) || 'krueger';
        if(reply?.line){
          await contract.showLine(praiser, reply.line, {noProps:true, cues:{expr:{[praiser]:reply.expr || 'happy'}}});
        } else if(ctx.mode==='lesson' && praiser==='krueger' && window.Cast){
          await contract.showLine(praiser, Cast.line(praiser, 'correct').text, {noProps:true, cues:{expr:{[praiser]:'happy'}}});
        }
        finish('done');
      }

      /* --- one-to-one conversation (js/listen.js + js/turn.js) ---
             The mic listens hands-free: it tells speech from background noise, notices when you've finished
             and when you're stuck in "ähm". Each turn is judged in the setting:
             correct / fits the scene → fine · grammar mistake → −1 heart · deviation (off-menu, off-topic, English) → upset, −1 heart, −5 XP */
      const npcOf = () => (step.npc && step.npc[0]?.who) || 'krueger';
      let talkUI = null, relistens = 0, spokenChoice = '';
      async function handleTurn(res, opts={}){
        if(finished || !window.Turn) return;
        if(res.status==='speech' && res.transcript && window.Dialogue?.draft){ const d = Dialogue.draft(res.transcript); d?.classList.add('settled'); }
        const local = Turn.judge({step, transcript:res.transcript, metrics:res.metrics, status:res.status, mode:ctx.mode});
        const expected = local.choice
          ? (step.sentence || '___').replace('___', local.choice.t)
          : step.model || step.answer;
        const exactAnswer = local.ok && expected && Scoring.norm(res.transcript)===Scoring.norm(expected);
        const immediate = exactAnswer || (ctx.mode==='boss' && (['correct','wrong','noise','silence','unclear'].includes(local.verdict) || local.hesitation.heavy));
        // the understanding agent listens to the recording: exact words, language, translation, objects
        let u = null;
        if(!immediate && window.Agents?.understand && res.status === 'speech' && res.wav){
          window.Dialogue?.setStatus('Checking your answer…','you');
          u = await Agents.understand({heard: res.transcript || '', wav: res.wav || null, step});
          if(finished) return;
          if(u){ res = {...res, transcript: u.heard || u.meant || res.transcript}; if(talkUI?.input) talkUI.input.value = res.transcript; }
        }
        if(u){ Agents.rejectObjects(u); Agents.pendingUnderstanding = u; }   // the transcript line gets language + translation
        // the transcript shows what you SAID (verbatim); grammar and content are judged on what you MEANT
        const judgeText = u ? (u.meant || u.heard || res.transcript) : res.transcript;
        let v;
        if(u?.language==='en' && ctx.mode==='lesson'){
          // English is English, even if the recogniser guessed German words
          const l = window.Cast ? Cast.line(npcOf(), 'english') : {text:'Bitte auf Deutsch!'};
          v = {verdict:'deviation', reason:'english', heart:true, xpDelta:-5, expr:'grumpy', line:l.text, hesitation:{heavy:false, score:0},
               fb:`That was English${u.english ? ` („${u.english}“)` : ''}. Say it in German${u.german ? `: „${u.german}“` : ''}.`};
        } else v = immediate ? local : window.Agents ? await Agents.judgeTurn({step, transcript:judgeText, metrics:res.metrics, status:res.status, who:npcOf(), mode:ctx.mode, understood:u})
                                                     : Turn.judge({step, transcript:judgeText, metrics:res.metrics, status:res.status, mode:ctx.mode});
        // pronunciation: the right words said wrongly is a (smaller) mistake, with a tip
        const sounds = (u?.pronunciation || []).filter(p=>p.said && p.word && p.said.toLowerCase()!==p.word.toLowerCase());
        const soundTip = sounds.map(p=>`You said „${p.said}“, it's „${p.word}“: ${p.tip}`).join(' ');
        window.Analytics?.turn({verdict: sounds.length && v.verdict==='correct' ? 'pronunciation' : v.verdict, said: u?.heard || res.transcript,
          meant: u?.meant, detectedLang: u?.language, mispronounced: sounds.map(p=>p.said), reason: v.reason, hp: run?.hp});
        if(sounds.length && ctx.mode==='lesson' && v.verdict==='correct'){
          const l = window.Cast ? Cast.line(npcOf(), 'pronunciation') : {text:'Wie bitte? Noch einmal. Langsam und laut.'};
          await onWrong(res.transcript, soundTip, null, 'pronunciation', {line:l.text, expr:'annoyed'});
          if(!finished && opts.auto) startTalk(true);
          return;
        }
        if(sounds.length && v.fb && v.verdict!=='correct') v = {...v, fb: v.fb + ' ' + soundTip};
        const npc = npcOf();
        if(finished) return;
        const heard = res.transcript || '';
        if(ctx.mode==='boss' && v.hesitation.heavy && v.verdict!=='correct'){ await onWrong(heard || '…', 'Ähm, ähm, ähm! Say it in one go.', null, 'filler'); return; }
        // a turn without any words is not "ähm": it is keeping her waiting
        if(ctx.mode==='lesson' && !/\p{L}{2,}/u.test(heard) && v.verdict!=='correct' && impatience){
          await impatience.nudge();
          if(opts.auto && !finished && relistens++ < 8) startTalk(true);
          return;
        }
        if(ctx.mode==='lesson' && v.hesitation.heavy && v.verdict!=='correct'){
          const umm = window.Cast ? Cast.line(npc, 'umm') : {text:'Ähm? Bitte flüssig!', expr:'annoyed'};
          await onWrong(heard || '…', 'Ähm, ähm… Say it in one go, without the ähm.', null, 'umm', {line: umm.text, expr: 'annoyed'});
          if(!finished && opts.auto) startTalk(true);
          return;
        }
        switch(v.verdict){
          case 'noise': case 'silence': case 'unclear':
            cue('retry');
            showFeedback(false, v.fb);
            if(v.verdict==='silence' && ctx.mode==='lesson' && impatience){
              await impatience.nudge();            // she is busy: silence makes her impatient, then costs health
              if(opts.auto && !finished && relistens++ < 8) startTalk(true);
              return;
            }
            if(ctx.mode!=='boss'){
              contract.react(npc, v.expr);
              await contract.showLine(npc, v.line);
            }
            if(opts.auto && relistens++ < 2) startTalk(true);
            return;
          case 'correct':
            if(v.choice){ const b = [...body.querySelectorAll('.choices button')].find(x=>x.textContent===v.choice.t && !x.disabled); if(b){ spokenChoice = heard; b.click(); return; } }
            if(v.xpDelta && ctx.mode==='lesson'){ run.xp += v.xpDelta; }
            await onRight((step.type==='tiles' ? step.say || step.answer + '.' : heard.replace(/[.!?]*$/,'') + '.'), heard, v);
            return;
          case 'wrong':
            if(v.choice){ const b = [...body.querySelectorAll('.choices button')].find(x=>x.textContent===v.choice.t && !x.disabled); if(b){ spokenChoice = heard; b.click(); return; } }
            await onWrong(heard, v.fb, v.point);
            if(!finished && opts.auto) startTalk(true);
            return;
          case 'onPurpose':
            cue('retry');
            showFeedback(false, v.fb);
            await contract.showLine('you', heard, {feedback:{type:'minor', reason:v.fb || 'Try answering the current question.'}});
            contract.react(npc, v.expr); await contract.showLine(npc, v.line);
            if(opts.auto) startTalk(true);
            return;
          case 'deviation':
            if(ctx.mode==='lesson' && v.xpDelta){ run.xp += v.xpDelta; }
            await onWrong(heard, v.fb, null, /small/i.test(v.reason||'') ? 'small_talk' : 'deviation', {line:v.line, expr:v.expr});
            if(!finished && opts.auto) startTalk(true);
            return;
        }
      }
      async function startTalk(auto){
        if(finished || talking || arming || !talkUI || talkUI.root.classList.contains('typing')) return;
        if(!window.Listen?.supported()) return;
        arming = true;
        try{
          micState(true);
          const session = await Listen.turn({ gradium: Voice.mode()==='gradium',
            onState: st => { talkUI.root.dataset.state = st; if(st==='done') window.Dialogue?.setStatus('Checking your answer…','you'); },
            onLevel: (_, speaking) => { if(speaking) panel.dispatchEvent(new Event('input')); } });
          arming = false;
          if(finished || talkUI.root.classList.contains('typing')){ session.cancel(); micState(false); return; }
          talking = session;
          talkUI.btn.textContent = '■'; talkUI.btn.classList.add('rec');
          const res = await session.done;
          if(talking!==session) return;
          talking = null; micState(false); talkUI.btn.textContent = '🎤'; talkUI.btn.classList.remove('rec');
          if(res.status === 'cancelled' || finished) return;
          if(res.transcript && talkUI.input) talkUI.input.value = res.transcript;
          await handleTurn(res, {auto});
          if(!talking && talkUI){ talkUI.root.dataset.state = 'idle'; window.Dialogue?.setStatus(''); }
        } catch(e){ arming = false; talking = null; micState(false); if(!finished){ cue('retry'); showFeedback(false, e.message); talkUI.btn.textContent = '🎤'; talkUI.btn.classList.remove('rec'); } }
      }
      function buildTalk(withInput){
        const root = el('div','talk'), btn = el('button','mic','🎤')
        btn.type = 'button'; btn.setAttribute('aria-label','Start or stop recording'); root.append(btn);
        btn.onclick = ()=>{ if(talking) talking.stop(); else { root.classList.remove('typing'); relistens = 0; startTalk(true); } };
        let input = null;
        if(withInput){
          // typing is the fallback: tucked behind a small keyboard button so the mic stays the hero
          const kb = el('button','kb-toggle','⌨'); kb.type = 'button'; kb.title = 'Type instead'; kb.setAttribute('aria-label','Type your answer instead');
          kb.onclick = ()=>{ root.classList.toggle('typing'); if(root.classList.contains('typing')){ cancelTalk(); input?.focus(); } };
          root.append(kb);
          input = el('input'); input.placeholder = 'Type your answer…'; input.autocomplete = 'off';
          const check = el('button','primary','Check');
          const send = async ()=>{
            const t = input.value.trim();
            if(!t || check.disabled || finished) return;
            check.disabled = true;
            try { await handleTurn({status:'speech', transcript:t, metrics:null}); }
            finally { if(!finished) check.disabled = false; }
          };
          check.onclick = send; input.addEventListener('keydown', e=>{ if(e.key==='Enter') send(); });
          const row = el('div','speakrow'); row.append(input, check); root.append(row);
        }
        if(!window.Listen?.supported()){ btn.hidden = true; root.classList.add('typing'); }
        talkUI = {root, btn, input};
        return root;
      }
            /* --- choice-like steps --- */
      if(['note','choice','listen','gap'].includes(step.type)){
        if(step.type==='gap'){ const [pre, post=''] = step.sentence.split('___'); body.append(el('div','gapline', html`${pre}<span class="blank">?</span>${post}`)); }
        const box = el('div','choices written-answer'); body.append(box);   // hidden in voice-first mode: say the answer
        shuffle(step.choices).forEach(c=>{
          const b = el('button','', c.t); box.append(b);
          b.onclick = async ()=>{
            box.querySelectorAll('button').forEach(x=>x.disabled = true);
            const filled = step.sentence ? step.sentence.replace('___', c.t) : c.t;
            const caption = spokenChoice || filled;
            spokenChoice = '';
            if(c.ok){
              b.classList.add('right');
              const blank = body.querySelector('.blank'); if(blank) blank.textContent = c.t;
              await onRight(step.say===true ? filled : (typeof step.say==='string' ? step.say : null), caption);
            } else {
              b.classList.add('wrong');
              await onWrong(caption, c.fb, c.point);
              if(!finished) box.querySelectorAll('button:not(.wrong)').forEach(x=>x.disabled = false);
            }
          };
        });
      }

      if(step.type==='note'){
        const note = step.note || L.note;
        const details = el('details','note-reference');
        details.append(el('summary','',`Read ${note.from}’ full note`), el('p','note',note.text));
        body.append(details);
      }

      /* --- sentence building --- */
      if(step.type==='tiles'){
        const words = step.answer.split(' '), ans = el('div','tiles-answer written-answer'), bank = el('div','tiles-bank written-answer');
        const tiles = shuffle([...words, ...(step.extra||[])]).map(w=>{
          const t = el('button','tile', w); t.dataset.w = w;
          t.onclick = ()=>{ if(t.classList.contains('used')) return; cue('tile'); t.classList.add('used'); const p = el('button','tile', w); p.onclick = ()=>{ cue('back'); p.remove(); t.classList.remove('used'); }; p.dataset.w = w; ans.append(p); };
          return t;
        });
        bank.append(...tiles);
        const check = el('button','primary','Check'), clear = el('button','','Reset');
        const clearTiles = ()=>{ ans.replaceChildren(); tiles.forEach(t=>t.classList.remove('used')); };
        clear.onclick = ()=>{ if(ans.childElementCount) cue('back'); clearTiles(); };
        check.onclick = async ()=>{
          const said = [...ans.children].map(c=>c.dataset.w).join(' ');
          if(!said) return;
          if(said === step.answer) return onRight(step.say || said + '.');
          check.disabled = clear.disabled = true;
          const m = (step.mistakes||[]).find(m=>(' '+said+' ').includes(' '+m.has+' '));
          await onWrong(said + '.', m ? m.fb : 'The words or their order aren\'t right yet.', m?.point);
          if(!finished){ check.disabled = clear.disabled = false; clearTiles(); }
        };
        body.append(ans, bank, el('div','row written-answer'));
        body.lastChild.style.cssText = 'display:flex;gap:8px'; body.lastChild.append(check, clear);
      }

      /* --- paying with coins --- */
      if(step.type==='pay'){
        const coins = [[5,'5 €','note5'],[2,'2 €',''],[1,'1 €',''],[.5,'50 ct',''],[.2,'20 ct',''],[.1,'10 ct','copper']];
        const tray = el('div','tray written-answer'), list = el('div'), total = el('span','total','0,00 €'); tray.append(list, total);
        let paid = [];
        const fmt = v => v.toFixed(2).replace('.',',') + ' €';
        const sum = () => Math.round(paid.reduce((a,b)=>a+b,0)*100)/100;
        const redraw = () => { list.replaceChildren(...paid.map((v,i)=>{ const c = el('span','c', fmt(v)); c.title='take back'; c.onclick=()=>{ cue('back'); paid.splice(i,1); redraw(); }; return c; })); total.textContent = fmt(sum()); };
        const row = el('div','coins written-answer');
        coins.forEach(([v,label,cls])=>{ const c = el('button','coin '+(cls|| (v>=1?'':'silver')), label); c.onclick=()=>{ cue(cls==='note5' ? 'tile' : 'coin'); paid.push(v); redraw(); }; row.append(c); });
        const payBtn = el('button','primary','Pay'), clr = el('button','','Take back'); clr.onclick = ()=>{ if(paid.length) cue('back'); paid = []; redraw(); };
        payBtn.onclick = async ()=>{
          const s = sum(); if(!s) return;
          if(Math.abs(s - step.amount) < .001) return onRight(`Hier, bitte: ${fmt(s)}.`);
          payBtn.disabled = true;
          await onWrong(`Hier, bitte: ${fmt(s)}.`, s < step.amount ? `Das ist zu wenig: ${fmt(s)} instead of ${fmt(step.amount)}.` : `Das ist zu viel: try to pay exactly ${fmt(step.amount)}.`);
          if(!finished){ payBtn.disabled = false; paid = []; redraw(); }
        };
        const r2 = el('div','written-answer'); r2.style.cssText='display:flex;gap:8px'; r2.append(payBtn, clr);
        body.append(row, tray, r2);
      }

      /* --- speaking (or typing) --- */
      if(step.type==='speak'){
        body.append(buildTalk(true));
        if(window.Listen && Listen.supported()) void startTalk(true);
        else talkUI.input?.focus();
      } else if(['note','choice','listen','gap','tiles','pay'].includes(step.type)){
        // voice first: the written answer controls are hidden, so every question listens hands-free
        body.append(buildTalk(true));
        if(window.Listen && Listen.supported()) void startTalk(true);
      }
      ctx.onReady?.();   // the learner can answer from now on (boss timers start here)
      if(ctx.mode==='lesson') impatience = waitImpatiently();

      /* --- she is busy and hates waiting: a long silence makes her impatient, then costs health --- */
      function waitImpatiently(){
        const npc = npcOf();
        let t = null, nudges = 0, paused = false, lastNudge = 0;
        const NUDGE_MS = [14000, 12000, 12000];
        const arm = ()=>{ clearTimeout(t); if(!finished && !paused) t = setTimeout(nudge, NUDGE_MS[Math.min(nudges, NUDGE_MS.length-1)]); };
        const activity = ()=>arm();
        // the mic listens all the time (voice first), so only real speech counts as activity
        const mic = ()=>arm();
        const speaking = ()=>arm();
        const live = ()=>window.LiveTalk && window.LiveTalk.state !== 'idle';
        async function nudge(){
          if(finished) return;
          if(live() || document.body.classList.contains('boss-mode') || $('#overlay')?.classList.contains('show')){ arm(); return; }
          if(Date.now() - lastNudge < 6000){ arm(); return; }   // a silent turn and the timer never nag twice in a row
          lastNudge = Date.now();
          nudges++;
          const line = window.Cast ? Cast.line(npc, nudges === 1 ? 'waiting' : 'waitingAgain') : {text: nudges === 1 ? 'Na? Ich warte.' : 'Schnell, bitte! Ich habe Kunden.', expr:'annoyed'};
          const face = nudges === 1 ? crossFace('annoyed') : crossFace('grumpy');
          contract.react(npc, face);
          if(nudges > 1){ GameHealth.penalize('waiting'); window.Music?.stop?.(); }   // waiting costs health; the shop music dies away
          await contract.showLine(npc, line.text, {noProps:true, cues:{expr:{[npc]: face}}});
          arm();
        }
        panel.addEventListener('pointerdown', activity); panel.addEventListener('keydown', activity); panel.addEventListener('input', activity);
        window.addEventListener('sprachwelt-mic', mic);
        window.addEventListener('sprachwelt-interim', speaking);
        const stop = ()=>{ clearTimeout(t); panel.removeEventListener('pointerdown', activity); panel.removeEventListener('keydown', activity);
                           panel.removeEventListener('input', activity); window.removeEventListener('sprachwelt-mic', mic);
                           window.removeEventListener('sprachwelt-interim', speaking); };
        const done = finish;
        finish = r => { stop(); done(r); };
        arm();
        return {nudge};
      }
    });
  }

  /* ---------- lesson flow ---------- */
  async function playLesson(){
    $('#panel').replaceChildren();
    document.body.classList.add('bakery-active');
    run = Scoring.newRun(L); wrongIx = 0; hud(false); setCurQuest(null);
    window.Dialogue?.clear();
    window.Voice?.setAnnoyance?.(0); scene.resetPatience?.(); lessonActive = true; lastPenalty = 0; bossPending = false;
    Boss.warmVoice(L);
    for(const n of L.intro){
      if(n.enter) await contract.enter(n.who);
      // Jonas only reads his list out: nothing appears on the counter until you order it
      await contract.showLine(n.who, n.text, {noProps:true});
      if(n.leave) await contract.leave(n.who);
    }
    for(const q of L.quests){
      setCurQuest(q);
      for(const step of q.steps){
        let r;
        const fight = async ()=>{
          const b = Scoring.bossCheck(run);
          if(!b) return false;
          bossPending = false;
          await Boss.run({lesson:L, run, contract, scene, runStep, skill:b.skill, reason:b.reason, hud, setCurQuest});
          setCurQuest(q); hud(true);
          window.Voice?.setAnnoyance?.(0);   // the boss is over: patience restored
          window.Music?.start?.();             // and the shop music comes back
          scene.resetPatience?.();
          return true;
        };
        do {
          stepSignal = {aborted:false, onabort:null, abort(){ if(!this.aborted){ this.aborted = true; this.onabort?.(); } }};
          r = await runStep(step, {mode:'lesson', signal: stepSignal, onWrong: fight});
          // her patience ran out outside the question (waiting, small talk in live talk…): boss now, then the question again
          if(r === 'aborted' && bossPending){ await fight(); r = 'retry'; }
        } while(r === 'retry');
        stepSignal = null;
      }
      run.questsDone[q.id] = true;
      cue('quest');
      contract.questResult(q, 'done');
      toast(`✓ Quest complete: ${questName(q)}`);
      hud(false);
    }
    setCurQuest(null);
    lessonActive = false;
    for(const n of L.outro) await contract.showLine(n.who, n.text);
    endScreen();
  }

  /* ---------- overlays ---------- */
  function overlay(markup){ setHTML($('#modal'), markup); $('#overlay').classList.add('show'); return $('#modal'); }
  function closeOverlay(){ $('#overlay').classList.remove('show'); document.body.classList.remove('page-mode','on-title'); }

  function openMini(title, start){
    cue('select');
    closeOverlay();
    document.body.classList.add('is-mini');
    GameHealth.resetPractice();
    const arena = $('#miniLesson'), controls = $('#miniControls');
    arena.hidden = controls.hidden = false;
    $('#panel').hidden = true;
    $('#curquest').textContent = title;
    start(arena, controls, ()=>{
      document.body.classList.remove('is-mini');
      arena.hidden = controls.hidden = true;
      arena.replaceChildren();
      controls.replaceChildren();
      $('#panel').hidden = false;
      setCurQuest(null);
      window.Dialogue?.clear();
      startScreen();
    });
  }

  /* ---------- title page: the first thing you see ---------- */
  function titleScreen(){
    document.body.classList.add('page-mode','on-title');
    const m = overlay(html`<div class="title-page">
      <div class="title-breads" aria-hidden="true">
        <img class="tb tb1" src="assets/de-a2-l1/brezel.svg" alt=""><img class="tb tb2" src="assets/de-a2-l1/broetchen.svg" alt="">
        <img class="tb tb3" src="assets/de-a2-l1/roggenbrot.svg" alt=""><img class="tb tb4" src="assets/de-a2-l1/laugenstange.svg" alt="">
      </div>
      <p class="title-kicker">A speaking adventure in any language</p>
      <h1 class="title-logo">Lost in <span>Translation</span></h1>
      <p class="title-tag">Talk your way through the city. Order your bread. Survive the baker.</p>
      <button class="title-start" id="titleStart" type="button">▶ Start game</button>
      <p class="title-hint">🎙 Play with your microphone · 🎧 Headphones recommended</p>
    </div>`);
    m.querySelector('#titleStart').onclick = ()=>{ cue('select'); window.GameAudio?.unlock?.(); startScreen(); };
  }

  function startScreen(){
    document.body.classList.add('page-mode');   // the lesson menu is its own page: nothing of a lesson behind it
    document.body.classList.remove('on-title');
    document.body.classList.remove('bakery-active');
    const best = load();
    const LESSONS = [
      {n:0, emoji:'🐾', title:'Welches Tier ist das?', sub:'A0 · Animal silhouettes', locked:false},
      {n:'fusion', emoji:'🦋', title:'Tier-Mix', sub:'A0 · Animal fusions', locked:false},
      {n:'prep', emoji:'🐕', title:'Wo ist der Hund?', sub:'A1 · Prepositions', locked:false},
      {n:1, emoji:'🥨', title:'Die Bäckerei um die Ecke', sub:'Einkaufen · Essen', locked:false},
      {n:2, emoji:'🛋', title:'Die WG-Besichtigung', sub:'Wohnen', locked:true},
      {n:3, emoji:'🤒', title:'Hatschi! Beim Arzt', sub:'Gesundheit', locked:true},
      {n:4, emoji:'🚇', title:'Verloren in der U-Bahn', sub:'Verkehr', locked:true},
      {n:5, emoji:'🎉', title:'Die Geburtstagsparty', sub:'Feste', locked:true},
      {n:6, emoji:'💼', title:'Der erste Arbeitstag', sub:'Arbeit · Boss', locked:true},
    ];
    const m = overlay(html`
      <div class="kicker">🇩🇪 German · ${L.level} · more languages coming soon</div>
      <h1>Lost in Translation</h1>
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
      <p class="lead" style="margin-top:14px"><button type="button" id="statsBtn" class="ghost">📊 Learning stats</button></p>
      <p class="lead" style="margin-top:14px">🔊 Voice: <b>${{gradium:'Gradium (natural German voices + speech input)', browser:'your browser\'s German voice', text:'text only (no German voice found)'}[Voice.mode()]}</b></p>`);
    m.querySelector('[data-n="0"]').onclick = ()=>openMini('Welches Tier ist das?', (arena, controls, exit)=>AnimalLesson.start(arena, exit, {controls}));
    m.querySelector('[data-n="fusion"]').onclick = ()=>openMini('Tier-Mix', (arena, controls, exit)=>AnimalLesson.start(arena, exit, {fusion:true, controls}));
    m.querySelector('[data-n="prep"]').onclick = ()=>openMini('Wo ist der Hund?', (arena, controls, exit)=>window.PrepLesson.start(arena, exit, controls));
    m.querySelector('[data-n="1"]').onclick = ()=>{ cue('select'); closeOverlay(); if(window.Music) Music.start(); playLesson(); };
    m.querySelector('#statsBtn').onclick = ()=>window.Analytics?.showStats();
  }

  function endScreen(){
    if(window.Music) Music.stop();
    cue('complete');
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
    m.querySelectorAll('.stars span').forEach((s,i)=>setTimeout(()=>{ if(i<stars){ s.classList.add('on'); cue('star'); } }, 680+i*350));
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
    const mute = $('#muteBtn');
    mute.onclick = ()=>{
      const muted = !Voice.isMuted();
      Voice.setMuted(muted);
      mute.textContent = muted ? '🔇' : '🔊';
      mute.setAttribute('aria-pressed', String(muted));
    };
    const history = $('#transcriptBtn');
    history.onclick = ()=>{
      const open = document.body.classList.toggle('show-chat');
      history.setAttribute('aria-expanded',String(open));
      const log = $('#chatlog');
      log.scrollTop = log.scrollHeight;
      $('#dialogueLatest').hidden = true;
      cue(open ? 'select' : 'back');
    };
    const toolsButton = $('#lessonToolsBtn');
    const setToolsOpen = open => {
      cue(open ? 'select' : 'back');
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
    $('#hintBtn').onclick = ()=>{ if(hintStep && Scoring.useHint(run,hintStep)){ cue('hint'); renderHint(); } };
    $('#panel').replaceChildren(el('p','waiting','Press “Let’s go!” to start.'));
    titleScreen();
    // warm up Jonas' intro voice (natural voice takes a few seconds per new line; the server caches it)
    if(Voice.mode()==='gradium'){
      const lines = [...L.intro.filter(n=>n.who==='jonas').map(n=>n.text), ...(L.boss?.intro||[]).filter(n=>n.who==='jonas').map(n=>n.text),
                     ...(L.boss?.jonas||[]), ...Object.values(window.Cast?.cast?.jonas?.lines||{}).flat()];
      const queue = [...new Set(lines)].filter(t=>!/\{item\}/.test(t));
      const next = ()=>{ const text = queue.shift(); if(!text) return;
        fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text, who:'jonas'})}).catch(()=>{}).finally(next); };
      next(); next();   // two at a time, intro first
      const hers = [...new Set(L.quests.flatMap(q=>q.steps.flatMap(st=>[...(st.npc||[]).filter(n=>n.who==='krueger' && !n.hide).map(n=>n.text), ...(st.ask ? [st.ask] : [])])))];
      const nextHer = ()=>{ const item = hers.shift(); if(!item) return;
        const {text, annoy=0} = typeof item==='string' ? {text:item} : item;
        fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text, who:'krueger', mood:'', annoy})}).catch(()=>{}).finally(nextHer); };
      // her stock reactions, at the annoyance level they are usually said with (the server caches each voice line)
      const bank = window.Cast?.cast?.krueger?.lines || {};
      const atLevel = {greet:0, available:0, correct:1, thanks:1, wrong:1, umm:1, english:1, offMenu:1, offMenuSilly:1, pronunciation:1, smallTalk:1, waiting:1, waitingAgain:2, soldOut:1};
      for(const [b, lvl] of Object.entries(atLevel)) (bank[b]||[]).forEach(text=>!/\{/.test(text) && hers.push({text, annoy:lvl}));
      nextHer();
    }
    if(location.hash === '#scene') closeOverlay();   // QA: screenshot the bare scene
  }

  // points from outside the quest flow (live talk): +/- XP with a short reason shown to the learner
  function addXp(n, reason){
    if(!run) return;
    run.xp = run.xp + n;            // live-talk penalties may take XP below zero so they are always visible
    hud(false, n > 0 ? n : 0);
    if(n < 0) lossFx('xp', n);
    if(n > 0) cue('xp');
    if(reason) toast((n >= 0 ? '+' : '−') + Math.abs(n) + ' XP · ' + reason);
  }
  window.Game = { on, emit, runStep, contract, addXp, get run(){ return run; } };
  boot();
})();
