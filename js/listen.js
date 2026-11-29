/* Listen: hands-free turn-taking for one-to-one conversation (Web Audio, runs fully in the browser).

   For every turn it works out:
   - human speech vs background noise  (energy above an adaptive noise floor + voice-band energy + low spectral
                                         flatness + a periodic pitch; fans, traffic, clicks and music fail these)
   - when you've finished talking      (end of turn = 1.1 s of silence after speech)
   - hesitation                        (filled pauses "ähm/öhm": steady pitch with an unchanging spectrum for ≥ 0.4 s;
                                         long pauses mid-sentence; not starting at all)
   Result: {status:'speech'|'silence'|'noise', transcript, metrics:{speechMs, fillers, longPauses, longestPauseMs,
            startLatencyMs, noiseEvents}, wav}
   Transcription: Gradium (server) if configured, else the browser's speech recognition, else none (text fallback). */
(function(){
  const CFG = {
    calibrateMs: 450,      // learn the room's noise floor first
    frameMs: 20,
    startFrames: 6,        // ≥120 ms of speech-like frames = speech started
    endSilenceMs: 800,     // this much silence after speech = you're done (snappy turn-taking)
    pauseMs: 550,          // a pause this long inside an utterance counts as hesitation
    fillerMs: 400,         // steady "ähhh" this long = filled pause
    noStartMs: 7000,       // nothing said for this long = stuck
    maxMs: 15000,
  };

  const supported = () => !!(navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext));

  // autocorrelation pitch: returns {hz, clarity}
  function pitch(buf, rate){
    let rms = 0; for(let i=0;i<buf.length;i++) rms += buf[i]*buf[i];
    if(Math.sqrt(rms/buf.length) < 1e-4) return {hz:0, clarity:0};
    const minLag = Math.floor(rate/400), maxLag = Math.floor(rate/70), n = buf.length - maxLag;
    let best = 0, bestLag = 0, e0 = 0;
    for(let i=0;i<n;i++) e0 += buf[i]*buf[i];
    for(let lag=minLag; lag<=maxLag; lag++){
      let c = 0, e1 = 0;
      for(let i=0;i<n;i++){ c += buf[i]*buf[i+lag]; e1 += buf[i+lag]*buf[i+lag]; }
      const r = c / Math.sqrt(e0*e1 + 1e-12);
      if(r > best){ best = r; bestLag = lag; }
    }
    return {hz: bestLag ? rate/bestLag : 0, clarity: best};
  }

  function encodeWav(chunks, rate){
    const len = chunks.reduce((a,c)=>a+c.length,0);
    const buf = new ArrayBuffer(44 + len*2), v = new DataView(buf);
    const w = (o,s)=>{ for(let i=0;i<s.length;i++) v.setUint8(o+i, s.charCodeAt(i)); };
    w(0,'RIFF'); v.setUint32(4,36+len*2,true); w(8,'WAVE'); w(12,'fmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
    v.setUint32(24,rate,true); v.setUint32(28,rate*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true); w(36,'data'); v.setUint32(40,len*2,true);
    let o = 44; chunks.forEach(c=>{ for(let i=0;i<c.length;i++){ const s=Math.max(-1,Math.min(1,c[i])); v.setInt16(o, s<0?s*0x8000:s*0x7fff, true); o+=2; } });
    return new Blob([buf], {type:'audio/wav'});
  }

  /* start a turn. opts: {onState(state), onLevel(0..1, isSpeech), gradium:boolean}
     returns {done: Promise<result>, stop(), cancel()} */
  async function turn(opts={}){
    if(!supported()) throw new Error('Microphone input is not available in this browser. Type your answer instead.');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1, echoCancellation:true, noiseSuppression:true, autoGainControl:true}}); }
    catch(e){ throw new Error('Microphone access was denied. Type your answer instead.'); }
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC(); const rate = ctx.sampleRate;
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0;
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = []; proc.onaudioprocess = e=>chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    src.connect(an); src.connect(proc); proc.connect(ctx.destination);

    // optional browser transcription running alongside
    const SR = !opts.gradium && (window.SpeechRecognition || window.webkitSpeechRecognition);
    let rec = null, srText = '', srDone = Promise.resolve();
    if(SR){
      rec = new SR(); rec.lang = 'de-DE'; rec.continuous = true; rec.interimResults = true;
      let finalText = '';
      srDone = new Promise(res=>{ rec.onend = ()=>res(); rec.onerror = ()=>res(); });
      rec.onresult = e=>{ let interim = ''; finalText = '';
        for(const r of e.results){ if(r.isFinal) finalText += r[0].transcript + ' '; else interim += r[0].transcript + ' '; }
        srText = (finalText + interim).trim();
        window.dispatchEvent(new CustomEvent('sprachwelt-interim', {detail: srText})); };   // live caption (js/live-caption.js)
      try{ rec.start(); }catch(e){ rec = null; }
    }

    const td = new Float32Array(an.fftSize), fd = new Float32Array(an.frequencyBinCount);
    const binHz = rate / an.fftSize;
    const t0 = performance.now();
    let floor = null, calib = [], state = 'calibrating';
    let speechRun = 0, silenceMs = 0, started = false, startAt = 0, lastSpeechAt = 0;
    let speechMs = 0, longPauses = 0, longestPause = 0, fillers = 0, noiseEvents = 0, noiseRun = 0, noiseMs = 0;
    let steadyMs = 0, prevSpec = null, prevHz = 0, fillerCounted = false, inPause = false;
    let finish, stopped = false;
    const done = new Promise(res=>finish = res);
    const set = s => { if(state!==s){ state = s; opts.onState?.(s); } };

    function frame(){
      if(stopped) return;
      const now = performance.now(), el = now - t0;
      an.getFloatTimeDomainData(td); an.getFloatFrequencyData(fd);
      let rms = 0; for(let i=0;i<td.length;i++) rms += td[i]*td[i]; rms = Math.sqrt(rms/td.length);
      if(el < CFG.calibrateMs){ calib.push(rms); return; }
      if(floor === null){ calib.sort((a,b)=>a-b); floor = Math.max(calib[Math.floor(calib.length/2)] || 0.002, 0.0015); set('listening'); }

      // spectrum features
      let total = 0, voice = 0, logSum = 0, linSum = 0, cnt = 0;
      const spec = [];
      for(let i=1;i<fd.length;i++){
        const hz = i*binHz; if(hz > 8000) break;
        const p = Math.pow(10, fd[i]/10); total += p;
        if(hz >= 250 && hz <= 3500) voice += p;
        if(hz >= 100 && hz <= 4000){ logSum += Math.log(p + 1e-12); linSum += p; cnt++; spec.push(p); }
      }
      const voiceRatio = total ? voice/total : 0;
      const flatness = cnt ? Math.exp(logSum/cnt) / (linSum/cnt + 1e-12) : 1;
      const loud = rms > Math.max(floor*3, 0.006);
      const pt = loud ? pitch(td, rate) : {hz:0, clarity:0};
      const voiced = pt.clarity > 0.55 && pt.hz > 70 && pt.hz < 400;
      const isSpeech = loud && voiceRatio > 0.45 && flatness < 0.45 && (voiced || rms > floor*7);
      opts.onLevel?.(Math.min(1, rms / Math.max(floor*12, 0.05)), isSpeech);

      // spectral change between frames: normal speech changes fast, a held "ähhh" barely changes
      let flux = 1;
      if(prevSpec && spec.length === prevSpec.length){
        let dot = 0, a = 0, b = 0; for(let i=0;i<spec.length;i++){ dot += spec[i]*prevSpec[i]; a += spec[i]*spec[i]; b += prevSpec[i]*prevSpec[i]; }
        flux = 1 - dot/Math.sqrt(a*b + 1e-24);
      }
      prevSpec = spec;

      if(isSpeech){
        speechRun++; noiseRun = 0;
        if(!started && speechRun >= CFG.startFrames){ started = true; startAt = now - speechRun*CFG.frameMs; set('speech'); }
        if(started){
          speechMs += CFG.frameMs; lastSpeechAt = now;
          if(inPause){ const p = silenceMs; if(p >= CFG.pauseMs){ longPauses++; } longestPause = Math.max(longestPause, p); inPause = false; set('speech'); }
          silenceMs = 0;
          const steadyPitch = voiced && prevHz && Math.abs(pt.hz - prevHz)/prevHz < 0.06;
          if(steadyPitch && flux < 0.08){ steadyMs += CFG.frameMs; if(steadyMs >= CFG.fillerMs && !fillerCounted){ fillers++; fillerCounted = true; opts.onState?.('filler'); } }
          else { steadyMs = 0; fillerCounted = false; }
        }
        prevHz = voiced ? pt.hz : 0;
      } else {
        speechRun = 0; steadyMs = 0; fillerCounted = false; prevHz = 0;
        if(loud){ noiseRun++; noiseMs += CFG.frameMs; if(noiseRun === 8) noiseEvents++; } else noiseRun = 0;
        if(!loud) floor = floor*0.97 + rms*0.03;          // adapt to the room while nobody speaks
        if(started){
          silenceMs += CFG.frameMs; inPause = true;
          if(silenceMs >= CFG.pauseMs) set('pause');
          if(silenceMs >= CFG.endSilenceMs) return end('speech');
        }
      }
      const noisy = () => noiseEvents >= 3 || noiseMs >= 1500;   // bursts (clatter) or a steady hum (fan, traffic)
      if(!started && el > CFG.noStartMs) return end(noisy() ? 'noise' : 'silence');
      if(el > CFG.maxMs) return end(started ? 'speech' : (noisy() ? 'noise' : 'silence'));
    }
    const iv = setInterval(frame, CFG.frameMs);

    async function end(status){
      if(stopped) return; stopped = true; clearInterval(iv); set('done');
      proc.disconnect(); src.disconnect(); stream.getTracks().forEach(t=>t.stop()); ctx.close();
      if(rec){ try{ rec.stop(); }catch(e){} await Promise.race([srDone, new Promise(r=>setTimeout(r,600))]); }
      const metrics = { speechMs, fillers, longPauses, longestPauseMs: longestPause,
        startLatencyMs: started ? Math.round(startAt - t0) : null, noiseEvents, noiseMs };
      const wav = status==='speech' ? encodeWav(chunks, rate) : null;
      let transcript = srText;
      if(status==='speech' && opts.gradium && wav){
        try { const r = await fetch('/api/stt',{method:'POST',headers:{'Content-Type':'audio/wav'},body:wav}); const d = await r.json(); if(!d.error) transcript = d.text || ''; } catch(e){}
      }
      finish({status, transcript: (transcript||'').trim(), metrics, wav});
    }
    return { done, stop: ()=>end(started ? 'speech' : 'silence'), cancel: ()=>{ if(!stopped){ stopped = true; clearInterval(iv); try{ rec?.abort(); }catch(e){} proc.disconnect(); src.disconnect(); stream.getTracks().forEach(t=>t.stop()); ctx.close(); finish({status:'cancelled', transcript:'', metrics:{}}); } } };
  }

  window.Listen = { turn, supported, CFG };
})();
