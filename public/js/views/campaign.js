import { h, mount, toggleGroup, busy, ago, pct } from '../dom.js';
import { get, job, post } from '../api.js';
import { FAMILY_NAMES, families, models as loadModels, status as loadStatus } from '../store.js';
import { toast, fail } from '../app.js';
import { stage, C } from '../gl/kit.js';
import { graphScene } from '../gl/graph.js';

function campModel(j) {
  const nodes = [], edges = []; if (!j) return { nodes, edges };
  const rounds = j.result?.rounds || [], live = ['queued', 'running'].includes(j.status), want = j.params?.rounds || rounds.length;
  nodes.push({ id: 'r', x: -1.6, y: 0, z: 0, size: 0.6, color: C.ion, title: 'campaign start', lines: [(j.params?.agents || []).map((a) => a.model).join(', ')] });
  for (let i = 0; i < Math.max(want, rounds.length); i++) {
    const r = rounds[i], x = i * 3.6 + 1.2, id = 'n' + i, frac = r && r.runs ? r.passed / r.runs : 0;
    nodes.push({ id, x, y: 0, z: 0, size: r ? 0.55 : 0.3, color: !r ? C.dim : frac > 0.66 ? C.pass : frac > 0.33 ? C.warn : C.fail, title: r ? `round ${r.round}` : `round ${i + 1} (waiting)`, lines: r ? [`${r.passed} of ${r.runs} runs passed`, `fitted on ${r.fit_n} earlier runs`] : [], kind: 'round' });
    edges.push({ a: i ? 'n' + (i - 1) : 'r', b: id, color: r ? C.ion : C.dim, alpha: r ? 0.9 : 0.35, flow: !!r || live, speed: 0.3 });
    (r?.targets || []).forEach((t, k, arr) => { const a = k / arr.length * Math.PI * 2 + i, tid = id + 't' + k, p = t.predicted ?? 0.5, near = 1 - Math.min(1, Math.abs(p - 0.5) * 2); nodes.push({ id: tid, x: x + Math.cos(a) * 1.3, y: Math.sin(a) * 1.3, z: Math.sin(a * 0.7) * 1.3, size: 0.12 + near * 0.16, color: near > 0.6 ? C.ion : 0x56696f, title: `${t.family}, difficulty ${t.difficulty}`, lines: [t.predicted != null ? `predicted pass probability ${Math.round(p * 100)}%` : 'no estimate yet', 'chosen because it is the most informative'], kind: 'target' }); edges.push({ a: id, b: tid, color: near > 0.6 ? C.ion : C.dim, alpha: 0.5, lift: 0.02 }); });
  }
  const last = Math.max(0, rounds.length - 1);
  return { nodes, edges, pulse: live ? 'n' + Math.min(rounds.length, Math.max(want, rounds.length) - 1) : null, fit: true };
}

export default async function campaign({ onLeave }) {
  const [fams, mods, st] = await Promise.all([families(), loadModels().catch(() => ({ free: [], defaults: [], providers: [] })), loadStatus(0)]);
  const free = [...new Set([...(mods.defaults || []), ...(mods.free || []).map((m) => m.id)])];
  const model = h('select', { id: 'cm' }, [...(mods.providers.includes('local') ? [h('option', { value: '__local' }, 'Local model')] : []), ...free.map((m) => h('option', { value: m }, m))]);
  const local = h('input', { type: 'text', placeholder: 'local/qwen2.5-coder:7b', style: { width: '13rem', display: mods.providers.includes('local') ? '' : 'none' }, 'aria-label': 'Local model name' });
  const agents = [];
  const chips = h('div', { class: 'chips' });
  const pc = () => mount(chips, agents.map((a, i) => h('button', { class: 'chip', 'aria-pressed': 'true', onclick: () => { agents.splice(i, 1); pc(); } }, a.model + ' ×')));
  const add = h('button', { class: 'btn', onclick: () => { const m = model.value === '__local' ? local.value.trim() : model.value; if (m && !agents.some((a) => a.model === m)) { agents.push({ type: 'llm', model: m, mode: 'oneshot', fallback: m.endsWith(':free') ? free.filter((x) => x !== m).slice(0, 2) : [] }); pc(); } } }, 'Add model');
  const famSel = toggleGroup(fams.map((f) => [f.id, FAMILY_NAMES[f.id] || f.id]), fams.map((f) => f.id), null, { multi: true });
  const rounds = h('input', { type: 'number', min: 1, max: 6, value: 2, id: 'cr', style: { width: '4rem' } }), per = h('input', { type: 'number', min: 1, max: 8, value: 3, id: 'cp', style: { width: '4rem' } });
  const go1 = h('button', { class: 'btn primary' }, 'Start campaign');
  go1.onclick = busy(go1, async () => { try { if (!agents.length) return toast('Add at least one model', 'err'); if (!st.providers.length) return toast('No LLM provider configured. See Settings.', 'err'); await job('campaign', { agents, rounds: +rounds.value, tasks_per_round: +per.value, families: famSel.get() }); toast('Campaign queued'); refresh(); } catch (e) { fail(e); } });
  const past = h('div'), q = h('div', { class: 'dim', style: { fontSize: '0.88rem' } }, `Budget today: ${st.quota.used_today} of ${st.quota.daily_budget} free requests used. One-request agents spend one request per task.`);
  let gl = null;
  async function refresh() {
    if (!past.isConnected) return;
    const js = (await get('/jobs')).filter((j) => j.type === 'campaign');
    const full = await Promise.all(js.slice(0, 4).map((j) => get('/jobs/' + j.id)));
    gl?.api?.setModel?.(campModel(full[0]));
    mount(past, full.length ? full.map((j) => h('div', { class: 'stack', style: { marginBottom: '1.6rem' } },
      h('div', { class: 'h3' }, h('i', { class: 'dot ' + (j.status === 'done' ? 'pass' : j.status === 'failed' ? 'fail' : j.status === 'running' ? 'run' : '') }), `${j.params.agents?.map((a) => a.model).join(', ')} · ${j.status}`, h('span', { class: 'dim', style: { fontWeight: 400 } }, '  ' + ago(j.created_at))),
      j.result?.rounds ? h('table', {}, h('thead', {}, h('tr', {}, ['Round', 'Aimed at', 'Passed', 'Fitted on'].map((x) => h('th', {}, x)))), h('tbody', {}, j.result.rounds.map((r) => h('tr', {}, h('td', {}, r.round), h('td', {}, r.targets.map((t) => `${FAMILY_NAMES[t.family] || t.family} d${t.difficulty}${t.predicted != null ? ` (p≈${pct(t.predicted)})` : ''}`).join(', ')), h('td', { class: 'num' }, `${r.passed}/${r.runs}`), h('td', { class: 'num dim' }, r.fit_n + ' runs'))))) : null,
      h('pre', { class: 'code', style: { maxHeight: '11rem' } }, (j.log || []).slice(-12).map((l) => l.m).join('\n') || '…'), j.error ? h('p', { class: 'fail' }, j.error) : null,
      ['queued', 'running'].includes(j.status) ? h('button', { class: 'btn danger', onclick: async () => { await post(`/jobs/${j.id}/cancel`); toast('Cancelling'); } }, 'Cancel') : null)) : h('p', { class: 'dim' }, 'No campaigns yet.'));
  }
  refresh(); const iv = setInterval(refresh, 3000); onLeave(() => clearInterval(iv));
  const host = h('section', { class: 'stage', 'aria-label': 'Campaign rounds as a 3D graph' }, h('div', { class: 'corners' }), h('div', { class: 'hud l' }, h('div', { class: 'kicker', 'data-a': '' }, 'research orchestration'), h('h1', { class: 'h1s', 'data-a': '' }, 'Campaign'), h('p', { class: 'lede', 'data-a': '' }, 'Let NEXUS decide what to test next. Each round it fits how hard every task family is for each agent, aims fresh tasks at the coin-flip frontier, runs them and refits. Rounds appear along the spine as they finish.')), h('div', { class: 'tools' }, h('button', { class: 'btn', onclick: () => gl?.reset() }, 'Reset view')));
  stage(host, graphScene({ nodes: [], edges: [] }, {}), { radius: 12, phi: 1.15, theta: 0.3, auto: 0.03, offsetX: 0.0, minR: 4, maxR: 50 }).then((s) => { gl = s; onLeave(s.stop); refresh(); });
  return h('div', {}, host,
    h('div', { class: 'sect stack' }, h('div', {}, h('div', { class: 'lbl' }, 'Models (free only)'), h('div', { class: 'row', style: { alignItems: 'center', margin: '0.3rem 0' } }, model, local, add), chips), h('div', {}, h('div', { class: 'lbl' }, 'Families to explore'), famSel), h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'cr' }, 'Rounds'), rounds), h('div', { class: 'field' }, h('label', { for: 'cp' }, 'New tasks per round'), per), go1), q),
    h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Campaigns')), past));
}
