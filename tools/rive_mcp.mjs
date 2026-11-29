#!/usr/bin/env node
// Minimal stdio client for rive-mcp-server (verified working via handshake).
// Usage: node tools/rive_mcp.mjs <tool> '<json-args>' [--save <outfile>]
// Env: RIVE_TIMEOUT_MS (default 120000)
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const [tool, argsJson, flag, outPath] = process.argv.slice(2);
if (!tool) { console.error('usage: rive_mcp.mjs <tool> <json> [--save <out>]'); process.exit(2); }
// '@path/to/args.json' reads the arguments from a file (large scene specs overflow the Windows command line)
const args = !argsJson ? {} : argsJson.startsWith('@') ? JSON.parse(readFileSync(argsJson.slice(1), 'utf8')) : JSON.parse(argsJson);
const saveTo = flag === '--save' ? outPath : null;
const timeout = Number(process.env.RIVE_TIMEOUT_MS || 120000);

const child = spawn('npx', ['-y', 'rive-mcp-server'], { cwd: process.cwd(), stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32' });
let buf = '';
let nextId = 1;
const pending = new Map();

// kill the whole tree: on Windows child.kill() only stops the npx shell and leaks the server's headless Chromium
function killTree() {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill();
}

function send(obj) { child.stdin.write(JSON.stringify(obj) + '\n'); }

child.stdout.on('data', (chunk) => {
  buf += chunk.toString('utf8');
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id != null && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

child.stderr.on('data', (d) => { const s = d.toString(); if (s.trim()) console.error('[rive]', s.trim().slice(0, 300)); });

function call(method, params) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, (msg) => {
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

const timer = setTimeout(() => { console.error('RIVE_TIMEOUT'); killTree(); process.exit(2); }, timeout);

try {
  await call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'deepcode', version: '1.0' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  if (tool === '_batch') {
    // args = [{tool, args, save?}, ...] — many calls through ONE server (one headless browser)
    for (const job of args) {
      const res = await call('tools/call', { name: job.tool, arguments: job.args });
      const text = (res.content || []).map((c) => c.text || '').join(' ').replace(/\s+/g, ' ').slice(0, 160);
      console.log(res.isError ? 'FAIL' : 'ok  ', job.tool, text);
      if (res.isError) process.exitCode = 1;
    }
  } else if (tool === '_list') {
    const res = await call('tools/list', {});
    console.log(JSON.stringify(res.tools, null, 2));
  } else {
    const res = await call('tools/call', { name: tool, arguments: args });
    const contents = res.content || [];
    let wrote = false;
    const images = contents.filter((c) => c.type === 'image' && c.data);
    images.forEach((c, i) => {
      if (!saveTo) return;
      // several frames (e.g. riv_play_state_machine captures) → name_0.png, name_1.png, ...
      const out = images.length > 1 ? saveTo.replace(/(\.png)?$/, `_${i}.png`) : saveTo;
      writeFileSync(out, Buffer.from(c.data, 'base64'));
      console.log('saved-image', out);
      wrote = true;
    });
    const text = contents.map((c) => c.text || '').join('\n');
    if (text) {
      const tPath = saveTo ? saveTo + '.txt' : null;
      if (tPath) { writeFileSync(tPath, text); console.log('saved-text', tPath); }
      else console.log(text);
      wrote = true;
    }
    if (!wrote && saveTo) console.log('(no content saved)');
    if (res.isError) process.exitCode = 1;
  }
} catch (e) {
  console.error('ERR', e.message);
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  killTree();
  setTimeout(() => process.exit(), 30);
}
