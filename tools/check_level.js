/* Level checker: run `node tools/check_level.js`
   1. Assets: every pre-planned file exists and is a valid SVG.
   2. Language: every character line uses only German from this level
      (words in the lesson's dialogue/answers + a small A1/A2 core list). */
const fs = require('fs'), path = require('path');
const { loadLevelScripts } = require('./load_level');
const ROOT = path.resolve(__dirname, '..');
// Level files are browser scripts: loaded in an isolated vm context (see load_level.js), never via eval.
const win = loadLevelScripts(ROOT, ['content/de-a2-bakery.js', 'content/de-a2-bakery.cast.js', 'content/de-a2-bakery.assets.js']);
const L = win.LESSON_DE_A2_BAKERY, C = win.CAST_DE_A2_BAKERY, A = win.ASSETS_DE_A2_BAKERY;
let problems = 0; const bad = m => { problems++; console.log('  ✗ ' + m); };

console.log('Assets');
const files = [A.backdrop.file, ...Object.values(A.props)];
for (const c of Object.values(A.cast)) { c.expressions.forEach(e => files.push(c.dir + e + '.svg')); if (c.boss) files.push(c.boss); }
const standing = new Set(Object.values(L.scene.cast).flatMap(c => [c.standing, c.bossForm?.svg]).filter(Boolean));
files.push(...standing);
for (const f of files) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) { bad('missing ' + f); continue; }
  const s = fs.readFileSync(p, 'utf8');
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(s) || /<script|on\w+\s*=/i.test(s)) bad('not a clean SVG: ' + f);
  if (standing.has(f) && !/<!--[^>]*\b(shoe|boot|sneaker|foot|feet|sole)\b[^>]*-->/i.test(s)) bad('missing footwear: ' + f);
}
console.log(`  ${files.length} files checked`);

console.log('Language (level words only)');
const words = t => (t.toLowerCase().match(/\p{L}+/gu) || []);
const vocab = new Set();
const add = t => words(t).forEach(w => vocab.add(w));
const steps = [...L.quests.flatMap(q => q.steps), ...Object.values(L.boss.phases).flatMap(p => p.steps)];
steps.forEach(s => {
  (s.npc || []).forEach(n => add(n.text));
  (s.choices || []).forEach(c => add(c.t));
  if (s.note) add(s.note.text); if (s.sentence) add(s.sentence); if (s.answer) add(s.answer); if (s.model) add(s.model); if (typeof s.say === 'string') add(s.say);
});
[...L.intro, ...L.outro, ...L.boss.intro, L.boss.victory, L.boss.defeat].forEach(n => add(n.text));
[...L.boss.taunts, ...L.boss.jonas].forEach(add);
Object.values(L.scene.props).forEach(p => add(p.label));
// core A1/A2 words a learner at this level knows anyway
('ich du er sie es wir ihr sie mein dein sein ihr unser kein keine nicht ja nein bitte danke und oder aber ' +
 'der die das den dem ein eine einen hier da so sehr nur noch schon auch immer heute morgen gut schlecht ' +
 'ist sind bin bist hat habe haben hast gibt sein machen mache macht möchte möchten sind sicher was wer wie wo ' +
 'in an auf mit bei von zu für dass einer einem lustig kalt schnell langsam alles einfach vielleicht wow oh haha ' +
 'hallo tschüss schade super genau richtig weiter einmal frühstück hunger profi popcorn hole sport gemacht verkaufen tag ' +
 'sprich flüssig stopp sauberer satz war englisch deutsch hört ' +
 'natürlich toll interessant niemand fast nur überraschung auto ' +
 'wirklich lärm laut klar frage prüfung kaffeeklatsch meiner englisch mutig raus warte')
  .split(' ').forEach(w => vocab.add(w));

let checked = 0;
for (const [who, c] of Object.entries(C.cast))
  for (const [sit, bank] of Object.entries(c.lines))
    for (const text of bank) {
      checked++;
      const unknown = words(text.replace(/\{item\}/g, '')).filter(w => !vocab.has(w));
      if (unknown.length) bad(`${who}.${sit}: "${text}"  → not in level: ${[...new Set(unknown)].join(', ')}`);
    }
console.log(`  ${checked} character lines checked against ${vocab.size} level words`);
console.log(problems ? `\n${problems} problem(s)` : '\nAll good.');
process.exitCode = problems ? 1 : 0;
