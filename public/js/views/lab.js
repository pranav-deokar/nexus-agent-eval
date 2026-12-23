import { h, mount, busy, ago, pct } from '../dom.js';
import { get, job } from '../api.js';
import { ablationStrip } from '../viz.js';
import { toast, fail } from '../app.js';
import { splitPane } from './_split.js';
import { waitJob } from './overview.js';
import { stage, C } from '../gl/kit.js';
import { graphScene } from '../gl/graph.js';

const OPNAME = { drop: 'remove this action', truncate: 'cut the file in half', swap: 'swap with the next action', env_scrub: 'empty the environment' };
function labModel(run, cf, label) {
  const acts = run.actions || [], n = acts.length, nodes = [], edges = [], base = run.reward === 1;
  const nec = new Set(cf?.necessary_steps || []), solveAt = cf?.solve_prefix?.action;
  nodes.push({ id: 's', x: -(n / 2 + 1) * 1.5, y: 0, z: 0, size: 0.45, color: C.ion, title: 'start', lines: ['empty starting state'] });
  acts.forEach((a, i) => { const x = (i - n / 2 + 0.5) * 1.5; nodes.push({ id: 'a' + i, x, y: Math.sin(i * 0.6) * 0.3, z: 0, size: nec.has(i) ? 0.42 : 0.3, color: !cf ? 0xbfe9ff : nec.has(i) ? 0xe8f2f3 : C.mid, title: `action ${i + 1}: ${a.action}`, lines: [label(a), cf ? (nec.has(i) ? 'necessary' : 'not necessary') : ''].filter(Boolean), kind: 'action' }); edges.push({ a: i ? 'a' + (i - 1) : 's', b: 'a' + i, color: C.dim, alpha: 0.9, lift: 0.04, flow: true, speed: 0.3 }); });
  const endX = (n / 2 + 1) * 1.5;
  nodes.push({ id: 'v', x: endX, y: 0, z: 0, size: 0.8, color: base ? C.pass : C.fail, title: base ? 'recorded verdict: passed' : 'recorded verdict: failed', lines: [`${run.passed} of ${run.total} checks`] });
  if (n) edges.push({ a: 'a' + (n - 1), b: 'v', color: base ? C.pass : C.fail, alpha: 1, lift: 0.04, flow: true });
  const slot = { drop: [1.7, 1.3], truncate: [-1.7, -1.3], swap: [2.6, 2.6], env_scrub: [-2.8, -2.6] }, count = {};
  (cf?.results || []).forEach((r, k) => {
    const [dy, dz] = slot[r.op] || [1, 1]; const c = (count[r.op] = (count[r.op] || 0) + 1);
    const ai = r.op === 'env_scrub' ? 0 : Math.min(n - 1, r.i ?? 0), host = nodes.find((q) => q.id === 'a' + ai); if (!host) return;
    const id = 'c' + k, color = r.flipped ? (r.reward === 1 ? C.pass : C.fail) : r.dPartial < 0 ? C.warn : C.dim;
    nodes.push({ id, x: host.x + (r.op === 'swap' ? 0.7 : 0.25) * (c % 2 ? 1 : -1), y: dy, z: dz, size: r.flipped ? 0.4 : 0.22, color, title: r.flipped ? `outcome flips to ${r.reward === 1 ? 'pass' : 'fail'}` : 'outcome unchanged', lines: [`${OPNAME[r.op]}: ${r.label}`, `reward ${r.reward}, partial credit ${r.dPartial >= 0 ? '+' : ''}${r.dPartial}`], kind: 'cf' });
    edges.push({ a: host.id, b: id, color, alpha: r.flipped ? 1 : 0.35, lift: 0.1, flow: r.flipped, speed: 0.4 });
  });
  if (solveAt != null && nodes.find((q) => q.id === 'a' + (solveAt - 1))) { const q = nodes.find((x) => x.id === 'a' + (solveAt - 1)); q.color = C.pass; q.size = 0.55; q.title = `solved after action ${solveAt}`; }
  return { nodes, edges, fit: true };
}

const short = (id) => (id || '').replace(/-[0-9a-f]{5}$/, '');

export default async function lab({ param, onLeave }) {
  let runs = (await get('/runs?status=completed&limit=300')).filter((r) => r.steps > 0 || r.agent?.type);
  let selected = param;
  const left = h('div'), right = h('div');
  const split = splitPane(left, right, 'lab', 34);
  const root = h('div', { style: { minHeight: '100%' } });
  let gl = null;
  const tb = h('tbody');
  const paint = () => mount(tb, runs.map((r) => h('tr', { tabindex: 0, class: r.id === selected ? 'sel' : '', onclick: () => open(r.id), onkeydown: (e) => e.key === 'Enter' && open(r.id) }, h('td', {}, h('i', { class: 'dot ' + (r.reward === 1 ? 'pass' : 'fail') }), r.agent_label, h('div', { class: 'dim', style: { fontSize: '0.78rem' } }, short(r.task_id))), h('td', { class: 'r dim' }, ago(r.created_at)))));
  mount(left, h('div', { class: 'pane-head' }, h('h1', { class: 'h2' }, 'Lab')), h('p', { class: 'dim', style: { padding: '0.8rem 1.1rem 0', fontSize: '0.88rem' } }, 'Take a finished run apart. Replays rebuild the sandbox from the recorded actions. Counterfactuals remove, cut, reorder or perturb actions and re-verify, which shows which steps actually caused the result.'), runs.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Run'), h('th', { class: 'r' }, 'When'))), tb) : h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'No finished runs'), 'Run an evaluation first.'));
  paint();
  async function open(id) {
    selected = id; paint(); history.replaceState(null, '', '#/lab/' + encodeURIComponent(id));
    const [run, cfs, reps] = await Promise.all([get('/runs/' + id), get(`/audits?run_id=${id}&kind=counterfactual`), get(`/audits?run_id=${id}&kind=replay`)]);
    const acts = run.actions || [], label = (a) => (a.action === 'write' ? `write ${a.path}` : `$ ${String(a.command).slice(0, 70)}`);
    const mut = acts.map((a, i) => ({ a, i })).filter(({ a }) => a.action === 'write' || a.action === 'bash');
    const rb = h('button', { class: 'btn' }, 'Replay twice'), cb = h('button', { class: 'btn primary' }, 'Run counterfactuals');
    rb.onclick = busy(rb, async () => { try { const j = await job('replay', { run_id: id, times: 2 }); await waitJob(j.id); toast('Replay finished'); open(id); } catch (e) { fail(e); } });
    cb.onclick = busy(cb, async () => { try { const j = await job('counterfactual', { run_id: id }); toast('Re-verifying the run under each change'); await waitJob(j.id); toast('Counterfactuals finished'); open(id); } catch (e) { fail(e); } });
    const rp = reps[0], cf = cfs[0];
    hudSet(run, cf, acts.length); gl?.api?.setModel?.(labModel(run, cf, label));
    mount(right, h('div', {},
      h('div', { class: 'pane-head' }, h('div', { style: { flex: 1, minWidth: '10rem' } }, h('h2', { class: 'h2' }, run.agent_label), h('div', { class: 'dim', style: { fontSize: '0.85rem' } }, `${short(run.task_id)} · ${run.reward === 1 ? 'passed' : (run.failure_class || '').replaceAll('_', ' ')} · ${acts.length} recorded actions`)), rb, cb),
      !acts.length ? h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'Nothing to replay'), 'This run recorded no actions, so there is nothing to take apart.') : h('div', {},
        h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Deterministic replay')), rp ? h('div', {}, h('p', { class: 'lede', style: { fontSize: '1.1rem' } }, rp.deterministic ? h('b', { class: 'pass' }, 'Both replays matched each other.') : h('b', { class: 'fail' }, 'The replays disagreed with each other.'), ' ', rp.reproduces_verdict ? 'They also reproduce the recorded verdict' : h('b', { class: 'fail' }, 'They do not reproduce the recorded verdict'), rp.reproduces_state ? ' and the exact final files.' : ', but the final files differ from the original run (a command was probably not deterministic).'), h('p', { class: 'dim mono' }, `recorded ${run.final_hash?.slice(0, 12)} · replays ${rp.replays.map((x) => x.hash.slice(0, 12)).join(', ')}`)) : h('p', { class: 'dim' }, 'Not replayed yet. A replay rebuilds a fresh sandbox, applies the recorded actions and verifies again.')),
        h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Which actions mattered'), cf ? h('span', { class: 'note' }, `analysed ${ago(cf.created_at)}`) : null), cf ? h('div', { class: 'stack' },
          h('p', { class: 'lede', style: { fontSize: '1.1rem' } }, cf.base.reward === 1 ? [`${cf.necessary_steps.length} of ${mut.length} actions are necessary. `, cf.solve_prefix ? `The task is first solved after action ${cf.solve_prefix.action}. ` : '', cf.redundant_steps.length ? `${cf.redundant_steps.length} could be dropped with no effect.` : ''] : 'The run failed, so removing actions can only make it worse. Look at the partial-credit changes below.'),
          ablationStrip({ n: acts.length, results: cf.results, solveAt: cf.solve_prefix, labels: acts.map(label) }),
          h('div', { class: 'tbl-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Change'), h('th', {}, 'Applied to'), h('th', { class: 'r' }, 'Reward'), h('th', { class: 'r' }, 'Checks passed'))), h('tbody', {}, cf.results.map((r) => h('tr', {}, h('td', {}, { drop: 'Remove action', truncate: 'Cut file in half', swap: 'Swap with next', env_scrub: 'Empty environment' }[r.op]), h('td', { class: 'mono' }, r.label), h('td', { class: 'r' }, h('i', { class: 'dot ' + (r.reward === 1 ? 'pass' : 'fail') }), r.flipped ? h('b', {}, r.reward) : r.reward), h('td', { class: 'r num' }, (r.dPartial >= 0 ? '+' : '') + pct(r.dPartial)))))))) : h('p', { class: 'dim' }, 'Run counterfactuals to see which recorded actions the verdict depends on.')),
        h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Recorded actions')), h('ol', { class: 'mono', style: { paddingLeft: '1.4rem', margin: 0 } }, acts.map((a) => h('li', {}, label(a))))))));
  }
  const note = h('p', { class: 'lede', style: { maxWidth: '42ch' } }, 'Pick a run on the left. Its recorded actions become the trunk of a tree.');
  const hudSet = (run, cf, n) => { note.textContent = cf ? `${n} recorded actions. Each branch is a change: removing an action, cutting a file, swapping order, emptying the environment. A bright branch means the outcome flipped. Bright trunk nodes are the actions that mattered.` : `${n} recorded actions form the trunk. Run counterfactuals to grow branches and find which actions caused the result.`; };
  const host = h('section', { class: 'stage', 'aria-label': 'Counterfactual branches as a 3D tree' }, h('div', { class: 'corners' }), h('div', { class: 'hud l' }, h('div', { class: 'kicker', 'data-a': '' }, 'counterfactual simulation'), h('h1', { class: 'h1s', 'data-a': '' }, 'Experiment canvas'), h('div', { 'data-a': '' }, note)), h('div', { class: 'tools' }, h('button', { class: 'btn', onclick: () => gl?.reset() }, 'Reset view')));
  stage(host, graphScene({ nodes: [], edges: [] }, {}), { radius: 11, phi: 1.2, theta: 0.35, auto: 0.025, offsetX: 0.0, minR: 4, maxR: 40 }).then((s) => { gl = s; onLeave(s.stop); if (selected) open(selected); });
  root.append(host, h('div', { class: 'work' }, split));
  if (selected) mount(right, h('div', { class: 'pad' }, h('div', { class: 'skel', style: { width: '50%', height: '1.6rem' } }))); else mount(right, h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'Select a run'), 'Scripted reference runs are a good first subject: every action is deterministic, so a replay should reproduce the verdict exactly.'));
  return root;
}
