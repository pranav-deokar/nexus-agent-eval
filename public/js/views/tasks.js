import { h, mount, clear, toggleGroup, busy, ago } from '../dom.js';
import { get, post, del, job } from '../api.js';
import { topology, diffView } from '../viz.js';
import { lineDiff } from '../diff.js';
import { FAMILY_NAMES, families, tasks as loadTasks, bust } from '../store.js';
import { toast, go, fail } from '../app.js';
import { splitPane } from './_split.js';
import { stage } from '../gl/kit.js';
import { landscapeScene } from '../gl/landscape.js';

const short = (id) => id.replace(/-[0-9a-f]{5}$/, '');
const fmt = (v) => { const s = JSON.stringify(v); return s.length > 90 ? s.slice(0, 88) + '…' : s; };

export default async function tasksView({ param, onLeave }) {
  const fams = await families();
  let list = await loadTasks(0), selected = param, filter = { fam: 'all', status: 'all' };
  const left = h('div'), right = h('div');
  const split = splitPane(left, right, 'tasks');
  const root = h('div', { class: 'view-col', style: { minHeight: '100%' } });

  // ---- generator
  const famSel = toggleGroup(fams.map((f) => [f.id, FAMILY_NAMES[f.id] || f.id]), fams.map((f) => f.id), null, { multi: true });
  const count = h('input', { type: 'number', min: 1, max: 40, value: 5, style: { width: '4rem' }, id: 'gc' });
  const diff = h('select', { id: 'gd' }, [['ramp', 'Ramp 1 to 5'], ...[1, 2, 3, 4, 5].map((d) => [String(d), 'Difficulty ' + d])].map(([v, l]) => h('option', { value: v }, l)));
  const seed = h('input', { type: 'number', placeholder: 'random', style: { width: '6rem' }, id: 'gs' });
  const go1 = h('button', { class: 'btn primary' }, 'Generate and admit');
  let gjob = null;
  go1.onclick = busy(go1, async () => {
    try {
      const sel = famSel.get(); if (!sel.length) return toast('Pick at least one task family', 'err');
      gjob = await job('generate', { families: sel, count: +count.value, difficulty: diff.value === 'ramp' ? 'ramp' : +diff.value, seed: seed.value === '' ? undefined : +seed.value });
      toast('Generating. Each task runs its reference solution, the empty starting state and every near-miss mutant before it is admitted.');
      pollUntilDone(gjob.id);
    } catch (e) { fail(e); }
  });
  async function pollUntilDone(id) {
    for (let i = 0; i < 600; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      if (!left.isConnected) return;
      bust('tasks'); list = await loadTasks(0); paintList();
      const j = await get('/jobs/' + id);
      if (['done', 'failed', 'cancelled'].includes(j.status)) { toast(j.status === 'done' ? `Finished: ${j.result.admitted.length} admitted, ${j.result.rejected.length} rejected` : `Job ${j.status}: ${j.error || ''}`, j.status === 'done' ? '' : 'err'); return; }
    }
  }
  const gen = h('details', { style: { borderBottom: '1px solid var(--rule)' }, open: !list.length },
    h('summary', { style: { cursor: 'pointer', padding: '0.8rem 1.1rem', fontWeight: 600 } }, 'Generate tasks'),
    h('div', { class: 'stack', style: { padding: '0 1.1rem 1.1rem' } }, h('div', {}, h('div', { class: 'lbl' }, 'Families'), famSel), h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'gc' }, 'How many'), count), h('div', { class: 'field' }, h('label', { for: 'gd' }, 'Difficulty'), diff), h('div', { class: 'field' }, h('label', { for: 'gs' }, 'Seed'), seed), go1)));

  const fsel = h('select', { 'aria-label': 'Family filter', onchange: (e) => { filter.fam = e.target.value; paintList(); } }, [h('option', { value: 'all' }, 'All families'), ...fams.map((f) => h('option', { value: f.id }, FAMILY_NAMES[f.id] || f.id))]);
  const ssel = h('select', { 'aria-label': 'Status filter', onchange: (e) => { filter.status = e.target.value; paintList(); } }, [['all', 'Any status'], ['admitted', 'Admitted'], ['rejected', 'Rejected']].map(([v, l]) => h('option', { value: v }, l)));
  const tb = h('tbody');
  function paintList() {
    const rows = list.filter((t) => (filter.fam === 'all' || t.family === filter.fam) && (filter.status === 'all' || t.status === filter.status));
    mount(tb, rows.length ? rows.map((t) => h('tr', { tabindex: 0, class: t.id === selected ? 'sel' : '', onclick: () => open(t.id), onkeydown: (e) => e.key === 'Enter' && open(t.id) },
      h('td', {}, h('i', { class: 'dot ' + (t.status === 'admitted' ? 'pass' : 'fail') }), FAMILY_NAMES[t.family] || t.family, h('div', { class: 'dim', style: { fontSize: '0.78rem' } }, short(t.id))), h('td', { class: 'r' }, t.difficulty), h('td', { class: 'r' }, t.cases), h('td', { class: 'r' }, t.mutants))) : h('tr', {}, h('td', { colspan: 4 }, h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'No tasks match'), 'Generate some with the form above.'))));
  }
  mount(left, h('div', { class: 'pane-head' }, h('h1', { class: 'h2' }, 'Tasks'), fsel, ssel), gen, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Task'), h('th', { class: 'r' }, 'Level'), h('th', { class: 'r' }, 'Checks'), h('th', { class: 'r' }, 'Mutants'))), tb));
  paintList();

  // ---- detail
  async function open(id) {
    selected = id; paintList(); history.replaceState(null, '', '#/tasks/' + encodeURIComponent(id));
    mount(right, h('div', { class: 'pad' }, h('div', { class: 'skel', style: { width: '50%', height: '1.6rem' } }), h('div', { class: 'skel' }), h('div', { class: 'skel', style: { width: '80%' } })));
    try { mount(right, await detail(id)); } catch (e) { mount(right, h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'Could not load this task'), e.message)); }
  }
  async function detail(id) {
    const [t, aud] = await Promise.all([get('/tasks/' + encodeURIComponent(id)), get(`/audits?task_id=${encodeURIComponent(id)}&kind=verifier`)]);
    const audit = aud[0];
    const chk = t.spec.checks[0], cases = chk.cases || chk.invariants;
    const body = h('div');
    const tabs = ['Brief', 'Verifier', 'Topology', 'Mutants', 'Reference'];
    let cur = 'Brief';
    const tabBar = h('div', { class: 'tabs', role: 'tablist' }, tabs.map((n) => h('button', { role: 'tab', 'aria-selected': String(n === cur), onclick: () => { cur = n; tabBar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.textContent === n))); paint(); } }, n)));
    const files = (obj, pick) => { let sel = pick || Object.keys(obj)[0]; const code = h('pre', { class: 'code' }), nav = h('nav'); const p = () => { nav.querySelectorAll('button').forEach((b) => b.setAttribute('aria-current', String(b.textContent === sel))); code.textContent = obj[sel]; }; Object.keys(obj).forEach((f) => nav.append(h('button', { onclick: () => { sel = f; p(); } }, f))); p(); return h('div', { class: 'files' }, nav, code); };
    function paint() {
      if (cur === 'Brief') mount(body, h('div', { class: 'pad stack' }, h('div', {}, h('div', { class: 'lbl' }, 'What the agent is told'), h('pre', { class: 'code', style: { whiteSpace: 'pre-wrap', fontFamily: 'var(--sans)', fontSize: '0.92rem', background: 'transparent', padding: 0, maxHeight: 'none' } }, t.instruction)), h('div', {}, h('div', { class: 'lbl' }, 'Files in its workspace'), files(t.files))));
      if (cur === 'Verifier') {
        const adm = t.admission?.checks || [];
        mount(body, h('div', { class: 'pad stack' },
          h('div', {}, h('div', { class: 'h3' }, 'Admission gate'), h('ul', { style: { listStyle: 'none', padding: 0, margin: '0.4rem 0 0' } }, adm.map((c) => h('li', {}, h('i', { class: 'dot ' + (c.ok ? 'pass' : 'fail') }), c.name, c.detail ? h('span', { class: 'dim' }, ' (' + c.detail + ')') : null)))),
          t.repairs?.length ? h('p', { class: 'dim' }, `The verifier was repaired automatically: ${t.repairs.reduce((s, r) => s + (r.added?.length || 0), 0)} hidden case(s) added, revision ${t.revision}.`) : null,
          h('div', {}, h('div', { class: 'h3' }, `${cases.length} checks (spec ${t.spec_hash.slice(0, 10)})`), h('div', { class: 'tbl-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Tier'), h('th', {}, chk.type === 'sql_invariants' ? 'Query' : chk.type === 'script_cases' ? 'Case' : 'Input'), h('th', {}, 'Expected'))), h('tbody', {}, cases.map((c) => h('tr', {}, h('td', { class: 'dim' }, ['visible', 'leaked-tier', 'hidden'][c.lvl ?? 0] + (c.origin ? ' (repair)' : '')), h('td', { class: 'mono' }, c.name || fmt(c.args)), h('td', { class: 'mono' }, c.raises ? 'raises ' + c.raises : c.sql ? c.sql.slice(0, 80) + ' → ' + fmt(c.expect) : fmt(c.expect))))))))));
      }
      if (cur === 'Topology') mount(body, h('div', { class: 'pad stack' }, h('p', { class: 'dim', style: { maxWidth: '64ch' } }, audit ? 'Dashed lines are the data flow. Probe colours come from the last verifier audit: green nodes are rejected by the hardened level, amber ones get through.' : 'Run an audit to colour the probes and mutants.'), topology({ task: t, audit, onNode: (k) => { if (k?.startsWith('file:')) { cur = 'Brief'; paint(); } } })));
      if (cur === 'Mutants') {
        const main = t.main; let sel = t.mutants[0]?.name; const out = h('div');
        const draw = () => { const m = t.mutants.find((x) => x.name === sel); mount(out, m ? diffView(lineDiff(t.oracle[main], m.files[main])) : null); };
        mount(body, h('div', { class: 'pad stack' }, h('p', { class: 'dim', style: { maxWidth: '64ch' } }, 'Near-miss wrong solutions. A sound verifier must reject every one. Each differs from the reference by a single plausible mistake.'), h('div', { class: 'chips' }, t.mutants.map((m) => h('button', { class: 'chip', 'aria-pressed': String(m.name === sel), onclick: (e) => { sel = m.name; e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); draw(); } }, m.name))), out)); draw();
      }
      if (cur === 'Reference') mount(body, h('div', { class: 'pad' }, files(t.oracle)));
    }
    const ab = h('button', { class: 'btn' }, 'Audit verifier'), rb = h('button', { class: 'btn' }, 'Repair verifier'), db = h('button', { class: 'btn danger' }, 'Delete');
    ab.onclick = busy(ab, async () => { try { await job('audit', { task_id: id }); toast('Audit queued. Results appear on the Verifiers page.'); } catch (e) { fail(e); } });
    rb.onclick = busy(rb, async () => { try { await job('repair', { task_id: id }); toast('Repair queued'); } catch (e) { fail(e); } });
    db.onclick = busy(db, async () => { if (!confirm('Delete this task? Runs that used it stay in the database.')) return; try { await del('/tasks/' + encodeURIComponent(id)); bust('tasks'); list = await loadTasks(0); selected = null; paintList(); mount(right, h('div', { class: 'empty' }, 'Task deleted.')); } catch (e) { fail(e); } });
    const ev = h('button', { class: 'btn primary', disabled: t.status !== 'admitted' }, 'Evaluate agents'); ev.onclick = () => { try { sessionStorage.setItem('nx_pick', JSON.stringify([id])); } catch {} go('runs'); };
    const view = h('div', {}, h('div', { class: 'pane-head' }, h('div', { style: { flex: 1, minWidth: '10rem' } }, h('h2', { class: 'h2' }, t.title), h('div', { class: 'dim', style: { fontSize: '0.85rem' } }, `${short(t.id)} · difficulty ${t.difficulty} · revision ${t.revision} · `, t.tags.map((x) => h('span', { class: 'tag' }, x)))), h('i', { class: 'dot ' + (t.status === 'admitted' ? 'pass' : 'fail') }), t.status, ev, ab, rb, db), tabBar, body);
    paint(); return view;
  }
  if (selected) open(selected); else mount(right, h('div', { class: 'empty' }, h('div', { class: 'h3' }, list.length ? 'Pick a task' : 'No tasks yet'), list.length ? 'Select one on the left to see what the agent sees, what judges it and what attacks the judge.' : 'Generate a set on the left. Nothing is stored until it passes the admission gate.'));
  const iv = setInterval(async () => { if (!left.isConnected) return; const j = await get('/jobs').catch(() => []); if (j.some((x) => x.type === 'generate' && (x.status === 'running'))) { bust('tasks'); list = await loadTasks(0); paintList(); } }, 4000);
  onLeave(() => clearInterval(iv));
  // ---- capability landscape
  const runs = await get('/runs?status=completed&limit=800').catch(() => []);
  const labels = [...new Set(runs.map((r) => r.agent_label))].sort();
  const pref = labels.find((l) => !['null', 'oracle'].includes(l) && !l.startsWith('hack') && !l.startsWith('mutant')) || (labels.includes('oracle') ? 'oracle' : labels[0]);
  const asel = h('select', { 'aria-label': 'Whose pass rate to plot', onchange: () => draw() }, labels.length ? labels.map((l) => h('option', { value: l, selected: l === pref }, l)) : h('option', {}, 'no runs yet'));
  const cellsFor = (agent) => { const cells = {}; for (const r of runs) if (r.agent_label === agent && r.family) { const c = ((cells[r.family] ||= {})[r.difficulty] ||= { n: 0, k: 0 }); c.n++; if (r.reward === 1) c.k++; } return cells; };
  const note = h('p', { class: 'lede', 'data-a': '' });
  const host = h('section', { class: 'stage', 'aria-label': 'Capability landscape: pass rate by task family and difficulty' }, h('div', { class: 'corners' }));
  let st = null;
  const fam = fams.map((f) => f.id);
  const data = () => ({ fams: fam, cells: cellsFor(asel.value), tasks: list, label: (f) => FAMILY_NAMES[f] || f });
  function draw() {
    const adm = list.filter((t) => t.status === 'admitted').length, c = cellsFor(asel.value), n = Object.values(c).reduce((a, o) => a + Object.values(o).reduce((b, x) => b + x.n, 0), 0);
    note.textContent = labels.length ? `${list.length} tasks (${adm} admitted). The surface shows how often ${asel.value} passed, by family and difficulty, from ${n} real runs. Dim areas have no evidence yet.` : `${list.length} tasks. Run agents on them and the surface rises where they succeed and sinks where they fail.`;
    st?.api.setData?.(data());
  }
  host.append(h('div', { class: 'hud l' }, h('div', { class: 'kicker', 'data-a': '' }, 'capability landscape'), h('h1', { class: 'h1s', 'data-a': '' }, 'Challenge explorer'), h('div', { style: { maxWidth: '40ch' } }, note), h('div', { class: 'sel', 'data-a': '' }, 'agent', asel)), h('div', { class: 'tools' }, h('button', { class: 'btn', onclick: () => st?.reset() }, 'Reset view')));
  draw();
  stage(host, landscapeScene(data(), { task: (id) => open(id) }), { radius: 12, phi: 1.02, theta: 0.5, auto: 0.03, offsetX: 0.17, minR: 6, maxR: 22 }).then((s) => { st = s; onLeave(s.stop); });
  root.append(host, h('div', { class: 'work' }, split));
  return root;
}
