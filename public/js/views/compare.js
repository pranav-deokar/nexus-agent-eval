import { h, mount, pct } from '../dom.js';
import { get } from '../api.js';
import { FAMILY_NAMES } from '../store.js';
import { alluvial, dumbbells, intervals } from '../viz2.js';
import { draw, reveal } from '../anim.js';

const short = (id) => id.replace(/-[0-9a-f]{5}$/, '');

export default async function compare() {
  const g = await get('/analytics/groups');
  const opts = [...g.agents.map((a) => ['agent:' + a, 'Agent: ' + a]), ...g.experiments.map((e) => ['exp:' + e.id, `Experiment: ${e.id.length > 24 ? e.id.slice(0, 22) + '…' : e.id} (${e.n} runs)`])];
  const sel = (id, v) => h('select', { id, onchange: run }, opts.map(([k, l], i) => h('option', { value: k, selected: i === v }, l)));
  const ix = (k, d) => { const i = opts.findIndex(([v]) => v === k); return i < 0 ? d : i; };
  const A = sel('ca', ix('agent:null', 0)), B = sel('cb', ix('agent:oracle', Math.min(1, opts.length - 1)));
  const verdict = h('p', { class: 'lede', style: { marginTop: '.8rem' } }), viz = h('div', { class: 'funnel' }), detail = h('div'), dr = h('div');
  const band = h('section', { class: 'band' }, h('div', { class: 'corners' }),
    h('div', { class: 'hud-s' }, h('div', { class: 'kicker', 'data-a': '' }, 'paired comparison'), h('h1', { class: 'h1s', 'data-a': '' }, 'Did anything really change?'), h('div', { class: 'row', style: { marginTop: '1rem' }, 'data-a': '' }, h('div', { class: 'field' }, h('label', { for: 'ca' }, 'A, the baseline'), A), h('div', { class: 'field' }, h('label', { for: 'cb' }, 'B, the candidate'), B)), verdict), viz);
  async function run() {
    if (opts.length < 2) { verdict.textContent = 'Compare needs two agents or two experiments that ran the same tasks. Run an evaluation with more than one agent first.'; viz.replaceChildren(); detail.replaceChildren(); return; }
    try {
      const c = await get(`/analytics/compare?a=${encodeURIComponent(A.value)}&b=${encodeURIComponent(B.value)}`);
      if (!c.n) { verdict.textContent = 'These two share no tasks, so there is nothing to pair. Run both on the same tasks.'; viz.replaceChildren(); detail.replaceChildren(); return; }
      const ch = c.onlyA + c.onlyB, sig = c.p < 0.05;
      verdict.replaceChildren(`On ${c.n} shared tasks, B passed ${pct(c.rateB)} against ${pct(c.rateA)} for A (${c.delta >= 0 ? '+' : ''}${(c.delta * 100).toFixed(0)} points). `, ch === 0 ? 'Every task had the same outcome in both.' : [`Only ${ch} task${ch > 1 ? 's' : ''} changed outcome; an exact paired test gives p = ${c.p < 0.001 ? '<0.001' : c.p.toFixed(3)}. `, h('b', {}, sig ? 'That is unlikely to be chance.' : 'That is not enough to call a difference.')]);
      const al = alluvial(c); mount(viz, al); draw([...al.querySelectorAll('.rib')].map((x) => x), 0.01);
      if (window.gsap && !matchMedia('(prefers-reduced-motion: reduce)').matches) window.gsap.from(al.querySelectorAll('.rib'), { opacity: 0, scaleX: 0.6, transformOrigin: 'left center', duration: 0.9, stagger: 0.1, ease: 'power3.out' });
      const db = dumbbells(c.families.map((f) => ({ label: FAMILY_NAMES[f.family] || f.family, a: f.a / f.n, b: f.b / f.n, n: f.n })));
      mount(detail, h('div', {},
        c.specChanges ? h('div', { class: 'sect' }, h('p', { class: 'warn' }, `${c.specChanges} of the changed tasks were judged by different verifier revisions, so the comparison is partly confounded by the verifier, not the agent.`)) : null,
        h('div', { class: 'sect two' }, h('div', {}, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Pass rate with 95% intervals')), intervals([{ label: 'A', v: c.rateA, lo: c.ciA[0], hi: c.ciA[1], color: '#a2b6ba' }, { label: 'B', v: c.rateB, lo: c.ciB[0], hi: c.ciB[1], color: '#2ee6b6' }]), h('p', { class: 'dim', style: { fontSize: '.84rem', marginTop: '.5rem' } }, 'Overlapping bars with few tasks are normal. The paired test above uses more information than these two intervals.')),
          c.families.length ? h('div', {}, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'By family'), h('span', { class: 'note' }, 'hollow dot A, filled dot B')), db) : null),
        c.flips.length ? h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Tasks that changed')), h('table', {}, h('tbody', {}, c.flips.map((f) => h('tr', {}, h('td', {}, short(f.task_id)), h('td', {}, f.b ? h('span', { class: 'pass' }, 'B passes, A fails') : h('span', { class: 'fail' }, 'A passes, B fails')), h('td', { class: 'dim' }, f.specChanged ? 'verifier changed' : '')))))) : null));
      reveal(detail);
    } catch (e) { verdict.textContent = e.message; }
  }
  const agentSel = h('select', { id: 'da', onchange: drift }, g.agents.map((a) => h('option', { value: a }, a)));
  async function drift() {
    if (!g.agents.length) return mount(dr, h('p', { class: 'dim' }, 'No finished runs yet.'));
    const d = await get('/analytics/drift?agent=' + encodeURIComponent(agentSel.value)), n = d.series.length;
    const bars = h('div', { style: { display: 'flex', gap: '2px', alignItems: 'flex-end', height: '56px', overflowX: 'auto' } }, d.series.map((s) => h('i', { title: `${short(s.task_id)}, revision ${s.rev}, ${s.pass ? 'passed' : 'failed'}`, style: { flex: '0 0 7px', height: s.pass ? '100%' : '30%', background: s.pass ? 'var(--pass)' : 'var(--fail)', boxShadow: s.pass ? 'var(--glow-pass)' : 'none', opacity: 0.9 } })));
    mount(dr, h('div', { class: 'stack' }, h('p', {}, `${n} runs. `, d.unstable.length ? `${d.unstable.length} task${d.unstable.length > 1 ? 's' : ''} gave different outcomes on different runs: ${d.flaky_same_spec} with an unchanged verifier (agent or sandbox noise), ${d.flaky_spec_changed} after the verifier changed.` : 'No task has flipped between runs.'), bars, d.unstable.length ? h('table', {}, h('tbody', {}, d.unstable.map((u) => h('tr', {}, h('td', {}, short(u.task_id)), h('td', { class: 'mono' }, u.outcomes.join(' ')), h('td', { class: 'dim' }, u.specs > 1 ? 'verifier revised between runs' : 'same verifier'))))) : null));
  }
  const root = h('div', {}, band, detail, h('div', { class: 'sect' }, h('div', { class: 'head' }, h('h2', { class: 'h2' }, 'Evaluation drift'), agentSel, h('span', { class: 'note' }, 'Tasks whose outcome changed between runs of the same agent. A change under an unchanged verifier is noise you should budget for.')), dr));
  run(); drift();
  return root;
}
