#!/usr/bin/env node
// Jonas in Rive: he is a side-lean MEMORY portrait, so each emotion is a whole
// coherent bust (no feature compositing -> nothing can double or misalign).
// All portraits are face-aligned so the face stays put when the emotion changes.
import { readFileSync, writeFileSync } from 'node:fs';

const ROOT = 'assets/cast/jonas/';
const OUT_SPEC = 'assets/rive/specs/jonas.json';
const EXPRS = ['neutral', 'happy', 'surprised', 'thinking', 'confused', 'sorry'];

function parseShapes(svg) {
  const out = [];
  const re = /<!--([^>]+)-->\s*(<path[^>]*\/>)/g;
  let m;
  while ((m = re.exec(svg))) {
    out.push({ label: m[1].trim().toLowerCase(), d: (m[2].match(/d="([^"]*)"/) || [])[1] || '' });
  }
  return out;
}
function bboxOf(shapes) {
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const s of shapes) {
    const nums = (s.d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const x = nums[i], y = nums[i + 1];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  if (minX === 1e9) return null;
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

const baseFace = bboxOf(parseShapes(readFileSync(ROOT + 'neutral.svg', 'utf8')).filter((s) => s.label === 'face'));
if (!baseFace) { console.error('no face label in jonas neutral.svg'); process.exit(1); }
console.log('jonas neutral face', JSON.stringify(baseFace));

const imports = [];
for (const expr of EXPRS) {
  const shapes = parseShapes(readFileSync(ROOT + expr + '.svg', 'utf8'));
  const f = bboxOf(shapes.filter((s) => s.label === 'face'));
  if (!f) { console.log('skip', expr); continue; }
  // map expression face onto the neutral face (center + scale)
  const s = baseFace.w / f.w;
  const x = baseFace.cx - s * f.cx;
  const y = baseFace.cy - s * f.cy;
  imports.push({ spec: 'assets/rive/frag/j_' + expr + '.json', x: +x.toFixed(1), y: +y.toFixed(1), scale: +s.toFixed(4) });
  console.log(expr, 'scale', s.toFixed(3), 'x', x.toFixed(1), 'y', y.toFixed(1));
}

const wrappers = EXPRS.map((e) => 'j_' + e);
const animations = EXPRS.map((state) => ({
  name: state, fps: 60, duration: 240, loop: 'loop',
  tracks: [
    { target: 'j_' + state, property: 'y',
      keyframes: [{ frame: 0, value: 0 }, { frame: 120, value: 5, easing: 'ease-in-out' }, { frame: 240, value: 0, easing: 'ease-in-out' }] },
    ...wrappers.map((w) => ({
      target: w, property: 'opacity',
      keyframes: [{ frame: 0, value: w === 'j_' + state ? 1 : 0 }, { frame: 240, value: w === 'j_' + state ? 1 : 0 }],
    })),
  ],
}));

const inputs = EXPRS.map((s) => ({ name: 'set' + s[0].toUpperCase() + s.slice(1), type: 'trigger' }));
const transitions = [{ from: 'entry', to: 'neutral' }];
for (const a of EXPRS) for (const b of EXPRS) {
  if (a !== b) transitions.push({ from: a, to: b, condition: { input: 'set' + b[0].toUpperCase() + b.slice(1) } });
}

const spec = {
  artboard: { name: 'jonas', width: 1024, height: 688 },
  imports,
  animations,
  stateMachine: { name: 'jonas_sm', inputs, states: EXPRS.map((s) => ({ name: s, animation: s })), transitions },
};
writeFileSync(OUT_SPEC, JSON.stringify(spec, null, 1));
console.log('wrote', OUT_SPEC);
