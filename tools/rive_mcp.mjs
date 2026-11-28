#!/usr/bin/env node
// Minimal stdio client for rive-mcp-server (verified working via handshake).
// Usage: node tools/rive_mcp.mjs <tool> '<json-args>' [--save <outfile>]
// Env: RIVE_TIMEOUT_MS (default 120000)
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const [tool, argsJson, flag, outPath] = process.argv.slice(2);
if (!tool) { console.error('usage: rive_mcp.mjs <tool> <json> [--save <out>]'); process.exit(2); }
const args = argsJson ? JSON.parse(argsJson) : {};
const saveTo = flag === '--save' ? outPath : null;
const timeout = Number(process.env.RIVE_TIMEOUT_MS || 120000);

const child = spawn('npx', ['-y', 'rive-mcp-server'], { cwd: process.cwd(), stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32' });
let buf = '';
let nextId = 1;
const pending = new Map();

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

const timer = setTimeout(() => { console.error('RIVE_TIMEOUT'); child.kill(); process.exit(2); }, timeout);

try {
  await call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'deepcode', version: '1.0' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  if (tool === '_list') {
    const res = await call('tools/list', {});
    console.log(JSON.stringify(res.tools, null, 2));
  } else {
    const res = await call('tools/call', { name: tool, arguments: args });
    const contents = res.content || [];
    let wrote = false;
    for (const c of contents) {
      if (c.type === 'image' && c.data && saveTo) {
        writeFileSync(saveTo, Buffer.from(c.data, 'base64'));
        console.log('saved-image', saveTo);
        wrote = true;
      }
    }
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
  child.kill();
  setTimeout(() => process.exit(), 30);
}
