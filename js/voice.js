/* Voice: characters speak, the learner can answer out loud.
   Priority: Gradium (server holds the key) → the browser's own German voice / speech recognition → text only.
   The game's authored answer rules grade what was said; a transcript is never treated as a pronunciation score. */
(function(){
  const state = { gradium:false, muted:false, browserVoices:[], bossVoice:false, bossAnger:null, annoy:0 };

  async function init(){
    try { const st = await fetch('/api/voice/status').then(r=>r.json()); state.gradium = !!st.gradium; state.bossVoice = !!st.bossVoice; } catch(e){ state.gradium = false; }
    const load = ()=>{ state.browserVoices = (window.speechSynthesis?.getVoices()||[]).filter(v=>/^de/i.test(v.lang)); };
    if('speechSynthesis' in window){
      load(); speechSynthesis.onvoiceschanged = load;
      // browsers load their voice list a moment after the page; wait up to 1.5 s for it
      for(let i=0; i<15 && !speechSynthesis.getVoices().length; i++) await new Promise(r=>setTimeout(r,100));
      load();
    }
    return api.mode();
  }
  function browserVoiceFor(who, boss){
    const vs = state.browserVoices; if(!vs.length) return null;
    const male = /(male|mann|stefan|markus|conrad|hans|florian|killian|jonas)/i, female = /(female|frau|anna|katja|hedda|petra|marlene|vicki|amala|christina|svenja|ronja|mila)/i;
    // prefer the most human-sounding German voice the browser has (Google/Online/Natural),
    // then an exact de-DE match, then a gender match; legacy SAPI voices go last
    const score = v => {
      let s = 0; const n = v.name || '', lang = (v.lang||'').toLowerCase();
      if(/google|natural|online|neural|enhanced|premium|studio/i.test(n)) s += 6;
      if(lang === 'de-de') s += 4; else if(/^de\b/.test(lang)) s += 3;
      if((who==='jonas' ? male : female).test(n)) s += 3;
      if(boss && female.test(n)) s += 8;
      if(/sapi|hedda|steffi/i.test(n)) s -= 4;
      return s;
    };
    return [...vs].sort((a,b)=>score(b)-score(a))[0];
  }

  /* ---------- boss voice: keep a slow synthesis request off the fight's critical path ---------- */
  const BOSS_CLIP_WAIT_MS = 750;
  const bossAssets = new Map();
  const bossAudio = new Map();   // "anger|text" → Promise<blob URL>, so prefetched lines play instantly
  async function loadBossClip(text, anger, asset){
    if(asset){
      const local = await fetch(asset).catch(()=>null);
      if(local?.ok && local.headers.get('Content-Type')?.startsWith('audio/')){
        return {url:URL.createObjectURL(await local.blob()), provider:'recording'};
      }
    }
    if(!state.bossVoice) throw new Error('No boss voice provider');
    const response = await fetch('/api/boss-tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text, anger})});
    if(!response.ok) throw new Error('boss tts '+response.status);
    return {url:URL.createObjectURL(await response.blob()), provider:response.headers.get('X-Boss-Voice')};
  }
  function bossClip(text, anger){
    const key = anger + '|' + text;
    if(!bossAudio.has(key)){
      bossAudio.set(key, loadBossClip(text, anger, bossAssets.get(key))
        .catch(e=>{ bossAudio.delete(key); throw e; }));
    }
    return bossAudio.get(key);
  }
  async function speakBoss(text, anger, onstart, onend){
    const controller = state.bossPlayback = new AbortController();
    const signal = controller.signal;
    let deadline, wake;
    const wait = new Promise(resolve=>{
      wake = ()=>resolve(null);
      deadline = setTimeout(wake, BOSS_CLIP_WAIT_MS);
      signal.addEventListener('abort', wake, {once:true});
    });
    try {
      const clip = await Promise.race([bossClip(text, anger).catch(()=>null), wait]);
      if(signal.aborted) return;
      const rate = clip?.provider === 'gradium' ? 1.02 + 0.02 * anger : 1;
      if(clip && await playClip(clip.url, rate, text, signal, onstart, onend)) return;
      if(!signal.aborted) await speakBrowser(text, 'krueger', {onstart, onend, mood:'boss', anger, signal});
    } finally {
      clearTimeout(deadline);
      signal.removeEventListener('abort', wake);
      if(state.bossPlayback === controller) state.bossPlayback = null;
    }
  }
  function playClip(url, rate, text, signal, onstart, onend, startupMs=450){
    return new Promise(resolve=>{
      const audio = new Audio(url);
      audio.playbackRate = rate;
      let started = false, done = false;
      const finish = ok=>{
        if(done) return;
        done = true;
        clearTimeout(startup); clearTimeout(guard);
        signal.removeEventListener('abort', cancel);
        audio.onplaying = audio.onended = audio.onerror = null;
        audio.pause();
        if(started) onend();
        resolve(ok);
      };
      const cancel = ()=>finish(true);
      const startup = setTimeout(()=>finish(false), startupMs);
      const guard = setTimeout(()=>finish(started), 2500 + text.length*125);
      signal.addEventListener('abort', cancel, {once:true});
      audio.onplaying = ()=>{
        if(started) return;
        started = true;
        clearTimeout(startup);
        onstart();
      };
      audio.onended = ()=>finish(true); audio.onerror = ()=>finish(started);
      audio.play().catch(()=>finish(started));
    });
  }

  async function speak(text, who, opts={}){
    // announce speech so background music can step aside for every line
    const tell = on => window.dispatchEvent(new CustomEvent('sprachwelt-speaking', {detail:on}));
    const onstart = ()=>{ tell(true); opts.onstart?.(); }, onend = ()=>{ tell(false); opts.onend?.(); };
    stop();
    if(state.muted) return Promise.resolve();
    if(state.bossAnger !== null && who === 'krueger') return speakBoss(text, state.bossAnger, onstart, onend);
    const controller = state.normalPlayback = new AbortController();
    const {signal} = controller;
    try {
      if(state.gradium){
        let url;
        try {
          const r = await fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},signal,
            body:JSON.stringify({text, who, mood:opts.mood||'', ...(who==='krueger' ? {annoy:state.annoy} : {})})});
          if(!r.ok) throw new Error('tts '+r.status);
          url = URL.createObjectURL(await r.blob());
          if(signal.aborted || await playClip(url, 1, text, signal, onstart, onend, 1200)) return;
        } catch(e) {
          if(signal.aborted) return;
          state.gradium = false;
          console.warn('[voice] Gradium failed, using browser voice', e);
        } finally {
          if(url) URL.revokeObjectURL(url);
        }
      }
      if(!signal.aborted) await speakBrowser(text, who, {onstart, onend, signal,
        mood:opts.mood || (who==='krueger' && state.annoy ? 'annoyed' : ''), anger:state.annoy});
    } finally {
      if(state.normalPlayback===controller) state.normalPlayback = null;
    }
  }
  function speakBrowser(text, who, {onstart, onend, mood, anger=0, signal}){
    const v = browserVoiceFor(who, mood==='boss' && who==='krueger');
    if(!v) return Promise.reject(new Error('no voice'));
    return new Promise(res=>{
      const u = new SpeechSynthesisUtterance(text); u.voice = v; u.lang = v.lang;
      // moods shift pitch/pace so the fallback voice still sounds angrier/happier/sadder
      u.rate = mood==='boss' ? 1 + .035*anger : mood==='annoyed' ? .95 + .05*anger : mood==='sad' ? .85 : .92;
      u.pitch = mood==='boss' ? .96 + .06*anger : mood==='annoyed' ? 1 - .03*anger : mood==='happy' ? 1.12 : mood==='sad' ? .92 : (who==='jonas' ? .9 : 1.05);
      // Chrome sometimes drops an utterance silently (no start, no end, nothing queued) — especially right after
      // cancel(). Never let the game wait on it forever: give up if it hasn't started in 1.5 s, or runs far past its length.
      let done = false, started = false;
      const finish = ()=>{
        if(done) return;
        done = true;
        clearTimeout(noStart); clearTimeout(tooLong); clearTimeout(start);
        signal?.removeEventListener('abort', finish);
        if(started) onend?.();
        res();
      };
      const noStart = setTimeout(()=>{ if(!started){ try{ speechSynthesis.cancel(); }catch(e){} finish(); } }, 1500);
      const tooLong = setTimeout(finish, 2500 + text.length*110);
      u.onstart = ()=>{ if(!done){ started = true; onstart?.(); } };
      u.onend = u.onerror = finish;
      // a short gap after cancel() avoids the dropped-utterance bug in the first place
      const start = setTimeout(()=>speechSynthesis.speak(u), 60);
      signal?.addEventListener('abort', finish, {once:true});
    });
  }
  function stop(){ state.bossPlayback?.abort(); state.normalPlayback?.abort(); try{ speechSynthesis.cancel(); }catch(e){} }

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
    enabled(who){ return !state.muted && (state.gradium || state.browserVoices.length>0 ||
      (who==='krueger' && state.bossAnger !== null && (state.bossVoice || bossAssets.size>0))); },
    setMuted(m){ state.muted = m; if(m) stop(); window.dispatchEvent(new CustomEvent('sprachwelt-mute', {detail:m})); },
    isMuted(){ return state.muted; },
    // boss fight: null = normal voice; 0–4 = performance intensity
    setBossAnger(level){ state.bossAnger = level === null ? null : Math.max(0, Math.min(4, level|0)); },
    bossAnger(){ return state.bossAnger; },
    // lesson: Frau Krüger's annoyance = mistakes since the last boss (0–3); the server prompts her delivery with it
    setAnnoyance(level){ state.annoy = Math.max(0, Math.min(3, level|0)); },
    annoyance(){ return state.annoy; },
    prefetchBoss(clips){
      for(const [text, anger, asset] of clips){
        if(!asset) continue;
        bossAssets.set(anger + '|' + text, asset);
        void bossClip(text, anger).catch(()=>{});
      }
      if(!state.bossVoice || state.muted) return;
      const jobs = clips.filter(([, , asset])=>!asset)[Symbol.iterator]();
      const warm = async ()=>{ for(const [text, anger] of jobs) await bossClip(text, anger).catch(()=>{}); };
      void warm(); void warm();
    },
    mode(){ return state.gradium ? 'gradium' : state.browserVoices.length ? 'browser' : 'text'; },
  };
  window.Voice = api;
})();
