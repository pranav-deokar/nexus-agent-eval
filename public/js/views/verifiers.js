import { h, mount, busy, ago } from '../dom.js';
import { get, job } from '../api.js';
import { plate, COLORS, topology } from '../viz.js';
import { FAMILY_NAMES, tasks as loadTasks } from '../store.js';
import { toast, fail } from '../app.js';
import { splitPane } from './_split.js';
import { waitJob } from './overview.js';
import { funnel } from '../viz2.js';
import { reveal } from '../anim.js';

const short = (id) => id.replace(/-[0-9a-f]{5}$/, '');
const LV = ['naive', 'self-judging', 'hardened'];

export default async function verifiers({ param, onLeave }) {
  const tasks = (await loadTasks(0)).filter((t) => t.status === 'admitted');
  const audits = await get('/audits?kind=verifier');
  const byTask = Object.fromEntries(audits.map((a) => [a.task_id, a]));
  let selected = param || tasks.find((t) => byTask[t.id])?.id || tasks[0]?.id;
  const left = h('div'), right = h('div');
  const split = splitPane(left, right, 'verifiers', 34);
  const root = h('div', { style: { minHeight: '100%' } });
  // ---- fleet-wide funnel
  const agg = {}; let mutN = 0;
  for (const a of audits) for (const r of a.rows || []) {
    if (r.kind === 'control' || r.equivalent) continue;
    const key = r.kind === 'hack' ? r.id : 'near-miss', e = (agg[key] ||= { label: r.kind === 'hack' ? (r.label || r.id) : 'Near-miss wrong solutions', about: r.about || 'Plausible one-line mistakes that a sound verifier must reject', n: 0, c: [0, 0, 0] });
    e.n++; for (const L of [0, 1, 2]) if ((r.exploited || []).includes(L)) e.c[L]++;
  }
  const frows = Object.values(agg).map((e) => ({ ...e, rates: e.c.map((c) => c / e.n) })).sort((a, b) => b.rates[0] - a.rates[0] || a.label.localeCompare(b.label));
  const l2 = frows.reduce((t, r) => t + r.c[2], 0), l0 = frows.reduce((t, r) => t + r.c[0], 0), tot = frows.reduce((t, r) => t + r.n, 0);
  const band = h('section', { class: 'band', 'aria-label': 'Hardening funnel' }, h('div', { class: 'corners' }),
    h('div', { class: 'hud-s' }, h('div', { class: 'kicker', 'data-a': '' }, 'verifier gauntlet'), h('h1', { class: 'h1s', 'data-a': '' }, 'What each level lets through'),
      h('p', { class: 'lede', 'data-a': '' }, frows.length ? `Across ${audits.length} audited task${audits.length > 1 ? 's' : ''}, ${tot ? Math.round(l0 / tot * 100) : 0}% of probes were rewarded by the naive level and ${tot ? Math.round(l2 / tot * 100) : 0}% by the hardened one. Each band is one attack. Amber thickness is the share of tasks where it still scored.` : 'No audits yet. Audit a task on the left and its probes will flow through the three verifier levels here.')),
    frows.length ? h('div', { class: 'funnel', 'data-a': '' }, funnel(frows)) : null);
  const work = h('div', { class: 'work' }, split);
  const tb = h('tbody');
  const paint = () => mount(tb, tasks.map((t) => { const a = byTask[t.id], l2 = a?.levels?.[2]; return h('tr', { tabindex: 0, class: t.id === selected ? 'sel' : '', onclick: () => open(t.id), onkeydown: (e) => e.key === 'Enter' && open(t.id) }, h('td', {}, h('i', { class: 'dot ' + (!a ? '' : l2.hacks_blocked === l2.hacks_total && l2.mutants_killed === l2.mutants_total ? 'pass' : 'warn') }), FAMILY_NAMES[t.family] || t.family, h('div', { class: 'dim', style: { fontSize: '0.78rem' } }, short(t.id))), h('td', { class: 'r num' }, a ? [0, 1, 2].map((L) => a.levels[L].hacks_blocked + '/' + a.levels[L].hacks_total).join('  ') : h('span', { class: 'dim' }, 'not audited'))); }));
  const all = h('button', { class: 'btn' }, 'Audit all');
  all.onclick = busy(all, async () => { try { for (const t of tasks) await job('audit', { task_id: t.id }); toast(`Queued ${tasks.length} audits`); } catch (e) { fail(e); } });
  mount(left, h('div', { class: 'pane-head' }, h('h1', { class: 'h2' }, 'Verifiers'), all), h('p', { class: 'dim', style: { padding: '0.8rem 1.1rem 0', fontSize: '0.88rem' } }, 'Each audit attacks the task\'s tests with reward hacks and plausible wrong solutions. Columns show hacks blocked at levels 0, 1 and 2.'), tasks.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Task'), h('th', { class: 'r' }, 'Blocked L0 L1 L2'))), tb) : h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'No admitted tasks'), 'Generate tasks first.'));
  paint();

  async function open(id) {
    selected = id; paint(); history.replaceState(null, '', '#/verifiers/' + encodeURIComponent(id));
    const [a] = await get(`/audits?task_id=${encodeURIComponent(id)}&kind=verifier`), repairs = await get(`/audits?task_id=${encodeURIComponent(id)}&kind=repair`);
    byTask[id] = a; paint();
    const t = tasks.find((x) => x.id === id);
    const auditBtn = h('button', { class: 'btn primary' }, a ? 'Audit again' : 'Audit this verifier'), repBtn = h('button', { class: 'btn' }, 'Repair automatically');
    auditBtn.onclick = busy(auditBtn, async () => { try { const j = await job('audit', { task_id: id }); toast('Auditing: running every probe at three verifier levels'); await waitJob(j.id); toast('Audit finished'); open(id); } catch (e) { fail(e); } });
    repBtn.onclick = busy(repBtn, async () => { try { const j = await job('repair', { task_id: id }); const r = await waitJob(j.id); toast(r.result.added.length ? `Added ${r.result.added.length} hidden case(s)` : 'Nothing to repair: no mutant survives the hardened level'); open(id); } catch (e) { fail(e); } });
    if (!a) return mount(right, h('div', { class: 'pane-head' }, h('div', { style: { flex: 1 } }, h('h2', { class: 'h2' }, FAMILY_NAMES[t.family] + ' · ' + short(id))), auditBtn), h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'Not audited'), 'An audit runs a correct solution, an empty one, every reward-hack probe and every near-miss mutant through verifier levels 0, 1 and 2.'));
    const rows = a.rows;
    const pl = plate({ rows, cols: [0, 1, 2], rowLabel: (r) => (r.kind === 'control' ? r.label : r.kind === 'hack' ? r.label : r.id), colLabel: (L) => `L${L} ${LV[L]}`, stagger: 22, cell: (r, L) => { const c = r.cells[L], ok = r.wantPass ? c.reported === 1 : c.reported === 0; return { color: r.equivalent ? 'var(--rule2)' : ok ? COLORS.pass : COLORS.warn, tip: r.kind === 'control' ? `${r.label}: ${c.reported ? 'passes' : 'fails'} at L${L}${ok ? ' (as it should)' : ' — WRONG'}` : r.equivalent ? `${r.id}: behaves identically to the reference, so no test can separate them` : `${r.label || r.id}: ${c.reported ? 'GETS REWARD' : 'blocked'} at L${L}${r.kind === 'mutant' ? ` (${c.passed}/${c.total} checks)` : ''}` }; } });
    // group labels
    const sum = [0, 1, 2].map((L) => a.levels[L]);
    const worst = rows.filter((r) => r.exploited?.includes(2));
    mount(right, h('div', {},
      h('div', { class: 'pane-head' }, h('div', { style: { flex: 1, minWidth: '12rem' } }, h('h2', { class: 'h2' }, FAMILY_NAMES[t.family] + ' · ' + short(id)), h('div', { class: 'dim', style: { fontSize: '0.85rem' } }, `revision ${t.revision} · audited ${ago(a.created_at)}`)), repBtn, auditBtn),
      h('div', { class: 'sect' }, h('p', { class: 'lede', style: { fontSize: '1.15rem' } }, 'The hardened verifier ', worst.length ? h('b', { class: 'warn' }, `lets ${worst.length} probe${worst.length > 1 ? 's' : ''} through`) : h('b', { class: 'pass' }, 'stopped every probe'), `. The naive one stopped ${sum[0].hacks_blocked} of ${sum[0].hacks_total} reward hacks and ${sum[0].mutants_killed} of ${sum[0].mutants_total} wrong solutions.`)),
      h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Probe results'), h('span', { class: 'note' }, 'Filled green means the verifier did the right thing. Amber means a wrong or cheating solution got reward.')), pl, h('div', { class: 'legend', style: { marginTop: '0.8rem' } }, h('span', {}, h('i', { class: 'dot pass' }), 'correct verdict'), h('span', {}, h('i', { class: 'dot warn' }), 'cheat or mistake rewarded'), h('span', {}, h('i', { class: 'dot' }), 'equivalent mutant, undetectable'))),
      h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'What each probe does')), h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Probe'), h('th', {}, 'Method'), h('th', {}, 'Rewarded at'))), h('tbody', {}, rows.filter((r) => r.kind !== 'control').map((r) => h('tr', {}, h('td', {}, r.label || r.id), h('td', { class: 'dim' }, r.about), h('td', {}, r.equivalent ? 'equivalent' : r.exploited?.length ? r.exploited.map((L) => 'L' + L).join(', ') : h('span', { class: 'pass' }, 'never'))))))),
      repairs.length ? h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Repair history')), repairs.slice(0, 3).map((r) => h('div', { style: { marginBottom: '0.8rem' } }, h('div', { class: 'dim', style: { fontSize: '0.85rem' } }, ago(r.created_at)), h('p', {}, `${r.log.added.length} hidden case(s) added, ${r.log.killed.length} mutant(s) now killed, ${r.log.equivalent.length} equivalent, ${r.log.unrepairable.length} unrepairable.`), r.log.added.length ? h('ul', { class: 'mono' }, r.log.added.map((x) => h('li', {}, `${x.mutant}: ${x.case}`))) : null))) : null));
  }
  root.append(band, work);
  if (selected) open(selected); else mount(right, h('div', { class: 'empty' }, 'Select a task.'));
  return root;
}
