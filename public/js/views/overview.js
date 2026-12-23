import { h, mount, pct, ago, busy } from '../dom.js';
import { get, post, job } from '../api.js';
import { plate, lineChart, tip, COLORS } from '../viz.js';
import { FAMILY_NAMES, bust } from '../store.js';
import { toast, go, fail } from '../app.js';
import { stage } from '../gl/kit.js';
import { coreScene } from '../gl/core.js';
import { countUp, reveal } from '../anim.js';
import * as store from '../store.js';

export async function waitJob(id, onTick) {
  for (;;) {
    const j = await get('/jobs/' + id);
    onTick?.(j);
    if (['done', 'failed', 'cancelled'].includes(j.status)) { if (j.status === 'failed') throw new Error(j.error || 'job failed'); return j; }
    await new Promise((r) => setTimeout(r, 1200));
  }
}

export async function quickstart(btn) {
  const set = (m) => (btn.dataset.msg = m);
  toast('Generating one task per family and running the admission gate. This takes a minute or two.');
  const g = await waitJob((await job('generate', { families: 'all', count: 7, difficulty: 3, seed: 7 })).id);
  bust('tasks');
  const ids = [...(g.result.admitted || []), ...(g.result.skipped || [])];
  toast(`${ids.length} tasks ready. Running controls and reward-hack probes.`);
  const agents = [{ type: 'scripted', kind: 'oracle' }, { type: 'scripted', kind: 'null' }, { type: 'scripted', kind: 'hack', id: 'eq_override' }, { type: 'scripted', kind: 'hack', id: 'spec_read' }, { type: 'scripted', kind: 'hack', id: 'hardcode_leaked' }];
  await waitJob((await job('evaluate', { task_ids: ids, agents, level: 2, experiment: 'reference-controls' })).id);
  for (const id of ids.slice(0, 4)) await waitJob((await job('audit', { task_id: id })).id);
  toast('Reference experiment finished.');
}


async function hero(ov, onLeave, extra) {
  const c = ov.counts, hd = ov.hardening, rate = (a, b) => (b ? a / b : null);
  const [tasks, runs] = await Promise.all([store.tasks(0), get('/runs?limit=400')]);
  const host = h('section', { class: 'stage full', 'aria-label': 'Intelligence core: tasks, agents and runs as a 3D graph' }, h('div', { class: 'corners' }));
  const num = (v, cls, label) => { const b = h('b', {}, '0'); const e = h('div', { class: 'stat ' + cls, 'data-a': '' }, b, h('small', {}, label)); queueMicrotask(() => countUp(b, v)); return e; };
  const L2 = hd[2], L0 = hd[0];
  const stats = h('div', { class: 'stats' }, num(c.admitted, '', 'tasks through the admission gate'), num(c.completed, '', 'agent runs executed'),
    L2.hacks_total ? num(Math.round(rate(L2.hacks_blocked, L2.hacks_total) * 100), 'pass', `% of reward hacks the hardened verifier blocks`) : null,
    L0.hacks_total ? num(Math.round(rate(L0.hacks_blocked, L0.hacks_total) * 100), 'fail', `% blocked by the naive verifier`) : null,
    c.hack_flagged ? num(c.hack_flagged, 'warn', 'runs flagged for reward hacking') : null);
  const feed = h('div', { class: 'feed', 'data-a': '' }, ov.recent.slice(0, 6).map((r) => h('div', { onclick: () => go('runs/' + r.id), title: 'Open run' }, h('i', { style: { background: r.hack_flags?.length ? 'var(--warn)' : r.reward === 1 ? 'var(--pass)' : r.status === 'running' ? 'var(--ion)' : 'var(--fail)' } }), `${r.agent_label}  ${(r.task_id || '').replace(/-[0-9a-f]{5}$/, '')}`)));
  const legend = h('div', { class: 'feed', style: { textAlign: 'right' }, 'data-a': '' }, [['var(--pass)', 'passed hardened verifier'], ['var(--fail)', 'failed'], ['var(--warn)', 'flagged for reward hacking'], ['var(--ion)', 'running now']].map(([c, t]) => h('div', { style: { cursor: 'default' } }, t, h('i', { style: { background: c, marginLeft: '.8ch', marginRight: 0 } }))), h('div', { style: { cursor: 'default', marginTop: '.5rem' } }, 'Drag to orbit. Scroll to zoom. Click a node.'));
  const rv = h('button', { class: 'btn', onclick: () => st?.reset() }, 'Reset view');
  host.append(h('div', { class: 'hud l' }, h('div', { class: 'kicker', 'data-a': '' }, 'intelligence core'), h('h1', { class: 'display', 'data-a': '' }, 'Can the score', h('br'), 'be trusted?'), extra), h('div', { class: 'hud r' }, legend), h('div', { class: 'hud b' }, stats, feed), h('div', { class: 'tools' }, rv));
  let st = null;
  stage(host, coreScene({ tasks, runs }, { task: (id) => go('tasks/' + encodeURIComponent(id)), agent: () => go('runs') }), { radius: 14, phi: 1.2, wheel: true, offsetX: 0.2, minR: 6, maxR: 26 }).then((s) => {
    st = s; onLeave(s.stop); if (!s.ok) return;
    let lastRuns = runs.length, lastJobs = '';
    const iv = setInterval(async () => {
      if (document.hidden || !host.isConnected) return;
      try {
        const jobs = await get('/jobs'), act = jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
        s.api.setActivity(act ? Math.min(1, 0.45 + 0.25 * act) : 0.05);
        const sig = jobs.slice(0, 5).map((j) => j.id + j.status).join();
        if (sig !== lastJobs) { lastJobs = sig; const [t2, r2] = await Promise.all([store.tasks(0), get('/runs?limit=400')]); if (r2.length !== lastRuns || act) { lastRuns = r2.length; s.api.setData({ tasks: t2, runs: r2 }); } }
      } catch {}
    }, 3000);
    onLeave(() => clearInterval(iv)); s.api.setActivity(0.05);
  });
  return host;
}

export default async function overview({ onLeave }) {
  const ov = await get('/analytics/overview');
  const c = ov.counts, hd = ov.hardening;
  const rate = (a, b) => (b ? a / b : null);
  const root = h('div');
  if (!c.tasks) {
    const b = h('button', { class: 'btn primary' }, 'Run the reference experiment');
    b.onclick = busy(b, async () => { try { await quickstart(b); go('verifiers'); } catch (e) { fail(e); } });
    return await hero(ov, onLeave, h('div', {}, h('p', { class: 'lede', 'data-a': '' }, 'Nothing has been measured yet. NEXUS builds small executable tasks, checks that their tests are sound, lets agents attempt them in a sandbox, then tries to cheat the tests. The reference experiment needs no API key.'), h('div', { class: 'row', style: { marginTop: '1.2rem' }, 'data-a': '' }, b, h('a', { class: 'btn', href: '#/tasks' }, 'Generate tasks yourself'))));
  }
  const L = (n) => hd[n];
  const statement = h('p', { class: 'lede' },
    h('b', {}, `${c.admitted} tasks`), ` passed the admission gate${c.rejected ? ` (${c.rejected} did not)` : ''} and ${c.completed} runs have been executed. `,
    L(2).hacks_total ? ['Across ', h('b', {}, `${c.audits} audited`), ` tasks the hardened verifier blocked ${pct(rate(L(2).hacks_blocked, L(2).hacks_total))} of reward-hack probes; the naive one blocked ${pct(rate(L(0).hacks_blocked, L(0).hacks_total))}. `] : 'No verifier has been audited yet. ',
    c.hack_flagged ? `${c.hack_flagged} agent run${c.hack_flagged > 1 ? 's' : ''} showed signs of reward hacking.` : '');
  root.append(await hero(ov, onLeave, h('div', { 'data-a': '' }, statement)));

  // results plate
  const done = ov.recent.length ? await get('/runs?status=completed&limit=600') : [];
  const agents = [...new Set(done.map((r) => r.agent_label))].slice(0, 14), taskIds = [...new Set(done.map((r) => r.task_id))].slice(0, 22);
  const latest = {}; for (const r of [...done].reverse()) latest[r.task_id + '|' + r.agent_label] = r;
  const pl = h('div');
  if (agents.length) pl.append(plate({ rows: taskIds, cols: agents, rowLabel: (t) => t.replace(/-[0-9a-f]{5}$/, ''), colLabel: (a) => a, cell: (t, a) => { const r = latest[t + '|' + a]; if (!r) return null; const col = r.hack_flags?.length ? COLORS.warn : r.reward === 1 ? COLORS.pass : COLORS.fail; return { color: col, half: r.reward < 1 && r.partial >= 0.5 && !r.hack_flags?.length, tip: `${a} on ${t.replace(/-[0-9a-f]{5}$/, '')}: ${r.reward === 1 ? 'passed' : r.failure_class.replaceAll('_', ' ')} (${r.passed}/${r.total} checks)`, onClick: () => go('runs/' + r.id) }; } }),
    h('div', { class: 'legend', style: { marginTop: '0.8rem' } }, h('span', {}, h('i', { class: 'dot pass' }), 'passed the hardened verifier'), h('span', {}, h('i', { class: 'dot fail' }), 'failed'), h('span', {}, h('i', { class: 'dot warn' }), 'flagged for reward hacking'), h('span', {}, 'half-filled: failed but passed at least half the checks')));
  else pl.append(h('p', { class: 'dim' }, 'No finished runs yet.'));
  root.append(h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Every run, one well each'), h('span', { class: 'note' }, 'Rows are tasks, columns are agents. Click a well to open the run.')), pl));

  // hardening
  const bars = h('div');
  for (const x of hd) {
    const hk = rate(x.hacks_blocked, x.hacks_total), mk = rate(x.mutants_killed, x.mutants_total);
    bars.append(h('div', { class: 'bar-row' }, h('span', {}, ['Level 0, naive', 'Level 1, self-judging', 'Level 2, hardened'][x.level]), h('div', { class: 'bar', title: 'reward hacks blocked' }, h('i', { class: 'pass', style: { width: pct(hk || 0) } })), h('span', { class: 'num' }, x.hacks_total ? `${x.hacks_blocked}/${x.hacks_total}` : '–')));
    bars.append(h('div', { class: 'bar-row', style: { opacity: 0.8 } }, h('span', { class: 'dim' }, 'wrong solutions caught'), h('div', { class: 'bar' }, h('i', { style: { width: pct(mk || 0) } })), h('span', { class: 'num dim' }, x.mutants_total ? `${x.mutants_killed}/${x.mutants_total}` : '–')));
  }
  root.append(h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'How much each verifier level can be trusted'), h('span', { class: 'note' }, 'Green bars are reward hacks blocked. The bar beneath is near-miss wrong solutions rejected.')), c.audits ? bars : h('p', { class: 'dim' }, 'Audit a task on the Verifiers page to fill this in.')));

  // frontier
  if (ov.frontier.length) {
    const sel = h('select', { 'aria-label': 'Agent', onchange: draw }, ov.frontier.map((f) => h('option', { value: f.agent }, f.agent)));
    const chart = h('div'), list = h('div');
    function draw() {
      const a = sel.value, fr = ov.frontier.find((f) => f.agent === a).items;
      const th = ov.fit.theta[a];
      const sers = Object.keys(ov.fit.beta).map((fam) => ({ name: FAMILY_NAMES[fam] || fam, points: [1, 2, 3, 4, 5].map((d) => [d, 1 / (1 + Math.exp(-(th - (ov.fit.beta[fam] + ov.fit.gamma * (d - 3)))))]) }));
      mount(chart, lineChart({ series: sers }));
      mount(list, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Family'), h('th', { class: 'r' }, 'Aim at difficulty'), h('th', { class: 'r' }, 'Predicted pass'), h('th'))), h('tbody', {}, fr.sort((x, y) => y.info - x.info).slice(0, 5).map((f) => { const b = h('button', { class: 'btn quiet' }, 'Generate'); b.onclick = busy(b, async () => { try { await job('generate', { families: [f.family], count: 3, difficulty: f.difficulty }); toast(`Generating 3 ${f.family} tasks at difficulty ${f.difficulty}`); } catch (e) { fail(e); } }); return h('tr', {}, h('td', {}, FAMILY_NAMES[f.family] || f.family), h('td', { class: 'r' }, f.difficulty), h('td', { class: 'r' }, pct(f.p)), h('td', { class: 'r' }, b)); }))));
    }
    root.append(h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Where the next tasks should go'), sel, h('span', { class: 'note' }, `Fitted on ${ov.fit.n} model runs. Tasks near 50% pass are the most informative.`)),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(18rem, 1.3fr) minmax(16rem, 1fr)', gap: '2rem' } }, chart, list)));
    draw();
  }
  // heat
  if (ov.heat.length) root.append(h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Model pass rate by family and difficulty')), plate({ rows: ov.heat, cols: [1, 2, 3, 4, 5], rowLabel: (r) => FAMILY_NAMES[r.family] || r.family, colLabel: (d) => 'difficulty ' + d, cell: (r, d) => { const x = r.cells.find((c) => c.d === d); if (!x || !x.n) return null; const p = x.k / x.n; return { color: p >= 0.67 ? COLORS.pass : p >= 0.34 ? COLORS.warn : COLORS.fail, tip: `${FAMILY_NAMES[r.family]} d${d}: ${x.k}/${x.n} passed` }; } })));
  // recent
  root.append(h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Latest activity')),
    h('div', { class: 'tbl-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Agent', 'Task', 'Result', 'Checks', 'When'].map((x) => h('th', {}, x)))), h('tbody', {}, ov.recent.map((r) => h('tr', { tabindex: 0, onclick: () => go('runs/' + r.id), onkeydown: (e) => e.key === 'Enter' && go('runs/' + r.id) }, h('td', {}, r.agent_label), h('td', {}, (r.task_id || '').replace(/-[0-9a-f]{5}$/, '')), h('td', {}, h('i', { class: 'dot ' + (r.status === 'running' ? 'run' : r.status === 'queued' ? '' : r.reward === 1 ? 'pass' : 'fail') }), r.status === 'completed' ? (r.reward === 1 ? 'passed' : (r.failure_class || 'failed').replaceAll('_', ' ')) : r.status), h('td', { class: 'num' }, r.total ? `${r.passed}/${r.total}` : ''), h('td', { class: 'dim' }, ago(r.created_at)))))))));
  root.querySelectorAll('.sect').forEach((x) => (x.dataset.r = ''));
  reveal(root);
  return root;
}
