#!/usr/bin/env node
// Boss form: "Super-Krüger". Frau Krüger herself powers up (same rig as krueger.riv, so she
// keeps her headscarf, apron, pearl earrings, lashes, lipstick and wrinkles). Her hair turns
// glowing silver-gold, her curls lift and golden strands rise from her hairline (no artwork swap), her eyes glow,
// and she floats in a golden aura inside her oven-hot bakery. Her baking utensils fly around
// her by magic and launch the F13 breads at the learner: the wooden spoon catapults the Brezel,
// the rolling pin bats the Laugenstange, the spatula flips the Brötchen, the pan swats the Roggenbrot.
// State machine boss_sm:
//   Main   entry → dormant; morphOn → powerUp → rageIdle; morphOff → dormant
//   Rage   number `rage` 0..3: calm gold → blazing orange with sparkles and a red-hot oven
//   Throw  throwA..D: utensil swing + bread flies into the camera + flour poof
//   Talk / Blink  bool `talking` moves her mouth; she blinks
// Run: node tools/rive_build_boss.mjs
import { k, hold, track, wobble, pts, spikes, smooth, newScene, writeSpec, compile, centeredImport } from './rive_lib.mjs';
import { addKrueger, addFists, faceTracks, talkAnims, talkLayers, HAIR_SHAPES, ARMS } from './krueger_rig.mjs';

const OUT_SPEC = 'assets/rive/specs/boss.json';
const OUT_RIV = 'assets/rive/boss.riv';
const D = 240;

const scene = newScene({ name: 'boss', width: 1024, height: 688 });
const z = { value: 0 };
const add = (s) => { scene.shapes.push({ ...s, z: z.value++ }); return s.id; };
const group = (g) => { scene.groups.push(g); return g.id; };

/* ---------- arena: her bakery as an oven-hot battlefield ---------- */
group({ id: 'arenaG', x: 0, y: 0, opacity: 0 });
add({ id: 'sky', parent: 'arenaG', type: 'rect', x: 512, y: 344, width: 1120, height: 780,
  fill: { gradient: { type: 'linear', start: { x: 0, y: -390 }, end: { x: 0, y: 390 },
    stops: [{ color: '#1c0a06', position: 0 }, { color: '#4a1a0a', position: 0.55 }, { color: '#8a3512', position: 1 }] } } });
// the oven mouth glowing behind her
add({ id: 'ovenArch', parent: 'arenaG', type: 'ellipse', x: 512, y: 470, width: 760, height: 640, fill: { color: '#ff8a2a' }, opacity: 0.16 });
const rayFan = (n, inner, outer, halfDeg, offDeg) => Array.from({ length: n }, (_, i) => {
  const a = ((i * 360) / n + offDeg) * Math.PI / 180, h = halfDeg * Math.PI / 180;
  const P = (r, t) => ({ x: +(Math.cos(t) * r).toFixed(1), y: +(Math.sin(t) * r).toFixed(1) });
  return { closed: true, points: [P(inner, a), P(outer, a - h), P(outer, a + h)] };
});
for (const [id, n, color, op, half, off] of [['raysA', 18, '#ffd86b', 0.1, 1.7, 0], ['raysB', 12, '#ff9a3c', 0.08, 2.6, 7]]) {
  group({ id: id + 'G', parent: 'arenaG', x: 512, y: 380 });
  add({ id, parent: id + 'G', type: 'polygon', x: 0, y: 0, subpaths: rayFan(n, 140, 950, half, off), fill: { color }, opacity: op });
}
add({ id: 'groundGlow', parent: 'arenaG', type: 'ellipse', x: 512, y: 700, width: 1150, height: 150, fill: { color: '#ff7a2a' }, opacity: 0.32 });
// dough lumps and flour puffs lifted by her power
const DOUGH = [[170, 20, 3], [300, 14, 17], [420, 11, 29], [640, 15, 41], [770, 22, 53], [880, 13, 61]];
for (const [x, size, seed] of DOUGH) {
  add({ id: `dough${seed}`, parent: 'arenaG', type: 'polygon', x, y: 720, points: smooth(spikes({ count: 4, inner: size * 0.82, outer: size, jitter: 0.4, seed }), true, 0.2),
    fill: { color: '#efd2a0' }, stroke: { color: '#b98546', thickness: 1.5 }, opacity: 0 });
}
const FLOUR = [230, 330, 450, 580, 690, 800];
FLOUR.forEach((x, i) => add({ id: `flour${i}`, parent: 'arenaG', type: 'ellipse', x, y: 600, width: 26, height: 20, fill: { color: '#fff8ec' }, opacity: 0 }));
add({ id: 'arenaTint', parent: 'arenaG', type: 'rect', x: 512, y: 344, width: 1120, height: 780, fill: { color: '#ff3a10' }, opacity: 0, blendMode: 'overlay' });

/* ---------- golden aura: soft flame petals (graceful, not spiky) ---------- */
const AURA = { x: 512, y: 390 };
group({ id: 'auraShow', x: AURA.x, y: AURA.y, opacity: 0 });
group({ id: 'auraSize', parent: 'auraShow', x: 0, y: 0 });
add({ id: 'auraGlow', parent: 'auraSize', type: 'ellipse', x: 0, y: 20, width: 560, height: 700, fill: { color: '#ffd76a' }, opacity: 0.18 });
group({ id: 'flamesA', parent: 'auraSize', x: 0, y: 0 });
group({ id: 'flamesB', parent: 'auraSize', x: 0, y: 0 });
const petals = (count, inner, outer, seed, startDeg) => smooth(spikes({ count, inner, outer, jitter: 0.3, seed, startDeg, squashY: 1.3 }), true, 0.22);
add({ id: 'flameOuter', parent: 'flamesA', type: 'polygon', x: 0, y: 0, points: petals(14, 210, 290, 7, -90), fill: { color: '#ffc43a' }, opacity: 0.5 });
add({ id: 'flameOuterB', parent: 'flamesB', type: 'polygon', x: 0, y: 0, points: petals(14, 210, 285, 23, -77), fill: { color: '#ffb22a' }, opacity: 0.45 });
add({ id: 'flameInner', parent: 'flamesA', type: 'polygon', x: 0, y: 20, points: petals(11, 160, 225, 11, -84), fill: { color: '#fff0a0' }, opacity: 0.5 });
add({ id: 'flameInnerB', parent: 'flamesB', type: 'polygon', x: 0, y: 20, points: petals(11, 160, 220, 31, -96), fill: { color: '#fff7c4' }, opacity: 0.45 });

/* ---------- Frau Krüger, floating ---------- */
const HER = { x: 512, y: 640, s: 0.84 };
// her pose in the normal scene, in boss-artboard units: slot x 57 %, feet on the 89 % floor, 48 % of the stage tall
const FROM = { x: 584.6, y: 594.1, s: 0.48 / HER.s };
group({ id: 'herG', x: HER.x, y: HER.y, opacity: 0 });
// Super-saiyan hair, rigged like a real Rive character: her own hair recolours (no artwork swap), her side curls
// lift, and seven separate golden strands grow out of her hairline one after another. Each strand pivots at its root
// and sways on its own rhythm (hair physics). Drawn first (lower z) so the strands sit behind her headscarf.
const STRANDS = Array.from({ length: 7 }, (_, i) => {
  const a = -150 + i * 20;                                   // fan from upper-left to upper-right
  const len = [70, 92, 108, 118, 108, 92, 70][i];
  return { id: `strand${i}`, a, len, x: +(Math.cos(a * Math.PI / 180) * 34).toFixed(1), y: +(Math.sin(a * Math.PI / 180) * 26 + 10).toFixed(1) };
});
const strandPts = (len, w) => smooth([[-w, 0], [-w * 0.75, -len * 0.45], [-w * 0.2, -len * 0.85], [0, -len], [w * 0.35, -len * 0.8], [w * 0.8, -len * 0.4], [w, 0]], false, 0.18);
for (const st of STRANDS) {
  add({ id: st.id + 'Glow', parent: st.id, type: 'polygon', x: 0, y: 0, closed: true, points: strandPts(st.len * 1.12, 17), fill: { color: '#fff1a8' }, opacity: 0.45 });
  add({ id: st.id + 'Hair', parent: st.id, type: 'polygon', x: 0, y: 0, closed: true, points: strandPts(st.len, 12),
    fill: { color: '#f8d769' }, stroke: { color: '#d9a43a', thickness: 2.5, join: 'round' } });
}
addKrueger({ scene, add, group, z }, { id: 'rig', parent: 'herG', x: 0, y: 0, scale: HER.s, browColor: '#b8913f', splitArms: true });
group({ id: 'crownG', parent: 'rig', x: 0, y: -585 });   // after 'rig' so the parent exists
for (const st of STRANDS) group({ id: st.id, parent: 'crownG', x: st.x, y: st.y, rotation: st.a + 90, scaleY: 0 });
// glowing eyes (on top of her face rig)
group({ id: 'eyesGlow', parent: 'face', x: 0, y: 0, opacity: 0 });
for (const [S, x] of [['L', -14], ['R', 14]]) {
  add({ id: `eyeHalo${S}`, parent: 'eyesGlow', type: 'ellipse', x, y: 0.5, width: 15, height: 9, fill: { color: '#fff07a' }, opacity: 0.55 });
  add({ id: `eyeCore${S}`, parent: 'eyesGlow', type: 'ellipse', x, y: 0.5, width: 4, height: 4, fill: { color: '#fffef0' } });
}

/* ---------- golden baking weapons in her hands ---------- */
// hand positions in her rig (from the F13 drawing's arms): left hand, right hand
const GOLD = '#f5c542', GOLD_D = '#a8740c', GOLD_L = '#fff2a8';
const WEAPON = 1.5;   // the golden weapons are big enough to look dangerous
// fighting-game guard: elbows out, forearms bent up (foreshortened toward the camera), fists by her chest
const GUARD = { L: { upper: 28, fore: -168 }, R: { upper: -28, fore: 168 } };   // shoulder and elbow angles (0 = hanging)
const FORE_SHORT = 1;                          // (Rive-drawn forearms are already guard length)
const WEAPON_WORLD = { L: -42, R: 42 };        // the golden weapons stand up out of her fists
const HANDS = Object.fromEntries(['L', 'R'].map((S) => [S, {
  x: ARMS[S].hand.x, y: ARMS[S].hand.y,                       // hand inside the forearm (unshortened)
  rot: WEAPON_WORLD[S] - (GUARD[S].upper + GUARD[S].fore) }]));
const handY = (S, sc) => +(ARMS[S].hand.y * sc).toFixed(1);    // hand follows the forearm's foreshortening
// where her fist is in rig coordinates for a given pose
const rot = (v, deg) => { const a = deg * Math.PI / 180; return { x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) }; };
const fistRig = (S, upper, fore, sc) => { const A = ARMS[S], e = rot(A.elbow, upper), h = rot({ x: A.hand.x, y: A.hand.y * sc }, upper + fore);
  return { x: A.shoulder.x + e.x + h.x, y: A.shoulder.y + e.y + h.y }; };
// a pose as tracks: [frame, upper, fore, foreshortening, ease]
const armPose = (S, keys) => [
  track(`arm${S}G`, 'rotation', k(keys.map(([f, u, , , e]) => [f, u, e]))),
  track(`fore${S}G`, 'rotation', k(keys.map(([f, , fo, , e]) => [f, fo, e]))),
];
for (const [S, h] of Object.entries(HANDS)) group({ id: `hand${S}`, parent: `fore${S}G`, x: h.x, y: h.y, rotation: h.rot, opacity: 0 });
// right hand: a golden rolling pin held like a club (pivot in her fist)
add({ id: 'gPinGlow', parent: 'handR', type: 'rect', x: 0, y: -62, width: 44, height: 150, cornerRadius: 22, fill: { color: GOLD_L }, opacity: 0.35 });
add({ id: 'gPinBody', parent: 'handR', type: 'rect', x: 0, y: -66, width: 30, height: 112, cornerRadius: 14, fill: { color: GOLD }, stroke: { color: GOLD_D, thickness: 3 } });
add({ id: 'gPinShine', parent: 'handR', type: 'rect', x: -7, y: -70, width: 5, height: 80, cornerRadius: 2.5, fill: { color: GOLD_L }, opacity: 0.9 });
add({ id: 'gPinGrip', parent: 'handR', type: 'rect', x: 0, y: 8, width: 13, height: 34, cornerRadius: 6, fill: { color: '#d99a1c' }, stroke: { color: GOLD_D, thickness: 2.5 } });
add({ id: 'gPinTop', parent: 'handR', type: 'rect', x: 0, y: -136, width: 13, height: 30, cornerRadius: 6, fill: { color: '#d99a1c' }, stroke: { color: GOLD_D, thickness: 2.5 } });
// left hand: a golden whisk
add({ id: 'gWhiskGlow', parent: 'handL', type: 'ellipse', x: 0, y: -78, width: 80, height: 118, fill: { color: GOLD_L }, opacity: 0.3 });
add({ id: 'gWhiskGrip', parent: 'handL', type: 'rect', x: 0, y: -6, width: 14, height: 52, cornerRadius: 7, fill: { color: '#d99a1c' }, stroke: { color: GOLD_D, thickness: 2.5 } });
for (const [i, w] of [[0, 54], [1, 34], [2, 14]].entries()) {
  add({ id: `gWhiskLoop${i}`, parent: 'handL', type: 'ellipse', x: 0, y: -74, width: w[1], height: 92, stroke: { color: GOLD, thickness: 3.5 } });
}

/* ---------- flying baking utensils ---------- */
const WOOD = '#d9a565', WOOD_D = '#a8763c', STEEL = '#c3c9d2', STEEL_D = '#7d8592';
const UT = {
  spoon:  { x: 215, y: 360, build: (p) => {      // wooden spoon (pivot at the handle end)
    add({ id: 'spoonHandle', parent: p, type: 'rect', x: 0, y: -45, width: 10, height: 90, cornerRadius: 5, fill: { color: WOOD }, stroke: { color: WOOD_D, thickness: 2 } });
    add({ id: 'spoonBowl', parent: p, type: 'ellipse', x: 0, y: -108, width: 36, height: 46, fill: { color: WOOD }, stroke: { color: WOOD_D, thickness: 2.5 } });
    add({ id: 'spoonDip', parent: p, type: 'ellipse', x: 0, y: -106, width: 22, height: 30, fill: { color: '#c48d4e' } }); } },
  pin:    { x: 815, y: 330, build: (p) => {      // rolling pin (pivot in the middle)
    add({ id: 'pinBody', parent: p, type: 'rect', x: 0, y: 0, width: 130, height: 30, cornerRadius: 14, fill: { color: '#e8c48a' }, stroke: { color: WOOD_D, thickness: 2.5 } });
    add({ id: 'pinGrain', parent: p, type: 'polygon', x: 0, y: 0, closed: false, points: pts([[-40, -4], [-10, -6], [25, -3]]), stroke: { color: '#c99a5a', thickness: 1.5, cap: 'round' } });
    for (const s of [-1, 1]) add({ id: `pinHandle${s < 0 ? 'L' : 'R'}`, parent: p, type: 'rect', x: s * 82, y: 0, width: 34, height: 12, cornerRadius: 6, fill: { color: '#c98f4f' }, stroke: { color: WOOD_D, thickness: 2 } }); } },
  whisk:  { x: 300, y: 165, build: (p) => {      // balloon whisk
    add({ id: 'whiskHandle', parent: p, type: 'rect', x: 0, y: 30, width: 12, height: 52, cornerRadius: 6, fill: { color: '#e36a5a' }, stroke: { color: '#a8433a', thickness: 2 } });
    for (const [i, w] of [[0, 46], [1, 30], [2, 12]]) add({ id: `whiskLoop${i}`, parent: p, type: 'ellipse', x: 0, y: -30, width: w, height: 70, stroke: { color: STEEL_D, thickness: 2.5 } }); } },
  spatula:{ x: 745, y: 155, build: (p) => {      // slotted spatula (pivot at the handle end)
    add({ id: 'spatHandle', parent: p, type: 'rect', x: 0, y: -35, width: 10, height: 70, cornerRadius: 5, fill: { color: '#3d3d45' } });
    add({ id: 'spatBlade', parent: p, type: 'rect', x: 0, y: -92, width: 44, height: 46, cornerRadius: 6, fill: { color: STEEL }, stroke: { color: STEEL_D, thickness: 2 } });
    for (const x of [-11, 0, 11]) add({ id: `spatSlot${x + 11}`, parent: p, type: 'rect', x, y: -94, width: 4, height: 26, cornerRadius: 2, fill: { color: '#8a929e' } }); } },
};
for (const [name, u] of Object.entries(UT)) { group({ id: name, x: u.x, y: u.y, opacity: 0 }); u.build(name); }
// the frying pan (with an egg, for comedy) is an emoji vector
centeredImport(scene, { id: 'pan', spec: 'assets/rive/fx/cooking.json', x: 860, y: 490, size: 130, opacity: 0, z: z.value }); z.value += 1;
UT.pan = { x: 860, y: 490 };
const UTENSILS = ['spoon', 'pin', 'whisk', 'spatula', 'pan'];

/* ---------- sparkles (shown as rage rises) ---------- */
addFists({ add, group });
group({ id: 'sparkShow', x: 0, y: 0, opacity: 0 });
const SPARKS = [['spark0', 360, 150, 46], ['spark1', 668, 120, 54], ['spark2', 700, 420, 40], ['spark3', 330, 470, 44]];
for (const [id, x, y, size] of SPARKS) { centeredImport(scene, { id, spec: 'assets/rive/fx/sparkles.json', parent: 'sparkShow', x, y, size, opacity: 0, z: z.value }); z.value += 1; }

/* ---------- breads (F13 drawings) + flour poof ---------- */
// her hands in the artboard while she floats in the centre (herG at HER, rig scaled HER.s)
const WIND = { L: { upper: 150, fore: 0 }, R: { upper: -150, fore: 0 } };   // throw wind-up: arm straight up behind her head
const handArt = (S) => { const f = fistRig(S, (WIND[S].upper + 40 * Math.sign(WIND[S].upper)) / 2, 0, 0.9);
  return { x: Math.round(512 + f.x * HER.s), y: Math.round(HER.y - 8 + f.y * HER.s) }; };
const BREADS = [
  ['breadA', 'assets/rive/frag/brezel.json', 'handR', handArt('R').x, handArt('R').y],
  ['breadB', 'assets/rive/frag/laugenstange.json', 'handL', handArt('L').x, handArt('L').y],
  ['breadC', 'assets/rive/frag/broetchen.json', 'handR', handArt('R').x, handArt('R').y],
  ['breadD', 'assets/rive/frag/roggenbrot.json', 'handL', handArt('L').x, handArt('L').y],
];
for (const [id, spec, , x, y] of BREADS) { centeredImport(scene, { id, spec, x, y, size: 90, opacity: 0, z: z.value }); z.value += 1; }
group({ id: 'poof', x: 512, y: 410, opacity: 0 });
for (const [i, [px, py, w]] of [[-40, 0, 90], [35, -10, 80], [0, -35, 70], [-10, 30, 85], [50, 25, 60], [-60, -25, 55]].entries()) {
  add({ id: `poof${i}`, parent: 'poof', type: 'ellipse', x: px, y: py, width: w, height: w * 0.8, fill: { color: '#fff8ec' }, opacity: 0.85 });
}
// darkness closing in from the edges (Main shows it, Rage pulls it tighter, idle makes it breathe)
group({ id: 'gloomShow', x: 512, y: 344, opacity: 0 });
group({ id: 'gloomG', parent: 'gloomShow', x: 0, y: 0 });
add({ id: 'gloom', parent: 'gloomG', type: 'rect', x: 0, y: 0, width: 1500, height: 1100,
  fill: { gradient: { type: 'radial', start: { x: 0, y: 0 }, end: { x: 470, y: 0 },
    stops: [{ color: '#00000000', position: 0 }, { color: '#00000000', position: 0.5 }, { color: '#c81a0006', position: 0.8 }, { color: '#f50a0003', position: 1 }] } } });   // colours are #AARRGGBB
// glowing red cracks crawling in from the screen edges (they grow with her rage)
group({ id: 'cracksShow', x: 0, y: 0, opacity: 0 });
const EDGE_CRACKS = [
  [[0, 120], [60, 140], [95, 128], [150, 170], [200, 160], [240, 205]],
  [[0, 520], [70, 500], [110, 530], [165, 490], [215, 515], [260, 470]],
  [[1024, 90], [960, 120], [925, 104], [870, 150], [820, 140], [780, 190]],
  [[1024, 560], [955, 540], [910, 575], [860, 530], [805, 555], [760, 505]],
  [[330, 0], [345, 55], [320, 90], [355, 140], [338, 185]],
  [[700, 0], [688, 60], [715, 100], [690, 150], [708, 190]],
  [[420, 688], [440, 640], [415, 600], [450, 560]],
  [[610, 688], [590, 645], [618, 600], [596, 565]],
];
const CRACKS = EDGE_CRACKS.map((c, i) => `crack${i}`);
EDGE_CRACKS.forEach((c, i) => {
  add({ id: `crackGlow${i}`, parent: 'cracksShow', type: 'polygon', x: 0, y: 0, closed: false, points: pts(c), opacity: 0.45,
    stroke: { color: '#ff3a1a', thickness: 9, cap: 'round', join: 'round', trim: { start: 0, end: 0 } } });
  add({ id: `crack${i}`, parent: 'cracksShow', type: 'polygon', x: 0, y: 0, closed: false, points: pts(c),
    stroke: { color: '#ffd0a0', thickness: 2.5, cap: 'round', join: 'round', trim: { start: 0, end: 0 } } });
});
// embers drifting up through the gloom
group({ id: 'embersG', x: 0, y: 0, opacity: 0 });
const EMBERS = Array.from({ length: 12 }, (_, i) => ({ id: `ember${i}`, x: 90 + ((i * 83) % 860), size: 4 + (i % 3) * 2 }));
EMBERS.forEach((e) => add({ id: e.id, parent: 'embersG', type: 'ellipse', x: e.x, y: 700, width: e.size, height: e.size, fill: { color: '#ff7a2a' }, opacity: 0 }));
// red lightning flashes (Rage decides how strong)
group({ id: 'stormG', x: 0, y: 0, opacity: 0 });
add({ id: 'storm', parent: 'stormG', type: 'rect', x: 512, y: 344, width: 1024, height: 688, fill: { color: '#ff5a4a' }, opacity: 0, blendMode: 'screen' });
add({ id: 'flash', type: 'rect', x: 512, y: 344, width: 1024, height: 688, fill: { color: '#fffbe6' }, opacity: 0 });

/* ---------- Main layer ---------- */
const HAIR_BROWN = ['#65462a', '#5d422a', '#61472c'], HAIR_GOLD = '#f3dc8e';
const hairColor = (colors, dur) => HAIR_SHAPES.map((id, i) => ({ target: id, property: 'fillColor', keyframes: colors(i, dur) }));
const VISIBLE = ['arenaG', 'auraShow', 'herG', 'eyesGlow', ...UTENSILS];

scene.animations.push({ name: 'dormant', fps: 60, duration: 60, loop: 'loop', tracks: [
  ...VISIBLE.map((id) => track(id, 'opacity', hold(0, 60))), track('flash', 'opacity', hold(0, 60)),
  ...SPARKS.map(([id]) => track(id, 'opacity', hold(0, 60))),
  ...hairColor((i, d) => [{ frame: 0, color: HAIR_BROWN[i] }, { frame: d, color: HAIR_BROWN[i] }], 60),
  ...STRANDS.map((st) => track(st.id, 'scaleY', hold(0, 60))),
  track('handL', 'opacity', hold(0, 60)), track('handR', 'opacity', hold(0, 60)),
  ...armPose('L', [[0, 0, 0, 1], [60, 0, 0, 1]]), ...armPose('R', [[0, 0, 0, 1], [60, 0, 0, 1]]),
  track('gloomShow', 'opacity', hold(0, 60)), track('cracksShow', 'opacity', hold(0, 60)),
  track('herG', 'x', hold(FROM.x, 60)), track('herG', 'y', hold(FROM.y, 60)),
  track('herG', 'scaleX', hold(FROM.s, 60)), track('herG', 'scaleY', hold(FROM.s, 60)),
  track('k_stdp25', 'rotation', hold(0, 60)), track('k_stdp26', 'rotation', hold(0, 60)),
  ...faceTracks('angry', 60)] });

const PU = 120;
scene.animations.push({ name: 'powerUp', fps: 60, duration: PU, loop: 'oneShot', tracks: [
  track('flash', 'opacity', k([[0, 0], [40, 0], [46, 0.55, 'ease-out'], [64, 0, 'ease-in'], [PU, 0]])),   // a burst at the peak, not a cut
  track('arenaG', 'opacity', k([[0, 0], [6, 0], [16, 1, 'ease-out'], [PU, 1]])),
  track('auraShow', 'opacity', k([[0, 0], [12, 1, 'ease-out'], [PU, 1]])),
  // the aura ignites around her where she stands and travels with her to the centre
  track('auraShow', 'x', k([[0, FROM.x], [10, FROM.x], [56, AURA.x, 'ease-in-out'], [PU, AURA.x]])),
  track('auraShow', 'y', k([[0, FROM.y - (HER.y - AURA.y) * FROM.s], [10, FROM.y - (HER.y - AURA.y) * FROM.s], [56, AURA.y - 26, 'ease-in-out'], [80, AURA.y, 'ease-in-out'], [PU, AURA.y]])),
  track('auraShow', 'scaleX', k([[0, 0.2], [26, 1.2, 'ease-out'], [46, 1, 'ease-in-out'], [PU, 1]])),
  track('auraShow', 'scaleY', k([[0, 0.2], [26, 1.2, 'ease-out'], [46, 1, 'ease-in-out'], [PU, 1]])),
  track('herG', 'opacity', k([[0, 1], [PU, 1]])),
  // from her spot behind the counter she rises, grows and glides into the centre, then settles into a float
  track('herG', 'x', k([[0, FROM.x], [10, FROM.x], [56, HER.x, 'ease-in-out'], [PU, HER.x]])),
  track('herG', 'y', k([[0, FROM.y], [10, FROM.y + 6, 'ease-out'], [56, HER.y - 26, 'ease-in-out'], [80, HER.y - 6, 'ease-in-out'], [PU, HER.y - 8]])),
  track('herG', 'scaleX', k([[0, FROM.s], [10, FROM.s * 0.97, 'ease-out'], [56, 1.04, 'ease-in-out'], [74, 1, 'ease-in-out'], [PU, 1]])),
  track('herG', 'scaleY', k([[0, FROM.s], [10, FROM.s * 0.95, 'ease-out'], [56, 1.06, 'ease-in-out'], [74, 1, 'ease-in-out'], [PU, 1]])),
  track('herG', 'rotation', k([[0, 0], [PU, 0]])),
  // her side curls lift, then the strands rise one after another
  track('k_stdp25', 'rotation', k([[0, 0], [24, 0], [52, -28, 'ease-out'], [PU, -24]])),
  // her arms fly up into the attack pose (overshoot, then hold), the golden weapons flash into her hands
  ...['L', 'R'].flatMap((S) => { const g = GUARD[S];
    return armPose(S, [[0, 0, 0, 1], [36, 0, 0, 1], [54, g.upper * 1.25, g.fore * 1.05, FORE_SHORT * 0.9, 'ease-out'], [66, g.upper, g.fore, FORE_SHORT, 'ease-in-out'], [PU, g.upper, g.fore, FORE_SHORT]]); }),
  ...['handL', 'handR'].flatMap((h) => [track(h, 'opacity', k([[0, 0], [58, 0], [62, 1], [PU, 1]])),
    track(h, 'scaleX', k([[0, 0.3], [58, 0.3], [70, WEAPON * 1.2, 'ease-out'], [80, WEAPON, 'ease-in-out'], [PU, WEAPON]])),
    track(h, 'scaleY', k([[0, 0.3], [58, 0.3], [70, WEAPON * 1.2, 'ease-out'], [80, WEAPON, 'ease-in-out'], [PU, WEAPON]]))]),
  // darkness and cracks seep in from the edges as she powers up
  track('gloomShow', 'opacity', k([[0, 0], [70, 1, 'ease-in'], [PU, 1]])),
  track('cracksShow', 'opacity', k([[0, 0], [50, 0], [80, 1], [PU, 1]])),
  track('k_stdp26', 'rotation', k([[0, 0], [24, 0], [52, 28, 'ease-out'], [PU, 24]])),
  ...STRANDS.map((st, i) => { const f = 30 + [3, 2, 1, 0, 1, 2, 3][i] * 5; return track(st.id, 'scaleY', k([[0, 0], [f, 0], [f + 16, 1.18, 'ease-out'], [f + 28, 1, 'ease-in-out'], [PU, 1]])); }),
  ...hairColor((i) => [{ frame: 0, color: HAIR_BROWN[i] }, { frame: 30, color: HAIR_BROWN[i] }, { frame: 52, color: HAIR_GOLD }, { frame: PU, color: HAIR_GOLD }], PU),
  track('eyesGlow', 'opacity', k([[0, 0], [50, 0], [62, 1, 'ease-out'], [PU, 1]])),
  // utensils whoosh in one after another
  ...UTENSILS.flatMap((id, i) => [track(id, 'opacity', k([[0, 0], [40 + i * 8, 0], [52 + i * 8, 1], [PU, 1]])),
    track(id, 'scaleX', k([[0, 0.2], [40 + i * 8, 0.2], [58 + i * 8, 1.15, 'ease-out'], [70 + i * 8, 1], [PU, 1]])),
    track(id, 'scaleY', k([[0, 0.2], [40 + i * 8, 0.2], [58 + i * 8, 1.15, 'ease-out'], [70 + i * 8, 1], [PU, 1]]))]),
  ...faceTracks('saiyan', PU),
] });

// rage idle: floating, flickering flame petals, rising flour and dough, bobbing utensils
const periodic = (fn, step = 6) => k(Array.from({ length: D / step + 1 }, (_, j) => [j * step, +fn((j * step) / D).toFixed(2), 'linear']));
const idle = [
  track('flash', 'opacity', hold(0, D)), track('arenaG', 'opacity', hold(1, D)), track('auraShow', 'opacity', hold(1, D)),
  track('auraShow', 'scaleX', hold(1, D)), track('auraShow', 'scaleY', hold(1, D)),
  track('auraShow', 'x', hold(AURA.x, D)), track('auraShow', 'y', wobble(AURA.y, 9, D, 2)),
  track('herG', 'opacity', hold(1, D)),
  // weight onto the right foot, back, onto the left foot, back (twice); the free foot lifts
  track('herG', 'x', k([[0, HER.x], [30, HER.x + 14, 'ease-in-out'], [60, HER.x], [90, HER.x - 14, 'ease-in-out'], [120, HER.x], [150, HER.x + 14, 'ease-in-out'], [180, HER.x], [210, HER.x - 14, 'ease-in-out'], [D, HER.x]])),
  track('k_stdp17', 'y', k([[0, 678.8], [30, 666, 'ease-out'], [60, 678.8, 'ease-in'], [150, 666, 'ease-out'], [180, 678.8, 'ease-in'], [D, 678.8]])),
  track('k_stdp22', 'y', k([[0, 680.35], [60, 680.35], [90, 668, 'ease-out'], [120, 680.35, 'ease-in'], [210, 668, 'ease-out'], [D, 680.35, 'ease-in']])),
  track('herG', 'scaleX', hold(1, D)), track('herG', 'scaleY', hold(1, D)),
  track('herG', 'y', k(Array.from({ length: 9 }, (_, i) => [i * 30, i % 2 ? HER.y - 20 : HER.y - 6, 'ease-in-out']))),   // bounce
  track('herG', 'rotation', k(Array.from({ length: 5 }, (_, i) => [i * 60, [0, 2.5, 0, -2.5, 0][i], 'ease-in-out']).concat([[D, 0]]).filter((v, i, a) => a.findIndex((w) => w[0] === v[0]) === i))),
  track('k_stdp25', 'rotation', wobble(-24, 4, D, 3)), track('k_stdp26', 'rotation', wobble(24, -4, D, 3)),
  track('handL', 'opacity', hold(1, D)), track('handR', 'opacity', hold(1, D)),
  track('handL', 'scaleX', hold(WEAPON, D)), track('handL', 'scaleY', hold(WEAPON, D)), track('handR', 'scaleX', hold(WEAPON, D)), track('handR', 'scaleY', hold(WEAPON, D)),
  track('handL', 'rotation', wobble(HANDS.L.rot, 6, D, 2)), track('handR', 'rotation', wobble(HANDS.R.rot, -6, D, 2)),
  ...['L', 'R'].flatMap((S) => { const g = GUARD[S], sg = S === 'L' ? 1 : -1;
    return armPose(S, Array.from({ length: 9 }, (_, i) => [i * 30, g.upper + (i % 2 ? 5 : -2) * sg, g.fore + (i % 2 ? -6 : 2) * sg, FORE_SHORT, 'ease-in-out'])); }),
  track('gPinGlow', 'opacity', wobble(0.35, 0.2, D, 6)), track('gWhiskGlow', 'opacity', wobble(0.3, 0.2, D, 5)),
  track('gloomShow', 'opacity', hold(1, D)), track('cracksShow', 'opacity', hold(1, D)),
  track('gloom', 'scaleX', wobble(1, 0.05, D, 2)), track('gloom', 'scaleY', wobble(1, 0.05, D, 2)),
  track('storm', 'opacity', k([[0, 0], [62, 0], [64, 0.55], [68, 0.1], [70, 0.4], [80, 0], [168, 0], [170, 0.6], [178, 0], [D, 0]])),
  ...STRANDS.flatMap((st, i) => [track(st.id, 'rotation', wobble(st.a + 90, 5 + (i % 3), D, 2 + (i % 3))),
    track(st.id, 'scaleY', wobble(1, 0.06, D, 4 + (i % 4)))]),
  track('eyesGlow', 'opacity', wobble(0.85, 0.15, D, 6)),
  ...hairColor(() => [{ frame: 0, color: HAIR_GOLD }, { frame: D, color: HAIR_GOLD }], D),
  track('raysAG', 'rotation', k([[0, 0], [D, 20, 'linear']])), track('raysBG', 'rotation', k([[0, 0], [D, -30, 'linear']])),
  track('groundGlow', 'opacity', wobble(0.32, 0.1, D, 4)), track('ovenArch', 'opacity', wobble(0.16, 0.05, D, 3)),
  ...faceTracks('saiyan', D),
];
const flick = (a, b) => { const out = [[0, a]]; let on = false; for (let f = 6; f < D; f += 6) { out.push([f, on ? a : b, 'linear']); on = !on; } out.push([D, a, 'linear']); return k(out); };
idle.push(track('flamesA', 'opacity', flick(1, 0.55)), track('flamesB', 'opacity', flick(0.55, 1)),
  track('flamesA', 'scaleY', wobble(1, 0.03, D, 10)), track('flamesB', 'scaleY', wobble(1.02, -0.03, D, 10)));
DOUGH.forEach(([, , seed], i) => {
  const id = `dough${seed}`, off = i / DOUGH.length, spin = i % 2 ? -200 : 200, ph = (t) => (t + off) % 1;
  idle.push(track(id, 'y', periodic((t) => 720 - 600 * ph(t))), track(id, 'rotation', periodic((t) => spin * ph(t))),
    track(id, 'opacity', periodic((t) => { const p = ph(t); return p < 0.08 ? p / 0.08 : p > 0.8 ? Math.max(0, (0.92 - p) / 0.12) : 1; })));
});
FLOUR.forEach((_, i) => {
  const id = `flour${i}`, off = (i * 0.37) % 1, ph = (t) => (t + off) % 1;
  idle.push(track(id, 'y', periodic((t) => 640 - 520 * ph(t))),
    track(id, 'opacity', periodic((t) => 0.7 * Math.sin(Math.PI * ph(t)))),
    track(id, 'scaleX', periodic((t) => 0.6 + 1.2 * ph(t))), track(id, 'scaleY', periodic((t) => 0.6 + 1.2 * ph(t))));
});
// utensils bob and sway on their own rhythm; the whisk keeps spinning
UTENSILS.forEach((id, i) => {
  const u = UT[id];
  idle.push(track(id, 'opacity', hold(1, D)), track(id, 'scaleX', hold(1, D)), track(id, 'scaleY', hold(1, D)),
    track(id, 'x', hold(u.x, D)), track(id, 'y', wobble(u.y, 10 + i * 2, D, 2 + (i % 2))),
    track(id, 'rotation', id === 'whisk' ? k([[0, 0], [D, 360, 'linear']]) : wobble(id === 'pin' ? -12 : 0, 9, D, 1 + (i % 3))));
});
SPARKS.forEach(([id], i) => {
  const b = [14, 74, 128, 190][i];
  idle.push(track(id, 'opacity', k([[0, 0], [b, 0], [b + 8, 1], [b + 30, 1], [b + 44, 0], [D, 0]])),
    track(id, 'scaleX', k([[0, 0.5], [b, 0.5], [b + 10, 1.1, 'ease-out'], [b + 44, 0.7], [D, 0.5]])),
    track(id, 'scaleY', k([[0, 0.5], [b, 0.5], [b + 10, 1.1, 'ease-out'], [b + 44, 0.7], [D, 0.5]])));
});
EMBERS.forEach((e, i) => {
  const off = (i * 0.29) % 1, ph = (t) => (t + off) % 1, sway = (i % 2 ? 1 : -1) * (10 + (i % 4) * 6);
  idle.push(track(e.id, 'y', periodic((t) => 700 - 640 * ph(t))),
    track(e.id, 'x', periodic((t) => e.x + sway * Math.sin(ph(t) * Math.PI * 4))),
    track(e.id, 'opacity', periodic((t) => { const p = ph(t); return p < 0.1 ? p * 9 : Math.max(0, 0.9 - p); })));
});
scene.animations.push({ name: 'rageIdle', fps: 60, duration: D, loop: 'loop', tracks: idle });

/* ---------- Rage layer (blend by `rage`) ---------- */
const rageAnim = (name, s, glow, outer, inner, sparks, tint, threat) => ({ name, fps: 60, duration: 60, loop: 'loop', tracks: [
  track('gloomG', 'scaleX', hold(threat.gloom, 60)), track('gloomG', 'scaleY', hold(threat.gloom, 60)),
  ...CRACKS.flatMap((c, i) => [track(c, 'trimEnd', hold(threat.cracks, 60)), track(`crackGlow${i}`, 'trimEnd', hold(threat.cracks, 60))]),
  track('embersG', 'opacity', hold(threat.embers, 60)), track('stormG', 'opacity', hold(threat.storm, 60)),
  ...['L', 'R'].map((S) => ({ target: `eyeHalo${S}`, property: 'fillColor', keyframes: [{ frame: 0, color: threat.eyes }, { frame: 60, color: threat.eyes }] })),
  track('auraSize', 'scaleX', hold(s, 60)), track('auraSize', 'scaleY', hold(s * 1.04, 60)),
  track('auraGlow', 'opacity', hold(glow, 60)),
  { target: 'flameOuter', property: 'fillColor', keyframes: [{ frame: 0, color: outer }, { frame: 60, color: outer }] },
  { target: 'flameOuterB', property: 'fillColor', keyframes: [{ frame: 0, color: outer }, { frame: 60, color: outer }] },
  { target: 'flameInner', property: 'fillColor', keyframes: [{ frame: 0, color: inner }, { frame: 60, color: inner }] },
  track('sparkShow', 'opacity', hold(sparks, 60)), track('arenaTint', 'opacity', hold(tint, 60)),
] });
// rage 0: the threat is only creeping in; rage 3: darkness closes in, cracks reach the middle, lightning, red eyes
scene.animations.push(rageAnim('rageCalm', 0.85, 0.14, '#ffc43a', '#fff0a0', 0.3, 0, { gloom: 1.45, cracks: 0.18, embers: 0.35, storm: 0, eyes: '#fff07a' }));
scene.animations.push(rageAnim('rageMax', 1.15, 0.26, '#ff7a1a', '#ffd84a', 1, 0.3, { gloom: 0.92, cracks: 1, embers: 1, storm: 1, eyes: '#ff2a1a' }));

/* ---------- Throw layer ---------- */
const T = 66;
scene.animations.push({ name: 'throwNone', fps: 60, duration: 30, loop: 'loop', tracks: [
  ...BREADS.map(([id]) => track(id, 'opacity', hold(0, 30))), track('poof', 'opacity', hold(0, 30))] });
// how she launches each bread: a big overhead swing of the golden weapon in that hand
const SWING = {
  handR:   [[0, HANDS.R.rot], [8, HANDS.R.rot - 30, 'ease-out'], [16, HANDS.R.rot + 40, 'ease-in'], [34, HANDS.R.rot, 'ease-in-out'], [T, HANDS.R.rot]],
  handL:   [[0, HANDS.L.rot], [8, HANDS.L.rot + 30, 'ease-out'], [16, HANDS.L.rot - 40, 'ease-in'], [34, HANDS.L.rot, 'ease-in-out'], [T, HANDS.L.rot]],
  spoon:   [[0, 0], [6, -35, 'ease-out'], [14, 70, 'ease-in'], [30, 0, 'ease-in-out'], [T, 0]],       // catapult
  pin:     [[0, -12], [8, 40, 'ease-out'], [16, -90, 'ease-in'], [36, -12, 'ease-in-out'], [T, -12]], // batting swing
  spatula: [[0, 0], [6, 25, 'ease-out'], [14, -60, 'ease-in'], [32, 0, 'ease-in-out'], [T, 0]],       // flip
  pan:     [[0, 0], [8, 30, 'ease-out'], [16, -55, 'ease-in'], [34, 0, 'ease-in-out'], [T, 0]],       // swat
};
for (const [id, , ut, x, y] of BREADS) {
  const s1 = 7;   // ~630 px across when it reaches the camera
  scene.animations.push({ name: 'throw' + id.slice(-1), fps: 60, duration: T, loop: 'oneShot', tracks: [
    track(ut, 'rotation', k(SWING[ut])),
    // the throwing arm: wind back over her head, whip forward and down, back up into the attack pose
    ...((S) => { const g = GUARD[S], w = WIND[S], sg = S === 'L' ? 1 : -1;
      return armPose(S, [[0, g.upper, g.fore, FORE_SHORT], [9, w.upper, w.fore, 1, 'ease-out'], [16, 40 * sg, -20 * sg, 0.7, 'ease-in'],
                         [36, g.upper, g.fore, FORE_SHORT, 'ease-in-out'], [T, g.upper, g.fore, FORE_SHORT]]); })(ut === 'handR' ? 'R' : 'L'),
    // she throws her whole body into it
    track('herG', 'rotation', k([[0, 0], [8, ut === 'handR' ? 7 : -7, 'ease-out'], [18, ut === 'handR' ? -5 : 5, 'ease-in'], [38, 0, 'ease-in-out'], [T, 0]])),
    track(id, 'opacity', k([[0, 0], [10, 0], [12, 1], [50, 1], [55, 0], [T, 0]])),
    track(id, 'x', k([[0, x], [12, x], [50, 512, 'ease-in'], [T, 512]])),
    track(id, 'y', k([[0, y], [12, y], [24, y - 50, 'ease-out'], [50, 400, 'ease-in'], [T, 400]])),
    track(id, 'scaleX', k([[0, 1], [12, 1], [50, s1, 'ease-in'], [T, s1]])),
    track(id, 'scaleY', k([[0, 1], [12, 1], [50, s1, 'ease-in'], [T, s1]])),
    track(id, 'rotation', k([[0, 0], [12, 0], [50, (x < 512 ? 1 : -1) * 420, 'ease-in'], [T, (x < 512 ? 1 : -1) * 420]])),
    track('poof', 'opacity', k([[0, 0], [47, 0], [50, 0.9], [T, 0, 'ease-in']])),
    track('poof', 'scaleX', k([[0, 0.4], [47, 0.4], [T, 2.6, 'ease-out']])),
    track('poof', 'scaleY', k([[0, 0.4], [47, 0.4], [T, 2.6, 'ease-out']])),
  ] });
}
scene.animations.push(...talkAnims());

scene.stateMachine = {
  name: 'boss_sm',
  inputs: [{ name: 'morphOn', type: 'trigger' }, { name: 'morphOff', type: 'trigger' }, { name: 'rage', type: 'number', initial: 0 },
    ...['A', 'B', 'C', 'D'].map((l) => ({ name: 'throw' + l, type: 'trigger' })), { name: 'talking', type: 'bool' }],
  layers: [
    { name: 'Main', states: [{ name: 'dormant', animation: 'dormant' }, { name: 'powerUp', animation: 'powerUp' }, { name: 'rageIdle', animation: 'rageIdle' }],
      transitions: [{ from: 'entry', to: 'dormant' },
        { from: 'any', to: 'powerUp', condition: { input: 'morphOn' } },
        { from: 'any', to: 'dormant', condition: { input: 'morphOff' } },
        { from: 'powerUp', to: 'rageIdle', exitTimeMs: Math.round((PU / 60) * 1000), durationMs: 200 }] },
    { name: 'Rage', states: [{ name: 'rage', blend1d: { input: 'rage', animations: [{ animation: 'rageCalm', value: 0 }, { animation: 'rageMax', value: 3 }] } }],
      transitions: [{ from: 'entry', to: 'rage' }] },
    { name: 'Throw', states: [{ name: 'none', animation: 'throwNone' }, ...['A', 'B', 'C', 'D'].map((l) => ({ name: 'throw' + l, animation: 'throw' + l }))],
      transitions: [{ from: 'entry', to: 'none' },
        ...['A', 'B', 'C', 'D'].flatMap((l) => [
          { from: 'any', to: 'throw' + l, condition: { input: 'throw' + l } },
          { from: 'throw' + l, to: 'none', exitTimeMs: Math.round((T / 60) * 1000) }])] },
    ...talkLayers(),
  ],
};

writeSpec(OUT_SPEC, scene);
console.log('wrote', OUT_SPEC, '| shapes', scene.shapes.length, '| imports', scene.imports.length, '| anims', scene.animations.length);
if (!process.argv.includes('--spec-only')) process.exit(compile(OUT_SPEC, OUT_RIV, 2.5) ? 0 : 1);
