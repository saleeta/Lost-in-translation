#!/usr/bin/env node
// Build Frau Krüger's full-emotion Rive scene spec.
// Strategy (deterministic, mirrors the in-game compositor):
//   - body = standing.svg (full body, neutral face) imported as-is
//   - for each expression portrait: extract the labeled face FEATURES
//     (eyes / eyebrows / mouth) and align them onto the body's face bbox
//   - one Rive state per emotion sets exactly its feature parts visible
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const ROOT = 'assets/cast/baker/';
const PARTS = 'assets/rive/parts/';
const OUT_SPEC = 'assets/rive/specs/krueger.json';
const EXPRS = ['happy', 'confused', 'surprised', 'sorry', 'thinking'];
const FEATURE_GROUPS = {
  eyes:  ['eye', 'iris', 'sclera', 'upper eyelid', 'eyelid'],
  brows: ['eyebrow'],
  mouth: ['mouth', 'lip', 'upper lip', 'lower lip'],
};

function parseShapes(svg) {
  const out = [];
  const re = /<!--([^>]+)-->\s*(<path[^>]*\/>)/g;
  let m;
  while ((m = re.exec(svg))) {
    const label = m[1].trim().toLowerCase();
    const tag = m[2];
    const d = (tag.match(/d="([^"]*)"/) || [])[1] || '';
    out.push({ label, tag, d });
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

const svg = (paths) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 688"><g fill="#000000" stroke="none">${paths.join('')}</g></svg>`;

mkdirSync(PARTS, { recursive: true });

const bodySvg = readFileSync(ROOT + 'standing.svg', 'utf8');
const bodyShapes = parseShapes(bodySvg);
const bodyFace = bboxOf(bodyShapes.filter((s) => s.label === 'face'));
if (!bodyFace) { console.error('no face label in standing.svg'); process.exit(1); }
console.log('body face bbox', JSON.stringify(bodyFace));

// collect part shapes per expression
const partFiles = [];   // {expr, group, path}
for (const expr of EXPRS) {
  const shapes = parseShapes(readFileSync(ROOT + expr + '.svg', 'utf8'));
  const exprFace = bboxOf(shapes.filter((s) => s.label === 'face'));
  if (!exprFace) { console.log('skip', expr, '(no face bbox)'); continue; }
  const as = bodyFace.w / exprFace.w;   // align scale: expression -> body face space
  console.log(expr, 'face', JSON.stringify(exprFace), 'scale', as.toFixed(3));
  for (const [group, labels] of Object.entries(FEATURE_GROUPS)) {
    const parts = shapes.filter((s) => labels.includes(s.label));
    if (!parts.length) { console.log('  missing', group); continue; }
    const file = `${PARTS}k_${expr}_${group}.svg`;
    writeFileSync(file, svg(parts.map((p) => p.tag)));
    partFiles.push({ expr, group, file, align: as, ec: exprFace });
  }
}

// body import keeps its own transform; part imports map expression space onto body face space
const B = { x: 42, y: 27, s: 0.92 };   // body import transform (feet fully in frame)
const imports = [
  { spec: 'assets/rive/frag/krueger_standing.json', x: B.x, y: B.y, scale: B.s },
];
for (const p of partFiles) {
  const s = p.align * B.s;
  const x = (bodyFace.cx - p.align * p.ec.cx) * B.s + B.x;
  const y = (bodyFace.cy - p.align * p.ec.cy) * B.s + B.y;
  imports.push({ spec: p.file, x: +x.toFixed(1), y: +y.toFixed(1), scale: +s.toFixed(4) });
  p.import = { x: +x.toFixed(1), y: +y.toFixed(1), scale: +s.toFixed(4) };
}

const wrapperId = (spec) => spec.split('/').pop().replace(/\.(svg|json)$/, '');
const allPartWrappers = partFiles.map((p) => wrapperId(p.file));
const stateNames = ['neutral', ...EXPRS];

const animations = stateNames.map((state) => {
  const tracks = [
    { target: 'krueger_standing', property: 'y',
      keyframes: [{ frame: 0, value: 0 }, { frame: 120, value: 7, easing: 'ease-in-out' }, { frame: 240, value: 0, easing: 'ease-in-out' }] },
    { target: 'krueger_standing', property: 'rotation',
      keyframes: [{ frame: 0, value: 0 }, { frame: 120, value: 0.6, easing: 'ease-in-out' }, { frame: 240, value: 0, easing: 'ease-in-out' }] },
  ];
  for (const w of allPartWrappers) {
    const on = w.startsWith('k_' + state + '_') ? 1 : 0;
    tracks.push({ target: w, property: 'opacity',
      keyframes: [{ frame: 0, value: on }, { frame: 240, value: on }] });
  }
  return { name: state, fps: 60, duration: 240, loop: 'loop', tracks };
});

const inputs = stateNames.map((s) => ({ name: 'set' + s[0].toUpperCase() + s.slice(1), type: 'trigger' }));
const transitions = [{ from: 'entry', to: 'neutral' }];
for (const a of stateNames) {
  for (const b of stateNames) {
    if (a !== b) transitions.push({ from: a, to: b, condition: { input: 'set' + b[0].toUpperCase() + b.slice(1) } });
  }
}

const spec = {
  artboard: { name: 'krueger', width: 1024, height: 688 },
  imports,
  animations,
  stateMachine: { name: 'krueger_sm', inputs, states: stateNames.map((s) => ({ name: s, animation: s })), transitions },
};
writeFileSync(OUT_SPEC, JSON.stringify(spec, null, 1));
console.log('wrote', OUT_SPEC, '| parts:', partFiles.length, '| wrappers:', allPartWrappers.length);
console.log('part files:', partFiles.map((p) => p.file).join(', '));
