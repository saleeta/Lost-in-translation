// Frau Krüger's Rive rig, shared by her normal file (rive_build_krueger.mjs) and her
// super-saiyan boss form (rive_build_boss.mjs), so she is the same woman in both.
//   body = the F13 standing drawing; face = vector rig drawn here.
//   She is a woman in her sixties: lashes and red lipstick, pearl earrings, crow's feet,
//   smile lines and soft under-eye lines.
import { readFileSync } from 'node:fs';
import { k, hold, track, wobble, pts, morphTracks } from './rive_lib.mjs';

export const EMOTIONS = ['neutral', 'happy', 'confused', 'surprised', 'sorry', 'thinking', 'annoyed', 'grumpy', 'angry'];
export const SKIN = '#f7c199';
const INK = '#3a2416', LIP = '#c2413b', MOUTH = '#6e2420', LINE = '#d08a62';
// her own hair shapes in the F13 drawing (recoloured in the boss form)
export const HAIR_SHAPES = ['k_stdp12', 'k_stdp25', 'k_stdp26'];

// The rig pivots at her feet. In the original 1024×688 drawing that is (514, 650); everything below is
// relative to that pivot, so the same rig can be placed anywhere at any scale.
export const FEET = { x: 514, y: 650 };
const BODY = { x: 42 - FEET.x, y: 27 - FEET.y, s: 0.92 };
export const FACE_Y = 95 - FEET.y;   // face origin (between the eyes) relative to the feet

// ctx = { scene, add(shape), group(g), z: { value } }
export function addKrueger(ctx, { id = 'rig', parent, x, y, scale = 1, browColor = '#5a3a22' }) {
  const { scene, add, group } = ctx;
  group({ id, x, y, ...(parent ? { parent } : {}), ...(scale !== 1 ? { scaleX: scale, scaleY: scale } : {}) });
  scene.imports.push({ spec: 'assets/rive/frag/krueger_standing.json', id: 'body', parent: id, x: BODY.x, y: BODY.y, scale: BODY.s, z: ctx.z.value });
  ctx.z.value += 1;

  // anger flush: a red copy of her face silhouette, under the features
  const faceShape = JSON.parse(readFileSync('assets/rive/frag/krueger_standing.json', 'utf8')).shapes.find((s) => s.id === 'k_stdp4');
  group({ id: 'flushG', parent: id, x: BODY.x, y: BODY.y, scaleX: BODY.s, scaleY: BODY.s });
  add({ ...faceShape, id: 'flush', parent: 'flushG', fill: { color: '#e8382c' }, stroke: undefined, opacity: 0 });

  group({ id: 'face', parent: id, x: 0, y: FACE_Y });
  const line = (sid, points, opacity = 0.75, thickness = 0.85, color = LINE) =>
    add({ id: sid, parent: 'face', type: 'polygon', x: 0, y: 0, closed: false, points: pts(points), opacity,
      stroke: { color, thickness, cap: 'round', join: 'round' } });

  // age: crow's feet, smile lines, under-eye lines
  for (const [S, s] of [['L', -1], ['R', 1]]) {
    line(`crowA${S}`, [[s * 19.5, -1.6], [s * 23, -3.2]]);
    line(`crowB${S}`, [[s * 20, 0.6], [s * 23.5, 0.8]]);
    line(`crowC${S}`, [[s * 19.5, 2.4], [s * 22.8, 4.2]]);
    line(`bag${S}`, [[s * 9.5, 5.6], [s * 14, 6.8], [s * 18.5, 5.6]], 0.55, 0.75);
    line(`smile${S}`, [[s * 6, 9], [s * 9.5, 15], [s * 11, 21.5]], 0.7, 0.9);
  }
  // blush
  for (const side of [-1, 1]) {
    add({ id: `blush${side < 0 ? 'L' : 'R'}`, parent: 'face', type: 'ellipse', x: side * 22, y: 14, width: 11, height: 5,
      fill: { color: '#f0868a' }, opacity: 0 });
  }
  add({ id: 'nose', parent: 'face', type: 'polygon', x: 0, y: 0, closed: false, points: pts([[0.5, 4], [-2, 11], [1.8, 12.2]]),
    stroke: { color: '#c58560', thickness: 1.3, cap: 'round', join: 'round' } });
  // pearl earrings on the lobes
  for (const [S, ex, ey] of [['L', -40, 36], ['R', 42, 34]]) {
    add({ id: `pearl${S}`, parent: 'face', type: 'ellipse', x: ex, y: ey, width: 5, height: 5, fill: { color: '#f7f2e8' }, stroke: { color: '#c7bba6', thickness: 0.6 } });
    add({ id: `pearlShine${S}`, parent: 'face', type: 'ellipse', x: ex - 0.9, y: ey - 0.9, width: 1.5, height: 1.5, fill: { color: '#ffffff' } });
  }

  // eyes: eyesOpen (emotion opacity) > eyesScale (emotion scale) > eyesBlink (blink layer) > eye_L/R
  group({ id: 'eyesOpen', parent: 'face', x: 0, y: 0 });
  group({ id: 'eyesScale', parent: 'eyesOpen', x: 0, y: 0 });
  group({ id: 'eyesBlink', parent: 'eyesScale', x: 0, y: 0 });
  for (const [S, side] of [['L', -1], ['R', 1]]) {
    group({ id: `eye${S}`, parent: 'eyesBlink', x: side * 14, y: 0 });
    add({ id: `white${S}`, parent: `eye${S}`, type: 'ellipse', x: 0, y: 0, width: 12, height: 8, fill: { color: '#fffaf4' }, stroke: { color: INK, thickness: 0.9 } });
    group({ id: `iris${S}`, parent: `eye${S}`, x: 0, y: 0.5 });
    add({ id: `pupil${S}`, parent: `iris${S}`, type: 'ellipse', x: 0, y: 0, width: 5.6, height: 5.6, fill: { color: '#3b2615' } });
    add({ id: `shine${S}`, parent: `iris${S}`, type: 'ellipse', x: -1.1, y: -1.2, width: 1.7, height: 1.7, fill: { color: '#ffffff' } });
    group({ id: `lidRot${S}`, parent: `eye${S}`, x: 0, y: 0 });
    group({ id: `lid${S}`, parent: `lidRot${S}`, x: 0, y: -7 });
    add({ id: `lidSkin${S}`, parent: `lid${S}`, type: 'rect', x: 0, y: 0, width: 16, height: 5, fill: { color: SKIN } });
    add({ id: `lidLine${S}`, parent: `lid${S}`, type: 'rect', x: 0, y: 2.5, width: 14, height: 1.5, cornerRadius: 0.7, fill: { color: INK } });
    // lashes ride on the lid line, so they follow every lid pose and blink
    add({ id: `lash${S}`, parent: `lid${S}`, type: 'polygon', x: 0, y: 2.5, opacity: 1,
      subpaths: [{ closed: false, points: pts([[side * 5.5, 0], [side * 8.4, -2]]) }, { closed: false, points: pts([[side * 3.6, -0.4], [side * 5.6, -2.8]]) }],
      stroke: { color: INK, thickness: 1.1, cap: 'round' } });
  }
  for (const [S, side] of [['L', -1], ['R', 1]]) {
    add({ id: `arc${S}`, parent: 'face', type: 'polygon', x: side * 14, y: 0.5, closed: false,
      points: pts([[-5.5, 1.5], [-2.5, -1.8], [0, -2.6], [2.5, -1.8], [5.5, 1.5]]),
      stroke: { color: INK, thickness: 1.9, cap: 'round', join: 'round' }, opacity: 0 });
    // lashes on the closed happy eyes too
    add({ id: `arcLash${S}`, parent: 'face', type: 'polygon', x: side * 14, y: 0.5, closed: false, opacity: 0,
      points: pts([[side * 5.5, 1.5], [side * 8, 0]]), stroke: { color: INK, thickness: 1.1, cap: 'round' } });
  }
  // brows
  for (const [S, side] of [['L', -1], ['R', 1]]) {
    add({ id: `brow${S}`, parent: 'face', type: 'polygon', x: side * 14, y: -9, closed: false,
      points: pts([[-7, 1], [0, -1], [7, 0]].map(([bx, by]) => [side < 0 ? bx : -bx, by])),
      stroke: { color: browColor, thickness: 2.4, cap: 'round', join: 'round' } });
  }
  // mouth: 8 straight vertices c0, u1 u2 u3, c4, l5 l6 l7 — red lipstick outline
  const M = { x: 0, y: 24 };
  add({ id: 'mouth', parent: 'face', type: 'polygon', ...M, points: pts([[-8, 0], [-4, -0.8], [0, -1], [4, -0.8], [8, 0], [4, 1.4], [0, 1.6], [-4, 1.4]]),
    fill: { color: MOUTH }, stroke: { color: LIP, thickness: 1.5, join: 'round' } });
  add({ id: 'teethHappy', parent: 'face', type: 'polygon', ...M, points: pts([[-7.5, -1.3], [-4, -0.2], [4, -0.2], [7.5, -1.3], [5.5, 1.3], [-5.5, 1.3]]),
    fill: { color: '#fffaf2' }, opacity: 0 });
  add({ id: 'teethAngry', parent: 'face', type: 'rect', x: 0, y: M.y + 0.5, width: 15, height: 5, cornerRadius: 1, fill: { color: '#fffaf2' }, opacity: 0 });
  add({ id: 'teethGrid', parent: 'face', type: 'polygon', x: 0, y: M.y + 0.5, opacity: 0,
    subpaths: [{ closed: false, points: pts([[-7.5, 0], [7.5, 0]]) }, { closed: false, points: pts([[-3.7, -2.5], [-3.7, 2.5]]) },
      { closed: false, points: pts([[0, -2.5], [0, 2.5]]) }, { closed: false, points: pts([[3.7, -2.5], [3.7, 2.5]]) }],
    stroke: { color: '#9a6b5a', thickness: 0.8 } });
}

/* ---------- emotion poses ---------- */
// brows: [outer, middle, inner]; lids: y (−7.5 open … −1 closed) and slant (deg, left eye; right mirrors)
export const POSES = {
  neutral:   { browL: [[-7, 1], [0, -1], [7, 0]], lid: [-6.1, -6.1], slant: 0, iris: [0, 0.5], irisS: 1,
               mouth: [[-8, 0], [-4, -0.6], [0, -0.8], [4, -0.6], [8, 0], [4, 1.3], [0, 1.5], [-4, 1.3]] },
  happy:     { browL: [[-7, 0], [0, -3], [7, -1.5]], lid: [-7.5, -7.5], slant: 0, iris: [0, 0], irisS: 1, arcs: 1, blush: 0.75, teeth: 'happy',
               mouth: [[-10, -2.2], [-5, -0.6], [0, -0.2], [5, -0.6], [10, -2.2], [6, 4.2], [0, 6.2], [-6, 4.2]] },
  confused:  { browL: [[-7, -2], [0, -5], [7, -3]], browR: [[-7, 1.5], [0, 1], [7, 1.5]], lid: [-7.1, -3.9], slant: 0, iris: [1.6, 0], irisS: 1,
               mouth: [[-8, 1], [-4, -0.4], [0, 0.4], [4, -1], [8, -1.6], [4, 0.2], [0, 1.6], [-4, 1.6]] },
  surprised: { browL: [[-7, -3], [0, -6.5], [7, -4]], lid: [-6.9, -6.9], slant: 0, iris: [0, 0], irisS: 0.75, eyeS: 1.2,
               mouth: [[-4, 1], [-3, -3], [0, -4.2], [3, -3], [4, 1], [3, 5], [0, 6.2], [-3, 5]] },
  sorry:     { browL: [[-7, 2], [0, 0], [7, -3.5]], lid: [-3.9, -3.9], slant: -12, iris: [0, 1.6], irisS: 1,
               mouth: [[-8, 2.6], [-4, -0.2], [0, -1], [4, -0.2], [8, 2.6], [4, 1], [0, 0.4], [-4, 1]] },
  thinking:  { browL: [[-7, 1.5], [0, 0.5], [7, 1.5]], browR: [[-7, -1.5], [0, -4], [7, -2.5]], lid: [-4.9, -6.1], slant: 0, iris: [2, -1.8], irisS: 1,
               mouth: [[-3, 0], [0, -1], [3, -1.4], [6, -1], [8, -0.4], [6, 0.8], [3, 1], [0, 1]] },
  annoyed:   { browL: [[-7, 1], [0, 1], [7, 2]], browR: [[-7, -0.5], [0, -2], [7, -0.5]], lid: [-2.5, -3.1], slant: 0, iris: [1.8, -1.8], irisS: 1, roll: true,
               mouth: [[-8, 0.6], [-4, 0], [0, -0.2], [4, -0.6], [8, -1.6], [4, 0.4], [0, 1], [-4, 1.2]] },
  grumpy:    { browL: [[-7, 0], [0, 2], [7, 4]], lid: [-3.1, -3.1], slant: 8, iris: [-2.2, 0.6], irisS: 1,
               mouth: [[-9, 3.6], [-5, 0], [0, -1.4], [5, 0], [9, 3.6], [5, 1.8], [0, 0.8], [-5, 1.8]] },
  angry:     { browL: [[-7, -2.5], [0, 1.5], [7, 5.5]], lid: [-3.5, -3.5], slant: 20, iris: [0, 0.6], irisS: 0.8, teeth: 'angry', flush: 0.32,
               mouth: [[-10, -1], [-6, -3], [0, -3.6], [6, -3], [10, -1], [7, 4], [0, 4.6], [-7, 4]] },
  // boss form: fierce, determined, still a lady — a confident snarl-smile, no red face
  saiyan:    { browL: [[-7, -2], [0, 1], [7, 4.5]], lid: [-4.4, -4.4], slant: 14, iris: [0, 0.4], irisS: 0.7, teeth: 'happy',
               mouth: [[-10, -2.6], [-5, -1.4], [0, -1.1], [5, -1.4], [10, -3.2], [6, 3.2], [0, 4], [-6, 3.2]] },
};
const mirror = (b) => b.map(([x, y]) => [-x, y]);

// face tracks for one pose, held for `D` frames
export function faceTracks(name, D) {
  const p = POSES[name];
  const bR = p.browR ? mirror(p.browR) : mirror(p.browL);
  const out = [
    ...morphTracks('browL', p.browL, D), ...morphTracks('browR', bR, D), ...morphTracks('mouth', p.mouth, D),
    track('eyesOpen', 'opacity', hold(p.arcs ? 0 : 1, D)),
    ...['arcL', 'arcR', 'arcLashL', 'arcLashR'].map((id) => track(id, 'opacity', hold(p.arcs ? 1 : 0, D))),
    track('eyesScale', 'scaleX', hold(p.eyeS || 1, D)), track('eyesScale', 'scaleY', hold(p.eyeS || 1, D)),
    track('lidL', 'y', hold(p.lid[0], D)), track('lidR', 'y', hold(p.lid[1], D)),
    track('lidRotL', 'rotation', hold(p.slant, D)), track('lidRotR', 'rotation', hold(-p.slant, D)),
    track('blushL', 'opacity', hold(p.blush || 0, D)), track('blushR', 'opacity', hold(p.blush || 0, D)),
    track('teethHappy', 'opacity', hold(p.teeth === 'happy' ? 1 : 0, D)),
    track('teethAngry', 'opacity', hold(p.teeth === 'angry' ? 1 : 0, D)), track('teethGrid', 'opacity', hold(p.teeth === 'angry' ? 1 : 0, D)),
    track('flush', 'opacity', p.flush ? wobble(p.flush, 0.12, D, 4) : hold(0, D)),
  ];
  for (const S of ['L', 'R']) {
    // eye-roll for annoyed: irises drift up and across, then settle
    const ix = p.roll ? k([[0, 0], [40, p.iris[0], 'ease-in-out'], [D, p.iris[0]]]) : hold(p.iris[0], D);
    const iy = p.roll ? k([[0, 0.5], [40, p.iris[1], 'ease-in-out'], [D, p.iris[1]]]) : hold(p.iris[1], D);
    out.push(track(`iris${S}`, 'x', ix), track(`iris${S}`, 'y', iy),
      track(`iris${S}`, 'scaleX', hold(p.irisS, D)), track(`iris${S}`, 'scaleY', hold(p.irisS, D)));
  }
  return out;
}

export const talkAnims = () => [
  { name: 'talkOff', fps: 60, duration: 30, loop: 'loop', tracks: [track('mouth', 'scaleY', hold(1, 30)), track('mouth', 'scaleX', hold(1, 30))] },
  { name: 'talkOn', fps: 60, duration: 30, loop: 'loop', tracks: [
    track('mouth', 'scaleY', k([[0, 1], [6, 2.1, 'ease-out'], [12, 1.2, 'ease-in'], [19, 1.8, 'ease-out'], [25, 1.05, 'ease-in'], [30, 1]])),
    track('mouth', 'scaleX', k([[0, 1], [6, 0.9, 'ease-out'], [12, 1, 'ease-in'], [19, 0.93, 'ease-out'], [30, 1]]))] },
  { name: 'blink', fps: 60, duration: 270, loop: 'loop', tracks: [
    track('eyesBlink', 'scaleY', k([[0, 1], [200, 1], [205, 0.08, 'ease-in'], [212, 1, 'ease-out'], [255, 1], [259, 0.08, 'ease-in'], [265, 1, 'ease-out'], [270, 1]]))] },
];
export const talkLayers = () => [
  { name: 'Talk', states: [{ name: 'quiet', animation: 'talkOff' }, { name: 'talk', animation: 'talkOn' }],
    transitions: [{ from: 'entry', to: 'quiet' },
      { from: 'quiet', to: 'talk', durationMs: 60, condition: { input: 'talking', value: true } },
      { from: 'talk', to: 'quiet', durationMs: 90, condition: { input: 'talking', value: false } }] },
  { name: 'Blink', states: [{ name: 'blinking', animation: 'blink' }], transitions: [{ from: 'entry', to: 'blinking' }] },
];
