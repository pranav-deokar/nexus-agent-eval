import { h, mount, busy, ago } from '../dom.js';
import { get, job, downloadUrl } from '../api.js';
import { toast, fail } from '../app.js';
import { waitJob } from './overview.js';
import { stage, C } from '../gl/kit.js';
import { graphScene } from '../gl/graph.js';
import * as store from '../store.js';

const BUCKET = { kept: ['kept', C.pass], not_completed: ['did not finish', C.mid], task_not_admitted: ['task not admitted', C.mid], below_hardened_level: ['below level 2', C.warn], stale_spec: ['verifier changed', C.warn], reward_hack_flags: ['reward hacking', C.fail], duplicate: ['duplicate', C.mid], scripted_adversary: ['scripted control or adversary', C.dim] };
function lineage(ex, tasks, runs) {
  const nodes = [], edges = [], m = ex.manifest, disp = m.qa.disposition || {};
  const fams = [...new Set(tasks.filter((t) => t.status === 'admitted').map((t) => t.family))].sort(), F = fams.length, fy = (i) => (i - (F - 1) / 2) * 2.6;
  const tpos = new Map();
  fams.forEach((f, i) => { const ts = tasks.filter((t) => t.family === f && t.status === 'admitted'); nodes.push({ id: 'f' + f, x: -10, y: fy(i), z: 0, size: 0.4 + Math.min(0.5, ts.length * 0.04), color: C.ion, title: f, lines: [`${ts.length} admitted tasks`], label: f });
    ts.forEach((t, k) => { const y = fy(i) + (k - (ts.length - 1) / 2) * 0.55, z = Math.sin(k * 1.7) * 0.9; tpos.set(t.id, [y, z]); nodes.push({ id: t.id, x: -5, y, z, size: 0.22, color: 0xe8f2f3, title: t.id, lines: [`difficulty ${t.difficulty}`, `${t.cases} checks`] }); edges.push({ a: 'f' + f, b: t.id, color: C.dim, alpha: 0.5, lift: 0.05 }); }); });
  const cnt = {}, per = {};
  for (const r of runs) { const pos = tpos.get(r.task_id); if (!pos) continue; const d = disp[r.id]; per[r.task_id] = (per[r.task_id] || 0) + 1; const j = per[r.task_id];
    nodes.push({ id: r.id, x: 0, y: pos[0] + (j % 4 - 1.5) * 0.14, z: pos[1] + (j - 3) * 0.16, size: 0.16, color: d === 'kept' ? C.pass : d ? (BUCKET[d]?.[1] ?? C.mid) : C.mid, title: r.agent_label, lines: [short(r.task_id), d ? (d === 'kept' ? 'kept in dataset' : 'left out: ' + BUCKET[d][0]) : 'not in this build'] });
    edges.push({ a: r.task_id, b: r.id, color: C.dim, alpha: 0.25, lift: 0.02 });
    if (d) { cnt[d] = (cnt[d] || 0) + 1; } }
  const keys = Object.keys(BUCKET).filter((k) => cnt[k] || m.qa.dropped[k] || (k === 'kept' && m.qa.kept)), B = keys.length;
  keys.forEach((k, i) => { const c = k === 'kept' ? m.qa.kept : m.qa.dropped[k]; nodes.push({ id: 'b' + k, x: 5, y: (i - (B - 1) / 2) * 1.5, z: 0, size: 0.3 + Math.min(0.7, Math.sqrt(c) * 0.12), color: BUCKET[k][1], title: BUCKET[k][0], lines: [`${c} run${c === 1 ? '' : 's'}`], label: BUCKET[k][0] }); });
  for (const r of runs) { const d = disp[r.id]; if (d && nodes.find((n) => n.id === r.id)) edges.push({ a: r.id, b: 'b' + d, color: d === 'kept' ? C.pass : C.dim, alpha: d === 'kept' ? 0.8 : 0.18, flow: d === 'kept', lift: 0.06, speed: 0.25 }); }
  const outs = [['sft', 'SFT', m.counts.sft], ['pref', 'preference pairs', m.counts.preference_pairs], ['rl', 'RL rollouts', m.counts.rl_tasks], ['harbor', 'Harbor tasks', m.counts.harbor_tasks]];
  outs.forEach(([id, l, c], i) => { nodes.push({ id: 'o' + id, x: 10.5, y: (i - 1.5) * 1.8, z: 0, size: 0.35 + Math.min(0.6, Math.sqrt(c) * 0.12), color: C.pass, title: l, lines: [`${c} records`], label: l }); if (m.qa.kept) edges.push({ a: 'bkept', b: 'o' + id, color: C.pass, alpha: 0.9, flow: true, lift: 0.1, speed: 0.3 }); });
  return { nodes, edges, fit: true, fitK: 1.5 };
}
const short = (id) => (id || '').replace(/-[0-9a-f]{5}$/, '');

const FILES = [['sft.jsonl', 'Supervised fine-tuning', 'Chat transcripts of runs that passed the hardened verifier.'], ['preferences.jsonl', 'Preference pairs', 'A verified solution against a failed attempt or a verified near-miss mutant.'], ['rl_rollouts.jsonl', 'RL rollouts', 'Every attempt with its binary and partial reward, ready for GRPO-style training.']];
const WHY = { not_completed: 'did not finish', task_not_admitted: 'task not admitted', below_hardened_level: 'verified below level 2', stale_spec: 'verifier changed since the run', reward_hack_flags: 'flagged for reward hacking', duplicate: 'duplicate final state', scripted_adversary: 'scripted adversary or control' };

export default async function datasets({ onLeave }) {
  const groups = await get('/analytics/groups');
  const exp = h('select', { id: 'de' }, [h('option', { value: '' }, 'All experiments'), ...groups.experiments.map((e) => h('option', { value: e.id }, `${e.id.length > 26 ? e.id.slice(0, 24) + '…' : e.id} (${e.n})`))]);
  const ref = h('input', { type: 'checkbox', checked: true });
  const go1 = h('button', { class: 'btn primary' }, 'Build dataset');
  const list = h('div');
  let gl = null, exps = [], tasksAll = [], runsAll = [];
  const sel = h('select', { 'aria-label': 'Dataset to trace', onchange: () => drawLin() });
  const note = h('p', { class: 'lede', style: { maxWidth: '42ch' } });
  const host = h('section', { class: 'stage', 'aria-label': 'Data lineage: families, tasks, runs, quality gate, outputs' }, h('div', { class: 'corners' }), h('div', { class: 'hud l' }, h('div', { class: 'kicker', 'data-a': '' }, 'data lineage'), h('h1', { class: 'h1s', 'data-a': '' }, 'Where the data came from'), h('div', { 'data-a': '' }, note), h('div', { class: 'sel', 'data-a': '' }, 'dataset', sel)), h('div', { class: 'tools' }, h('button', { class: 'btn', onclick: () => gl?.reset() }, 'Reset view')));
  function drawLin() {
    const ex = exps.find((e) => e.id === sel.value) || exps[0];
    if (!ex) { note.textContent = 'Build a dataset below. This scene will trace every run from its task through the quality gate into the files you download.'; gl?.api?.setModel?.({ nodes: [], edges: [] }); return; }
    const m = ex.manifest, has = !!m.qa.disposition;
    note.textContent = `${m.qa.considered} runs went through the gate and ${m.qa.kept} were kept. ${has ? 'Left to right: task family, task, run, quality gate, output file. Green runs made it into the dataset.' : 'This dataset was built before per-run lineage was recorded. Build a new one to trace each run.'}`;
    gl?.api?.setModel?.(lineage(ex, tasksAll, runsAll));
  }
  stage(host, graphScene({ nodes: [], edges: [] }, {}), { radius: 16, phi: 1.4, theta: 0.0, auto: 0.0, offsetX: 0.0, minR: 5, maxR: 60 }).then((s) => { gl = s; onLeave(s.stop); drawLin(); });
  Promise.all([store.tasks(0), get('/runs?limit=1000')]).then(([t, r]) => { tasksAll = t; runsAll = r; drawLin(); });
  go1.onclick = busy(go1, async () => { try { const j = await job('export', { experiment: exp.value || undefined, include_reference: ref.checked }); await waitJob(j.id); toast('Dataset built'); load(); } catch (e) { fail(e); } });
  async function load() {
    const ex = await get('/exports'); exps = ex; mount(sel, ex.map((e) => h('option', { value: e.id }, e.label))); drawLin();
    mount(list, ex.length ? await Promise.all(ex.map(async (e) => {
      const m = e.manifest, drop = Object.entries(m.qa.dropped).filter(([, v]) => v > 0);
      const prev = h('pre', { class: 'code', style: { maxHeight: '9rem', display: 'none' } });
      return h('div', { class: 'stack', style: { padding: '1.2rem 0', borderTop: '1px solid var(--rule)' } },
        h('div', { class: 'h3' }, e.label, h('span', { class: 'dim', style: { fontWeight: 400 } }, '  ' + ago(e.created_at))),
        h('p', {}, `${m.qa.kept} of ${m.qa.considered} runs passed quality control.`, drop.length ? ' Left out: ' + drop.map(([k, v]) => `${v} ${WHY[k] || k}`).join(', ') + '.' : ''),
        h('table', {}, h('tbody', {}, FILES.map(([f, name, about]) => h('tr', {}, h('td', {}, h('b', {}, name), h('div', { class: 'dim', style: { fontSize: '0.82rem' } }, about)), h('td', { class: 'r num' }, ({ 'sft.jsonl': m.counts.sft, 'preferences.jsonl': m.counts.preference_pairs, 'rl_rollouts.jsonl': m.counts.rl_tasks }[f]) + ' records'), h('td', { class: 'r' }, h('button', { class: 'btn quiet', onclick: async () => { const p = await get(`/exports/${e.id}/preview/${f}`); prev.style.display = ''; prev.textContent = p.text || '(empty)'; } }, 'Preview'), h('a', { class: 'btn quiet', href: downloadUrl(e.id, f), download: f }, 'Download')))), h('tr', {}, h('td', {}, h('b', {}, 'Harbor task bundle'), h('div', { class: 'dim', style: { fontSize: '0.82rem' } }, `${m.counts.harbor_tasks} tasks as instruction.md, task.toml, Dockerfile, solution and tests, plus the three files above. Runs under Harbor and Terminal-Bench tooling.`)), h('td', { class: 'r num' }, '.tar.gz'), h('td', { class: 'r' }, h('a', { class: 'btn', href: downloadUrl(e.id, 'bundle.tar.gz'), download: `nexus-${e.id}.tar.gz` }, 'Download'))))), prev,
        h('p', { class: 'dim mono' }, 'content hash ' + m.content_hash.slice(0, 20)));
    })) : h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'No datasets yet'), 'Build one after you have finished runs. Only runs that passed the hardened verifier, on tasks that cleared the admission gate, without reward-hacking signs, are included.'));
  }
  load();
  return h('div', {}, host, h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Training data that earned its place'), h('span', { class: 'note' }, 'Every record traces back to a run that passed an executable check at the strictest verifier level, on a task whose verifier survived its audit.'))),
    h('div', { class: 'sect' }, h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', { for: 'de' }, 'Source'), exp), h('label', { class: 'check' }, ref, 'Include reference solutions as demonstrations'), go1)),
    h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Built datasets')), list));
}
