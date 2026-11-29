#!/usr/bin/env node
// Frau Krüger, fully animated in Rive.
//   body  = the F13 standing drawing (assets/cast/baker/standing.svg → frag/krueger_standing.json)
//   face  = a vector face rig drawn here: brows + mouth morph per emotion (path vertex keys),
//           eyes with lids/irises, blush, anger flush, and emoji FX (💢 ❓ ❗ 💨 💦 ⛈)
// State machine krueger_sm, three layers:
//   Emotion  any --set<Emotion>--> state (180 ms crossfade)
//   Talk     bool `talking` flaps the mouth on top of any emotion
//   Blink    always-on blink loop
// Run: node tools/rive_build_krueger.mjs   (writes assets/rive/specs/krueger.json + assets/rive/krueger.riv)
import { k, hold, track, wobble, shake, newScene, writeSpec, compile, centeredImport, triggerLayer, cap } from './rive_lib.mjs';
import { addKrueger, faceTracks, talkAnims, talkLayers, EMOTIONS, FEET } from './krueger_rig.mjs';

const OUT_SPEC = 'assets/rive/specs/krueger.json';
const OUT_RIV = 'assets/rive/krueger.riv';
const D = 240;                       // every emotion loop is 4 s
export { EMOTIONS };

const scene = newScene({ name: 'krueger', width: 1024, height: 688 });
const z = { value: 0 };
const add = (sh) => { scene.shapes.push({ ...sh, z: z.value++ }); return sh.id; };
const group = (g) => { scene.groups.push(g); return g.id; };

// body + face rig (shared with the boss form); the rig pivots at her feet
const RIG = FEET;
addKrueger({ scene, add, group, z }, { id: 'rig', x: RIG.x, y: RIG.y });

/* ---------- FX (emoji vectors, local to the rig so they follow her) ---------- */
const A = (x, y) => ({ x: x - RIG.x, y: y - RIG.y });   // artboard → rig-local
const fx = (id, spec, x, y, size, extra = {}) => { centeredImport(scene, { id, spec, parent: 'rig', ...A(x, y), size, opacity: 0, z: z.value, ...extra }); z.value += 1; };
fx('fxVein', 'assets/rive/fx/anger-symbol.json', 556, 66, 30);
fx('fxSteamR', 'assets/rive/fx/dashing-away.json', 566, 78, 34);
fx('fxSteamL', 'assets/rive/fx/dashing-away.json', 462, 78, 34, { scaleX: -1 });
fx('fxCloud', 'assets/rive/fx/cloud-with-lightning-and-rain.json', 596, 26, 48);
fx('fxQuestion', 'assets/rive/fx/red-question-mark.json', 572, 46, 30);
fx('fxBang', 'assets/rive/fx/red-exclamation-mark.json', 568, 40, 32);
fx('fxSweat', 'assets/rive/fx/sweat-droplets.json', 558, 92, 18);
fx('fxHmph', 'assets/rive/fx/dashing-away.json', 482, 110, 16, { scaleX: -1 });
const FX = ['fxVein', 'fxSteamR', 'fxSteamL', 'fxCloud', 'fxQuestion', 'fxBang', 'fxSweat', 'fxHmph'];

/* ---------- emotion animations ---------- */
function rigMotion(e) {
  switch (e) {
    case 'happy': return [
      track('rig', 'y', k([[0, 0], [12, -9, 'ease-out'], [24, 0, 'ease-in'], [36, -5, 'ease-out'], [48, 0, 'ease-in'], [D, 0]])),
      track('rig', 'rotation', wobble(0, 1.6, D, 2))];
    case 'surprised': return [
      track('rig', 'y', k([[0, 0], [8, -12, 'ease-out'], [20, 0, 'ease-in'], [D, 0]])),
      track('rig', 'scaleY', k([[0, 1], [8, 1.04, 'ease-out'], [20, 0.98, 'ease-in'], [30, 1, 'ease-out'], [D, 1]])),
      track('rig', 'rotation', hold(0, D))];
    case 'confused': return [track('rig', 'y', hold(0, D)), track('rig', 'rotation', k([[0, 0], [24, 2.6, 'ease-out'], [D, 2.6]]))];
    case 'sorry': return [track('rig', 'y', k([[0, 0], [30, 3, 'ease-in-out'], [D, 3]])), track('rig', 'rotation', wobble(-1, 0.6, D)),
      track('rig', 'scaleY', k([[0, 1], [30, 0.985, 'ease-in-out'], [D, 0.985]]))];
    case 'thinking': return [track('rig', 'y', hold(0, D)), track('rig', 'rotation', wobble(0, 1.2, D))];
    case 'annoyed': {   // impatient foot tapping + hip lean
      const y = [[0, 0]];
      for (let f = 30; f < D; f += 30) y.push([f - 6, -1.6, 'ease-out'], [f, 0, 'ease-in']);
      y.push([D, 0]);
      return [track('rig', 'y', k(y)), track('rig', 'rotation', k([[0, 0], [20, -1.8, 'ease-out'], [D, -1.8]]))];
    }
    case 'grumpy': return [track('rig', 'y', wobble(3, 1, D)), track('rig', 'rotation', hold(0, D)),
      track('rig', 'scaleY', k([[0, 0.985], [120, 0.97, 'ease-in-out'], [D, 0.985, 'ease-in-out']]))];
    case 'angry': return [track('rig', 'x', shake(0, 2.4, D, 4)), track('rig', 'y', hold(0, D)), track('rig', 'rotation', hold(0, D)),
      track('rig', 'scaleX', hold(1.025, D)), track('rig', 'scaleY', hold(1.025, D))];
    default: return [track('rig', 'y', wobble(0, -1.5, D)), track('rig', 'rotation', wobble(0, 0.5, D))];
  }
}
// every state keys the full rig transform so crossfades never leave a pose behind
function withRigDefaults(list) {
  const keyed = new Set(list.map((t) => t.property));
  for (const [p, v] of [['x', 0], ['y', 0], ['rotation', 0], ['scaleX', 1], ['scaleY', 1]]) if (!keyed.has(p)) list.push(track('rig', p, hold(v, D)));
  // motions are authored as offsets; keyframes are absolute positions of the rig (pivot at her feet)
  for (const t of list) {
    if (t.property === 'x' || t.property === 'y') {
      const base = t.property === 'x' ? RIG.x : RIG.y;
      t.keyframes = t.keyframes.map((kf) => ({ ...kf, value: kf.value + base }));
    }
  }
  return list;
}
function fxTracks(e) {
  const on = (id) => track(id, 'opacity', hold(1, D));
  const t = {};
  if (e === 'angry') {
    t.fxVein = [track('fxVein', 'opacity', hold(1, D)), track('fxVein', 'scaleX', wobble(1, 0.18, D, 8)), track('fxVein', 'scaleY', wobble(1, 0.18, D, 8))];
    for (const S of ['fxSteamR', 'fxSteamL']) {
      const base = 78 - RIG.y;
      const op = [], y = [];
      for (let f = 0; f < D; f += 60) { const o = S === 'fxSteamL' ? 30 : 0; op.push([f + o, 0], [f + o + 12, 1], [f + o + 48, 0]); y.push([f + o, base], [f + o + 48, base - 26, 'ease-out']); }
      t[S] = [track(S, 'opacity', k(op.filter(([f]) => f <= D))), track(S, 'y', k(y.filter(([f]) => f <= D)))];
    }
  }
  if (e === 'grumpy') t.fxCloud = [on('fxCloud'), track('fxCloud', 'y', wobble(26 - RIG.y, 2.5, D, 2))];
  if (e === 'confused') t.fxQuestion = [on('fxQuestion'), track('fxQuestion', 'rotation', wobble(0, 10, D, 2))];
  if (e === 'surprised') t.fxBang = [track('fxBang', 'opacity', k([[0, 0], [6, 1], [D, 1]])),
    track('fxBang', 'scaleX', k([[0, 0.2], [10, 1.25, 'ease-out'], [18, 1, 'ease-in-out'], [D, 1]])),
    track('fxBang', 'scaleY', k([[0, 0.2], [10, 1.25, 'ease-out'], [18, 1, 'ease-in-out'], [D, 1]]))];
  if (e === 'sorry') t.fxSweat = [on('fxSweat'), track('fxSweat', 'y', k([[0, 88 - RIG.y], [D, 100 - RIG.y, 'ease-in']]))];
  if (e === 'annoyed') t.fxHmph = [track('fxHmph', 'opacity', k([[0, 0], [70, 0], [78, 1], [110, 0], [190, 0], [198, 1], [230, 0], [D, 0]])),
    track('fxHmph', 'x', k([[0, 482 - RIG.x], [78, 482 - RIG.x], [110, 470 - RIG.x, 'ease-out'], [198, 482 - RIG.x], [230, 470 - RIG.x, 'ease-out'], [D, 470 - RIG.x]]))];
  const out = [];
  for (const id of FX) out.push(...(t[id] || [track(id, 'opacity', hold(0, D))]));
  return out;
}

for (const e of EMOTIONS) {
  scene.animations.push({ name: e, fps: 60, duration: D, loop: 'loop', tracks: [...withRigDefaults(rigMotion(e)), ...faceTracks(e, D), ...fxTracks(e)] });
}

/* ---------- talk + blink ---------- */
scene.animations.push(...talkAnims());

scene.stateMachine = {
  name: 'krueger_sm',
  inputs: [...EMOTIONS.map((e) => ({ name: 'set' + cap(e), type: 'trigger' })), { name: 'talking', type: 'bool' }],
  layers: [
    triggerLayer('Emotion', EMOTIONS, 180),
    ...talkLayers(),
  ],
};

writeSpec(OUT_SPEC, scene);
console.log('wrote', OUT_SPEC, '| shapes', scene.shapes.length, '| imports', scene.imports.length, '| anims', scene.animations.length);
if (!process.argv.includes('--spec-only')) process.exit(compile(OUT_SPEC, OUT_RIV, 0.5) ? 0 : 1);
