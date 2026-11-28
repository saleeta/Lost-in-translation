/* Scene Director: owns everything on screen.
   For every spoken line it decides (1) which characters are on or off stage, (2) which props appear,
   leave, or are only offered, and (3) which of the 6 fixed expressions each character shows.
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
  const ORDER = /\b(hätte gern|hätten gern|möchte|nehme|nehmen|brauche|kaufe|hier (ist|sind)|bitte schön)\b/i;
  const NOUN = /\b(ein|eine|einen|zwei|drei|vier|fünf|sechs|\d+)\s+(?:(?:Stück|Kilo|Gramm|Paar|Packung)\s+)?(?:[a-zäöüß]+\s+)?([A-ZÄÖÜ][a-zäöüß]{2,})/g;
  const STOP = new Set(['euro','cent','moment','tag','morgen','abend','woche','jahr','mal','minute','stunde','frage','problem','idee']);
  const DYN_CM = {kaffee:10,tee:10,wasser:25,flasche:25,apfel:8,'äpfel':8,banane:18,milch:20,saft:20,blume:30,blumen:30,buch:22,zeitung:30,
                  croissant:14,torte:25,muffin:8,keks:6,kekse:6,sandwich:15,brot:25,ei:6,eier:6,tasse:9,becher:10,kerze:15};

  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const sentences = t => t.split(/(?<=[.!?])\s+/).map(s=>s.trim()).filter(Boolean);
  const wait = ms => new Promise(r=>setTimeout(r, ms));

  function create(stage, cfg){
    const state = { cast:{}, queue:Promise.resolve(), voice:null, useVoice:false };
    const anchor = Object.keys(cfg.cast).find(k=>cfg.cast[k].anchor) || Object.keys(cfg.cast)[0];

    /* ---------- build stage ---------- */
    stage.classList.add('dir-stage');
    const bg = document.createElement('div'); bg.className='dir-bg'; stage.append(bg);
    const castLayer = document.createElement('div'); castLayer.className='dir-cast'; stage.append(castLayer);
    // foreground: the backdrop parts that should stand IN FRONT of characters (e.g. the counter),
    // so half-body drawings look like people standing behind it instead of being cut off
    const fg = document.createElement('div'); fg.className='dir-bg dir-fg'; stage.append(fg);
    Rig.fetchSvg(cfg.backdrop).then(t=>{
      bg.append(Rig.parse(t));
      if(cfg.foreground){
        const front = Rig.parse(t);
        front.querySelectorAll('g[data-component-id]').forEach(g=>{ if(!cfg.foreground.test(g.dataset.label||'')) g.remove(); });
        fg.append(front);
      }
    });
    // the Stage Manager owns object placement, size and motion; the director tells it what and who
    const sm = StageManager.create(stage, {surfaces:surfaces, zones:cfg.zones, faces:facesOnStage, objectScale:cfg.objectScale});
    const you = document.createElement('div'); you.className='dir-you'; stage.append(you);

    const ready = Promise.all(Object.entries(cfg.cast).map(async ([id,c])=>{
      const el = document.createElement('div'); el.className='dir-char'; el.dataset.id=id;
      el.dataset.side = c.slot.x >= 50 ? 'left' : 'right';   // speech bubble goes toward the middle of the stage
      Object.assign(el.style,{left:c.slot.x+'%', top:c.slot.y+'%', width:c.slot.w+'%'});
      const tag = document.createElement('div'); tag.className='dir-name'; tag.textContent=c.name;
      const holder = document.createElement('div'); holder.className='dir-holder';
      el.append(holder, tag); castLayer.append(el);
      // palette lock: every expression is recolored to match the neutral drawing (hair, skin, clothes)
      // and every face is scaled/shifted onto the neutral face, so swaps never jump
      const transform = await Rig.consistency(c.set+'neutral.svg');
      const rig = await Rig.mount(holder, c.set+'neutral.svg', {transform});
      state.cast[id] = {id, cfg:c, el, rig, on: !!c.onStage, expr:'neutral', back:null};
      if(!c.onStage) el.classList.add('off', c.slot.x < 50 ? 'from-left' : 'from-right');
      // preload the whole expression set so swaps are instant
      Object.keys(EXPRESSIONS).forEach(e=>Rig.fetchSvg(c.set+e+'.svg'));
    }));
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
          return surfCache = [{id:'counter', y: top + Math.min(h*.45, 2.5), x1:(x1-s.left)/s.width*100+2, x2:(x2-s.left)/s.width*100-2, measured:true}];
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
          // brand-new objects: a counted/article noun in an ordering or handing-over sentence, not in the catalog
          if(!neg && ORDER.test(s)){
            for(const m of s.matchAll(NOUN)){
              const noun = m[2]; const low = noun.toLowerCase();
              if(STOP.has(low) || Object.values(cfg.props).some(p=>p.words.some(w=>low.startsWith(w)))) continue;
              const count = NUM[m[1].toLowerCase()] || parseInt(m[1],10) || 1;
              const cm = DYN_CM[low] || DYN_CM[low.replace(/(n|en|e|s)$/,'')] || 18;
              d.enter.push({id:'dyn-'+low, count, why:'new object: drawn live by espresso', src:'rule',
                def:{label:noun, cm, prompt:`a single ${noun} (German word), one object only, flat vector illustration`}});
            }
          }
        }
      } else d.notes.push('wrong answer: nothing changes on the counter');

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
      return d;
    }

    /* ---------- performing ---------- */
    async function setExpr(who, expr){
      const ch = state.cast[who]; if(!ch || !ch.on) return;
      clearTimeout(ch.back);
      if(ch.expr !== expr){ await ch.rig.swap(ch.cfg.set+expr+'.svg'); ch.expr = expr; }
      const E = EXPRESSIONS[expr];
      if(E.motion) ch.rig.react(E.motion);
      if(E.hold) ch.back = setTimeout(()=>{ if(ch.expr===expr){ ch.rig.swap(ch.cfg.set+'neutral.svg'); ch.expr='neutral'; } }, E.hold);
    }
    async function castMove(who, enter){
      const ch = state.cast[who]; if(!ch || ch.on===enter) return;
      ch.on = enter;
      ch.el.classList.toggle('off', !enter);
      if(enter) ch.rig.react('wave');
      await wait(650);
    }
    function speakLine(line){
      const text = line.text;
      const ms = Math.max(1200, text.length*55);
      const ch = state.cast[line.speaker];
      Object.values(state.cast).forEach(c=>{ if(c!==ch) c.rig.hush(); });   // only the current speaker has a bubble
      if(line.speaker==='you'){
        you.textContent = text; you.className = 'dir-you show ' + (line.result==='wrong'?'bad':line.result==='correct'?'good':'');
        setTimeout(()=>you.className='dir-you', ms+1800);
      } else if(ch){ chooseBubbleSide(ch); ch.rig.say(line.hideText ? '🔊 · · ·' : text, '', ms+1200); }
      // pluggable voice (e.g. Gradium TTS); falls back to the browser voice below
      if(cfg.voice && ch && line.speaker!=='you' && cfg.voice.enabled()){
        return cfg.voice.speak(text, line.speaker, {onstart:()=>ch.rig.talk(0), onend:()=>ch.rig.stopTalk()})
          .catch(()=>{ ch.rig.talk(ms); return wait(ms); });
      }
      if(state.useVoice && state.voice && line.speaker!=='you'){
        return new Promise(res=>{
          speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(text); u.voice = state.voice; u.lang = state.voice.lang; u.rate=.95;
          u.onstart = ()=>ch?.rig.talk(0); u.onend = u.onerror = ()=>{ ch?.rig.stopTalk(); res(); };
          speechSynthesis.speak(u);
        });
      }
      ch?.rig.talk(ms);
      return wait(line.speaker==='you' ? 900 : ms);
    }

    async function perform(line){
      await ready;
      const d = decide(line);
      cfg.onDecision?.(line, d);
      // 1. arrivals first, so whoever speaks is visible
      for(const c of d.castEnter) await castMove(c.who, true);
      // 2. speaker's own expression starts with the line
      const own = d.expr.filter(e=>e.who===line.speaker);
      own.forEach(e=>setExpr(e.who, e.expr));
      // 3. the line itself (talking mouth + bubble / voice)
      const talking = speakLine(line);
      // 4. objects: the Stage Manager places/moves them while the line is spoken
      await wait(450);
      const giver = state.cast[line.speaker] ? line.speaker : (state.cast[line.to] ? line.to : anchor);
      const from = handsOf(giver);
      const layout = [];
      for(const p of d.exit) layout.push(await sm.remove(p.id, {to: p.declined ? from : null, why:p.why}));
      for(const p of d.offer) layout.push(await sm.place(p.id, cfg.props[p.id], {count:1, status:'offer', from}));
      for(const p of d.enter){
        const def = p.def || cfg.props[p.id];
        const count = p.count || sm.items[p.id]?.count || 1;
        layout.push(await sm.place(p.id, def, {count, status:'on', from}));
        await wait(140);
      }
      cfg.onLayout?.(line, layout.filter(Boolean));
      await talking;
      // 5. listeners react after hearing the line
      d.expr.filter(e=>e.who!==line.speaker).forEach(e=>setExpr(e.who, e.expr));
      // 6. departures last
      for(const c of d.castExit){ await wait(700); await castMove(c.who, false); }
      await wait(400);
      return d;
    }

    function pickVoice(){ state.voice = (window.speechSynthesis?.getVoices()||[]).find(v=>/^de/i.test(v.lang)) || null; }
    if('speechSynthesis' in window){ pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

    return {
      line(l){ const p = state.queue.then(()=>perform(l)); state.queue = p.catch(()=>{}); return p; },
      decide, ready, stageManager: sm,
      // direct controls for the game layer (queued, so they never cut into a running line)
      express(who, expr){ return state.queue = state.queue.then(()=>setExpr(who, expr)).catch(()=>{}); },
      enter(who){ return state.queue = state.queue.then(()=>castMove(who, true)).catch(()=>{}); },
      leave(who){ return state.queue = state.queue.then(()=>castMove(who, false)).catch(()=>{}); },
      idle(){ return state.queue; },
      setVoice(on){ state.useVoice = on; return !!state.voice; },
      reset(){
        sm.reset();
        Object.values(state.cast).forEach(ch=>{ clearTimeout(ch.back); ch.on = !!ch.cfg.onStage; ch.el.classList.toggle('off', !ch.on); ch.rig.swap(ch.cfg.set+'neutral.svg'); ch.expr='neutral'; });
        you.className='dir-you';
      },
      state,
    };
  }

  window.Director = { create, EXPRESSIONS };
})();
