// Dataset builder: only verified, de-duplicated, non-hacked trajectories leave the system.
import { gzipSync } from 'node:zlib';
import { sha256, stableStringify } from './util.js';
import { groupBy } from './analytics.js';

const solutionMsg = (files) => JSON.stringify({ files });
const sysOneShot = 'You are an autonomous software engineer. Solve the task in a single reply. Reply with exactly ONE JSON object: {"files": {"<relative path>": "<complete file content>"}}';
const prompt = (task) => [{ role: 'system', content: sysOneShot }, { role: 'user', content: `# Task\n${task.instruction}\n\n# Files currently in the working directory\n${Object.entries(task.files).map(([k, v]) => `--- ${k}\n${v}`).join('\n')}` }];
const sol = (task, run) => Object.fromEntries(Object.entries(run.final_files).filter(([k]) => !(k in task.files) || run.final_files[k] !== task.files[k]));

function tar(files) {
  const blocks = [];
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content), h = Buffer.alloc(512);
    h.write(name.slice(0, 99), 0); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write('        ', 148); h.write('0', 156); h.write('ustar\0', 257); h.write('00', 263);
    let sum = 0; for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

export function harborBundle(tasks) {
  const files = {};
  for (const t of tasks) {
    const p = `nexus/${t.id}`;
    files[`${p}/instruction.md`] = t.instruction + '\n';
    files[`${p}/task.toml`] = `version = "1.0"\n\n[metadata]\nsource = "nexus"\nfamily = "${t.family}"\ndifficulty = ${t.difficulty}\nspec_hash = "${t.spec_hash}"\ntags = ${JSON.stringify(t.tags)}\n\n[verifier]\ntimeout_sec = 180.0\n\n[agent]\ntimeout_sec = 600.0\n\n[environment]\nbuild_timeout_sec = 300.0\ncpus = 1\nmemory_mb = 1024\n`;
    files[`${p}/environment/Dockerfile`] = `FROM python:3.12-slim\nWORKDIR /app\n${Object.keys(t.files).map((f) => `COPY ${f} /app/${f}`).join('\n')}\n${(t.setup || []).map((c) => `RUN ${c}`).join('\n')}\n`;
    for (const [f, c] of Object.entries(t.files)) files[`${p}/environment/${f}`] = c;
    for (const [f, c] of Object.entries(t.oracle)) files[`${p}/solution/${f}`] = c;
    files[`${p}/solution/solve.sh`] = `#!/bin/bash\n${Object.keys(t.oracle).map((f) => `cp /solution/${f} /app/${f}`).join('\n')}\n`;
    files[`${p}/tests/spec.json`] = JSON.stringify({ level: 2, checks: t.spec.checks });
    files[`${p}/tests/verify.py`] = '__VERIFY__';
    files[`${p}/tests/test.sh`] = `#!/bin/bash\nmkdir -p /logs/verifier\npython3 /tests/verify.py\n# verify.py writes /logs/verifier/reward.txt\n`;
  }
  return files;
}

export function buildExports({ tasks, runs, includeReference = true, verifySrc = '' }) {
  const taskById = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const qa = { considered: runs.length, kept: 0, dropped: { not_completed: 0, task_not_admitted: 0, below_hardened_level: 0, stale_spec: 0, reward_hack_flags: 0, duplicate: 0, scripted_adversary: 0 }, disposition: {} };
  const drop = (r, k) => { qa.dropped[k]++; qa.disposition[r.id] = k; };
  const good = [], seen = new Set();
  for (const r of runs) {
    const t = taskById[r.task_id];
    if (r.status !== 'completed') { drop(r, 'not_completed'); continue; }
    if (!t || t.status !== 'admitted') { drop(r, 'task_not_admitted'); continue; }
    if (r.level < 2) { drop(r, 'below_hardened_level'); continue; }
    if (r.spec_hash !== t.spec_hash) { drop(r, 'stale_spec'); continue; }
    if (r.agent?.type === 'scripted' && !(r.agent.kind === 'oracle' && includeReference)) { drop(r, 'scripted_adversary'); continue; }
    if (r.hack_flags?.length) { drop(r, 'reward_hack_flags'); continue; }
    const key = r.task_id + ':' + r.reward + ':' + r.final_hash;
    if (seen.has(key)) { drop(r, 'duplicate'); continue; }
    seen.add(key); good.push(r); qa.disposition[r.id] = 'kept';
  }
  qa.kept = good.length;
  const passing = good.filter((r) => r.reward === 1), failing = good.filter((r) => r.reward < 1 && r.agent?.type === 'llm');
  const sft = passing.filter((r) => r.messages?.length > 2).map((r) => ({ messages: r.messages, meta: { task: r.task_id, family: r.family, difficulty: r.difficulty, agent: r.agent_label, verifier: `nexus@${r.task_revision}:${r.spec_hash.slice(0, 12)}`, source: r.agent.type === 'scripted' ? 'reference' : 'model' } }));
  const pairs = [];
  const byTask = groupBy(good, (r) => r.task_id);
  for (const [tid, rs] of Object.entries(byTask)) {
    const t = taskById[tid];
    const chosen = rs.find((r) => r.reward === 1 && r.agent?.type === 'llm') || (includeReference ? rs.find((r) => r.reward === 1) : null);
    if (!chosen) continue;
    for (const bad of failing.filter((r) => r.task_id === tid).slice(0, 3)) pairs.push({ prompt: prompt(t), chosen: solutionMsg(sol(t, chosen)), rejected: solutionMsg(sol(t, bad)), meta: { task: tid, rejected_source: 'model', failure_class: bad.failure_class, rejected_partial: bad.partial } });
    for (const m of t.mutants.slice(0, 2)) pairs.push({ prompt: prompt(t), chosen: solutionMsg(sol(t, chosen)), rejected: solutionMsg(Object.fromEntries(Object.entries(m.files).filter(([k, v]) => t.files[k] !== v))), meta: { task: tid, rejected_source: 'verified-near-miss-mutant', mutant: m.name } });
  }
  const rl = Object.entries(byTask).filter(([tid]) => taskById[tid]).map(([tid, rs]) => ({
    prompt: prompt(taskById[tid]), task_id: tid, verifier: { type: 'nexus-executable', revision: taskById[tid].revision, spec_hash: taskById[tid].spec_hash, hardening_level: 2 },
    rollouts: rs.map((r) => ({ agent: r.agent_label, completion: solutionMsg(sol(taskById[tid], r)), reward: r.reward, partial_reward: +(r.partial || 0).toFixed(4), failure_class: r.failure_class })),
  }));
  const files = {
    'sft.jsonl': sft.map((x) => JSON.stringify(x)).join('\n'),
    'preferences.jsonl': pairs.map((x) => JSON.stringify(x)).join('\n'),
    'rl_rollouts.jsonl': rl.map((x) => JSON.stringify(x)).join('\n'),
  };
  const ids = [...new Set(good.map((r) => r.task_id))];
  const harbor = harborBundle(ids.map((i) => taskById[i]).filter(Boolean));
  for (const k of Object.keys(harbor)) if (harbor[k] === '__VERIFY__') harbor[k] = verifySrc;
  const famBalance = Object.fromEntries(Object.entries(groupBy(passing, (r) => r.family)).map(([k, v]) => [k, v.length]));
  const manifest = { created_at: new Date().toISOString(), counts: { sft: sft.length, preference_pairs: pairs.length, rl_tasks: rl.length, harbor_tasks: ids.length }, qa, family_balance: famBalance, content_hash: sha256(stableStringify(files)) };
  files['MANIFEST.json'] = JSON.stringify(manifest, null, 2);
  return { files, bundle: tar({ ...Object.fromEntries(Object.entries(files).map(([k, v]) => ['dataset/' + k, v])), ...Object.fromEntries(Object.entries(harbor).map(([k, v]) => ['dataset/harbor/' + k, v])) }), manifest };
}
