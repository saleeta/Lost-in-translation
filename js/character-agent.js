/* CharacterAgent: a character with persona, memory and mood, powered by a language model (Gemini via /api/character).

   Each learner turn → one model call with:
     persona (personality, style, the place)  ·  memory (recent exchanges, what is on the counter)
     mood (patience 0–100)  ·  the current task (what she asked, what's expected)  ·  what the learner said
   The model returns: reply, emotion + intensity, judgement (answers task? sensible here? grammar issue? category),
   patience change, and an optional object to show.

   Mood is real state: off-track or rude turns drain patience, good turns restore it. Patience drives how strongly
   she reacts (expression, motion, Gradium boss voice in the fight). Rules only stand in when the model is unreachable.

   Guardrails are guidance, not a cage: the reply must be German, short and use an allowed emotion; if it is too hard
   for the level, she is asked once to say it more simply. */
(function(){
  const BUDGET_MS = 5000;          // model replies take ~1.5–3.5 s; rules answer if it takes longer
  const MEMORY_TURNS = 8;
  // the model's emotions → the nine Rive emotions (+ a motion strength)
  const EMOTION_TO_EXPR = {neutral:'neutral', happy:'happy', amused:'happy', confused:'confused', annoyed:'annoyed', grumpy:'grumpy', angry:'angry', surprised:'surprised', sorry:'sorry', thinking:'thinking'};
  let live = null;
  async function modelAvailable(){
    if(live !== null) return live;
    try { live = !!(await fetch('/api/voice/status').then(r=>r.json())).agent; } catch(e){ live = false; }
    return live;
  }
  const withBudget = (p, ms) => { let t; return Promise.race([p, new Promise((_,rej)=>{ t = setTimeout(()=>rej(new Error('timeout')), ms); })]).finally(()=>clearTimeout(t)); };

  class CharacterAgent {
    constructor(id, opts={}){
      const cast = window.Cast;
      this.id = id;
      this.persona = cast?.cast?.[id] || {name:id, personality:'neutral', summary:''};
      this.world = cast?.world || {};
      this.patience = opts.patience ?? 70;          // 0 = boiling, 100 = delighted
      this.memory = [];                              // [{who:'learner'|'character', text}]
      this.counter = [];                             // items currently shown
      this.gen = 0;
    }
    get mood(){ return this.patience >= 75 ? 'cheerful' : this.patience >= 50 ? 'neutral' : this.patience >= 25 ? 'irritated' : 'furious'; }
    remember(who, text){ if(text) { this.memory.push({who, text}); if(this.memory.length > MEMORY_TURNS*2) this.memory.splice(0, this.memory.length - MEMORY_TURNS*2); } }
    // 0–4 anger for the boss voice, from patience
    angerLevel(){ return Math.max(0, Math.min(4, Math.round((70 - this.patience) / 15))); }

    context(learnerSaid, task, mode, extra={}){
      return {
        character: {name:this.persona.name, personality:this.persona.personality, description:this.persona.summary,
                    exampleLines: Object.values(this.persona.lines||{}).flat().slice(0,8)},
        place: this.world.place, level: this.world.level, sells: this.world.menu, alsoTypical: this.world.plausible,
        mood: this.mood, patience: Math.round(this.patience), mode,
        history: this.memory.slice(-MEMORY_TURNS*2),
        onCounter: this.counter,
        currentTask: task ? {characterAsked: task.asked, instruction: task.prompt, expectedAnswers: task.expected} : null,
        learnerSaid, ...extra,
      };
    }

    // soft level check: too many words outside the level → ask once for a simpler version
    // "talk like to a 5-year-old": short sentences, few uncommon words, nothing long
    tooHard(text){
      const t = String(text);
      const sentences = t.split(/(?<=[.!?])\s+/).filter(Boolean);
      if(sentences.length > 2 || sentences.some(x=>x.split(/\s+/).length > 7)) return true;   // max 2 sentences, ~6 words each
      const ws = (t.toLowerCase().match(/\p{L}+/gu)||[]);
      if(!ws.length) return true;
      if(ws.some(w=>w.length > 13)) return true;                                                // no long compound words
      const v = window.Cast?.levelVocab?.(); if(!v) return false;
      const unknown = ws.filter(w=>!v.has(w) && w.length > 3).length;
      return unknown / ws.length > 0.2;
    }
    sane(out){
      return out && typeof out.reply === 'string' && out.reply.trim() && out.reply.length <= 120 && EMOTION_TO_EXPR[out.emotion] !== undefined
        && !/[a-z]{3,}\s+(the|and|you|please)\s/i.test(out.reply);   // not English
    }

    async respond(learnerSaid, {task=null, mode='lesson', extra={}}={}){
      const gen = ++this.gen;
      this.remember('learner', learnerSaid);
      let out = null, source = 'model';
      if(await modelAvailable()){
        try {
          const call = ctx => fetch('/api/character', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(ctx)})
            .then(r=>r.json()).then(d=>{ if(d.error) throw new Error(d.error); return d; });
          out = await withBudget(call(this.context(learnerSaid, task, mode, extra)), BUDGET_MS);
          if(this.sane(out) && this.tooHard(out.reply)){
            try { const simpler = await withBudget(call(this.context(learnerSaid, task, mode, {...extra, simplify:`Too complicated. Say it like to a 5-year-old: max 2 sentences, max 6 words each, only very common words. Was: "${out.reply}"`})), 2500); if(this.sane(simpler)) out = simpler; } catch(e){}
          }
          if(!this.sane(out)) out = null;
        } catch(e){ out = null; source = 'rules (' + e.message + ')'; }
      } else source = 'rules (no model key)';
      if(gen !== this.gen) return {stale:true};
      if(!out){ out = this.fallback(learnerSaid, task, mode); if(source === 'model') source = 'rules'; }
      // mood update
      this.patience = Math.max(0, Math.min(100, this.patience + (Number(out.patienceDelta) || 0)));
      this.remember('character', out.reply);
      if(out.item && out.itemValid && !this.counter.includes(out.item)) this.counter.push(out.item);
      return {...out, expr: EMOTION_TO_EXPR[out.emotion] || 'neutral', intensity: Math.max(0, Math.min(1, Number(out.intensity) || 0)),
              patience: this.patience, mood: this.mood, anger: this.angerLevel(), source};
    }

    // offline stand-in: the old rule judge + written lines, mapped into the same shape
    fallback(learnerSaid, task, mode){
      const step = task?.step || {type:'speak', accept:[], mistakes:[]};
      const v = window.Turn ? Turn.judge({step, transcript:learnerSaid, mode}) : {verdict:'onPurpose', line:'Ja, gut.'};
      const cat = {correct:'correct', wrong:'grammar', onPurpose:'on_topic', deviation: v.reason==='english' ? 'english' : v.reason==='offMenu' ? 'silly' : v.reason==='smallTalk' ? 'small_talk' : 'off_topic', unclear:'unclear', noise:'unclear', silence:'unclear'}[v.verdict] || 'on_topic';
      const emotion = {correct:'happy', grammar:'annoyed', on_topic:'neutral', silly:'surprised', small_talk:'annoyed', off_topic:'annoyed', english:'grumpy', unclear:'thinking'}[cat];
      const line = v.line || (window.Cast ? Cast.line(this.id, cat==='correct' ? 'correct' : 'wrong').text : 'Hm.');
      return {reply: line, emotion, intensity: cat==='correct' ? .4 : .6,
              judgement:{answersTask: cat==='correct', sensible: !['silly','off_topic','english'].includes(cat), grammarIssue: v.fb && cat==='grammar' ? v.fb : '', category:cat,
                         negative: ['grammar','silly','small_talk','off_topic','english'].includes(cat)},
              patienceDelta: {correct:8, on_topic:2, grammar:-8, silly:-12, small_talk:-12, off_topic:-15, english:-12, unclear:-3}[cat], item: v.item||'', itemEnglish:'', itemValid:false, itemSizeCm:0, feedback: v.fb || ''};
    }
  }

  // React to a game event (wrong click, punch, silence, a mistake seen from the side…) in character.
  // Returns {text, expr, anger, source}; falls back to `fallback` text if the model doesn't answer in time.
  CharacterAgent.prototype.react = async function(event, {learnerSaid='', task=null, mode='lesson', role='', fallback='', fallbackExpr='confused', budget=1500}={}){
    const said = learnerSaid || `(${event})`;
    const extra = {event, ...(role ? {yourRole: role} : {})};
    const out = await Promise.race([
      this.respond(said, {task, mode, extra}),
      new Promise(res=>setTimeout(()=>res(null), budget)),
    ]);
    if(!out || out.stale || !out.reply) return {text: fallback, expr: fallbackExpr, anger: this.angerLevel(), source:'written (agent too slow)'};
    return {text: out.reply, expr: out.expr, anger: out.anger, source: out.source};
  };

  const agents = {};
  const get = (id) => agents[id] || (agents[id] = new CharacterAgent(id));
  window.CharacterAgents = { get, CharacterAgent, modelAvailable, EMOTION_TO_EXPR, reset(){ Object.keys(agents).forEach(k=>delete agents[k]); } };
})();
