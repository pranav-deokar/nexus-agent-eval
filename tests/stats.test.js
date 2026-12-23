import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wilson, mcnemar, fitAbility, pairedCompare } from '../src/analytics.js';

test('wilson interval brackets the estimate and stays in [0,1]', () => {
  const [lo, hi] = wilson(7, 10);
  assert.ok(lo < 0.7 && hi > 0.7 && lo >= 0 && hi <= 1);
  assert.deepEqual(wilson(0, 0), [0, 0]);
});
test('exact McNemar matches known values', () => {
  assert.equal(mcnemar(0, 0), 1);
  assert.ok(Math.abs(mcnemar(0, 5) - 0.0625) < 1e-9);
  assert.ok(Math.abs(mcnemar(3, 3) - 1) < 1e-9);
});
test('paired comparison counts discordant tasks', () => {
  const mk = (agent, id, ok) => ({ agent_label: agent, task_id: id, status: 'completed', reward: ok ? 1 : 0, family: 'f', difficulty: 3, spec_hash: 'x' });
  const A = [mk('a', 't1', 1), mk('a', 't2', 0), mk('a', 't3', 0)], B = [mk('b', 't1', 1), mk('b', 't2', 1), mk('b', 't3', 1)];
  const c = pairedCompare(A, B);
  assert.equal(c.n, 3); assert.equal(c.onlyB, 2); assert.equal(c.onlyA, 0); assert.equal(c.both, 1);
});
test('ability fit ranks a stronger agent above a weaker one', () => {
  const runs = [];
  for (let i = 0; i < 12; i++) for (const [a, p] of [['strong', i < 11], ['weak', i < 3]]) runs.push({ agent_label: a, agent: { type: 'llm' }, family: 'f', difficulty: 3, reward: p ? 1 : 0, status: 'completed' });
  const f = fitAbility(runs);
  assert.ok(f.theta.strong > f.theta.weak);
});
