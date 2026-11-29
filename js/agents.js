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
    async turn(who, step, transcript, gen, mode='lesson'){
      if(!(await status())) return null;
      try {
        const expected = [step.model, step.answer, ...(step.choices||[]).filter(c=>c.ok).map(c=>c.t)].filter(Boolean);
        const asked = (step.npc||[]).map(n=>n.text).join(' ');
        const tone = mode === 'boss' ? 'BOSS FIGHT: the character is furious and humorously sarcastic. No polite words (no bitte/danke), never insulting, keep it light and funny.' : 'normal lesson tone';
        const v = await withBudget(callAgent('turn', sceneContext(who, {characterAsked: asked, task: step.prompt, expectedAnswers: expected, learnerSaid: transcript, tone})), AGENT_BUDGET_MS);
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
    if(!verdict.valid) window.GameHealth?.negative('silly', `${item}? not in a bakery`);   // her sarcastic refusal costs health
    await scene.line({speaker:who, text:reply.text, mood:reply.mood, cues:{expr:{[who]:reply.expr}}});
    return {verdict, reply, picture};
  }

  /* ---------- full turn judgement: instant rules first, the agent for everything else ---------- */
  /* ---------- a learner turn → the character agent ----------
     Exact lesson answers are still graded deterministically (fair, repeatable scoring), but what she says and
     feels comes from her CharacterAgent (persona + memory + mood + the model). Free-form talk is judged by the agent. */
  const scene = () => document.getElementById('stage')?.sprachweltController;
  const bubbled = new Map();   // slug → time: things already shown in the ✕ bubble (no duplicates)
  function showItem(out){
    if(!out.item) return;
    if(!out.itemValid){   // things the place wouldn't have → only the small ✕ speech bubble, never a big card on the stage
      const k = slug(out.item);
      if(Date.now() - (bubbled.get(k) || 0) > 8000){ bubbled.set(k, Date.now()); window.RejectBubble?.show(out.item, out.itemEnglish); }
      return;
    }
    const sc = scene(), sm = sc?.stageManager; if(!sm) return;
    const id = 'say-' + slug(out.item);
    (async ()=>{
      const def = await ImageAgent.resolve(ImageAgent.def(out.item, out.itemSizeCm, out.itemEnglish));
      try { await sm.place(id, def, {count:1, status: out.itemValid ? 'on' : 'reject', from:{x:62, y:42}}); } catch(e){ return; }
      if(!out.itemValid) setTimeout(()=>sm.remove(id, {why:'not here'}), 3500);
    })();
  }
  async function judgeTurn({step, transcript, metrics, status:st, who='krueger', mode='lesson', understood=null}){
    const base = window.Turn.judge({step, transcript, metrics, status:st, mode});
    // no words to work with (noise / silence / unintelligible): instant, no model call
    if(['noise','silence','unclear'].includes(base.verdict) || !window.CharacterAgents) return base;
    // the exact answer or a known mistake: graded instantly (her reaction line follows separately, fast)
    if(['correct','wrong'].includes(base.verdict) && !understood?.pronunciation?.length) return base;
    const agent = CharacterAgents.get(who);
    scene()?.express?.(who, 'thinking');   // she visibly considers what you said while the model answers
    const task = {asked:(step.npc||[]).map(n=>n.text).join(' '), prompt:step.prompt, step,
                  expected:[step.model, step.answer, ...(step.choices||[]).filter(c=>c.ok).map(c=>c.t)].filter(Boolean)};
    const extra = metrics ? {hesitation:{fillers:metrics.fillers||0, longPauses:metrics.longPauses||0}} : {};
    if(understood) Object.assign(extra, {learnerLanguage: understood.language, learnerMeant: understood.meant, inEnglish: understood.english,
                                         objectsMentioned: (understood.objects||[]).map(o=>({name:o.german, wouldThisPlaceHaveIt:o.plausible}))});
    const out = await agent.respond(transcript, {task, mode, extra});
    if(out.stale) return {...base, verdict:'unclear', line:null};
    showItem(out);
    const said = {expr: out.expr, line: out.reply, intensity: out.intensity, mood: out.mood, patience: out.patience, source: out.source, fb: out.feedback || base.fb};
    const j = out.judgement || {};
    // deterministic grading wins for the lesson's exact answers and known mistakes
    if(base.verdict === 'correct') return {...base, ...said, fb: base.fb || null};
    if(base.verdict === 'wrong')   return {...base, ...said, fb: base.fb || out.feedback};
    // no free passes: a grammar note or something absurd always costs, whatever label the agent picked
    const absurd = (understood?.objects||[]).some(o=>!o.plausible) || out.itemValid === false && !!out.item;
    let cat = j.category;
    if(base.reason === 'smallTalk') cat = 'small_talk';    // the rules already spotted chit-chat
    if(['correct','on_topic','unclear'].includes(cat)){
      if(absurd || j.sensible === false) cat = 'silly';
      else if(j.grammarIssue) cat = 'grammar';
      // anything that gets a negative or sarcastic reaction from her costs health
      else if(cat !== 'correct' && (j.negative === true || ['annoyed','grumpy','angry'].includes(out.expr))) cat = 'sarcastic';
    }
    // everything else: the agent's judgement
    switch(cat){
      case 'correct':   return j.answersTask && !j.grammarIssue ? {...base, ...said, verdict:'correct', ok:true, heart:false, xpDelta:0}
                                                                : {...base, ...said, verdict:'onPurpose', heart:false, xpDelta:0};
      case 'on_topic':  return {...base, ...said, verdict:'onPurpose', heart:false, xpDelta:0};
      case 'grammar':   return {...base, ...said, verdict:'wrong', heart:true, xpDelta:0, fb: j.grammarIssue || out.feedback};
      case 'unclear':   return {...base, ...said, verdict:'unclear', heart:false, xpDelta:0};
      default:          return {...base, ...said, verdict:'deviation', reason:cat, heart:true, xpDelta:-5};   // small_talk, silly, rude, off_topic, english, sarcastic
    }
  }

  /* ---------- item requests ("Haben Sie …?") through the same agent ---------- */
  async function requestViaAgent(sc, item, opts={}){
    const who = opts.who || 'krueger';
    const utterance = opts.utterance || `Haben Sie ${item}?`;
    const asked = sc.line({speaker:'you', text: utterance});
    const out = window.CharacterAgents ? await CharacterAgents.get(who).respond(utterance, {mode:'lesson', extra:{requestedItem:item}}) : null;
    if(!out || out.stale) return handleRequest(sc, item, opts);
    const picked = {...out, item: out.item || item};
    showItem(picked);
    await asked;
    const negative = !out.itemValid || out.judgement?.negative === true || ['annoyed','grumpy','angry'].includes(out.expr);
    if(negative) window.GameHealth?.negative(out.judgement?.category === 'small_talk' ? 'small_talk' : 'silly', `${item}? not in a bakery`);
    await sc.line({speaker:who, text:out.reply, cues:{expr:{[who]:out.expr}}});
    return {verdict:{valid: !!out.itemValid, reason: out.feedback, source: out.source}, reply:out};
  }

  /* ---------- understanding agent: what exactly did the learner say? ----------
     Sends the recording (if there is one) so Gemini hears the actual sounds ("Bär" vs "Bar"), plus the scene.
     Returns {language, heard, meant, german, english, corrected, objects[]} or null. */
  const blobToB64 = blob => new Promise((res, rej)=>{ const r = new FileReader(); r.onload = ()=>res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  async function understand({heard='', wav=null, step=null, budget=7000, place=null}={}){
    if(!(await status())) return null;
    const ctx = {place: place || C()?.world?.place || 'a German bakery', sells: place ? undefined : C()?.world?.menu, heard,
                 characterAsked: step ? (step.ask || (step.npc||[]).map(n=>n.text).join(' ')) : ''};
    try {
      if(wav && wav.size < 4_000_000) ctx.audio_b64 = await blobToB64(wav);
      const r = await withBudget(fetch('/api/understand', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(ctx)}).then(r=>r.json()), budget);
      return r.error ? null : r;
    } catch(e){ return null; }
  }
  // put the language and the translation under the learner's latest line in the transcript
  function annotate(u, selector='.chat-line.you'){
    if(!u) return;
    const line = typeof selector==='string' ? [...document.querySelectorAll('#chatlog ' + selector)].at(-1) : selector;
    if(line?.dataset.who && window.Dialogue){
      const english = u.language==='en' ? u.heard : u.english;
      if(english) line.dataset.english = english;
      return;
    }
    if(!line || line.querySelector('.tr')) return;
    const span = line.querySelector('span');
    if(span && u.heard) span.textContent = u.heard;                       // exactly what was said
    const tag = document.createElement('i'); tag.className = 'lang lang-' + u.language; tag.textContent = (u.language || '').toUpperCase();
    const tr = document.createElement('small'); tr.className = 'tr';
    tr.textContent = u.language === 'en' ? 'DE: ' + (u.german || '') : 'EN: ' + (u.english || '');
    line.prepend(tag); line.append(tr);
  }
  // objects the place would never have → the shared ✕ bubble (espresso draws them from the English description)
  function rejectObjects(u){
    (u?.objects || []).filter(o=>!o.plausible).slice(0, 2).forEach(o=>{
      const k = slug(o.german);
      if(Date.now() - (bubbled.get(k) || 0) > 8000){ bubbled.set(k, Date.now()); window.RejectBubble?.show(o.german, o.english, o.emoji); }
    });
  }

  window.Agents = { SceneAgent, ImageAgent, handleRequest, requestViaAgent, judgeTurn, understand, annotate, rejectObjects, status, slug, AGENT_BUDGET_MS };
})();
