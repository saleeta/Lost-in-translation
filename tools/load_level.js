/* Loads level files (browser scripts) into an isolated vm context that exposes only `window`
   (no require, process, module or other Node.js capabilities), with a timeout, never via eval.

   The vm module is not a security boundary on its own: if the host were to call methods on, or pass
   callbacks to, objects created inside the context (e.g. Array.prototype.flatMap overridden by the
   level file), the untrusted code could reach host functions and escape. The returned value is
   therefore a plain-data copy: the level globals are serialised to JSON inside the context (using
   references captured before any level code ran, under a timeout) and parsed in the host realm.
   Only JSON-representable data is returned; functions and RegExp values are not carried over. */
const fs = require('fs'), path = require('path'), vm = require('vm');

const INIT = `
var window = this;
(function (global) {
  const keys = Object.keys, stringify = JSON.stringify, push = Function.prototype.call.bind(Array.prototype.push),
        join = Function.prototype.call.bind(Array.prototype.join);
  Object.defineProperty(global, '__serializeLevelGlobals', {
    value: function () {
      const out = [];
      for (const k of keys(global)) {
        if (k === 'window' || k === '__serializeLevelGlobals') continue;
        let s;
        try { s = stringify(global[k]); } catch (e) { continue; }
        if (typeof s === 'string') push(out, stringify(k) + ':' + s);
      }
      return '{' + join(out, ',') + '}';
    },
    writable: false, configurable: false, enumerable: false
  });
})(this);
`;

function loadLevelScripts(root, files, timeout = 5000) {
  const sandbox = vm.createContext(Object.create(null));
  vm.runInContext(INIT, sandbox, { filename: 'level-init', timeout });
  for (const f of files)
    vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox, { filename: f, timeout });
  const json = vm.runInContext('__serializeLevelGlobals()', sandbox, { filename: 'level-serialize', timeout });
  if (typeof json !== 'string') throw new TypeError('level serialisation failed');
  return JSON.parse(json);
}

module.exports = { loadLevelScripts };
