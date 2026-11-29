/* Loads level files (browser scripts) into an isolated vm context that exposes only `window`
   (no require, process, module or other Node.js capabilities), with a timeout, never via eval. */
const fs = require('fs'), path = require('path'), vm = require('vm');

function loadLevelScripts(root, files, timeout = 5000) {
  const sandbox = vm.createContext(Object.create(null));
  vm.runInContext('var window = this;', sandbox);
  for (const f of files)
    vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox, { filename: f, timeout });
  return sandbox.window;
}

module.exports = { loadLevelScripts };
