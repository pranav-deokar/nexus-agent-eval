// LLM router: OpenRouter free models (never paid) or any OpenAI-compatible local runtime (Ollama, llama.cpp, LM Studio).
// Quota-aware: per-minute and per-day budgets, response cache, bounded retries, ordered free-model fallback.
import { getDB } from './db.js';
import { env, sha256, sleep, now } from './util.js';

const OR = 'https://openrouter.ai/api/v1';
export const DEFAULT_FREE = [
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'qwen/qwen3-coder:free',
  'deepseek/deepseek-chat-v3.1:free',
  'meta-llama/llama-3.3-70b-instruct:free',
  'openai/gpt-oss-120b:free',
  'google/gemma-3-27b-it:free',
];

const state = { minute: [], cooldown: new Map(), freeList: null, freeListAt: 0 };
export const budget = () => ({ perMinute: Number(env('OPENROUTER_RPM', '18')), perDay: Number(env('OPENROUTER_DAILY_BUDGET', '45')), maxRetries: Number(env('LLM_MAX_RETRIES', '2')) });

export function providers() {
  const out = [];
  if (env('OPENROUTER_API_KEY')) out.push({ id: 'openrouter', label: 'OpenRouter (free models)', base: OR, key: env('OPENROUTER_API_KEY'), free: true });
  if (env('LOCAL_LLM_BASE_URL')) out.push({ id: 'local', label: 'Local runtime', base: env('LOCAL_LLM_BASE_URL').replace(/\/$/, ''), key: env('LOCAL_LLM_API_KEY', 'local'), free: true });
  return out;
}

// Only ever list/use models whose id ends in :free (or whose advertised prompt+completion price is exactly 0).
export async function freeModels(force = false) {
  if (!force && state.freeList && Date.now() - state.freeListAt < 3600_000) return state.freeList;
  try {
    const r = await fetch(OR + '/models', { headers: env('OPENROUTER_API_KEY') ? { Authorization: 'Bearer ' + env('OPENROUTER_API_KEY') } : {} });
    if (!r.ok) throw new Error('models ' + r.status);
    const j = await r.json();
    const list = j.data.filter((m) => m.id.endsWith(':free') || (Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0 && !m.id.includes('openrouter/auto')))
      .map((m) => ({ id: m.id, ctx: m.context_length, name: m.name, tools: (m.supported_parameters || []).includes('tools') }));
    state.freeList = list; state.freeListAt = Date.now();
    return list;
  } catch { return (state.freeList = DEFAULT_FREE.map((id) => ({ id, name: id }))); }
}

export function isFreeId(id) { return id.endsWith(':free') || id.startsWith('local/') || id.startsWith('ollama/'); }

async function usedToday(db) {
  const day = now().slice(0, 10);
  const rows = await db.list('usage', { where: { day, provider: 'openrouter' }, limit: 1 });
  return rows[0] || null;
}
async function bump(db, provider, patch) {
  const day = now().slice(0, 10);
  const row = (await db.list('usage', { where: { day, provider }, limit: 1 }))[0];
  if (row) await db.patch('usage', row.id, { requests: row.requests + (patch.requests || 0), errors: (row.errors || 0) + (patch.errors || 0), tokens: (row.tokens || 0) + (patch.tokens || 0), cached: (row.cached || 0) + (patch.cached || 0) });
  else await db.insert('usage', { day, provider, requests: patch.requests || 0, errors: patch.errors || 0, tokens: patch.tokens || 0, cached: patch.cached || 0 }, 'system');
}

export async function quotaStatus() {
  const db = getDB(), b = budget();
  const row = await usedToday(db);
  const cutoff = Date.now() - 60_000;
  state.minute = state.minute.filter((t) => t > cutoff);
  return { day: now().slice(0, 10), used_today: row?.requests || 0, daily_budget: b.perDay, errors_today: row?.errors || 0, cached_today: row?.cached || 0, used_last_minute: state.minute.length, per_minute: b.perMinute, providers: providers().map((p) => ({ id: p.id, label: p.label })), cooldowns: [...state.cooldown].filter(([, t]) => t > Date.now()).map(([m, t]) => ({ model: m, seconds: Math.ceil((t - Date.now()) / 1000) })) };
}

async function waitMinuteSlot(b) {
  for (;;) {
    const cutoff = Date.now() - 60_000;
    state.minute = state.minute.filter((t) => t > cutoff);
    if (state.minute.length < b.perMinute) return;
    await sleep(Math.min(5000, state.minute[0] + 60_000 - Date.now() + 50));
  }
}

export class BudgetExceeded extends Error {}

// chat({model, models?, messages, temperature, max_tokens, cache}) -> {text, model, usage, cached}
export async function chat({ model, fallback = [], messages, temperature = 0.2, max_tokens = 1200, cache = true, signal }) {
  const db = getDB(), b = budget();
  const key = sha256(JSON.stringify([model, messages, temperature, max_tokens]));
  if (cache && temperature <= 0.3) {
    const hit = (await db.list('usage', { where: { kind: 'cache', key }, limit: 1 }))[0];
    if (hit) { await bump(db, hit.provider, { cached: 1 }); return { text: hit.text, model: hit.model, usage: hit.usage, cached: true }; }
  }
  const chain = [model, ...fallback].filter(Boolean);
  let lastErr;
  for (const m of chain) {
    if (!isFreeId(m)) throw new Error(`refusing non-free model ${m}`);
    const local = m.startsWith('local/') || m.startsWith('ollama/');
    const prov = providers().find((p) => (local ? p.id === 'local' : p.id === 'openrouter'));
    if (!prov) { lastErr = new Error(local ? 'LOCAL_LLM_BASE_URL not set' : 'OPENROUTER_API_KEY not set'); continue; }
    if ((state.cooldown.get(m) || 0) > Date.now()) continue;
    for (let attempt = 0; attempt <= b.maxRetries; attempt++) {
      if (!local) {
        const used = (await usedToday(db))?.requests || 0;
        if (used >= b.perDay) throw new BudgetExceeded(`daily free-request budget reached (${used}/${b.perDay}). Raise OPENROUTER_DAILY_BUDGET only if your account allows it.`);
        await waitMinuteSlot(b);
        state.minute.push(Date.now());
      }
      let r;
      try {
        r = await fetch(prov.base + '/chat/completions', {
          method: 'POST', signal,
          headers: { Authorization: 'Bearer ' + prov.key, 'Content-Type': 'application/json', 'HTTP-Referer': env('PUBLIC_URL', 'http://localhost:8787'), 'X-Title': 'NEXUS' },
          body: JSON.stringify({ model: local ? m.replace(/^(local|ollama)\//, '') : m, messages, temperature, max_tokens }),
        });
      } catch (e) { lastErr = e; await bump(db, prov.id, { requests: local ? 0 : 1, errors: 1 }); await sleep(800 * (attempt + 1)); continue; }
      if (!local) await bump(db, prov.id, { requests: 1 });
      if (r.status === 429 || r.status >= 500) {
        const ra = Number(r.headers.get('retry-after')) || 4 * (attempt + 1);
        lastErr = new Error(`${m}: HTTP ${r.status}`);
        await bump(db, prov.id, { errors: 1 });
        if (attempt === b.maxRetries) state.cooldown.set(m, Date.now() + 90_000);
        else await sleep(Math.min(ra, 20) * 1000);
        continue;
      }
      if (r.status === 402 || r.status === 401 || r.status === 403) throw new Error(`${prov.id} rejected the request (${r.status}). Check the key and that the model is free.`);
      if (!r.ok) { lastErr = new Error(`${m}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`); break; }
      const j = await r.json();
      const text = j.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) { lastErr = new Error(`${m}: empty completion`); break; }
      const usage = j.usage || {};
      await bump(db, prov.id, { tokens: usage.total_tokens || 0 });
      if (cache && temperature <= 0.3) await db.insert('usage', { kind: 'cache', key, provider: prov.id, model: m, text, usage }, 'system');
      return { text, model: m, usage, cached: false };
    }
  }
  throw lastErr || new Error('no usable model');
}

export async function testConnection(model) {
  const t0 = Date.now();
  const r = await chat({ model, messages: [{ role: 'user', content: 'Reply with the single word: ok' }], max_tokens: 10, cache: false });
  return { ok: true, model: r.model, ms: Date.now() - t0, reply: r.text.slice(0, 40) };
}
