// Frau Krüger's Rive rig, shared by her normal file (rive_build_krueger.mjs) and her
// super-saiyan boss form (rive_build_boss.mjs), so she is the same woman in both.
//   body = the F13 standing drawing; face = vector rig drawn here.
//   She is a woman in her sixties: lashes and red lipstick, pearl earrings, crow's feet,
//   smile lines and soft under-eye lines.
import { readFileSync } from 'node:fs';
import { k, hold, track, wobble, pts, morphTracks, smooth } from './rive_lib.mjs';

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
// Rive-drawn two-bone arms (boss): shoulder pivot from the drawing, then upper arm and forearm of fixed length.
// ARMS[S]: shoulder (rig coords), elbow (inside the upper arm), hand = fist centre (inside the forearm)
const SHOULDER_SRC = { L: { x: 405, y: 207 }, R: { x: 624, y: 207 } };
const UPPER_LEN = 92, FORE_LEN = 118;
export const ARMS = Object.fromEntries(Object.entries(SHOULDER_SRC).map(([S, p]) => [S, {
  shoulder: { x: BODY.x + p.x * BODY.s, y: BODY.y + p.y * BODY.s }, elbow: { x: 0, y: UPPER_LEN }, hand: { x: 0, y: FORE_LEN } }]));
const SLEEVE = '#f4eeeb', SLEEVE_SH = '#dcd0c8', SKIN_A = '#f5c095', SKIN_LINE = '#c98a62', SKIN_HI = '#f9cfa8';
const pt = (list) => list.map(([x, y]) => ({ x, y }));

// ctx = { scene, add(shape), group(g), z: { value } }
export function addKrueger(ctx, { id = 'rig', parent, x, y, scale = 1, browColor = '#5a3a22', splitArms = false }) {
  const { scene, add, group } = ctx;
  group({ id, x, y, ...(parent ? { parent } : {}), ...(scale !== 1 ? { scaleX: scale, scaleY: scale } : {}) });
  scene.imports.push({ spec: splitArms ? 'assets/rive/frag/krueger_noarms.json' : 'assets/rive/frag/krueger_standing.json',
    id: 'body', parent: id, x: BODY.x, y: BODY.y, scale: BODY.s, z: ctx.z.value });
  ctx.z.value += 1;
  if (splitArms) {
    // two-bone arms drawn in Rive, in front of her body: arm{S}G turns at the shoulder, fore{S}G bends at the elbow
    for (const S of ['L', 'R']) {
      const a = ARMS[S], m = S === 'L' ? -1 : 1;   // m: the outer side
      group({ id: `arm${S}G`, parent: id, x: a.shoulder.x, y: a.shoulder.y });
      group({ id: `fore${S}G`, parent: `arm${S}G`, x: a.elbow.x, y: a.elbow.y });
      // forearm (under the sleeve cuff): a tapered skin limb with a soft highlight
      add({ id: `forearm${S}`, parent: `fore${S}G`, type: 'polygon', x: 0, y: 0,
        points: smooth([[-15, -6], [15, -6], [14, 50], [12, FORE_LEN - 14], [-12, FORE_LEN - 14], [-14, 50]], true, 0.18),
        fill: { color: SKIN_A }, stroke: { color: SKIN_LINE, thickness: 1.6 } });
      add({ id: `forearmHi${S}`, parent: `fore${S}G`, type: 'rect', x: -m * 6, y: 50, width: 4, height: 60, cornerRadius: 2, fill: { color: SKIN_HI }, opacity: 0.8 });
      // puff sleeve with gathers and a cuff band (her white blouse)
      add({ id: `sleeve${S}`, parent: `arm${S}G`, type: 'polygon', x: 0, y: 0,
        points: smooth([[-24, -14], [24, -14], [33, 30], [26, UPPER_LEN - 6], [-26, UPPER_LEN - 6], [-33, 30]], true, 0.2),
        fill: { color: SLEEVE }, stroke: { color: SLEEVE_SH, thickness: 2 } });
      for (const [i, gx] of [-12, 0, 12].entries())
        add({ id: `sleeveFold${S}${i}`, parent: `arm${S}G`, type: 'polygon', x: gx, y: 0, closed: false,
          points: pt([[0, 6], [gx * 0.25, 40], [gx * 0.4, UPPER_LEN - 14]]), stroke: { color: SLEEVE_SH, thickness: 1.4 } });
      add({ id: `cuff${S}`, parent: `arm${S}G`, type: 'rect', x: 0, y: UPPER_LEN - 4, width: 46, height: 12, cornerRadius: 6,
        fill: { color: '#ece4df' }, stroke: { color: SLEEVE_SH, thickness: 1.8 } });
    }
  }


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
  // boss form: furious. Steep frown, narrowed glaring eyes, bared gritted teeth, mouth corners pulled down
  saiyan:    { browL: [[-7, -3.8], [0, 1.8], [7, 7]], lid: [-2.9, -2.9], slant: 26, iris: [0, 0.8], irisS: 0.62, teeth: 'angry', flush: 0.18,
               mouth: [[-10, 2], [-6, -2.4], [0, -3], [6, -2.4], [10, 2], [7, 5.2], [0, 5.8], [-7, 5.2]] },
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

// clenched fists over the weapon grips (call after anything held in the hand groups)
export function addFists(ctx, handGroup = (S) => `hand${S}`) {
  const { add, group } = ctx;
  for (const S of ['L', 'R']) {
    const m = S === 'L' ? 1 : -1;   // m: toward her body (where the thumb is)
    const g = `fist${S}`;
    group({ id: g, parent: `fore${S}G`, x: ARMS[S].hand.x, y: ARMS[S].hand.y });
    add({ id: `fistBack${S}`, parent: g, type: 'rect', x: 0, y: 0, width: 40, height: 36, cornerRadius: 13,
      fill: { color: '#f7c39a' }, stroke: { color: SKIN_LINE, thickness: 1.9 } });
    // four curled fingers: knuckle bumps and the creases between them
    for (let i = 0; i < 4; i++) {
      const fx = -13.5 + i * 9;
      add({ id: `knuckle${S}${i}`, parent: g, type: 'ellipse', x: fx, y: -12, width: 10, height: 9, fill: { color: SKIN_HI }, stroke: { color: SKIN_LINE, thickness: 1.2 } });
      if (i) add({ id: `crease${S}${i}`, parent: g, type: 'polygon', x: fx - 4.5, y: 0, closed: false, points: pt([[0, -8], [0.5, 4]]), stroke: { color: SKIN_LINE, thickness: 1.2 } });
    }
    // the thumb folded across the front
    add({ id: `thumb${S}`, parent: g, type: 'rect', x: m * 3, y: 9, width: 24, height: 10, cornerRadius: 5, rotation: m * -8,
      fill: { color: '#f0b78e' }, stroke: { color: SKIN_LINE, thickness: 1.5 } });
  }
}
