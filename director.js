/* Scene Director: owns everything on screen.
   For every spoken line it decides (1) which characters are on or off stage, (2) which props appear,
   leave, or are only offered, and (3) which of the 9 Rive emotions each character shows.
   It then plays those decisions as an ordered timeline so animations never collide.

   Decisions come from two sources, in priority order:
     1. authored cues on the line   { cues:{ enter:['kuchen'], exit:[], expr:{krueger:'sorry'}, castEnter:[], castExit:[] } }
     2. inference from the German text (negation, offers, numbers, greetings, apologies, surprise...)
   Authored cues cover what text alone can't reveal (an off-screen noise, a hidden twist).
   The rule engine (`infer`) can be replaced by a text model later: it just has to return the same decision object. */
(function(){
  const EXPRESSIONS = {
    neutral:   {emoji:'😐', motion:null,        hold:0,    use:'listening, facts, prices'},
    happy:     {emoji:'😄', motion:'correct',   hold:2400, use:'correct answers, greetings, thanks'},
    confused:  {emoji:'🤨', motion:'wrong',     hold:2400, use:'wrong answers, misunderstandings'},
    surprised: {emoji:'😮', motion:'surprised', hold:2400, use:'twists, unexpected news'},
    sorry:     {emoji:'😔', motion:'sad',       hold:2600, use:'bad news, apologies, refusals'},
    thinking:  {emoji:'🤔', motion:null,        hold:0,    use:'waiting, calculating, pondering'},
    annoyed:   {emoji:'😒', motion:'wrong',     hold:2800, use:'second mistake in a row, off-topic, ähm'},
    grumpy:    {emoji:'😠', motion:'wrong',     hold:3200, use:'third mistake in a row, English instead of German'},
    angry:     {emoji:'😡', motion:'wrong',     hold:3200, use:'she has had enough: right before the boss fight'},
  };
  const NUM = {ein:1,eine:1,einen:1,einem:1,eins:1,zwei:2,drei:3,vier:4,'fünf':5,sechs:6,sieben:7,acht:8,neun:9,zehn:10,elf:11,'zwölf':12};
  const NEG = /\b(kein|keine|keinen|keiner|keins|nicht|nichts|ohne|leider|ausverkauft|nein|alle\s*weg)\b|\b(ist|sind)\b[^.!?]*\baus\s*[.!?]?$/i;
  const OFFER = /\b(möchten|möchtest|wollen|willst|darf|hätten|nehmen|probieren)\b/i;
  const EXPR_RULES = [
    ['surprised', /(^|\s)(was[,?!]|wirklich\?|echt\?|oh!|ach du|na so was|nicht möglich|überraschung)|\?!/i, 'surprise words'],
    ['sorry',     /\b(leider|tut mir leid|entschuldigung|schade|sorry|verzeihung)\b/i, 'apology / bad news'],
    ['thinking',  /\b(hmm+|moment|mal sehen|überleg\w*|macht zusammen|das macht)\b/i, 'pondering / calculating'],
    ['happy',     /\b(danke|super|toll|prima|genau|willkommen|gerne?|schön|wunderbar|guten (morgen|tag|abend)|hallo|frisch|lecker|bis (morgen|bald))\b/i, 'friendly words'],
  ];
  const ENTER_VERBS = /\b(kommt|kommen|ist da|ist hier|herein|rein)\b/i;
  const EXIT_VERBS  = /\b(geht|gehen|muss los|ist weg)\b/i;
  const BYE = /\b(tschüss|tschüs|auf wiedersehen|ciao|bis später)\b/i;

  // Live-drawn objects (only for off-menu learner requests) follow the level's asset plan:
  // shared art style + real-world size; anything huge becomes a small picture-card size so it never dominates the scene.
  function liveDef(label){
    const A = window.ASSETS_DE_A2_BAKERY;
    const real = A ? A.sizeFor(label) : 18;
    const cm = A ? Math.min(real, A.maxOnCounterCm) : real;
    const style = A ? A.style : 'isolated object, flat vector illustration, no people, no text';
    return {label, cm, prompt:`one complete ${label}, ${style}`};
  }
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const sentences = t => t.split(/(?<=[.!?])\s+/).map(s=>s.trim()).filter(Boolean);
  const wait = ms => new Promise(r=>setTimeout(r, ms));
  // the chat transcript below the stage: every spoken line, capped and auto-scrolled
  function logChat(who, text, name, opts={}){
    const log = document.getElementById('chatlog'); if(!log) return;
    if(window.Dialogue){   // the shared conversation box (js/dialogue.js)
      const row = Dialogue.log(who, text, name, opts);
      if(who==='you' && window.Agents?.pendingUnderstanding){ const u = window.Agents.pendingUnderstanding; window.Agents.pendingUnderstanding = null; window.Agents.annotate(u, row); }
      return;
    }
    const line = document.createElement('div');
    line.className = 'chat-line' + (who==='you' ? ' you' : '');
    const b = document.createElement('b'); b.textContent = who==='you' ? 'Du' : (name || who);
    const s = document.createElement('span'); s.textContent = text;
    line.append(b, s); log.append(line);
    if(who==='you' && window.Agents?.pendingUnderstanding){ const u = window.Agents.pendingUnderstanding; window.Agents.pendingUnderstanding = null; window.Agents.annotate(u); }
    while(log.children.length > 60) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
  }

  function create(stage, cfg){
    const state = { cast:{}, queue:Promise.resolve(), voice:null, useVoice:false, arena:false };
    const anchor = Object.keys(cfg.cast).find(k=>cfg.cast[k].anchor) || Object.keys(cfg.cast)[0];
    const dialogue = cfg.dialogue;

    function position(el, slot){
      el.style.left = `${slot.x}%`;
      el.style.width = `${slot.w}%`;
      if(slot.floor == null) el.style.top = `${slot.y}%`;
      else {
        el.style.bottom = `${100-slot.floor}%`;
        el.style.height = `${slot.h}%`;
        el.classList.add('standing');
      }
    }

    /* ---------- build stage ---------- */
    stage.classList.add('dir-stage');
    stage.classList.toggle('standing-layout', !!cfg.standingLayout);
    const bg = document.createElement('div'); bg.className='dir-bg'; stage.append(bg);
    const castLayer = document.createElement('div'); castLayer.className='dir-cast'; stage.append(castLayer);
    // foreground: the backdrop parts that should stand IN FRONT of characters (e.g. the counter),
    // so half-body drawings look like people standing behind it instead of being cut off
    const fg = document.createElement('div'); fg.className='dir-bg dir-fg'; stage.append(fg);
    const roomReady = Rig.fetchSvg(cfg.backdrop).then(t=>{
      const room = Rig.parse(t);
      bg.append(room);
      if(cfg.foreground){
        const front = Rig.parse(t);
        front.querySelectorAll('g[data-component-id]').forEach(g=>{ if(!cfg.foreground.test(g.dataset.label||'')) g.remove(); });
        fg.append(front);
        if(cfg.counter){
          Object.assign(fg.style,{inset:'auto',left:`${cfg.counter.x}%`,top:`${cfg.counter.y}%`,width:`${cfg.counter.w}%`,height:`${cfg.counter.h}%`});
          const bounds = front.getBBox();
          front.setAttribute('viewBox',`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`);
          front.setAttribute('preserveAspectRatio','none');
          room.querySelectorAll('g[data-component-id]').forEach(part=>{
            if(cfg.foreground.test(part.dataset.label || '')) part.remove();
          });
        }
      }
    });
    // the Stage Manager owns object placement, size and motion; the director tells it what and who
    const sm = StageManager.create(stage, {surfaces, zones:cfg.zones, faces:facesOnStage, objectScale:cfg.objectScale,
      requestSlot:cfg.requestSlot, unitsPerCm:cfg.standingLayout ? () => cfg.cast[anchor].slot.h / cfg.cast[anchor].heightCm * stage.clientHeight / stage.clientWidth : null});
    const you = document.createElement('div'); you.className='dir-you'; stage.append(you);

    const castReady = Object.entries(cfg.cast).map(async ([id,c])=>{
      const el = document.createElement('div'); el.className='dir-char'; el.dataset.id=id;
      el.dataset.side = c.slot.x >= 50 ? 'left' : 'right';   // speech bubble goes toward the middle of the stage
      position(el,c.slot);
      const tag = document.createElement('div'); tag.className='dir-name'; tag.textContent=c.name;
      const holder = document.createElement('div'); holder.className='dir-holder';
      el.append(holder, tag); castLayer.append(el);
      // Rive characters: drawn and animated only by Rive (js/rive.js), same interface as the rig
      if(window.RiveActors?.active && RiveActors.has(id)){
        const rig = RiveActors.mount(id, holder, {standing: c.slot.floor != null});
        state.cast[id] = {id, cfg:c, el, rig, neutral:null, on: !!c.onStage, expr:'neutral', back:null, fixed: !!c.fixed, wrongs:0};
        if(c.memory) el.classList.add('memory');
        if(!c.onStage) el.classList.add('off', c.slot.x < 50 ? 'from-left' : 'from-right');
        if(c.bossForm) RiveActors.preloadBoss();
        return;
      }
      // palette lock: every expression is recolored to match the neutral drawing (hair, skin, clothes)
      // and every face is scaled/shifted onto the neutral face, so swaps never jump
      const original = c.set+'neutral.svg';
      const neutral = c.standing ? await Rig.fetchSvg(c.standing).then(()=>c.standing,()=>original) : original;
      const transform = c.sprite ? null : await Rig.consistency(neutral,neutral!==original);
      const rig = await Rig.mount(holder, neutral, {transform,
        modularFace: !!c.standing && !c.sprite,     // pixel sprites swap whole; never composite faces
        standing: true,                              // crop to content, feet stay on the floor
        neutralFeatures:neutral!==original ? original : null});
      state.cast[id] = {id, cfg:c, el, rig, neutral, on: !!c.onStage, expr:'neutral', back:null, fixed: !!c.fixed};
      if(c.memory) el.classList.add('memory');
      if(!c.onStage) el.classList.add('off', c.slot.x < 50 ? 'from-left' : 'from-right');
      // preload the whole expression set so swaps are instant
      Object.keys(EXPRESSIONS).forEach(e=>Rig.fetchSvg(c.set+e+'.svg'));
      if(c.bossForm) Rig.fetchSvg(c.bossForm.svg).catch(()=>{});
    });
    const ready = Promise.all([roomReady, ...castReady]);
    Object.entries(cfg.props).forEach(([id,p])=>sm.preload(id,p));

    // live head rectangles (stage %) of everyone on stage: the Stage Manager never puts objects over these
    function facesOnStage(){
      const s = stage.getBoundingClientRect(); const out = [];
      Object.values(state.cast).forEach(ch=>{
        if(!ch.on) return;
        const svgs = ch.el.querySelectorAll('.rig-breathe > svg'); const svg = svgs[svgs.length-1]; if(!svg) return;
        const parts = [...svg.querySelectorAll('g[data-label]')].filter(g=>/\b(face|hair|headscarf|hat|hood|ears?)\b/i.test(g.dataset.label));
        let x1=1e9,y1=1e9,x2=-1e9,y2=-1e9;
        parts.forEach(g=>{ const r=g.getBoundingClientRect(); if(!r.width) return; x1=Math.min(x1,r.left); y1=Math.min(y1,r.top); x2=Math.max(x2,r.right); y2=Math.max(y2,r.bottom); });
        // the ruler for real-world sizes: ear-to-ear span (~15 cm on an adult), falling back to face width
        const span = re => { const gs=[...svg.querySelectorAll('g[data-label]')].filter(g=>re.test(g.dataset.label)); let a=1e9,b=-1e9; gs.forEach(g=>{const r=g.getBoundingClientRect(); if(r.width){a=Math.min(a,r.left); b=Math.max(b,r.right);}}); return b>a ? (b-a)/s.width*100 : 0; };
        const cmW = span(/\bears?\b/i) || span(/\bface\b/i);
        if(x2>x1) out.push({who:ch.id, x:(x1-s.left)/s.width*100, y:(y1-s.top)/s.height*100, w:(x2-x1)/s.width*100, h:(y2-y1)/s.height*100, cmW});
        else {
          // pixel sprites have no labeled parts: protect the upper third of the sprite as the head
          const r = ch.el.getBoundingClientRect();
          if(r.width) out.push({who:ch.id, x:(r.left-s.left)/s.width*100, y:(r.top-s.top)/s.height*100,
                                w:r.width/s.width*100, h:r.height/s.height*100*.35, cmW:0});
        }
      });
      return out;
    }
    // where objects rest: measured from the backdrop's own labeled part (e.g. "counter top"), so nothing floats
    let surfCache = null;
    function surfaces(){
      if(surfCache) return surfCache;
      const svg = bg.querySelector('svg');
      if(svg && cfg.surfaceLabel){
        const s = stage.getBoundingClientRect(); let x1=1e9,y1=1e9,x2=-1e9,y2=-1e9;
        [...svg.querySelectorAll('g[data-label]')].filter(g=>cfg.surfaceLabel.test(g.dataset.label)).forEach(g=>{
          const r=g.getBoundingClientRect(); if(!r.width) return; x1=Math.min(x1,r.left); y1=Math.min(y1,r.top); x2=Math.max(x2,r.right); y2=Math.max(y2,r.bottom); });
        if(x2>x1 && s.width){
          const top=(y1-s.top)/s.height*100, h=(y2-y1)/s.height*100;
          // the item's bottom rests on the top edge of the counter (a hair below it, so it doesn't look like it floats)
          return surfCache = [{id:'counter', y: top + Math.min(h*.35, 0.8), x1:(x1-s.left)/s.width*100+1.5, x2:(x2-s.left)/s.width*100-1.5, measured:true}];
        }
      }
      return cfg.surfaces;
    }
    window.addEventListener('resize', ()=>{ surfCache = null; });
    const handsOf = who => { const c = cfg.cast[who]?.slot; const surf = surfaces()[0]; return {x: c ? c.x : 50, y: surf.y-12}; };

    // speech bubbles: try both sides of the speaker's head and take the one that covers nobody's face
    function chooseBubbleSide(ch){
      const s = stage.getBoundingClientRect(), H = ch.el.querySelector('.dir-holder').getBoundingClientRect();
      const bw = H.width*.52, bh = Math.max(56, H.height*.22), top = H.top + H.height*.06;
      const faces = facesOnStage().filter(f=>f.who!==ch.id).map(f=>({l:s.left+f.x/100*s.width, t:s.top+f.y/100*s.height, r:s.left+(f.x+f.w)/100*s.width, b:s.top+(f.y+f.h)/100*s.height}));
      const score = l => { const r = {l, t:top, r:l+bw, b:top+bh}; let c = 0;
        faces.forEach(f=>{ c += Math.max(0,Math.min(r.r,f.r)-Math.max(r.l,f.l)) * Math.max(0,Math.min(r.b,f.b)-Math.max(r.t,f.t)); });
        c += Math.max(0, s.left-r.l)*bh*2 + Math.max(0, r.r-s.right)*bh*2;     // leaving the stage is bad too
        return c; };
      const left = score(H.left + H.width*.30 - bw), right = score(H.left + H.width*.70);
      const pref = ch.cfg.slot.x >= 50 ? 'left' : 'right';
      ch.el.dataset.side = Math.abs(left-right) < 1 ? pref : (left < right ? 'left' : 'right');
    }

    /* ---------- the decision engine ---------- */
    function infer(line){
      const d = {expr:[], enter:[], exit:[], offer:[], castEnter:[], castExit:[], notes:[]};
      const text = line.text || '';
      const speaker = line.speaker;
      const wrong = line.result === 'wrong';
      const speakerChar = state.cast[speaker];

      // characters entering / leaving
      if(speakerChar && !speakerChar.on) d.castEnter.push({who:speaker, why:'speaks, so must be on stage', src:'rule'});
      for(const s of sentences(text)){
        for(const [id,c] of Object.entries(cfg.cast)){
          const mentioned = (c.aliases||[c.name]).some(a=>new RegExp('\\b'+esc(a)+'\\b','i').test(s));
          if(!mentioned || id===speaker) continue;
          if(ENTER_VERBS.test(s) && !state.cast[id]?.on) d.castEnter.push({who:id, why:`"${s.match(ENTER_VERBS)[0]}"`, src:'rule'});
          if(EXIT_VERBS.test(s) && state.cast[id]?.on) d.castExit.push({who:id, why:`"${s.match(EXIT_VERBS)[0]}"`, src:'rule'});
        }
      }
      if(speakerChar && speaker!==anchor && BYE.test(text)) d.castExit.push({who:speaker, why:`says "${text.match(BYE)[0]}"`, src:'rule'});

      // props: per sentence, so "Brezeln sind aus. Aber Laugenstangen habe ich" splits correctly
      if(!wrong){
        for(const s of sentences(text)){
          const neg = s.match(NEG);
          const isOffer = /\?$/.test(s) && OFFER.test(s) && speaker!=='you';
          for(const [id,p] of Object.entries(cfg.props)){
            const re = new RegExp('(?:\\b(\\d+|'+Object.keys(NUM).join('|')+')\\s+(?:\\w+\\s+)?)?\\b('+p.words.map(esc).join('|')+')(n|en|e|s)?\\b','i');
            const m = s.match(re); if(!m) continue;
            const count = m[1] ? (NUM[m[1].toLowerCase()] || parseInt(m[1],10) || 1) : null;
            if(neg){
              const cur = sm.items[id];
              if(cur && cur.status!=='off') d.exit.push({id, why:`"${neg[0].trim()}"`, src:'rule', declined: cur.status==='offer'});
              else d.notes.push(`${p.label} stays off screen ("${neg[0].trim()}")`);
            }
            else if(isOffer) d.offer.push({id, why:'offered as a question', src:'rule'});
            else d.enter.push({id, count, why: speaker==='you' ? 'you asked for it' : 'mentioned', src:'rule'});
          }
        }
      } else d.notes.push('wrong answer: nothing changes on the counter');
      // The learner-request route passes a structured item. Never infer an
      // Espresso job from dialogue, NPC lines, or a graded answer.
      if(!wrong && speaker==='you' && line.userRequest){
        const r=line.userRequest, known=cfg.props[r.id];
        if(known) d.enter=d.enter.filter(p=>p.id!==r.id);
        d.enter.push({id:r.id,count:1,rejected:!known,why:'explicit learner request',src:'request',
          ...(known?{}:{def:liveDef(r.label)})});
      }

      // expressions
      const listener = state.cast[line.to] ? line.to : anchor;
      if(speaker==='you'){
        if(line.result==='correct') d.expr.push({who:listener, expr:'happy', why:'your answer was correct', src:'rule'});
        else if(wrong) d.expr.push({who:listener, expr:'confused', why:'your answer was wrong', src:'rule'});
        else d.expr.push({who:listener, expr:'neutral', why:'listening', src:'rule'});
      } else if(speakerChar){
        const hit = EXPR_RULES.find(([,re])=>re.test(text));
        d.expr.push(hit ? {who:speaker, expr:hit[0], why:`${hit[2]}: "${text.match(hit[1])[0].trim()}"`, src:'rule'}
                        : {who:speaker, expr:'neutral', why:'plain statement', src:'rule'});
      }
      return d;
    }

    function decide(line){
      const d = infer(line), c = line.cues || {};
      const authored = (arr, key) => (c[key]||[]).forEach(v=>{
        const id = typeof v==='string' ? v : v.id;
        ['enter','exit','offer'].forEach(k=>{ d[k] = d[k].filter(x=>x.id!==id); });
        arr.push(Object.assign({why:'authored cue', src:'cue'}, typeof v==='string' ? {id:v} : v));
      });
      authored(d.enter,'enter'); authored(d.exit,'exit'); authored(d.offer,'offer');
      (c.castEnter||[]).forEach(w=>{ d.castEnter = d.castEnter.filter(x=>x.who!==w); d.castEnter.push({who:w, why:'authored cue', src:'cue'}); });
      (c.castExit||[]).forEach(w=>{ d.castExit = d.castExit.filter(x=>x.who!==w); d.castExit.push({who:w, why:'authored cue', src:'cue'}); });
      Object.entries(c.expr||{}).forEach(([who,expr])=>{ d.expr = d.expr.filter(x=>x.who!==who); d.expr.push({who, expr, why:'authored cue', src:'cue'}); });
      if(line.noProps){ d.enter = []; d.exit = []; d.offer = []; }   // questions only talk about items
      if(state.arena){
        // 1-vs-1: the arena stays empty; nobody else comes on stage and no props appear
        d.enter = []; d.exit = []; d.offer = [];
        d.castEnter = d.castEnter.filter(x=>x.who==='krueger');
        d.castExit = [];
        d.notes.push('boss arena: props and other cast stay away');
      }
      return d;
    }

    /* ---------- performing ---------- */
    async function setExpr(who, expr){
      const ch = state.cast[who]; if(!ch || !ch.on) return;
      clearTimeout(ch.back);
      if(ch.rig.rive){
        if(ch.boss) return;
        // a plain "confused" reaction keeps the patience level reached by repeated mistakes
        if(expr==='confused' && ch.wrongs > 0) expr = PATIENCE[Math.min(ch.wrongs, PATIENCE.length) - 1];
        ch.rig.expr(expr); ch.expr = expr;
        const E = EXPRESSIONS[expr];
        if(E?.hold) ch.back = setTimeout(()=>{
          // after a reaction she settles back into her current mood (annoyed/grumpy after mistakes), not neutral
          state.queue = state.queue.then(()=>{ if(ch.expr===expr && !ch.boss){ const mood = ch.wrongs > 0 ? PATIENCE[Math.min(ch.wrongs, PATIENCE.length) - 1] : 'neutral'; ch.rig.expr(mood); ch.expr = mood; } }).catch(()=>{});
        }, E.hold);
        return;
      }
      if(ch.fixed){   // fault-proof mode: never swap art for this character, motion only
        const E = EXPRESSIONS[expr];
        if(E?.motion) ch.rig.react(E.motion);
        return;
      }
      if(ch.boss){   // the monster's own angry face stays; only the body motion plays
        const E = EXPRESSIONS[expr];
        if(E?.motion) ch.rig.react(E.motion);
        return;
      }
      const swapFade = ch.cfg.sprite ? 0 : true;   // pixel sprites pop instantly, like a sprite sheet
      if(ch.expr !== expr){ await ch.rig.swap(expr==='neutral' ? ch.neutral : ch.cfg.set+expr+'.svg', swapFade); ch.expr = expr; }
      const E = EXPRESSIONS[expr];
      if(E.motion) ch.rig.react(who==='jonas'&&expr==='happy' ? 'blink' : E.motion);
      if(E.hold) ch.back = setTimeout(()=>{
        state.queue = state.queue.then(async ()=>{
          if(ch.expr===expr && !ch.boss){ await ch.rig.swap(ch.neutral, swapFade); ch.expr='neutral'; }
        }).catch(()=>{});
      }, E.hold);
    }
    async function castMove(who, enter){
      const ch = state.cast[who]; if(!ch || ch.on===enter) return;
      ch.on = enter;
      ch.el.classList.toggle('off', !enter);
      if(enter && !ch.cfg.memory) ch.rig.react('wave');
      await wait(ch.cfg.memory ? 280 : 650);
    }
    function speakLine(line){
      const text = line.text;
      const ms = Math.max(1200, text.length*55);
      const ch = state.cast[line.speaker];
      let captioned = false;
      const caption = () => {
        if(captioned) return;
        captioned = true;
        logChat(line.speaker, line.hideText ? 'Listen to this line' : (line.caption || text), ch?.cfg.name, {
          hidden:!!line.hideText,
          feedback:line.feedback || (line.result==='correct' ? {type:'correct'} : undefined),
        });
      };
      Object.values(state.cast).forEach(c=>{ if(c!==ch) c.rig.hush(); });   // only the current speaker has a bubble
      if(dialogue){
        dialogue.querySelector('strong').textContent = ch?.cfg.name || 'You';
        dialogue.querySelector('span').textContent = line.hideText ? 'Listening exercise' : text;
      } else if(line.speaker==='you'){
        you.textContent = text; you.className = 'dir-you show ' + (line.result==='wrong'?'bad':line.result==='correct'?'good':'');
        setTimeout(()=>you.className='dir-you', ms+1800);
      } else if(ch){ chooseBubbleSide(ch); ch.rig.say(line.hideText ? '🔊 · · ·' : text, '', ms+1200); }
      // pluggable voice (e.g. Gradium TTS); falls back to the browser voice below.
      // In the boss arena Krüger speaks with the boss delivery.
      const mood = line.mood || (state.arena && line.speaker==='krueger' ? 'boss' : '');
      if(cfg.voice && ch && line.speaker!=='you' && cfg.voice.enabled(line.speaker)){
        window.Dialogue?.speaker(line.speaker);
        return cfg.voice.speak(text, line.speaker, {mood, onstart:()=>{ caption(); ch.rig.talk(0); }, onend:()=>ch.rig.stopTalk()})
          .then(()=>{ if(!captioned){ caption(); return wait(ms); } })
          .catch(()=>{ caption(); return wait(ms); });
      }
      if(state.useVoice && state.voice && line.speaker!=='you'){
        return new Promise(res=>{
          speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(text); u.voice = state.voice; u.lang = state.voice.lang;
          u.rate = mood==='boss' ? 1.04 : .95; u.pitch = mood==='boss' ? .8 : 1;
          u.onstart = ()=>{ caption(); ch?.rig.talk(0); }; u.onend = u.onerror = ()=>{ caption(); ch?.rig.stopTalk(); res(); };
          speechSynthesis.speak(u);
        });
      }
      caption();
      ch?.rig.talk(ms);
      return line.speaker==='you' ? Promise.resolve() : wait(ms);
    }

    // patience runs out: every mistake since the last boss makes her more annoyed → grumpy → angry (3rd = boss).
    // The game sets the level (setPatience = mistakes since the last boss); right answers make her smile but don't reset it.
    const PATIENCE = ['annoyed','grumpy','angry'];
    function escalate(line, d){
      // her own plain lines carry the mood she is in (annoyed → grumpy → angry), instead of snapping back to neutral
      if(line.speaker!=='you'){
        d.expr.forEach(e=>{ const ch = state.cast[e.who]; if(ch && e.src==='rule' && e.expr==='neutral' && ch.wrongs > 0) e.expr = PATIENCE[Math.min(ch.wrongs, PATIENCE.length) - 1]; });
        return;
      }
      if(!line.result) return;
      d.expr.forEach(e=>{
        const ch = state.cast[e.who]; if(!ch || e.src!=='rule') return;
        if(line.result==='wrong' && e.expr==='confused' && ch.wrongs > 0){
          e.expr = PATIENCE[Math.min(ch.wrongs, PATIENCE.length) - 1];
          e.why = `mistake #${ch.wrongs}: patience runs out`;
        }
      });
    }

    async function perform(line){
      await ready;
      const d = decide(line);
      escalate(line, d);
      cfg.onDecision?.(line, d);
      // 1. arrivals first, so whoever speaks is visible
      for(const c of d.castEnter) await castMove(c.who, true);
      // 2. speaker's own expression starts with the line
      const own = d.expr.filter(e=>e.who===line.speaker);
      for(const e of own) await setExpr(e.who,e.expr);
      // 3. the line itself (talking mouth + bubble / voice)
      const talking = speakLine(line);
      // 4. objects: the Stage Manager places/moves them while the line is spoken
      const giver = state.cast[line.speaker] ? line.speaker : (state.cast[line.to] ? line.to : anchor);
      const from = handsOf(giver);
      const layout = [];
      for(const p of d.exit) layout.push(await sm.remove(p.id, {to: p.declined ? from : null, why:p.why}));
      for(const p of d.offer) layout.push(await sm.place(p.id, cfg.props[p.id], {count:1, status:'offer', from}));
      for(const p of d.enter){
        const def = p.def || cfg.props[p.id];
        const count = p.count || sm.items[p.id]?.count || 1;
        layout.push(await sm.place(p.id, def, {count, status:p.rejected?'reject':'on', from}));
      }
      cfg.onLayout?.(line, layout.filter(Boolean));
      await talking;
      const speaker = state.cast[line.speaker];
      if(speaker?.cfg.memory && !speaker.heldOnStage) await castMove(line.speaker, false);
      // 5. listeners react after hearing the line
      for(const e of d.expr.filter(e=>e.who!==line.speaker)) await setExpr(e.who,e.expr);
      // 6. departures last
      for(const c of d.castExit) await castMove(c.who, false);
      return d;
    }

    function pickVoice(){ state.voice = (window.speechSynthesis?.getVoices()||[]).find(v=>/^de/i.test(v.lang)) || null; }
    if('speechSynthesis' in window){ pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

    const controller = {
      line(l){ const p = state.queue.then(()=>perform(l)); state.queue = p.catch(()=>{}); return p; },
      decide, ready, stageManager: sm,
      // direct controls for the game layer (queued, so they never cut into a running line)
      express(who, expr){ return state.queue = state.queue.then(()=>setExpr(who, expr)).catch(()=>{}); },
      enter(who){ return state.queue = state.queue.then(()=>{
        const ch = state.cast[who];
        if(ch?.cfg.memory) ch.heldOnStage = true;
        return castMove(who, true);
      }).catch(()=>{}); },
      leave(who){ return state.queue = state.queue.then(()=>{
        const ch = state.cast[who];
        if(ch?.cfg.memory) ch.heldOnStage = false;
        return castMove(who, false);
      }).catch(()=>{}); },
      removeItem(id){ return state.queue = state.queue.then(()=>sm.remove(id,{why:'request finished'})).catch(()=>{}); },
      // boss arena: everything on the counter slides away and other cast stay off stage
      arena(on){ return state.queue = state.queue.then(async ()=>{ if(state.arena===on) return; state.arena = on;
        if(on && sm.clear) await sm.clear();
        stage.classList.toggle('dir-arena',on);
      }).catch(()=>{}); },
      // slow transformation into the monster form (or back to the normal baker)
      morph(who, on){ return state.queue = state.queue.then(async ()=>{
        const ch = state.cast[who]; if(!ch || !ch.cfg.bossForm || ch.boss===on) return;
        clearTimeout(ch.back);
        ch.boss = on;
        if(ch.rig.rive){
          if(on){
            // she boils over (angry: flush, 💢, steam, shaking) … then the power-up flash covers the swap
            ch.rig.expr('angry'); ch.expr = 'angry';
            await wait(1100);
            // the boss form starts in exactly her pose and spot, so the swap is invisible; then she rises into the centre
            const powerUp = RiveActors.bossMorph(true);
            await wait(90);
            ch.el.classList.add('boss-hidden');
            await powerUp;
          } else {
            await RiveActors.bossMorph(false);
            ch.el.classList.remove('boss-hidden');
            ch.rig.expr('neutral'); ch.expr = 'neutral';
          }
          return ch;
        }
        const slot = on ? ch.cfg.bossForm.slot : ch.cfg.slot;
        if(on){
          ch.el.classList.add('boss-form');
          position(ch.el,slot);
          const boss = await Rig.fetchSvg(ch.cfg.bossForm.svg).then(()=>ch.cfg.bossForm.svg,()=>ch.cfg.bossForm.fallback || ch.neutral);
          await ch.rig.swap(boss, 950, true);
          ch.rig.fightIdle();
        } else {
          ch.rig.stopFightIdle();
          position(ch.el,slot);
          await ch.rig.swap(ch.neutral, 750);
          ch.expr = 'neutral';
          requestAnimationFrame(()=>ch.el.classList.remove('boss-form'));
        }
        return ch;
      }).catch(()=>{}); },
      idle(){ return state.queue; },
      resetPatience(){ Object.values(state.cast).forEach(ch=>{ ch.wrongs = 0; }); },
      setPatience(n){ Object.values(state.cast).forEach(ch=>{ ch.wrongs = n|0; }); },
      setVoice(on){ state.useVoice = on; return !!state.voice; },
      reset(){
        state.arena = false;
        stage.classList.remove('dir-arena');
        sm.reset();
        if(window.RiveActors?.active && Object.values(state.cast).some(ch=>ch.boss && ch.rig.rive)) RiveActors.bossMorph(false);
        Object.values(state.cast).forEach(ch=>{ clearTimeout(ch.back); ch.boss=false; ch.el.classList.remove('boss-form','boss-hidden'); ch.wrongs = 0; ch.rig.expr?.('neutral');
          position(ch.el,ch.cfg.slot);
          ch.rig.stopFightIdle(); ch.on = !!ch.cfg.onStage; ch.el.classList.toggle('off', !ch.on); ch.rig.swap(ch.neutral); ch.expr='neutral'; });
        you.className='dir-you';
      },
      state,
    };
    stage.sprachweltController = controller;
    return controller;
  }

  window.Director = { create, EXPRESSIONS };
})();
