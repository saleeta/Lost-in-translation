/* Level checker: run `npm --prefix tools ci --ignore-scripts`, then `npm --prefix tools run check:level`
   1. Assets: every pre-planned file exists and is a valid SVG.
   2. Language: every character line uses only German from this level
      (words in the lesson's dialogue/answers + a small A1/A2 core list). */
const fs = require('fs'), path = require('path');
const acorn = require('acorn');
const ROOT = fs.realpathSync(path.resolve(__dirname, '..'));

// Browser code stays executable in the app. The checker accepts only data nodes.
function readData(node, constants = new Map()){
  if(node?.type === 'Literal') return node.regex ? null : node.value;
  if(node?.type === 'Identifier' && constants.has(node.name)) return constants.get(node.name);
  if(node?.type === 'ArrayExpression') return node.elements.map(item=>readData(item, constants));
  if(node?.type === 'ObjectExpression'){
    return Object.fromEntries(node.properties.map(property=>{
      if(property.type!=='Property' || property.computed || property.method || property.kind!=='init')
        throw new Error('Expected a static data property');
      const key = property.key.type==='Identifier' ? property.key.name : property.key.value;
      return [key, readData(property.value, constants)];
    }));
  }
  if(node?.type === 'UnaryExpression' && node.operator==='-' && typeof node.argument.value==='number') return -node.argument.value;
  if(node?.type === 'BinaryExpression' && node.operator==='+'){
    const left = readData(node.left, constants), right = readData(node.right, constants);
    if(typeof left==='string' && typeof right==='string') return left+right;
  }
  throw new Error('Expected a data literal or known string constant');
}

function contentAssignment(file, name){
  const pathname = path.join(ROOT, 'content', file);
  if(fs.realpathSync(pathname)!==pathname) throw new Error(`Expected a local content file: ${file}`);
  const source = fs.readFileSync(pathname, 'utf8');
  const parsed = acorn.parse(source, {ecmaVersion:'latest'});
  const assignment = parsed.body.find(statement=>{
    const expr = statement.expression;
    return expr?.type==='AssignmentExpression' && expr.operator==='=' && expr.left.type==='MemberExpression' &&
      !expr.left.computed && expr.left.object.name==='window' && expr.left.property.name===name;
  });
  if(!assignment) throw new Error(`Missing ${name} in ${file}`);
  return assignment.expression.right;
}

function readDeclarations(wrapper, names){
  if(wrapper.type!=='CallExpression' || wrapper.callee.type!=='FunctionExpression' || wrapper.arguments.length)
    throw new Error('Expected a lesson data wrapper');
  const declarations = new Map(wrapper.callee.body.body.filter(statement=>statement.type==='VariableDeclaration' && statement.kind==='const')
    .flatMap(statement=>statement.declarations).filter(node=>node.id.type==='Identifier').map(node=>[node.id.name, node.init]));
  const values = new Map();
  for(const name of names) values.set(name, readData(declarations.get(name), values));
  return Object.fromEntries(values);
}

const L = readDeclarations(contentAssignment('de-a2-bakery.js', 'LESSON_DE_A2_BAKERY'), ['P','scene','note','quests','intro','outro','boss']);
const C = readDeclarations(contentAssignment('de-a2-bakery.cast.js', 'CAST_DE_A2_BAKERY'), ['cast']);
const assets = contentAssignment('de-a2-bakery.assets.js', 'ASSETS_DE_A2_BAKERY');
if(assets.type!=='ObjectExpression') throw new Error('Expected an asset manifest object');
const A = readData({...assets, properties:assets.properties.filter(p=>['backdrop','cast','props'].includes(p.key?.name))});
const assetRoot = path.join(ROOT, 'assets');

function readAsset(file){
  if(typeof file!=='string' || !/^assets\/(?:[\w.-]+\/)*[\w.-]+\.svg$/.test(file) || file.split('/').some(part=>part.startsWith('.')))
    throw new Error('invalid asset path');
  const resolved = fs.realpathSync(path.join(ROOT, file));
  const relative = path.relative(assetRoot, resolved);
  if(!relative || relative==='..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative) || !fs.statSync(resolved).isFile())
    throw new Error('asset is outside the asset directory');
  return fs.readFileSync(resolved, 'utf8');
}
let problems = 0; const bad = m => { problems++; console.log('  ✗ ' + m); };

console.log('Assets');
const files = [A.backdrop.file, ...Object.values(A.props)];
for (const c of Object.values(A.cast)) { c.expressions.forEach(e => files.push(c.dir + e + '.svg')); if (c.boss) files.push(c.boss); }
const standing = new Set(Object.values(L.scene.cast).flatMap(c => [c.standing, c.bossForm?.svg]).filter(Boolean));
files.push(...standing);
for (const f of files) {
  let s;
  try { s = readAsset(f); }
  catch(error){ bad(error.code==='ENOENT' ? 'missing '+f : 'invalid asset: '+f); continue; }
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
[...L.boss.taunts.flat().map(taunt=>taunt.text), ...L.boss.jonas].forEach(add);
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
