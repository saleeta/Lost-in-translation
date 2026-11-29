#!/usr/bin/env node
// Jonas in Rive. He is a side-lean MEMORY portrait, so each base emotion is a whole coherent
// bust (no feature compositing → nothing can double or misalign), face-aligned to neutral.
// annoyed / grumpy / angry reuse the closest bust and add motion + emoji FX, so every
// character answers the same nine set<Emotion> triggers.
// Run: node tools/rive_build_jonas.mjs
import { readFileSync } from 'node:fs';
import { k, hold, track, wobble, shake, newScene, writeSpec, compile, centeredImport, triggerLayer, cap } from './rive_lib.mjs';

const ROOT = 'assets/cast/jonas/';
const OUT_SPEC = 'assets/rive/specs/jonas.json';
const OUT_RIV = 'assets/rive/jonas.riv';
const D = 240;
const BUSTS = ['neutral', 'happy', 'surprised', 'thinking', 'confused', 'sorry'];
export const EMOTIONS = ['neutral', 'happy', 'confused', 'surprised', 'sorry', 'thinking', 'annoyed', 'grumpy', 'angry'];
const BUST_FOR = { annoyed: 'confused', grumpy: 'sorry', angry: 'confused' };

function parseShapes(svg) {
  const out = [];
  const re = /<!--([^>]+)-->\s*(<path[^>]*\/>)/g;
  let m;
  while ((m = re.exec(svg))) out.push({ label: m[1].trim().toLowerCase(), d: (m[2].match(/d="([^"]*)"/) || [])[1] || '' });
  return out;
}
function bboxOf(shapes) {
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const s of shapes) {
    const nums = (s.d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      minX = Math.min(minX, nums[i]); maxX = Math.max(maxX, nums[i]);
      minY = Math.min(minY, nums[i + 1]); maxY = Math.max(maxY, nums[i + 1]);
    }
  }
  return minX === 1e9 ? null : { w: maxX - minX, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

const scene = newScene({ name: 'jonas', width: 1024, height: 688 });
let Z = 0;
const RIG = { x: 512, y: 688 };   // pivot bottom-center (he is a bust)
scene.groups.push({ id: 'rig', x: RIG.x, y: RIG.y });

const baseFace = bboxOf(parseShapes(readFileSync(ROOT + 'neutral.svg', 'utf8')).filter((s) => s.label === 'face'));
for (const b of BUSTS) {
  const f = bboxOf(parseShapes(readFileSync(ROOT + b + '.svg', 'utf8')).filter((s) => s.label === 'face'));
  const s = baseFace.w / f.w;
  scene.imports.push({ spec: `assets/rive/frag/j_${b}.json`, id: 'j_' + b, parent: 'rig',
    x: +(baseFace.cx - s * f.cx - RIG.x).toFixed(1), y: +(baseFace.cy - s * f.cy - RIG.y).toFixed(1), scale: +s.toFixed(4), z: Z });
  Z += 1;
}

const fx = (id, spec, x, y, size, extra = {}) => { centeredImport(scene, { id, spec, parent: 'rig', x: x - RIG.x, y: y - RIG.y, size, opacity: 0, z: Z, ...extra }); Z += 1; };
fx('fxVein', 'assets/rive/fx/anger-symbol.json', 612, 92, 52);
fx('fxSteamR', 'assets/rive/fx/dashing-away.json', 628, 120, 60);
fx('fxSteamL', 'assets/rive/fx/dashing-away.json', 402, 120, 60, { scaleX: -1 });
fx('fxCloud', 'assets/rive/fx/cloud-with-lightning-and-rain.json', 660, 52, 90);
fx('fxQuestion', 'assets/rive/fx/red-question-mark.json', 640, 80, 60);
fx('fxBang', 'assets/rive/fx/red-exclamation-mark.json', 636, 74, 64);
fx('fxSweat', 'assets/rive/fx/sweat-droplets.json', 608, 150, 32);
fx('fxHmph', 'assets/rive/fx/dashing-away.json', 470, 225, 34, { scaleX: -1 });
const FX = ['fxVein', 'fxSteamR', 'fxSteamL', 'fxCloud', 'fxQuestion', 'fxBang', 'fxSweat', 'fxHmph'];

function motion(e) {
  switch (e) {
    case 'happy': return [track('rig', 'y', k([[0, 0], [12, -12, 'ease-out'], [24, 0, 'ease-in'], [36, -6, 'ease-out'], [48, 0, 'ease-in'], [D, 0]])), track('rig', 'rotation', wobble(0, 1.5, D, 2))];
    case 'surprised': return [track('rig', 'y', k([[0, 0], [8, -16, 'ease-out'], [20, 0, 'ease-in'], [D, 0]]))];
    case 'confused': return [track('rig', 'rotation', k([[0, 0], [24, 2.5, 'ease-out'], [D, 2.5]]))];
    case 'sorry': return [track('rig', 'y', k([[0, 0], [30, 6, 'ease-in-out'], [D, 6]])), track('rig', 'rotation', wobble(-1, 0.5, D))];
    case 'thinking': return [track('rig', 'rotation', wobble(0, 1.2, D))];
    case 'annoyed': { const y = [[0, 0]]; for (let f = 30; f < D; f += 30) y.push([f - 6, -2.5, 'ease-out'], [f, 0, 'ease-in']); y.push([D, 0]);
      return [track('rig', 'y', k(y)), track('rig', 'rotation', k([[0, 0], [20, -2, 'ease-out'], [D, -2]]))]; }
    case 'grumpy': return [track('rig', 'y', wobble(6, 2, D)), track('rig', 'scaleY', k([[0, 0.985], [120, 0.97, 'ease-in-out'], [D, 0.985, 'ease-in-out']]))];
    case 'angry': return [track('rig', 'x', shake(0, 3, D, 4)), track('rig', 'scaleX', hold(1.02, D)), track('rig', 'scaleY', hold(1.02, D))];
    default: return [track('rig', 'y', wobble(0, 5, D))];
  }
}
function fxTracks(e) {
  const t = {};
  const on = (id) => track(id, 'opacity', hold(1, D));
  if (e === 'angry') {
    t.fxVein = [on('fxVein'), track('fxVein', 'scaleX', wobble(1, 0.18, D, 8)), track('fxVein', 'scaleY', wobble(1, 0.18, D, 8))];
    for (const [S, o] of [['fxSteamR', 0], ['fxSteamL', 30]]) {
      const op = [[0, 0]], y = [[0, 120 - RIG.y]];
      for (let f = o; f + 48 <= D; f += 60) { op.push([f + 1, 0], [f + 12, 1], [f + 48, 0]); y.push([f + 1, 120 - RIG.y], [f + 48, 80 - RIG.y, 'ease-out']); }
      op.push([D, 0]); y.push([D, 120 - RIG.y]);
      t[S] = [track(S, 'opacity', k(op)), track(S, 'y', k(y))];
    }
  }
  if (e === 'grumpy') t.fxCloud = [on('fxCloud'), track('fxCloud', 'y', wobble(52 - RIG.y, 4, D, 2))];
  if (e === 'confused') t.fxQuestion = [on('fxQuestion'), track('fxQuestion', 'rotation', wobble(0, 10, D, 2))];
  if (e === 'surprised') t.fxBang = [track('fxBang', 'opacity', k([[0, 0], [6, 1], [D, 1]])),
    track('fxBang', 'scaleX', k([[0, 0.2], [10, 1.25, 'ease-out'], [18, 1], [D, 1]])), track('fxBang', 'scaleY', k([[0, 0.2], [10, 1.25, 'ease-out'], [18, 1], [D, 1]]))];
  if (e === 'sorry') t.fxSweat = [on('fxSweat'), track('fxSweat', 'y', k([[0, 145 - RIG.y], [D, 165 - RIG.y, 'ease-in']]))];
  if (e === 'annoyed') t.fxHmph = [track('fxHmph', 'opacity', k([[0, 0], [70, 0], [78, 1], [110, 0], [190, 0], [198, 1], [230, 0], [D, 0]]))];
  return FX.flatMap((id) => t[id] || [track(id, 'opacity', hold(0, D))]);
}

for (const e of EMOTIONS) {
  const bust = BUST_FOR[e] || e;
  const tracks = motion(e);
  const keyed = new Set(tracks.map((t) => t.property));
  for (const [p, v] of [['x', 0], ['y', 0], ['rotation', 0], ['scaleX', 1], ['scaleY', 1]]) if (!keyed.has(p)) tracks.push(track('rig', p, hold(v, D)));
  for (const t of tracks) if (t.property === 'x' || t.property === 'y') t.keyframes = t.keyframes.map((kf) => ({ ...kf, value: kf.value + (t.property === 'x' ? RIG.x : RIG.y) }));
  tracks.push(...BUSTS.map((b) => track('j_' + b, 'opacity', hold(b === bust ? 1 : 0, D))));
  tracks.push(...fxTracks(e));
  scene.animations.push({ name: e, fps: 60, duration: D, loop: 'loop', tracks });
}
// his mouth is baked into the drawing: talking is a small lively nod on its own layer
scene.groups.push({ id: 'talkNod', x: 0, y: 0 });
scene.animations.push({ name: 'talkOff', fps: 60, duration: 30, loop: 'loop', tracks: [track('talkNod', 'y', hold(0, 30))] });
scene.animations.push({ name: 'talkOn', fps: 60, duration: 30, loop: 'loop', tracks: [track('talkNod', 'y', k([[0, 0], [8, -3, 'ease-out'], [16, 0, 'ease-in'], [23, -2, 'ease-out'], [30, 0, 'ease-in']]))] });
scene.groups.find((g) => g.id === 'rig').parent = 'talkNod';
scene.groups.sort((a, b) => (a.id === 'talkNod' ? -1 : b.id === 'talkNod' ? 1 : 0));

scene.stateMachine = {
  name: 'jonas_sm',
  inputs: [...EMOTIONS.map((e) => ({ name: 'set' + cap(e), type: 'trigger' })), { name: 'talking', type: 'bool' }],
  layers: [
    triggerLayer('Emotion', EMOTIONS, 180),
    { name: 'Talk', states: [{ name: 'quiet', animation: 'talkOff' }, { name: 'talk', animation: 'talkOn' }],
      transitions: [{ from: 'entry', to: 'quiet' },
        { from: 'quiet', to: 'talk', durationMs: 60, condition: { input: 'talking', value: true } },
        { from: 'talk', to: 'quiet', durationMs: 90, condition: { input: 'talking', value: false } }] },
  ],
};
writeSpec(OUT_SPEC, scene);
console.log('wrote', OUT_SPEC, '| imports', scene.imports.length, '| anims', scene.animations.length);
if (!process.argv.includes('--spec-only')) process.exit(compile(OUT_SPEC, OUT_RIV, 0.5) ? 0 : 1);
