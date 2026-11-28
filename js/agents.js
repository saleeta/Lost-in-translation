/* Scene agents. An AI agent (Gemini, via the server's /api/agent) evaluates what the learner actually said in
   context and decides whether it makes sense for their purpose in the scene. No fixed list decides that.

   SceneAgent    "does this make sense here? what's the reaction?"  → Gemini: {valid, verdict, reason, item, sizeCm, reply, expr}
   ImageAgent    "what does it look like, how big?"                 → prepared art if we have it, else a live espresso drawing
   PersonaAgent  "is the reply in character and in the level?"      → Cast.validate(); unchecked text is never spoken
   GrammarAgent  "exact answer / known grammar mistake?"            → js/turn.js (deterministic, instant)

   Real-time pipeline:
   - every agent call has a hard time budget (AGENT_BUDGET_MS); if Gemini is slow, down or has no key,
     a rule-based fallback answers so the conversation never stalls
   - identical requests in flight are shared (no duplicate calls); answers are cached per session
   - each new turn bumps a generation counter; late answers from an older turn are dropped
   - the picture is fetched/drawn in parallel and placed when ready; the dialogue never waits for it */
(function(){
  const AGENT_BUDGET_MS = 2500;
  const C = () => window.Cast, A = () => window.ASSETS_DE_A2_BAKERY, L = () => window.LESSON_DE_A2_BAKERY;
  const slug = t => String(t||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/ß/g,'ss').replace(/[^a-z]+/g,'-').replace(/^-|-$/g,'');
  let agentLive = null;                       // null = unknown, true/false after /api/voice/status
  const inflight = new Map(), cache = new Map();
  let generation = 0;

  async function status(){
    if(agentLive !== null) return agentLive;
    try { agentLive = !!(await fetch('/api/voice/status').then(r=>r.json())).agent; } catch(e){ agentLive = false; }
    return agentLive;
  }

  function withBudget(promise, ms){
    let t; return Promise.race([promise, new Promise((_,rej)=>{ t = setTimeout(()=>rej(new Error('agent timeout')), ms); })]).finally(()=>clearTimeout(t));
  }

  // one shared call per identical question
  function callAgent(task, context){
    const key = task + '|' + JSON.stringify(context);
    if(cache.has(key)) return Promise.resolve(cache.get(key));
    if(inflight.has(key)) return inflight.get(key);
    const p = fetch('/api/agent', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({task, context})})
      .then(r=>r.json()).then(d=>{ if(d.error) throw new Error(d.error); cache.set(key, d); return d; })
      .finally(()=>inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  function sceneContext(who, extra){
    const cast = C(), c = cast?.cast?.[who];
    return {
      place: cast?.world?.place, level: cast?.world?.level, lessonItems: cast?.world?.menu,
      character: c ? {name:c.name, personality:c.personality, summary:c.summary} : null,
      allowedExpressions: cast?.EXPRESSION_SET, ...extra,
    };
  }

  // the character's reply must pass the level/expression check, otherwise a written line is used
  function safeReply(who, reply, situation, vars){
    const cast = C();
    if(reply && cast?.validate){ const v = cast.validate(reply, Object.values(vars||{}).flatMap(x=>String(x).split(/\s+/))); if(v.ok) return {...reply, checked:true}; }
    const l = cast ? cast.line(who, situation, vars) : {text:'', expr:'neutral'};
    return {text:l.text, expr:l.expr, mood:l.mood, checked:false};
  }

  /* ---------- fallback when the AI agent is unavailable: simple common-sense rules ---------- */
  const FALLBACK = {
    request(item){
      const cast = C(); const name = String(item||'').trim();
      const ok = cast?.onMenu(name) || cast?.isPlausible?.(name);
      return {valid:!!ok, verdict: ok ? 'onPurpose' : 'deviation', reason: ok ? 'A bakery sells that.' : `A bakery doesn't sell „${name}“.`,
              item:name, itemEnglish:'', sizeCm: A()?.sizeFor(name) || 18, source:'rules'};
    },
  };

  const SceneAgent = {
    // a "Haben Sie …?" style request
    async request(who, item, utterance, gen){
      const fallback = FALLBACK.request(item);
      if(!(await status())) return fallback;
      try {
        const v = await withBudget(callAgent('request', sceneContext(who, {learnerSaid: utterance || `Haben Sie ${item}?`, requestedItem:item})), AGENT_BUDGET_MS);
        if(gen !== undefined && gen !== generation) return {...v, stale:true};
        return {...v, source:'agent'};
      } catch(e){ return {...fallback, source:'rules (agent '+e.message+')'}; }
    },
    // a free answer that isn't the exact expected one: does it still fit the learner's purpose?
    async turn(who, step, transcript, gen){
      if(!(await status())) return null;
      try {
        const expected = [step.model, step.answer, ...(step.choices||[]).filter(c=>c.ok).map(c=>c.t)].filter(Boolean);
        const asked = (step.npc||[]).map(n=>n.text).join(' ');
        const v = await withBudget(callAgent('turn', sceneContext(who, {characterAsked: asked, task: step.prompt, expectedAnswers: expected, learnerSaid: transcript})), AGENT_BUDGET_MS);
        if(gen !== undefined && gen !== generation) return null;
        return {...v, source:'agent'};
      } catch(e){ return null; }
    },
  };

  const ImageAgent = {
    def(item, sizeCm, english){
      const assets = A(); const s = slug(item);
      const lesson = L();
      const lp = lesson && Object.entries(lesson.scene.props).find(([,p])=>[p.label,...p.words].some(w=>slug(w)===s || slug(w)+'n'===s));
      const cap = assets?.maxOnCounterCm || 40;
      if(lp) return {label:item, cm:lp[1].cm, svg:lp[1].svg, prepared:true};
      const cm = Math.min(sizeCm || assets?.sizeFor(item) || 18, cap);
      const style = assets?.style || 'isolated object, flat vector illustration, no people, no text';
      // prepared art is used when it exists (assets/de-a2-l1/extras/<slug>.svg); otherwise espresso draws it live
      return {label:item, cm, svgCandidate:`assets/de-a2-l1/extras/${s}.svg`, prompt:`one complete ${english || item}, ${style}`};
    },
    async resolve(def){
      if(def.svg || !def.svgCandidate) return def;
      try { const r = await fetch(def.svgCandidate, {method:'HEAD', cache:'no-cache'}); if(r.ok) return {...def, svg:def.svgCandidate, prepared:true}; } catch(e){}
      return def;
    },
  };

  /* ---------- coordinator for item requests ---------- */
  async function handleRequest(scene, item, opts={}){
    const who = opts.who || 'krueger';
    const gen = ++generation;
    // the learner's line goes out immediately while the agent thinks
    const asked = scene.line({speaker:'you', text: opts.utterance || `Haben Sie „${item}“?`});
    const verdict = await SceneAgent.request(who, item, opts.utterance, gen);
    if(verdict.stale) return {stale:true};
    const reply = safeReply(who, verdict.reply ? {text:verdict.reply, expr:verdict.expr} : null, verdict.valid ? 'available' : 'offMenu', {item});
    const picture = (async ()=>{
      const sm = scene.stageManager; if(!sm) return null;
      const def = await ImageAgent.resolve(ImageAgent.def(verdict.item || item, verdict.sizeCm, verdict.itemEnglish));
      const id = 'req-' + slug(item);
      try { await sm.place(id, def, {count:1, status: verdict.valid ? 'on' : 'reject', from:{x:62, y:42}}); } catch(e){ return null; }
      if(!verdict.valid) setTimeout(()=>sm.remove(id, {why:'not sold here'}), 3500);
      return id;
    })();
    await asked;
    await scene.line({speaker:who, text:reply.text, mood:reply.mood, cues:{expr:{[who]:reply.expr}}});
    return {verdict, reply, picture};
  }

  /* ---------- full turn judgement: instant rules first, the agent for everything else ---------- */
  async function judgeTurn({step, transcript, metrics, status:st, who='krueger'}){
    const gen = ++generation;
    const base = window.Turn.judge({step, transcript, metrics, status:st});
    // exact answers, known mistakes, noise and silence are decided instantly without the agent
    if(['correct','wrong','noise','silence','unclear'].includes(base.verdict)) return base;
    const v = await SceneAgent.turn(who, step, transcript, gen);
    if(!v) return {...base, source:'rules'};
    const reply = safeReply(who, v.reply ? {text:v.reply, expr:v.expr} : null, v.valid ? 'available' : (v.verdict==='wrong' ? 'wrong' : 'offMenu'), {item:v.item||''});
    if(v.verdict === 'onPurpose' || v.valid) return {...base, verdict:'onPurpose', heart:false, xpDelta:0, expr:reply.expr, line:reply.text, fb:v.reason, source:'agent'};
    if(v.verdict === 'wrong') return {...base, verdict:'wrong', heart:true, xpDelta:0, expr:reply.expr, line:reply.text, fb:v.reason, source:'agent'};
    return {...base, verdict:'deviation', reason:'agent', heart:true, xpDelta:-5, expr:reply.expr, line:reply.text, fb:v.reason, source:'agent'};
  }

  window.Agents = { SceneAgent, ImageAgent, handleRequest, judgeTurn, status, slug, AGENT_BUDGET_MS };
})();
