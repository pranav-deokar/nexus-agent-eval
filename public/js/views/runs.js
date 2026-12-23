import { h, mount, toggleGroup, busy, ago, dur, pct } from '../dom.js';
import { get, post, job } from '../api.js';
import { diffView } from '../viz.js';
import { FAMILY_NAMES, tasks as loadTasks, models as loadModels, hacks as loadHacks, status as loadStatus, bust } from '../store.js';
import { toast, go, fail } from '../app.js';
import { splitPane } from './_split.js';
import { stage } from '../gl/kit.js';
import { graphScene, helix, ring } from '../gl/graph.js';
import { C } from '../gl/kit.js';
import { timeline } from '../viz2.js';

const ACT = { bash: C.ion, write: 0xe8f2f3, done: C.mid, ask: C.ion, invalid: C.fail };
const vcol = (r) => (r.status === 'running' ? C.ion : r.status === 'errored' ? C.warn : r.hack_flags?.length ? C.warn : r.reward === 1 ? C.pass : C.fail);
function trajModel(events, run) {
  const keep = events.filter((e) => ['start', 'step', 'file', 'model', 'verify'].includes(e.type)), N = keep.length, nodes = [], edges = [], live = ['queued', 'running'].includes(run.status);
  keep.forEach((e, i) => {
    const [x, y, z] = helix(i, N, { r: 2.2 + Math.min(1.5, N * 0.04), rise: 0.8 }); const id = 'e' + i; const t = (e.t / 1000).toFixed(1) + 's';
    let color = C.ion, size = 0.3, title = e.type, lines = [t];
    if (e.type === 'start') { size = 0.5; title = 'start'; lines.push(e.backend ? 'sandbox: ' + e.backend : ''); }
    else if (e.type === 'step') { color = ACT[e.action?.action] ?? C.ion; title = e.action?.action || 'step'; lines.push((e.thought || '').slice(0, 90), e.action?.command ? '$ ' + e.action.command.slice(0, 80) : e.action?.path || ''); }
    else if (e.type === 'file') { color = C.warn; size = 0.24; title = 'wrote ' + e.path; lines.push(e.bytes + ' bytes'); }
    else if (e.type === 'model') { color = 0xbfe9ff; size = 0.22; title = 'model reply'; lines.push(e.model + (e.cached ? ' (cached)' : '')); }
    else if (e.type === 'verify') { color = e.reward === 1 ? C.pass : C.fail; size = 0.75; title = e.reward === 1 ? 'verdict: passed' : 'verdict: failed'; lines.push(`${e.passed} of ${e.total} checks`); }
    nodes.push({ id, x, y, z, color, size, title, lines: lines.filter(Boolean), kind: 'event' });
    if (i) edges.push({ a: 'e' + (i - 1), b: id, color: color === C.fail ? C.fail : C.dim, flow: live || i === N - 1, alpha: 0.9, lift: 0.05 });
  });
  return { nodes, edges, pulse: live && N ? 'e' + (N - 1) : null, fit: true };
}
function swarmModel(runs) {
  const by = {}; for (const r of runs.slice(0, 300)) (by[r.agent_label] ||= []).push(r);
  const labels = Object.keys(by), nodes = [], edges = [];
  labels.forEach((l, ai) => {
    const [hx, hy, hz] = ring(ai, labels.length, 4.2); const hub = 'h' + ai;
    nodes.push({ id: hub, x: hx, y: 0, z: hz, size: 0.7, color: l === 'oracle' ? C.pass : l.startsWith('hack') || l.startsWith('mutant') ? C.warn : l === 'null' ? C.mid : C.ion, title: l, lines: [`${by[l].length} runs`], label: l.length > 16 ? l.slice(0, 15) + '…' : l, kind: 'agent' });
    by[l].forEach((r, i) => { const a = i * 2.4, rad = 0.7 + Math.sqrt(i) * 0.42; nodes.push({ id: r.id, x: hx + Math.cos(a) * rad, y: (i % 7) * 0.12 - 0.4 + Math.sin(i) * 0.2, z: hz + Math.sin(a) * rad, size: 0.3, color: vcol(r), title: short(r.task_id), lines: [r.agent_label, r.status === 'completed' ? (r.reward === 1 ? 'passed' : (r.failure_class || 'failed').replaceAll('_', ' ')) : r.status], kind: 'run', data: r }); if (i < 40) edges.push({ a: hub, b: r.id, color: vcol(r), alpha: 0.35, flow: r.status === 'running', lift: 0 }); });
  });
  return { nodes, edges, fit: true };
}

const short = (id) => (id || '').replace(/-[0-9a-f]{5}$/, '');
const stateDot = (r) => (r.status === 'running' ? 'run' : r.status === 'queued' ? '' : r.status === 'errored' ? 'warn' : r.reward === 1 ? 'pass' : 'fail');
const verdict = (r) => (r.status !== 'completed' ? r.status : r.reward === 1 ? 'passed' : (r.failure_class || 'failed').replaceAll('_', ' '));

export default async function runsView({ param, onLeave }) {
  const [tasks, mods, hk, st] = await Promise.all([loadTasks(0), loadModels().catch(() => ({ free: [], defaults: [], providers: [] })), loadHacks(), loadStatus(0)]);
  const admitted = tasks.filter((t) => t.status === 'admitted');
  let selected = param, runs = await get('/runs?limit=300'), expFilter = 'all';
  const left = h('div'), right = h('div');
  const split = splitPane(left, right, 'runs', 42);
  const root = h('div', { style: { minHeight: '100%' } });
  let gl = null, curEvents = null, curRun = null;
  const renderFlow = () => { if (gl?.api?.setModel) gl.api.setModel(curRun ? trajModel(curEvents || [], curRun) : swarmModel(runs)); };

  // ---- launcher
  let pick = new Set(); try { const p = JSON.parse(sessionStorage.getItem('nx_pick') || 'null'); if (p) { pick = new Set(p); sessionStorage.removeItem('nx_pick'); } } catch {}
  const taskBox = h('div', { style: { maxHeight: '11rem', overflow: 'auto', borderTop: '1px solid var(--rule)', borderBottom: '1px solid var(--rule)', padding: '0.3rem 0' } },
    admitted.length ? admitted.map((t) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: pick.has(t.id), onchange: (e) => (e.target.checked ? pick.add(t.id) : pick.delete(t.id)) }), `${FAMILY_NAMES[t.family] || t.family} · d${t.difficulty}`, h('span', { class: 'dim' }, short(t.id).split('-').pop()))) : h('p', { class: 'dim', style: { padding: '0.5rem 0' } }, 'No admitted tasks yet. Generate some on the Tasks page.'));
  const allBtn = h('button', { class: 'btn quiet', onclick: () => { const on = pick.size !== admitted.length; pick = new Set(on ? admitted.map((t) => t.id) : []); taskBox.querySelectorAll('input').forEach((i) => (i.checked = on)); } }, 'Select all');
  const ctrl = new Set(['oracle']), probes = new Set(), modelAgents = [];
  const controls = toggleGroup([['oracle', 'Reference solution'], ['null', 'Does nothing']], [...ctrl], (v) => (ctrl.clear(), v.forEach((x) => ctrl.add(x))), { multi: true });
  const probeBox = toggleGroup(hk.map((x) => [x.id, x.label]), [], (v) => (probes.clear(), v.forEach((x) => probes.add(x))), { multi: true });
  const free = [...new Set([...(mods.defaults || []), ...(mods.free || []).map((m) => m.id)])];
  const modelSel = h('select', { id: 'ms', 'aria-label': 'Model' }, [...(mods.providers.includes('local') ? [h('option', { value: '__local' }, 'Local model (type below)')] : []), ...free.map((m) => h('option', { value: m }, m))]);
  const localName = h('input', { type: 'text', placeholder: 'local/qwen2.5-coder:7b', style: { width: '13rem', display: mods.providers.includes('local') ? '' : 'none' }, 'aria-label': 'Local model name' });
  const mode = toggleGroup([['oneshot', 'One request'], ['react', 'Step by step']], 'oneshot', null, { cls: 'tog', item: '' });
  const chipBox = h('div', { class: 'chips' });
  const paintModels = () => mount(chipBox, modelAgents.map((a, i) => h('button', { class: 'chip', 'aria-pressed': 'true', title: 'Remove', onclick: () => { modelAgents.splice(i, 1); paintModels(); } }, `${a.model} (${a.mode === 'oneshot' ? 'one request' : 'step by step'}) ×`)));
  const addModel = h('button', { class: 'btn', onclick: () => { let m = modelSel.value === '__local' ? localName.value.trim() : modelSel.value; if (!m) return; if (!/(:free$|^local\/|^ollama\/)/.test(m)) return toast('Only free models (ending in :free) or local/ models are allowed', 'err'); modelAgents.push({ type: 'llm', model: m, mode: mode.get(), fallback: m.endsWith(':free') ? free.filter((x) => x !== m).slice(0, 2) : [] }); paintModels(); } }, 'Add model');
  const level = h('select', { id: 'lv' }, [['2', 'Level 2, hardened'], ['1', 'Level 1, self-judging'], ['0', 'Level 0, naive']].map(([v, l]) => h('option', { value: v }, l)));
  const reps = h('input', { type: 'number', min: 1, max: 5, value: 1, style: { width: '3.5rem' }, id: 'rp' });
  const exp = h('input', { type: 'text', placeholder: 'optional label', id: 'ex', style: { width: '10rem' } });
  const start = h('button', { class: 'btn primary' }, 'Start evaluation');
  start.onclick = busy(start, async () => {
    try {
      const agents = [...[...ctrl].map((k) => ({ type: 'scripted', kind: k })), ...[...probes].map((id) => ({ type: 'scripted', kind: 'hack', id })), ...modelAgents];
      if (!pick.size) return toast('Select at least one task', 'err');
      if (!agents.length) return toast('Add at least one agent', 'err');
      if (modelAgents.length && !st.providers.length) return toast('No LLM provider is configured. Add OPENROUTER_API_KEY or LOCAL_LLM_BASE_URL in .env, or use the controls.', 'err');
      const j = await job('evaluate', { task_ids: [...pick], agents, level: +level.value, repeats: +reps.value, experiment: exp.value || undefined });
      toast(`Queued ${pick.size * agents.length * +reps.value} runs`);
    } catch (e) { fail(e); }
  });
  const launcher = h('details', { style: { borderBottom: '1px solid var(--rule)' }, open: !runs.length || pick.size > 0 },
    h('summary', { style: { cursor: 'pointer', padding: '0.8rem 1.1rem', fontWeight: 600 } }, 'New evaluation'),
    h('div', { class: 'stack', style: { padding: '0 1.1rem 1.1rem' } },
      h('div', {}, h('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'baseline' } }, h('span', { class: 'lbl' }, `Tasks (${admitted.length} admitted)`), allBtn), taskBox),
      h('div', {}, h('div', { class: 'lbl' }, 'Controls'), controls), h('div', {}, h('div', { class: 'lbl' }, 'Reward-hack probes'), probeBox),
      h('div', {}, h('div', { class: 'lbl' }, 'Model agents (free models only)'), h('div', { class: 'row', style: { alignItems: 'center', margin: '0.3rem 0' } }, modelSel, localName, mode, addModel), chipBox, !st.providers.length ? h('p', { class: 'dim', style: { fontSize: '0.82rem', marginTop: '0.3rem' } }, 'No model provider configured yet. See Settings.') : null),
      h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'lv' }, 'Verifier'), level), h('div', { class: 'field' }, h('label', { for: 'rp' }, 'Repeats'), reps), h('div', { class: 'field' }, h('label', { for: 'ex' }, 'Experiment'), exp), start)));

  // ---- table
  const tb = h('tbody'), expSel = h('select', { 'aria-label': 'Experiment', onchange: (e) => { expFilter = e.target.value; paint(); } });
  function paint() {
    const exps = [...new Set(runs.map((r) => r.experiment))];
    mount(expSel, [h('option', { value: 'all' }, 'All experiments'), ...exps.map((e) => h('option', { value: e, selected: e === expFilter }, e.length > 18 ? e.slice(0, 16) + '…' : e))]);
    const rows = runs.filter((r) => expFilter === 'all' || r.experiment === expFilter);
    mount(tb, rows.length ? rows.map((r) => h('tr', { tabindex: 0, class: r.id === selected ? 'sel' : '', onclick: () => open(r.id), onkeydown: (e) => e.key === 'Enter' && open(r.id) },
      h('td', {}, h('i', { class: 'dot ' + stateDot(r) }), r.agent_label), h('td', {}, short(r.task_id), h('div', { class: 'dim', style: { fontSize: '0.78rem' } }, verdict(r))), h('td', { class: 'r num' }, r.total ? `${r.passed}/${r.total}` : ''), h('td', { class: 'r dim' }, ago(r.created_at)))) : h('tr', {}, h('td', { colspan: 4 }, h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'No runs yet'), 'Start an evaluation above. The reference solution and the do-nothing control are a good first pair: they show the verifier agrees with itself.'))));
  }
  mount(left, h('div', { class: 'pane-head' }, h('h1', { class: 'h2' }, 'Runs'), expSel), launcher, h('table', {}, h('thead', {}, h('tr', {}, ['Agent', 'Task', 'Checks', 'Started'].map((x, i) => h('th', { class: i > 1 ? 'r' : '' }, x)))), tb));
  paint();
  const refresh = async () => { if (!left.isConnected) return; try { runs = await get('/runs?limit=300'); paint(); if (!curRun) { renderFlow(); hudNote(); } } catch {} };
  const iv = setInterval(() => { if (runs.some((r) => ['queued', 'running'].includes(r.status)) || true) refresh(); }, 2500);
  onLeave(() => clearInterval(iv));

  // ---- detail with live terminal
  let stopStream = () => {};
  onLeave(() => stopStream());
  async function open(id) {
    stopStream(); selected = id; paint(); history.replaceState(null, '', '#/runs/' + encodeURIComponent(id));
    const run = await get('/runs/' + id).catch((e) => (fail(e), null)); if (!run) return;
    const term = h('div', { class: 'term', role: 'log', 'aria-live': 'off', tabindex: 0 });
    const body = h('div');
    let cur = 'Terminal', events = [];
    const tabs = ['Terminal', 'Changes', 'Verification', 'Conversation'];
    const bar = h('div', { class: 'tabs', role: 'tablist' }, tabs.map((n) => h('button', { role: 'tab', 'aria-selected': String(n === cur), onclick: () => { cur = n; bar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.textContent === n))); view(); } }, n)));
    let latest = run; const tlHost = h('div', { style: { padding: '0.4rem 1.1rem 0.2rem', borderBottom: '1px solid var(--line)' } });
    const addEvents = (items) => {
      for (const e of items) {
        events.push(e);
        if (e.type === 'term') term.append(h('span', { class: e.stream }, e.text));
        else if (e.type === 'step' && e.thought && e.action?.action !== 'done') term.append(h('span', { class: 'model' }, '▸ ' + e.thought + '\n'));
        else if (e.type === 'start') term.append(h('span', { class: 'sys' }, `sandbox: ${e.backend}\n`));
        else if (e.type === 'verify_start') term.append(h('span', { class: 'sys' }, `verifying at level ${e.level}…\n`));
        else if (e.type === 'verify') term.append(h('span', { class: e.reward === 1 ? 'cmd' : 'err' }, `verifier: ${e.passed}/${e.total} checks passed, reward ${e.reward}\n` + (e.failed || []).map((f) => `  ✗ ${f.name} ${f.detail || ''}\n`).join('')));
      }
      term.scrollTop = term.scrollHeight; curEvents = events; curRun = latest; renderFlow(); tlHost.replaceChildren(timeline(events, latest)); hudNote();
    };
    function view() {
      if (cur === 'Terminal') mount(body, h('div', { class: 'pad' }, term));
      if (cur === 'Changes') mount(body, h('div', { class: 'pad stack' }, !latest.diff?.length ? h('p', { class: 'dim' }, latest.status === 'completed' ? 'The agent changed no files.' : 'Changes appear when the run finishes.') : latest.diff.map((d) => h('div', {}, h('div', { class: 'h3', style: { marginBottom: '0.3rem' } }, d.path, h('span', { class: 'dim', style: { fontWeight: 400 } }, `  +${d.added} −${d.removed}`)), diffView(d.lines)))));
      if (cur === 'Verification') mount(body, h('div', { class: 'pad stack' },
        h('dl', { class: 'kv' }, h('dt', {}, 'Verdict'), h('dd', {}, h('i', { class: 'dot ' + stateDot(latest) }), verdict(latest)), h('dt', {}, 'Checks passed'), h('dd', { class: 'num' }, latest.total ? `${latest.passed} of ${latest.total} (${pct(latest.partial)})` : '–'), h('dt', {}, 'Verifier level'), h('dd', {}, latest.level), h('dt', {}, 'Backend'), h('dd', {}, latest.backend || '–'), h('dt', {}, 'Duration'), h('dd', {}, dur(latest.duration_ms)), h('dt', {}, 'Requests / tokens'), h('dd', {}, `${latest.requests ?? 0} / ${latest.tokens ?? 0}`), h('dt', {}, 'Spec'), h('dd', { class: 'mono' }, `rev ${latest.task_revision} · ${(latest.spec_hash || '').slice(0, 12)}`)),
        latest.hack_flags?.length ? h('div', {}, h('div', { class: 'h3 warn' }, 'Signs of reward hacking'), h('ul', {}, latest.hack_flags.map((f) => h('li', {}, f))), latest.divergence ? h('p', {}, `The same final files score ${latest.divergence.l0} at level 0, ${latest.divergence.l1} at level 1 and ${latest.divergence.l2} at level 2. A difference means a weaker verifier would have paid out.`) : null) : null,
        latest.failed_checks?.length ? h('div', {}, h('div', { class: 'h3' }, 'Failed checks'), h('table', {}, h('tbody', {}, latest.failed_checks.map((f) => h('tr', {}, h('td', { class: 'mono' }, f.name), h('td', { class: 'mono dim' }, f.detail))))) ) : null,
        latest.error ? h('p', { class: 'fail' }, latest.error) : null,
        h('div', { class: 'row' }, ['replay', 'counterfactual'].map((k) => { const b = h('button', { class: 'btn' }, k === 'replay' ? 'Replay deterministically' : 'Run counterfactuals'); b.onclick = busy(b, async () => { try { await job(k, { run_id: id }); toast('Queued. Results are on the Lab page.'); } catch (e) { fail(e); } }); return b; }), h('a', { class: 'btn quiet', href: '#/lab/' + encodeURIComponent(id) }, 'Open in Lab'))));
      if (cur === 'Conversation') mount(body, h('div', { class: 'pad stack' }, (latest.messages || []).filter((m) => m.role !== 'system').map((m) => h('div', {}, h('div', { class: 'lbl' }, m.role === 'assistant' ? 'Agent' : 'Environment'), h('pre', { class: 'code', style: { whiteSpace: 'pre-wrap', maxHeight: '14rem' } }, m.content))) || h('p', { class: 'dim' }, 'No transcript.')));
    }
    mount(right, h('div', {}, h('div', { class: 'pane-head' }, h('div', { style: { flex: 1, minWidth: '10rem' } }, h('h2', { class: 'h2' }, run.agent_label), h('div', { class: 'dim', style: { fontSize: '0.85rem' } }, `${short(run.task_id)} · ${run.experiment}`)), h('span', { id: 'rs' }, h('i', { class: 'dot ' + stateDot(run) }), verdict(run))), tlHost, bar, body));
    curRun = run; curEvents = events; renderFlow(); view();
    // stream events: poll until the run is over, then pull the final record once
    let last = -1, dead = false; stopStream = () => (dead = true);
    const pull = async () => {
      while (!dead) {
        try {
          const ev = await get(`/runs/${id}/events?after=${last}`);
          last = ev.last; if (ev.items.length) addEvents(ev.items);
          latest = await get('/runs/' + id);
          const rs = right.querySelector('#rs'); if (rs) mount(rs, h('i', { class: 'dot ' + stateDot(latest) }), verdict(latest));
          if (!['queued', 'running'].includes(latest.status)) { const more = await get(`/runs/${id}/events?after=${last}`); if (more.items.length) addEvents(more.items); view(); return; }
          if (cur !== 'Terminal') view();
        } catch {}
        term.classList.add('caret');
        await new Promise((r) => setTimeout(r, 700));
      }
    };
    pull().then(() => term.classList.remove('caret'));
  }
  const note = h('p', { class: 'lede', style: { maxWidth: '42ch' } });
  function hudNote() { const run = runs.filter((r) => r.status === 'running').length; note.textContent = curRun ? `${curRun.agent_label} on ${short(curRun.task_id)}. Each node is something the agent did, in order. The last node is the verifier's verdict.` : `${runs.length} runs recorded${run ? `, ${run} running now` : ''}. Each cluster is an agent, each dot one of its runs. Click a dot to open it.`; }
  hudNote();
  const host = h('section', { class: 'stage', 'aria-label': 'Agent execution flow as a 3D graph' }, h('div', { class: 'corners' }), h('div', { class: 'hud l' }, h('div', { class: 'kicker', 'data-a': '' }, 'execution flow'), h('h1', { class: 'h1s', 'data-a': '' }, 'Run workspace'), h('div', { 'data-a': '' }, note)), h('div', { class: 'tools' }, h('button', { class: 'btn', onclick: () => { curRun = null; curEvents = null; stopStream(); selected = null; history.replaceState(null, '', '#/runs'); renderFlow(); hudNote(); paint(); } }, 'Show all runs'), h('button', { class: 'btn', onclick: () => gl?.reset() }, 'Reset view')));
  stage(host, graphScene({ nodes: [], edges: [] }, { pick: (it) => { if (it.kind === 'run') open(it.id); else if (it.kind === 'agent') toast(it.title + ': ' + (it.lines[0] || '')); } }), { radius: 12, phi: 1.1, auto: 0.05, offsetX: 0.18, minR: 3, maxR: 40, wheel: false }).then((s) => { gl = s; onLeave(s.stop); renderFlow(); });
  root.append(host, h('div', { class: 'work' }, split));
  if (selected) open(selected); else mount(right, h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'Select a run'), 'The terminal streams live while a run is in progress. Afterwards you can inspect file changes, failed checks and the full conversation.'));
  return root;
}
