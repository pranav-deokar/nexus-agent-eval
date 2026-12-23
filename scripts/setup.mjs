#!/usr/bin/env node
// One-time setup: checks the toolchain, writes .env, prepares the sandbox image, runs a real end-to-end self-test.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const ok = (m) => console.log('  ok  ' + m), warn = (m) => console.log('  !!  ' + m), step = (m) => console.log('\n' + m);

step('Checking Node and Python');
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) { console.error(`  Node ${process.versions.node} is too old. NEXUS needs 22.13 or newer (https://nodejs.org).`); process.exit(1); }
ok('Node ' + process.versions.node);
const py = spawnSync('python3', ['--version'], { encoding: 'utf8' });
if (py.status !== 0) { console.error('  python3 not found. Install Python 3.9+ (WSL: sudo apt install python3).'); process.exit(1); }
ok(py.stdout.trim());

step('Writing .env');
if (!fs.existsSync('.env')) {
  const key = crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync('.env', fs.readFileSync('.env.example', 'utf8').replace(/^NEXUS_ACCESS_KEY=.*$/m, 'NEXUS_ACCESS_KEY=' + key));
  ok('created .env with a new access key: ' + key);
} else ok('.env already exists, left unchanged');

step('Checking Docker');
const dk = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 15000 });
if (dk.status === 0) {
  ok('Docker ' + dk.stdout.trim());
  const img = (fs.readFileSync('.env', 'utf8').match(/^NEXUS_IMAGE=(.+)$/m) || [, 'python:3.12-slim'])[1].trim();
  if (spawnSync('docker', ['image', 'inspect', img]).status !== 0) { console.log('  pulling ' + img + ' …'); const p = spawnSync('docker', ['pull', img], { stdio: 'inherit' }); p.status === 0 ? ok('image ready') : warn('could not pull ' + img); } else ok('image ' + img + ' present');
} else warn('Docker is not reachable. NEXUS will use the process sandbox, which is for development only. Install Docker Desktop (WSL2 backend) before running model-written code.');

step('Self-test: generate a task, admit it, verify the reference solution, confirm an empty attempt fails');
process.env.NEXUS_DB_PATH = path.join(fs.mkdtempSync('/tmp/nx-setup-'), 't.db');
const { generateTask, newSandbox, setupWorkspace, verifyFiles, backend } = await import('../src/engine/core.js');
const { admitTask } = await import('../src/engine/audit.js');
const t = await generateTask('duration', 7, 3);
const adm = await admitTask(t, { repair: true });
if (!adm.admitted) { console.error('  admission failed: ' + adm.reasons.join('; ')); process.exit(1); }
ok(`task admitted by the gate (backend: ${backend().use})`);
const sp = adm.spec || t.spec;
const good = await verifyFiles(t, { ...t.files, ...t.oracle }, 2, { spec: sp });
const none = await verifyFiles(t, t.files, 2, { spec: sp });
if (good.measured !== 1 || none.measured !== 0) { console.error('  self-test failed', good.measured, none.measured); process.exit(1); }
ok('reference passes the hardened verifier, empty attempt fails');

console.log('\nReady. Start with:  npm start     then open http://localhost:8787 and sign in with the key in .env');
console.log('Optional: add OPENROUTER_API_KEY (free models only) or LOCAL_LLM_BASE_URL to .env to run LLM agents.');
process.exit(0);
