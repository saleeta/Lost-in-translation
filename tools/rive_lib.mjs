// Shared helpers for the Rive character builders (rive_build_*.mjs).
// Scenes are plain riv_create specs; this file only removes the repetition:
// keyframe tracks, centered imports, path vertex morph tracks, state-machine wiring.
import { readFileSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';

export const FPS = 60;

/* ---------- keyframes ---------- */
// k([[frame, value, easing?], ...]) -> keyframes array
export const k = (pairs) => pairs.map(([frame, value, easing]) => (easing ? { frame, value, easing } : { frame, value }));
// a constant value held for the whole animation
export const hold = (value, dur) => k([[0, value], [dur, value]]);
export const track = (target, property, keyframes) => ({ target, property, keyframes });
export const colorTrack = (target, color, dur) =>
  ({ target, property: 'fillColor', keyframes: [{ frame: 0, color }, { frame: dur, color }] });

// seamless loop of a sine-ish wobble: base -> base+amp -> base -> base-amp -> base
export function wobble(base, amp, dur, cycles = 1, ease = 'ease-in-out') {
  const out = [[0, base]];
  const step = dur / (cycles * 4);
  for (let c = 0; c < cycles; c++) {
    const f0 = c * step * 4;
    out.push([Math.round(f0 + step), base + amp, ease], [Math.round(f0 + 2 * step), base, ease],
      [Math.round(f0 + 3 * step), base - amp, ease], [Math.round(f0 + 4 * step), base, ease]);
  }
  return k(out);
}
// rapid shake: alternating +amp/-amp every `every` frames
export function shake(base, amp, dur, every = 4) {
  const out = [[0, base]];
  let s = 1;
  for (let f = every; f < dur; f += every) { out.push([f, base + s * amp, 'linear']); s = -s; }
  out.push([dur, base, 'linear']);
  return k(out);
}

/* ---------- geometry ---------- */
// straight-vertex polygon / polyline from [[x,y],...]
export const pts = (list) => list.map(([x, y]) => ({ x, y }));
// smooth closed/open path through points (Catmull-Rom -> mirrored cubic handles)
export function smooth(list, closed = true, tension = 1 / 6) {
  const n = list.length;
  return list.map(([x, y], i) => {
    const endpoint = !closed && (i === 0 || i === n - 1);
    if (endpoint) return { x, y };
    const p = list[(i - 1 + n) % n], q = list[(i + 1) % n];
    const dx = q[0] - p[0], dy = q[1] - p[1];
    return { x, y, cubic: { rotation: (Math.atan2(dy, dx) * 180) / Math.PI, distance: Math.hypot(dx, dy) * tension } };
  });
}
// spiky star (flames, hair, aura) — deterministic jitter so rebuilds are stable
export function spikes({ count, inner, outer, jitter = 0, startDeg = -90, sweepDeg = 360, seed = 1, squashY = 1 }) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const out = [];
  const closedRing = sweepDeg >= 360;
  const steps = closedRing ? count * 2 : count * 2 + 1;
  for (let i = 0; i < steps; i++) {
    const t = closedRing ? i / (count * 2) : i / (count * 2);
    const a = ((startDeg + t * sweepDeg) * Math.PI) / 180;
    const r = i % 2 === 0 ? inner * (1 - jitter * 0.3 * rnd()) : outer * (1 - jitter * rnd());
    out.push([+(Math.cos(a) * r).toFixed(2), +(Math.sin(a) * r * squashY).toFixed(2)]);
  }
  return out;
}

/* ---------- imports ---------- */
export function fragBBox(specPath) {
  const f = JSON.parse(readFileSync(specPath, 'utf8'));
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  for (const s of f.shapes) {
    for (const sp of s.subpaths || [{ points: s.points || [] }]) {
      for (const p of sp.points) {
        a = Math.min(a, s.x + p.x); c = Math.max(c, s.x + p.x);
        b = Math.min(b, s.y + p.y); d = Math.max(d, s.y + p.y);
      }
    }
  }
  return { minX: a, minY: b, maxX: c, maxY: d, w: c - a, h: d - b, cx: (a + c) / 2, cy: (b + d) / 2, shapes: f.shapes };
}
// Import a fragment so that its visual center sits on a pivot group: animate the group's
// scale/rotation and the art turns around its own middle. `size` = longest side in px.
export function centeredImport(scene, { id, spec, parent, x, y, size, scale, opacity, scaleX, scaleY, z }) {
  const bb = fragBBox(spec);
  const s = scale ?? size / Math.max(bb.w, bb.h);   // size = longest side in px
  scene.groups.push({ id, x, y, ...(parent ? { parent } : {}), ...(opacity !== undefined ? { opacity } : {}),
    ...(scaleX !== undefined ? { scaleX } : {}), ...(scaleY !== undefined ? { scaleY } : {}) });
  scene.imports.push({ spec, id: id + '_art', parent: id, x: -bb.cx * s, y: -bb.cy * s, scale: s, ...(z !== undefined ? { z } : {}) });
  return { bb, s };
}

/* ---------- path vertex morphs ---------- */
// keys every vertex of a straight-vertex polygon to `shapePts` (same count as the base)
export function morphTracks(id, shapePts, dur) {
  const out = [];
  shapePts.forEach(([x, y], i) => {
    out.push(track(`${id}#p0_${i}`, 'x', hold(x, dur)), track(`${id}#p0_${i}`, 'y', hold(y, dur)));
  });
  return out;
}

/* ---------- state machine ---------- */
export const cap = (s) => s[0].toUpperCase() + s.slice(1);
// one layer where any trigger set<State> crossfades into that state from anywhere
export function triggerLayer(name, states, blendMs = 180, entry = states[0]) {
  return {
    name,
    states: states.map((s) => ({ name: s, animation: s })),
    transitions: [{ from: 'entry', to: entry },
      ...states.map((s) => ({ from: 'any', to: s, durationMs: blendMs, condition: { input: 'set' + cap(s) } }))],
  };
}

/* ---------- build ---------- */
export function newScene(artboard) {
  return { artboard, groups: [], shapes: [], imports: [], animations: [] };
}
export function writeSpec(path, scene) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(scene, null, 1));
}
// compile spec -> .riv through rive-mcp (validated with the official runtime)
export function compile(specPath, rivPath, previewTime = 1) {
  const argsPath = specPath.replace(/\.json$/, '.args.json');
  writeFileSync(argsPath, JSON.stringify({ outPath: rivPath, scene: JSON.parse(readFileSync(specPath, 'utf8')), previewTime }));
  const r = spawnSync(process.execPath, ['tools/rive_mcp.mjs', 'riv_create', '@' + argsPath, '--save', rivPath.replace(/\.riv$/, '.frame.png')],
    { encoding: 'utf8', env: { ...process.env, RIVE_TIMEOUT_MS: '300000' } });
  const txt = (r.stdout || '') + (r.stderr || '');
  console.log(txt.split('\n').filter((l) => !/server started/.test(l)).slice(0, 12).join('\n'));
  for (const f of [argsPath, rivPath.replace(/\.riv$/, '.frame.png.txt')]) { try { unlinkSync(f); } catch { /* noop */ } }
  return r.status === 0;
}
