import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.NEXUS_DB_PATH = ':memory:';
const { isFreeId, chat } = await import('../src/llm.js');

test('only free or local model ids are accepted', () => {
  assert.ok(isFreeId('meta-llama/llama-3.3-70b-instruct:free'));
  assert.ok(isFreeId('local/qwen2.5-coder:7b'));
  assert.ok(!isFreeId('openai/gpt-4o'));
  assert.ok(!isFreeId('anthropic/claude-3.5-sonnet'));
});
test('a paid model is refused before any request is made', async () => {
  delete process.env.OPENROUTER_API_KEY;
  await assert.rejects(chat({ model: 'openai/gpt-4o', messages: [{ role: 'user', content: 'hi' }] }), /free|paid|not allowed/i);
});
