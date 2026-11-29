/* Rive actors: Frau Krüger, Jonas and the boss form are drawn and animated ONLY by Rive.
   Files come from tools/rive_build_*.mjs (assets/rive/*.riv); the runtime is vendored in vendor/rive/.

   RiveActors.mount(who, holder, {standing}) returns a character with the same interface the
   director already uses for drawn characters (say / hush / talk / stopTalk / react / swap / …),
   plus expr(name) which fires the Rive emotion trigger. Every character understands the same
   nine emotions:  neutral happy confused surprised sorry thinking annoyed grumpy angry

   Boss form (full-stage canvas, Frau Krüger in super-saiyan form):  bossMorph(on) · bossRage(0..3) · bossThrow()
   While the boss form is shown, Krüger's talking also moves the boss form's mouth. */
(function () {
  const EMOTIONS = ['neutral', 'happy', 'confused', 'surprised', 'sorry', 'thinking', 'annoyed', 'grumpy', 'angry'];
  const FILES = {
    krueger: { src: 'assets/rive/krueger.riv', artboard: 'krueger', sm: 'krueger_sm' },
    jonas:   { src: 'assets/rive/jonas.riv',   artboard: 'jonas',   sm: 'jonas_sm' },
    boss:    { src: 'assets/rive/boss.riv?v=fury',    artboard: 'boss',    sm: 'boss_sm' },
  };
  const R = window.rive;
  if (!R) { console.error('[rive] runtime missing: vendor/rive/rive.js must load before js/rive.js'); window.RiveActors = { active: false, has: () => false }; return; }
  R.RuntimeLoader.setWasmUrl('vendor/rive/rive.wasm');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  /* one Rive instance on one canvas; input changes made before the file loads are queued */
  function createInstance(id, canvas, alignment) {
    const cfg = FILES[id];
    const queue = [];
    let inputs = null;
    const inst = new R.Rive({
      src: cfg.src, canvas, artboard: cfg.artboard, stateMachines: cfg.sm, autoplay: true,
      layout: new R.Layout({ fit: R.Fit.Contain, alignment }),
      onLoad: () => {
        inst.resizeDrawingSurfaceToCanvas();
        inputs = Object.fromEntries((inst.stateMachineInputs(cfg.sm) || []).map((i) => [i.name, i]));
        queue.splice(0).forEach((fn) => fn());
      },
      onLoadError: (e) => console.error('[rive] could not load', cfg.src, e),
    });
    // keep the drawing surface sharp when the stage resizes or the canvas becomes visible
    new ResizeObserver(() => { if (canvas.clientWidth) inst.resizeDrawingSurfaceToCanvas(); }).observe(canvas);
    const run = (fn) => (inputs ? fn() : queue.push(fn));
    return {
      inst,
      fire(name) { run(() => inputs[name]?.fire?.()); },
      set(name, value) { run(() => { if (inputs[name]) inputs[name].value = value; }); },
    };
  }

  /* ---------- characters (inside the director's .dir-holder) ---------- */
  function mount(who, holder, { standing = false } = {}) {
    holder.classList.add('rive-holder');
    const canvas = document.createElement('canvas');
    canvas.className = 'rive-actor' + (standing ? ' standing' : '');
    canvas.setAttribute('aria-hidden', 'true');
    holder.append(canvas);
    const bubble = document.createElement('div'); bubble.className = 'rig-bubble'; holder.append(bubble);
    const r = createInstance(who, canvas, standing ? R.Alignment.BottomCenter : R.Alignment.Center);
    let talkT = null, bubbleT = null, current = 'neutral';
    const api = {
      rive: true, el: holder, url: who + '.riv',
      get emotion() { return current; },
      expr(name) {
        if (!EMOTIONS.includes(name)) name = 'neutral';
        current = name;
        r.fire('set' + cap(name));
        return true;
      },
      talk(ms = 1500) {
        clearTimeout(talkT);
        r.set('talking', true);
        if (who === 'krueger') bossTalk(true);   // in her super-saiyan form the boss canvas speaks for her
        if (ms) talkT = setTimeout(api.stopTalk, ms);
      },
      stopTalk() { clearTimeout(talkT); r.set('talking', false); if (who === 'krueger') bossTalk(false); },
      say(text, kind = '', ms = 2200) {
        bubble.textContent = text; bubble.className = 'rig-bubble show ' + kind;
        clearTimeout(bubbleT); bubbleT = setTimeout(() => (bubble.className = 'rig-bubble'), ms);
      },
      hush() { clearTimeout(bubbleT); bubble.className = 'rig-bubble'; },
      // emotions carry their own motion in Rive; the old one-shot reactions map onto them
      react(kind) {
        const map = { correct: 'happy', wrong: 'confused', surprised: 'surprised', sad: 'sorry', happy: 'happy' };
        if (map[kind]) api.expr(map[kind]);
      },
      async swap() { /* drawings are not swapped any more: Rive states replace them */ },
      blink() {}, fightIdle() {}, stopFightIdle() {},
      destroy() { api.stopTalk(); r.inst.cleanup(); canvas.remove(); bubble.remove(); },
    };
    return api;
  }

  /* ---------- boss form: a full-stage canvas above the scene ---------- */
  let boss = null, throws = 0;
  function bossTalk(on) { if (boss && boss.canvas.classList.contains('show')) boss.set('talking', on); }
  function bossActor() {
    if (boss) return boss;
    const stage = document.getElementById('stage');
    if (!stage) return null;
    const canvas = document.createElement('canvas');
    canvas.className = 'rive-boss';
    canvas.setAttribute('aria-hidden', 'true');
    stage.append(canvas);
    boss = { canvas, ...createInstance('boss', canvas, R.Alignment.BottomCenter) };
    return boss;
  }

  window.RiveActors = {
    active: true,
    EMOTIONS,
    has: (who) => who === 'krueger' || who === 'jonas',
    mount,
    // preload the boss file early so the transformation starts instantly
    preloadBoss() { bossActor(); },
    /* on: flash → aura burst → monster grows (≈2 s). off: back to dormant. */
    async bossMorph(on) {
      const b = bossActor(); if (!b) return;
      if (on) {
        throws = 0;
        b.set('rage', 0);
        b.canvas.classList.add('show');
        b.fire('morphOn');
        window.BossFX?.powerUp();          // thunder, charge, music rips open (js/boss-fx.js)
        await wait(2000);
      } else {
        b.fire('morphOff');
        b.canvas.classList.remove('show');
        window.BossFX?.reset();
      }
    },
    bossRage(level) {
      const n = Math.max(0, Math.min(3, Number(level) || 0));
      bossActor()?.set('rage', n);
      window.BossFX?.rage(n);
    },
    // one F13 bread per hit, in turn: Brezel, Laugenstange, Brötchen, Roggenbrot
    bossThrow() {
      const i = throws++ % 4;
      bossActor()?.fire('throw' + 'ABCD'[i]);
      window.BossFX?.throwBread(i);      // whoosh now; impact sound + cracked screen when it lands
    },
  };
})();
