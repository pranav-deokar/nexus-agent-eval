import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import os from 'node:os'; import fs from 'node:fs'; import path from 'node:path';

const port = 18000 + Math.floor(Math.random() * 1000), B = `http://127.0.0.1:${port}/api`;
let srv, token;
const call = async (p, o = {}) => { const r = await fetch(B + p, { ...o, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(o.headers || {}) } }); return { status: r.status, body: await r.json().catch(() => null) }; };

before(async () => {
  srv = spawn('node', ['src/main.js'], { env: { ...process.env, PORT: String(port), NEXUS_ACCESS_KEY: 'test-key-123', NEXUS_DB_PATH: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nx-a-')), 'a.db'), SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(B + '/config')).ok) return; } catch {} await new Promise((r) => setTimeout(r, 200)); }
  throw new Error('server did not start');
});
after(() => srv?.kill());

test('protected routes reject anonymous callers', async () => {
  assert.equal((await call('/tasks')).status, 401);
  assert.equal((await call('/status')).status, 401);
});
test('wrong key is refused, right key works', async () => {
  assert.equal((await call('/auth/login', { method: 'POST', body: JSON.stringify({ key: 'nope' }) })).status, 401);
  const r = await call('/auth/login', { method: 'POST', body: JSON.stringify({ key: 'test-key-123' }) });
  assert.equal(r.status, 200); token = r.body.token;
  assert.equal((await call('/tasks')).status, 200);
});
test('job lifecycle: generate task, it is admitted and listed', { timeout: 240_000 }, async () => {
  const j = (await call('/jobs', { method: 'POST', body: JSON.stringify({ type: 'generate', params: { families: ['duration'], count: 1, seed: 9, difficulty: 2 } }) })).body;
  let s;
  for (let i = 0; i < 200; i++) { await new Promise((r) => setTimeout(r, 1000)); s = (await call('/jobs/' + j.id)).body; if (['done', 'failed'].includes(s.status)) break; }
  assert.equal(s.status, 'done', s.error);
  assert.equal((await call('/tasks')).body.filter((t) => t.status === 'admitted').length, 1);
});
test('security headers and unknown job types', async () => {
  const r = await fetch(`http://127.0.0.1:${port}/`);
  assert.ok(r.headers.get('content-security-policy'));
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await call('/jobs', { method: 'POST', body: JSON.stringify({ type: 'rm -rf', params: {} }) })).status, 400);
});
test('path traversal is not served', async () => {
  const r = await fetch(`http://127.0.0.1:${port}/..%2f..%2fpackage.json`);
  assert.notEqual(r.status, 200);
});
