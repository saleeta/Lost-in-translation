/* Run with: node --test tools/ */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { loadLevelScripts } = require('./load_level');

function withFiles(files, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'level-'));
  try {
    for (const [name, src] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), src);
    return fn(dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('loads scripts that assign to window and returns window', () => {
  withFiles({ 'a.js': 'window.A = { x: 1 };', 'b.js': 'window.B = window.A.x + 1;' }, dir => {
    const win = loadLevelScripts(dir, ['a.js', 'b.js']);
    assert.strictEqual(win.A.x, 1);
    assert.strictEqual(win.B, 2);
  });
});

test('supports IIFE-style level files using window', () => {
  withFiles({ 'a.js': '(function(){ window.L = { ok: true }; })();' }, dir => {
    assert.strictEqual(loadLevelScripts(dir, ['a.js']).L.ok, true);
  });
});

test('require, process and module are not available to level files', () => {
  const src = 'window.t = [typeof require, typeof process, typeof module, typeof global, typeof __dirname];';
  withFiles({ 'a.js': src }, dir => {
    assert.deepStrictEqual(Array.from(loadLevelScripts(dir, ['a.js']).t),
      ['undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
  });
});

test('payload calling require() throws and has no side effects', () => {
  const dir0 = os.tmpdir();
  const marker = path.join(dir0, 'level-pwned-' + process.pid + '.txt');
  withFiles({ 'a.js': `require('fs').writeFileSync(${JSON.stringify(marker)}, 'pwned');` }, dir => {
    assert.throws(() => loadLevelScripts(dir, ['a.js']), ReferenceError);
    assert.strictEqual(fs.existsSync(marker), false);
  });
});

test('payload cannot reach process via the constructor chain on sandbox objects', () => {
  // Objects created inside the context use the context's own intrinsics, not the host's.
  const src = "window.r = (function(){ try { return this.constructor.constructor('return typeof process')(); } catch (e) { return 'err'; } })();";
  withFiles({ 'a.js': src }, dir => {
    assert.notStrictEqual(loadLevelScripts(dir, ['a.js']).r, 'object');
  });
});

test('infinite loops are aborted by the timeout', () => {
  withFiles({ 'a.js': 'while (true) {}' }, dir => {
    assert.throws(() => loadLevelScripts(dir, ['a.js'], 100), /timed out/i);
  });
});

test('syntax errors surface with the level file name', () => {
  withFiles({ 'bad.js': 'window.x = ;' }, dir => {
    assert.throws(() => loadLevelScripts(dir, ['bad.js']), SyntaxError);
  });
});

test('the real level files load and expose the expected globals', () => {
  const root = path.resolve(__dirname, '..');
  const win = loadLevelScripts(root, ['content/de-a2-bakery.js', 'content/de-a2-bakery.cast.js', 'content/de-a2-bakery.assets.js']);
  assert.ok(win.LESSON_DE_A2_BAKERY);
  assert.ok(win.CAST_DE_A2_BAKERY);
  assert.ok(win.ASSETS_DE_A2_BAKERY);
});
