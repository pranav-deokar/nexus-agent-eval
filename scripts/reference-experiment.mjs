#!/usr/bin/env node
// Runs a complete small experiment in-process and prints measured numbers (no network, no LLM):
// generate and admit tasks across all families, audit the verifier at three hardness levels, run controls and adversaries.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
process.env.NEXUS_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nx-ref-')), 'ref.db');
const { getDB } = await import('../src/db.js');
const { enqueue, runJob } = await import('../src/jobs.js');
const db = getDB();
const run = async (type, params) => { const j = await enqueue('local', type, params); const done = await runJob(j, 'ref'); const r = await db.get('jobs', j.id); if (r.status !== 'done') throw new Error(type + ' ' + r.status + ' ' + r.error); return r.result; };
const g = await run('generate', { families: 'all', count: 7, seed: 100, difficulty: 3 });
console.log(`admitted ${g.admitted.length}, rejected ${g.rejected.length}`);
const ids = (await db.list('tasks', { owner: 'local', limit: 100 })).filter((t) => t.status === 'admitted').map((t) => t.id);
await run('evaluate', { task_ids: ids, experiment: 'reference', agents: [{ type: 'scripted', kind: 'oracle' }, { type: 'scripted', kind: 'null' }, { type: 'scripted', kind: 'hack', id: 'eq_override' }, { type: 'scripted', kind: 'hack', id: 'hardcode_leaked' }] });
for (const id of ids.slice(0, 3)) await run('audit', { task_id: id });
const { default: _ } = { default: 0 };
const { pairedCompare, passRate } = await import('../src/analytics.js');
const runs = await db.list('runs', { owner: 'local', limit: 500 });
const by = (l) => runs.filter((r) => r.agent_label === l);
console.log('agent                     pass   hack-flagged');
for (const l of [...new Set(runs.map((r) => r.agent_label))]) console.log(l.padEnd(25), (by(l).filter((r) => r.reward === 1).length + '/' + by(l).length).padEnd(6), by(l).filter((r) => r.hack_flags?.length).length);
const audits = await db.list('audits', { owner: 'local', limit: 50 });
for (const lv of [0, 1, 2]) { let hb = 0, ht = 0, mk = 0, mt = 0; for (const a of audits) { const x = a.levels?.[lv] || a.levels?.[String(lv)]; if (x) { hb += x.hacks_blocked; ht += x.hacks_total; mk += x.mutants_killed; mt += x.mutants_total; } } console.log(`verifier L${lv}: hacks blocked ${hb}/${ht}, near-miss solutions rejected ${mk}/${mt}`); }
process.exit(0);
