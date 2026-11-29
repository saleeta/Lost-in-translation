/* Music: a gentle, whimsical music-box loop for the lesson, generated with the Web Audio API
   (no audio files needed). A soft pad + music-box melody + warm bass over a C–Am–F–G loop.
   Speech always wins: the loop sits at a comfortable base level, ducks while a character
   speaks (sprachwelt-speaking), drops to a whisper while the learner records (sprachwelt-mic),
   goes silent during the boss fight (sprachwelt-boss) and follows the mute button (sprachwelt-mute). */
(function(){
  const state = { master:null, playing:false, boss:false, fallbackBoss:false,
                  timer:null, step:0, nextT:0 };

  const BASE_LEVEL = .5;
  const TEMPO = 66;                                      // bpm
  const BEAT = 60 / TEMPO;                               // seconds per quarter note
  const BARS = 4;
  // midi note helpers
  const f = n => 440 * Math.pow(2, (n-69)/12);
  // one bar each: C, Am, F, G — melody (midi), pad chord, bass
  const SONG = [
    { mel:[72,76,79,84], pad:[60,64,67], bass:36 },
    { mel:[69,72,76,81], pad:[57,60,64], bass:33 },
    { mel:[65,69,72,77], pad:[53,57,60], bass:29 },
    { mel:[67,71,74,79], pad:[55,59,62], bass:31 },
  ];

  const ctx = () => window.GameAudio?.context();
  function master(){
    const c = ctx(); if(!c) return null;
    if(!state.master){
      state.master = c.createGain();
      state.master.gain.value = 0;
      state.master.connect(GameAudio.bus('music'));
    }
    return state.master;
  }

  function pad(when, chord, dur){
    const c = ctx(); if(!c) return;
    const g = c.createGain(), filter = c.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 850;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(.045, when + dur*.4);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    chord.forEach(note=>{
      [ -6, 6 ].forEach(det=>{
        const o = c.createOscillator(); o.type = det < 0 ? 'sine' : 'triangle';
        o.frequency.value = f(note); o.detune.value = det;
        o.connect(filter); o.start(when); o.stop(when + dur + .1);
      });
    });
    filter.connect(g); g.connect(master());
  }
  function pluck(when, note, vol, bright){
    const c = ctx(); if(!c) return;
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = f(note);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(vol, when + .012);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 1.5);
    o.connect(g); g.connect(master());
    o.start(when); o.stop(when + 1.7);
    if(bright){ // tiny bell-like overtone on top
      const o2 = c.createOscillator(), g2 = c.createGain();
      o2.type = 'sine'; o2.frequency.value = f(note + 12);
      g2.gain.setValueAtTime(0.0001, when);
      g2.gain.exponentialRampToValueAtTime(vol*.22, when + .01);
      g2.gain.exponentialRampToValueAtTime(0.0001, when + .6);
      o2.connect(g2); g2.connect(g);
      o2.start(when); o2.stop(when + .8);
    }
  }

  function scheduleBar(barIdx, at){
    const s = SONG[barIdx];
    pad(at, s.pad, BEAT*4);
    pluck(at, s.bass, .05);
    s.mel.forEach((n,i)=>{
      const t = at + i*BEAT;
      pluck(t, n, .09, Math.random() < .5);
      if(Math.random() < .18) pluck(t + BEAT*.5, n + 12, .04, false);   // occasional sparkle
    });
  }

  function scheduler(){
    const c = ctx(); if(!c) return;
    if(state.nextT < c.currentTime + .05) state.nextT = c.currentTime + .05;
    while(state.nextT < c.currentTime + .9){
      const bar = state.step % BARS;
      if(!state.boss) scheduleBar(bar, state.nextT);
      else if(state.fallbackBoss){
        const root = [36,36,32,34][bar];
        for(let i=0; i<8; i++) pluck(state.nextT + i*BEAT/2, root + (i%4===3 ? 12 : 0), i%2 ? .08 : .15, false);
        pad(state.nextT, [root+24,root+31,root+36], BEAT*4);
      }
      state.nextT += BEAT*4;
      state.step++;
    }
  }

  function target(){
    return state.playing && (!state.boss || state.fallbackBoss) ? BASE_LEVEL : 0;
  }
  function retarget(){
    const m = state.master; if(!m) return;
    const t = ctx().currentTime;
    m.gain.cancelScheduledValues(t);
    m.gain.setValueAtTime(m.gain.value, t);
    m.gain.linearRampToValueAtTime(target(), t + .45);
  }

  const api = {
    start(){
      const c = ctx(); if(!c) return;
      GameAudio.unlock();
      master();
      state.playing = true;
      state.step = 0; state.nextT = c.currentTime + .08;
      if(!state.timer) state.timer = setInterval(scheduler, 250);
      retarget();
    },
    stop(){
      state.playing = false;
      if(state.timer){ clearInterval(state.timer); state.timer = null; }
      const m = state.master; if(m){ const t = ctx().currentTime;
        m.gain.cancelScheduledValues(t); m.gain.setValueAtTime(m.gain.value, t);
        m.gain.linearRampToValueAtTime(0, t + .8); }
    },
    useBossFallback(){
      if(!state.boss || !state.playing || state.fallbackBoss) return;
      state.fallbackBoss = true;
      state.step = 0;
      state.nextT = ctx().currentTime;
      retarget();
    },
    get playing(){ return state.playing; },
  };

  window.addEventListener('sprachwelt-boss', e=>{
    state.boss = !!e.detail;
    state.fallbackBoss = false;
    if(state.master) state.nextT = ctx().currentTime + .08;
    retarget();
  });

  window.Music = api;
})();
