/* Voice: characters speak, the learner can answer out loud.
   Priority: Gradium (server holds the key) → the browser's own German voice / speech recognition → text only.
   The game's authored answer rules grade what was said; a transcript is never treated as a pronunciation score. */
(function(){
  const state = { gradium:false, muted:false, browserVoices:[], audio:null, bossVoice:false, bossAnger:null };

  async function init(){
    try { const st = await fetch('/api/voice/status').then(r=>r.json()); state.gradium = !!st.gradium; state.bossVoice = !!st.bossVoice; state.bossProvider = st.bossProvider || 'gemini'; } catch(e){ state.gradium = false; }
    const load = ()=>{ state.browserVoices = (window.speechSynthesis?.getVoices()||[]).filter(v=>/^de/i.test(v.lang)); };
    if('speechSynthesis' in window){
      load(); speechSynthesis.onvoiceschanged = load;
      // browsers load their voice list a moment after the page; wait up to 1.5 s for it
      for(let i=0; i<15 && !speechSynthesis.getVoices().length; i++) await new Promise(r=>setTimeout(r,100));
      load();
    }
    return api.mode();
  }
  function browserVoiceFor(who){
    const vs = state.browserVoices; if(!vs.length) return null;
    const male = /(male|mann|stefan|markus|conrad|hans|florian|killian|jonas)/i, female = /(female|frau|anna|katja|hedda|petra|marlene|vicki|amala|christina|svenja|ronja|mila)/i;
    // prefer the most human-sounding German voice the browser has (Google/Online/Natural),
    // then an exact de-DE match, then a gender match; legacy SAPI voices go last
    const score = v => {
      let s = 0; const n = v.name || '', lang = (v.lang||'').toLowerCase();
      if(/google|natural|online|neural|enhanced|premium|studio/i.test(n)) s += 6;
      if(lang === 'de-de') s += 4; else if(/^de\b/.test(lang)) s += 3;
      if((who==='jonas' ? male : female).test(n)) s += 3;
      if(/sapi|hedda|steffi/i.test(n)) s -= 4;
      return s;
    };
    return [...vs].sort((a,b)=>score(b)-score(a))[0];
  }

  /* ---------- boss voice (ElevenLabs): Frau Krüger's anger level 0–4 rises with every mistake in the fight ---------- */
  const bossAudio = new Map();   // "anger|text" → Promise<blob URL>, so prefetched lines play instantly
  function bossClip(text, anger){
    const key = anger + '|' + text;
    if(!bossAudio.has(key)){
      bossAudio.set(key, fetch('/api/boss-tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text, anger})})
        .then(r=>{ if(!r.ok) throw new Error('boss tts '+r.status); return r.blob(); }).then(b=>URL.createObjectURL(b))
        .catch(e=>{ bossAudio.delete(key); throw e; }));
    }
    return bossAudio.get(key);
  }
  function speakBoss(text, anger, onstart, onend){
    return bossClip(text, anger).then(url=>new Promise((res, rej)=>{
      const a = state.audio = new Audio(url); a.volume = 1;
      // escalation: faster + higher (pitch not preserved) and louder with every anger level
      a.preservesPitch = false; a.mozPreservesPitch = false; a.webkitPreservesPitch = false;
      a.playbackRate = state.bossProvider === 'gradium' ? 1 + 0.04 * anger : 1;   // Gemini/ElevenLabs act the anger themselves
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        state.bossCtx = state.bossCtx || new AC();
        const src = state.bossCtx.createMediaElementSource(a), gain = state.bossCtx.createGain();
        gain.gain.value = 1 + (state.bossProvider === 'gradium' ? 0.15 : 0.08) * anger; src.connect(gain); gain.connect(state.bossCtx.destination);
        if(state.bossCtx.state === 'suspended') state.bossCtx.resume();
      } catch(e){}
      let done = false; const end = ok=>{ if(done) return; done = true; clearTimeout(guard); onend?.(); ok ? res() : rej(new Error('audio')); };
      const guard = setTimeout(()=>{ try{ a.pause(); }catch(e){} end(true); }, 4000 + text.length*150);
      a.onplay = ()=>onstart?.(); a.onended = ()=>end(true); a.onerror = ()=>end(false);
      a.play().catch(()=>end(false));
    }));
  }

  function speak(text, who, opts={}){
    // announce speech so background music can step aside for every line
    const tell = on => window.dispatchEvent(new CustomEvent('sprachwelt-speaking', {detail:on}));
    const onstart = ()=>{ tell(true); opts.onstart?.(); }, onend = ()=>{ tell(false); opts.onend?.(); };
    stop();
    if(state.bossVoice && state.bossAnger !== null && who === 'krueger' && !state.muted){
      return speakBoss(text, state.bossAnger, onstart, onend)
        .catch(e=>{ console.warn('[voice] boss voice failed, using normal voice', e); return speakNormal(); });
    }
    return speakNormal();
    function speakNormal(){
    if(state.gradium){
      return fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text, who, mood: opts.mood||''})})
        .then(r=>{ if(!r.ok) throw new Error('tts '+r.status); return r.blob(); })
        .then(b=>new Promise((res, rej)=>{
          const a = state.audio = new Audio(URL.createObjectURL(b));
          let done = false; const end = ok=>{ if(done) return; done = true; clearTimeout(guard); onend?.(); ok ? res() : rej(new Error('audio')); };
          const guard = setTimeout(()=>{ try{ a.pause(); }catch(e){} end(true); }, 4000 + text.length*120);   // never hang on a stalled clip
          a.onplay = ()=>onstart?.(); a.onended = ()=>end(true); a.onerror = ()=>end(false);
          a.play().catch(()=>end(false));
        }))
        .catch(e=>{ state.gradium = false; console.warn('[voice] Gradium failed, using browser voice', e); return speakBrowser(text, who, {onstart, onend, mood: opts.mood}); });
    }
    return speakBrowser(text, who, {onstart, onend, mood: opts.mood});
    }
  }
  function speakBrowser(text, who, {onstart, onend, mood}){
    const v = browserVoiceFor(who);
    if(!v) return Promise.reject(new Error('no voice'));
    return new Promise(res=>{
      const u = new SpeechSynthesisUtterance(text); u.voice = v; u.lang = v.lang;
      // moods shift pitch/pace so the fallback voice still sounds angrier/happier/sadder
      u.rate = mood==='boss' ? 1.04 : mood==='sad' ? .85 : .92;
      u.pitch = mood==='boss' ? (who==='jonas' ? .72 : .8) : mood==='happy' ? 1.12 : mood==='sad' ? .92 : (who==='jonas' ? .9 : 1.05);
      // Chrome sometimes drops an utterance silently (no start, no end, nothing queued) — especially right after
      // cancel(). Never let the game wait on it forever: give up if it hasn't started in 1.5 s, or runs far past its length.
      let done = false, started = false;
      const finish = ()=>{ if(done) return; done = true; clearTimeout(noStart); clearTimeout(tooLong); onend?.(); res(); };
      const noStart = setTimeout(()=>{ if(!started){ try{ speechSynthesis.cancel(); }catch(e){} finish(); } }, 1500);
      const tooLong = setTimeout(finish, 2500 + text.length*110);
      u.onstart = ()=>{ started = true; onstart?.(); };
      u.onend = u.onerror = finish;
      // a short gap after cancel() avoids the dropped-utterance bug in the first place
      setTimeout(()=>speechSynthesis.speak(u), 60);
    });
  }
  function stop(){ try{ state.audio?.pause(); }catch(e){} try{ speechSynthesis.cancel(); }catch(e){} }

  /* ---------- listening to the learner ---------- */
  function canListen(){ return !!(navigator.mediaDevices?.getUserMedia && state.gradium) || !!(window.SpeechRecognition || window.webkitSpeechRecognition); }

  // returns {stop(): Promise<string>, cancel()}
  // onActivity fires while the learner is actually making sound (used to tell "talking" from "stuck")
  async function listen(onActivity){
    if(state.gradium && navigator.mediaDevices?.getUserMedia) return recordForGradium(onActivity);
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if(!SR) throw new Error('Speech input is not available in this browser. Type your answer instead.');
    const rec = new SR(); rec.lang = 'de-DE'; rec.interimResults = true; rec.continuous = true;
    let text = '', done, failed;
    const finished = new Promise((res, rej)=>{ done = res; failed = rej; });
    rec.onresult = e=>{ text = [...e.results].map(r=>r[0].transcript).join(' '); onActivity?.(); };
    rec.onsoundstart = rec.onspeechstart = ()=>onActivity?.();
    rec.onerror = e=>failed(new Error(e.error==='not-allowed' ? 'Microphone access was denied. Type your answer instead.' : 'Speech input failed ('+e.error+'). Type your answer instead.'));
    rec.onend = ()=>done(text);
    rec.start();
    return { stop(){ rec.stop(); return finished; }, cancel(){ rec.abort(); } };
  }

  async function recordForGradium(onActivity){
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1, echoCancellation:true, noiseSuppression:true}}); }
    catch(e){ throw new Error('Microphone access was denied. Type your answer instead.'); }
    const ctx = new (window.AudioContext||window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    let lastAct = 0;
    proc.onaudioprocess = e=>{
      const d = new Float32Array(e.inputBuffer.getChannelData(0)); chunks.push(d);
      let sum = 0; for(let i=0;i<d.length;i+=4) sum += d[i]*d[i];
      if(Math.sqrt(sum/(d.length/4)) > .02 && performance.now()-lastAct > 300){ lastAct = performance.now(); onActivity?.(); }
    };
    src.connect(proc); proc.connect(ctx.destination);
    const end = ()=>{ proc.disconnect(); src.disconnect(); stream.getTracks().forEach(t=>t.stop()); ctx.close(); };
    return {
      async stop(){
        end();
        const wav = encodeWav(chunks, ctx.sampleRate);
        const r = await fetch('/api/stt',{method:'POST',headers:{'Content-Type':'audio/wav'},body:wav});
        const d = await r.json(); if(d.error) throw new Error('Transcription failed. Type your answer instead.');
        return d.text || '';
      },
      cancel: end,
    };
  }
  function encodeWav(chunks, rate){
    const len = chunks.reduce((a,c)=>a+c.length,0);
    const buf = new ArrayBuffer(44 + len*2), v = new DataView(buf);
    const w = (o,s)=>{ for(let i=0;i<s.length;i++) v.setUint8(o+i, s.charCodeAt(i)); };
    w(0,'RIFF'); v.setUint32(4, 36+len*2, true); w(8,'WAVE'); w(12,'fmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
    v.setUint32(24, rate, true); v.setUint32(28, rate*2, true); v.setUint16(32,2,true); v.setUint16(34,16,true); w(36,'data'); v.setUint32(40, len*2, true);
    let o = 44; chunks.forEach(c=>{ for(let i=0;i<c.length;i++){ const s=Math.max(-1,Math.min(1,c[i])); v.setInt16(o, s<0?s*0x8000:s*0x7fff, true); o+=2; } });
    return new Blob([buf], {type:'audio/wav'});
  }

  const api = {
    init, speak, stop, listen, canListen,
    enabled(){ return !state.muted && (state.gradium || state.browserVoices.length>0); },
    setMuted(m){ state.muted = m; if(m) stop(); window.dispatchEvent(new CustomEvent('sprachwelt-mute', {detail:m})); },
    isMuted(){ return state.muted; },
    // boss fight: null = normal voice; 0–4 = ElevenLabs anger level
    setBossAnger(level){ state.bossAnger = level === null ? null : Math.max(0, Math.min(4, level|0)); },
    bossAnger(){ return state.bossAnger; },
    hasBossVoice(){ return state.bossVoice; },
    // warm up the boss lines at the levels they can be spoken at, a few at a time (keeps the fight real-time)
    prefetchBoss(lines, levels=[0,1,2,3,4]){
      if(!state.bossVoice) return;
      const jobs = []; lines.forEach(t=>levels.forEach(l=>jobs.push([t,l])));
      let i = 0; const next = ()=>{ if(i >= jobs.length) return; const [t,l] = jobs[i++]; bossClip(t,l).catch(()=>{}).finally(next); };
      for(let k=0;k<3;k++) next();
    },
    mode(){ return state.gradium ? 'gradium' : state.browserVoices.length ? 'browser' : 'text'; },
  };
  window.Voice = api;
})();
