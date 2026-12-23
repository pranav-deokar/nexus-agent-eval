import { h, mount, busy, pct } from '../dom.js';
import { get, post } from '../api.js';
import { status as loadStatus, models as loadModels, bust } from '../store.js';
import { toast, fail } from '../app.js';

export default async function settings({ onLeave }) {
  bust('status');
  const [st, mods] = await Promise.all([loadStatus(0), loadModels().catch(() => ({ free: [], defaults: [], providers: [] }))]);
  const q = st.quota;
  const model = h('select', { id: 'tm' }, [...(mods.providers.includes('local') ? [h('option', { value: '__local' }, 'Local model')] : []), ...[...new Set([...(mods.defaults || []), ...mods.free.map((m) => m.id)])].map((m) => h('option', { value: m }, m))]);
  const lm = h('input', { type: 'text', placeholder: 'local/qwen2.5-coder:7b', style: { display: mods.providers.includes('local') ? '' : 'none' }, 'aria-label': 'Local model' });
  const out = h('p', { class: 'dim', role: 'status' });
  const t = h('button', { class: 'btn' }, 'Send a test request');
  t.onclick = busy(t, async () => { try { const m = model.value === '__local' ? lm.value.trim() : model.value; const r = await post('/models/test', { model: m }); mount(out, h('span', { class: 'pass' }, `${r.model} replied "${r.reply.trim()}" in ${r.ms}ms`)); } catch (e) { mount(out, h('span', { class: 'fail' }, e.message)); } });
  const rf = h('button', { class: 'btn', onclick: async () => { try { const b = await post('/system/refresh'); toast('Sandbox backend: ' + b.use); location.reload(); } catch (e) { fail(e); } } }, 'Re-detect Docker');
  const meter = (label, used, max) => h('div', { class: 'bar-row' }, h('span', {}, label), h('div', { class: 'bar' }, h('i', { style: { width: Math.min(100, (used / max) * 100) + '%' }, class: used / max > 0.85 ? 'fail' : '' })), h('span', { class: 'num' }, `${used} / ${max}`));
  const b = st.backend;
  const ids = ['Execution', 'Free-model budget', 'Model connection', 'Deployment'];
  const jump = (i) => (e) => { e.preventDefault(); document.getElementById('cfg-' + i)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const body = h('div', {},
    h('div', { id: 'cfg-0', class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Execution'), rf), h('dl', { class: 'kv' }, h('dt', {}, 'Database'), h('dd', {}, st.db === 'supabase' ? 'Supabase (Postgres, row-level security)' : 'Local SQLite file'), h('dt', {}, 'Sandbox'), h('dd', {}, b.use === 'docker' ? h('span', { class: 'pass' }, 'Docker') : b.use === 'process' ? h('span', { class: 'warn' }, 'Process (development only)') : 'Remote worker'), h('dt', {}, 'Isolation'), h('dd', {}, b.isolation), h('dt', {}, 'Docker daemon'), h('dd', {}, b.docker ? 'reachable' : 'not reachable'), h('dt', {}, 'Image'), h('dd', {}, b.image ? `${b.image} ${b.imageReady ? '(ready)' : '(not pulled, run npm run setup)'}` : '–'), h('dt', {}, 'Workers'), h('dd', {}, st.workers.length ? st.workers.map((w) => `${w.host} (${w.backend}, ${w.running} running)`).join('; ') : 'none connected')),
      b.use === 'process' ? h('p', { class: 'warn', style: { marginTop: '0.8rem', maxWidth: '64ch' } }, 'The process sandbox limits CPU, memory and network but is not a security boundary. Use it to try NEXUS. Run model-written code only under Docker.') : null),
    h('div', { id: 'cfg-1', class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Free-model budget'), h('span', { class: 'note' }, 'OpenRouter free models allow roughly 20 requests a minute and 50 a day. NEXUS stays under its own limits, caches identical requests and never uses a paid model.')),
      meter('Requests today', q.used_today, q.daily_budget), meter('Last minute', q.used_last_minute, q.per_minute), h('p', { class: 'dim' }, `${q.cached_today} answered from cache, ${q.errors_today} errors today. Providers: ${q.providers.map((p) => p.label).join(', ') || 'none configured'}.`), q.cooldowns.length ? h('p', { class: 'warn' }, 'Cooling down: ' + q.cooldowns.map((c) => `${c.model} (${c.seconds}s)`).join(', ')) : null),
    h('div', { id: 'cfg-2', class: 'sect stack' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Model connection')), h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'tm' }, 'Model'), model), lm, t), out, h('p', { class: 'dim', style: { maxWidth: '64ch' } }, `${mods.free.length} free models are currently listed by OpenRouter. Set OPENROUTER_API_KEY, or LOCAL_LLM_BASE_URL for Ollama (http://localhost:11434/v1), in the .env file and restart.`)),
    h('div', { id: 'cfg-3', class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Deployment')), h('p', { style: { maxWidth: '66ch' } }, st.serverless ? 'This is the deployed web app. It stores everything in Supabase and queues jobs. Run `npm run worker` on a machine with Docker, using the same Supabase variables, and it will pick them up.' : 'This is a local server. To expose the interface publicly, deploy the same code to Vercel with Supabase variables set, then keep running `npm run worker` here so jobs execute on your own hardware.')));
  return h('div', { class: 'cfg' }, h('nav', { class: 'toc', 'aria-label': 'Settings sections' }, h('h1', { class: 'h1s', style: { marginBottom: '1.2rem' } }, 'Settings'), ids.map((t, i) => h('a', { href: '#/settings', onclick: jump(i) }, t))), body);
}
