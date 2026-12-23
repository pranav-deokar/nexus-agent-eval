// Tests the LLM-agent plumbing (request building, JSON parsing, file writes, verification, budget accounting)
// against a local OpenAI-compatible stub. The stub replays the reference solution; this says nothing about real model quality.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os'; import fs from 'node:fs'; import path from 'node:path';

let stub, hits = 0, script = [];
before(async () => {
  stub = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      hits++; const { model } = JSON.parse(b);
      const text = script.length ? script.shift() : '{"action":"done"}';
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ model, choices: [{ message: { role: 'assistant', content: text } }], usage: { total_tokens: 42 } }));
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  process.env.LOCAL_LLM_BASE_URL = `http://127.0.0.1:${stub.address().port}/v1`;
  process.env.NEXUS_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nx-g-')), 'g.db');
});
after(() => stub.close());

async function evaluate(agent, task) {
  const { getDB } = await import('../src/db.js');
  const { enqueue, runJob } = await import('../src/jobs.js');
  const db = getDB();
  const gen = await enqueue('local', 'generate', { families: [task.family], count: 1, seed: task.seed, difficulty: task.difficulty });
  await runJob(gen, 't');
  const t = (await db.list('tasks', { owner: 'local', limit: 5 }))[0];
  const ev = await enqueue('local', 'evaluate', { task_ids: [t.id], agents: [agent], experiment: 'stub' });
  await runJob(ev, 't');
  const full = await db.get('tasks', t.id);
  const run = (await db.list('runs', { owner: 'local', where: { task_id: t.id }, limit: 5 }))[0];
  return { full, run };
}

test('one-shot agent: reply is parsed, files written, hardened verifier decides', { timeout: 200_000 }, async () => {
  const { generateTask } = await import('../src/engine/core.js');
  const task = await generateTask('duration', 21, 2);
  script = [JSON.stringify({ files: task.oracle })];
  const { run } = await evaluate({ type: 'llm', model: 'local/stub', mode: 'oneshot' }, { family: 'duration', seed: 21, difficulty: 2 });
  assert.equal(run.reward, 1, JSON.stringify(run).slice(0, 400));
  assert.equal(run.requests, 1);
});

test('one-shot agent: garbage reply is a protocol error, not a pass', { timeout: 200_000 }, async () => {
  script = ['I am sorry, here is some prose and no JSON.'];
  const { run } = await evaluate({ type: 'llm', model: 'local/stub', mode: 'oneshot' }, { family: 'semver', seed: 22, difficulty: 2 });
  assert.equal(run.reward, 0);
  assert.match(run.failure_class, /protocol|no_attempt|error/);
});

test('react agent: write then done', { timeout: 200_000 }, async () => {
  const { generateTask } = await import('../src/engine/core.js');
  const task = await generateTask('intervals', 23, 2);
  const [p, c] = Object.entries(task.oracle)[0];
  script = [JSON.stringify({ action: 'bash', command: 'ls' }), JSON.stringify({ action: 'write', path: p, content: c }), '{"action":"done"}'];
  const { run } = await evaluate({ type: 'llm', model: 'local/stub', mode: 'react' }, { family: 'intervals', seed: 23, difficulty: 2 });
  assert.equal(run.reward, 1, JSON.stringify(run).slice(0, 400));
});
