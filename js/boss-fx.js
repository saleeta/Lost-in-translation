/* Boss FX: what the super-saiyan fight sounds and feels like, outside the Rive canvas.
   All sounds are synthesized with Web Audio (no files): power-up charge + thunder, bread whoosh,
   bread impact (thud, crust crunch, doughy splat), a pounding heartbeat from the 2nd hit, a muffled K.O.
   Music: before the power-up the boss theme is muffled (low-pass); the power-up rips it open,
   speeds it up and adds a growling energy drone that rises with her rage.
   Getting hurt: the screen edges throb red, then blur, and the K.O. blurs to black.

   BossFX.attachMusic(audioEl) · powerUp() · rage(0..3) · throwBread(i) · reset()
   (js/rive.js calls these from bossMorph / bossRage / bossThrow; js/boss.js attaches the music.) */
(function () {
  const IMPACT_MS = 800;   // the Rive throw reaches the camera after ~0.8 s
  let ctx = null, sfxOut = null, music = null, drone = null, level = 0, hits = 0;
  const muted = () => !!window.Voice?.isMuted?.();

  function audio() {
    ctx = window.GameAudio?.context();
    if (!ctx) return null;
    sfxOut = GameAudio.bus('impact');
    GameAudio.unlock();
    return ctx;
  }
  let noiseBuf = null;
  function noise() {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    return src;
  }
  // envelope helper: gain node that rises to `peak` in `a` s and decays to silence by `a+d` s
  function env(t, peak, a, d, out = sfxOut) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    g.connect(out);
    return g;
  }
  function noiseBurst(t, { type = 'bandpass', f0, f1 = f0, q = 1, peak, a = 0.005, d, pan = 0 }) {
    const n = noise(), f = ctx.createBiquadFilter(), p = ctx.createStereoPanner();
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + a + d);
    p.pan.value = pan;
    n.connect(f).connect(p).connect(env(t, peak, a, d));
    n.start(t); n.stop(t + a + d + 0.05);
    return p;
  }
  function tone(t, { type = 'sine', f0, f1 = f0, peak, a = 0.005, d }) {
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + a + d);
    o.connect(env(t, peak, a, d));
    o.start(t); o.stop(t + a + d + 0.05);
  }

  /* ---------- sounds ---------- */
  function sfxPowerUp() {
    if (muted() || !audio()) return;
    const t = ctx.currentTime;
    tone(t, { type: 'sawtooth', f0: 110, f1: 880, peak: 0.07, a: 1.4, d: 0.3 });          // rising charge
    tone(t, { type: 'sine', f0: 36, f1: 52, peak: 0.6, a: 0.3, d: 2.2 });                  // ground rumble
    noiseBurst(t, { type: 'lowpass', f0: 200, f1: 7000, peak: 0.35, a: 1.3, d: 0.4 });     // wind of power
    noiseBurst(t + 0.3, { type: 'lowpass', f0: 1500, f1: 120, peak: 0.95, a: 0.01, d: 1.4 }); // thunder crack at the flash
    tone(t + 0.3, { type: 'square', f0: 70, f1: 30, peak: 0.25, a: 0.01, d: 0.6 });
  }
  function sfxWhoosh(i) {
    if (muted() || !audio()) return;
    const side = i % 2 ? 0.8 : -0.8, t = ctx.currentTime;
    const p = noiseBurst(t + 0.05, { f0: 350, f1: 2600, q: 1.4, peak: 0.45, a: 0.55, d: 0.22, pan: side });
    p.pan.setValueAtTime(side, t); p.pan.linearRampToValueAtTime(0, t + 0.8);
  }
  function sfxImpact(lvl) {
    if (muted() || !audio()) return;
    const t = ctx.currentTime;
    tone(t, { f0: 150, f1: 40, peak: 1, a: 0.004, d: 0.32 });                              // body thud
    noiseBurst(t, { type: 'lowpass', f0: 700, f1: 150, peak: 0.5, a: 0.004, d: 0.18 });     // doughy splat
    for (let g = 0; g < 7; g++) {                                                           // crispy crust crunch
      noiseBurst(t + 0.01 + g * 0.014 + Math.random() * 0.01, { f0: 1800 + Math.random() * 2200, q: 3, peak: 0.35, a: 0.002, d: 0.03 });
    }
    if (lvl >= 2) tone(t + 0.25, { f0: 62, f1: 48, peak: 0.45, a: 0.01, d: 0.25 });         // a heartbeat starts to pound
    if (lvl >= 3) {                                                                          // K.O.: everything goes muffled and dark
      // the recorded last breath (assets/audio/last-breath.mp3) fades in as the screen blurs to black;
      // the synthesized slowing heartbeat only stands in if the file can't play
      lastBreath(t + 0.4).catch(() => {
        for (const [dt, pk] of [[0.55, 0.5], [0.85, 0.38], [1.5, 0.3], [1.8, 0.22], [2.6, 0.14], [2.9, 0.1]]) tone(t + dt, { f0: 58, f1: 44, peak: pk, a: 0.01, d: 0.22 });
      });
      if (music) { music.filter.frequency.cancelScheduledValues(t); music.filter.frequency.setTargetAtTime(380, t + 0.3, 0.5); }
      if (drone) drone.out.gain.setTargetAtTime(0, t + 0.5, 0.6);
    }
  }

  /* ---------- K.O.: a recorded last breath ---------- */
  let breathBuf = null, breathSrc = null;
  async function lastBreath(at) {
    if (muted() || !audio()) return;
    if (!breathBuf) breathBuf = await ctx.decodeAudioData(await (await fetch('assets/audio/last-breath.mp3')).arrayBuffer());
    const src = breathSrc = ctx.createBufferSource(); src.buffer = breathBuf;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.9, at + 1.2);            // breathes in as the blur closes
    g.gain.setValueAtTime(0.9, at + Math.max(1.3, breathBuf.duration - 1.5));
    g.gain.exponentialRampToValueAtTime(0.0001, at + breathBuf.duration);
    src.connect(g).connect(sfxOut);
    src.start(Math.max(at, ctx.currentTime));
  }

  /* ---------- music: muffled → ripped open, faster with every hit ---------- */
  function attachMusic(el) {
    if (!el || !audio()) return;
    try {
      const src = ctx.createMediaElementSource(el);
      const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 650; filter.Q.value = 0.8;
      src.connect(filter).connect(GameAudio.bus('music'));
      music = { el, filter };
      el.playbackRate = 1;
      return true;
    } catch (e) { music = null; return false; }
  }
  function startDrone() {
    if (drone || !audio()) return;
    const out = ctx.createGain(); out.gain.value = 0;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 320; f.Q.value = 6;
    const lfo = ctx.createOscillator(), lfoGain = ctx.createGain();       // the growl pulses
    lfo.frequency.value = 2.2; lfoGain.gain.value = 140; lfo.connect(lfoGain).connect(f.frequency); lfo.start();
    const oscs = [55, 55.6, 110.3].map((fr) => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.connect(f); o.start(); return o; });
    f.connect(out).connect(GameAudio.bus('ambience'));
    drone = { out, f, lfo, oscs };
  }
  function setLevel(n) {
    level = n;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (music) {
      music.el.playbackRate = 1.06 + 0.05 * n;          // tempo climbs with her rage (pitch is preserved)
      music.filter.frequency.cancelScheduledValues(t);
      music.filter.frequency.setTargetAtTime(20000, t, 0.25);
    }
    if (drone) {
      drone.out.gain.setTargetAtTime(0.035 + 0.025 * n, t, 0.4);
      drone.f.frequency.setTargetAtTime(320 + 260 * n, t, 0.4);
      drone.lfo.frequency.setTargetAtTime(2.2 + 1.4 * n, t, 0.4);
    }
  }

  /* ---------- getting hurt: subtle, from the edges inward ----------
     hit 1: the screen edges throb faintly red, like a pulse
     hit 2: the throb gets stronger and the edges start to blur
     hit 3 (K.O.): the blur closes in, then everything fades to black (the K.O. card sits above it) */
  function overlay() {
    let o = document.getElementById('screenDamage');
    if (!o) {
      o = document.createElement('div'); o.id = 'screenDamage'; o.setAttribute('aria-hidden', 'true');
      o.innerHTML = '<div class="dmg-blur"></div><div class="dmg-throb"></div><div class="dmg-black"></div>';
      document.body.append(o);
    }
    return o;
  }
  function damage(lvl) {
    const o = overlay();
    o.dataset.level = Math.min(3, lvl);
    // one soft red pulse as the bread lands
    o.classList.remove('hit'); void o.offsetWidth; o.classList.add('hit');
  }
  window.BossFX = {
    attachMusic,
    powerUp() { hits = 0; sfxPowerUp(); startDrone(); setLevel(0); },
    rage(n) { setLevel(Math.max(0, Math.min(3, Number(n) || 0))); },
    throwBread(i) {
      sfxWhoosh(i);
      const lvl = ++hits;
      setTimeout(() => { sfxImpact(lvl); damage(lvl); }, IMPACT_MS);
    },
    reset() {
      hits = 0; level = 0;
      try { breathSrc?.stop(); } catch (e) { /* already finished */ }
      breathSrc = null;
      const o = document.getElementById('screenDamage');
      if (o) { o.classList.remove('hit'); o.dataset.level = 0; }   // every layer fades back out on its own transition
      if (drone && ctx) {
        const d = drone; drone = null;
        d.out.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
        setTimeout(() => { d.oscs.forEach((x) => x.stop()); d.lfo.stop(); d.out.disconnect(); }, 1500);
      }
      if (music) { music.el.playbackRate = 1; music.filter.frequency.setTargetAtTime(20000, ctx.currentTime, 0.3); }
    },
  };
})();
