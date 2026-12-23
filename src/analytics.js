// Statistics: confidence intervals, paired drift tests, and a small item-response model that
// estimates agent ability and task difficulty jointly so new tasks can be aimed at the capability frontier.
import { clamp } from './util.js';

export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

const lchoose = (n, k) => { let s = 0; for (let i = 1; i <= k; i++) s += Math.log((n - k + i) / i); return s; };
// exact two-sided McNemar (binomial sign test on discordant pairs)
export function mcnemar(b, c) {
  const n = b + c;
  if (!n) return 1;
  const k = Math.min(b, c);
  let p = 0;
  for (let i = 0; i <= k; i++) p += Math.exp(lchoose(n, i) - n * Math.LN2);
  return Math.min(1, 2 * p);
}

const sig = (x) => 1 / (1 + Math.exp(-x));
const isModel = (r) => r.agent?.type === 'llm';
export const agentKey = (r) => r.agent_label;

// logit P(pass) = theta_agent - (beta_family + gamma * (difficulty - 3))
export function fitAbility(runs, { iters = 600, lr = 0.15, l2 = 0.02 } = {}) {
  const obs = runs.filter((r) => r.status === 'completed' && r.reward != null && isModel(r));
  const agents = [...new Set(obs.map(agentKey))], fams = [...new Set(obs.map((r) => r.family))];
  const th = Object.fromEntries(agents.map((a) => [a, 0])), be = Object.fromEntries(fams.map((f) => [f, 0]));
  let ga = 0.8;
  if (!obs.length) return { theta: th, beta: be, gamma: ga, n: 0, loss: null };
  let loss = 0;
  for (let it = 0; it < iters; it++) {
    const gt = Object.fromEntries(agents.map((a) => [a, 0])), gb = Object.fromEntries(fams.map((f) => [f, 0]));
    let gg = 0; loss = 0;
    for (const r of obs) {
      const z = th[agentKey(r)] - (be[r.family] + ga * (r.difficulty - 3)), p = sig(z), y = r.reward >= 1 ? 1 : 0;
      loss -= y ? Math.log(p + 1e-9) : Math.log(1 - p + 1e-9);
      const e = y - p;
      gt[agentKey(r)] += e; gb[r.family] -= e; gg -= e * (r.difficulty - 3);
    }
    const n = obs.length;
    for (const a of agents) th[a] += (lr * (gt[a] - l2 * th[a] * n * 0.1)) / Math.sqrt(n);
    for (const f of fams) be[f] += (lr * (gb[f] - l2 * be[f] * n * 0.1)) / Math.sqrt(n);
    ga = clamp(ga + (lr * (gg - l2 * (ga - 0.8) * n * 0.1)) / Math.sqrt(n), 0.1, 3);
  }
  return { theta: th, beta: be, gamma: ga, n: obs.length, loss: loss / obs.length };
}

export function predict(fit, agent, family, d) {
  const th = fit.theta[agent] ?? 0, be = fit.beta[family] ?? 0;
  return sig(th - (be + fit.gamma * (d - 3)));
}

// Difficulty whose predicted pass-rate is closest to `target` for each family: that is where an evaluation is most informative.
export function frontier(fit, agent, families, target = 0.5) {
  return families.map((f) => {
    let best = null;
    for (let d = 1; d <= 5; d++) {
      const p = predict(fit, agent, f, d), gap = Math.abs(p - target);
      if (!best || gap < best.gap) best = { family: f, difficulty: d, p, gap };
    }
    const th = fit.theta[agent] ?? 0, be = fit.beta[f] ?? 0;
    const dCont = 3 + (th - be) / fit.gamma;
    return { ...best, continuous: clamp(dCont, 0, 6), info: best.p * (1 - best.p) };
  });
}

export function passRate(runs) {
  const done = runs.filter((r) => r.status === 'completed');
  const k = done.filter((r) => r.reward >= 1).length;
  return { k, n: done.length, rate: done.length ? k / done.length : null, ci: wilson(k, done.length), partial: done.length ? done.reduce((s, r) => s + (r.partial || 0), 0) / done.length : null };
}

export function groupBy(arr, f) { const m = {}; for (const x of arr) (m[f(x)] ||= []).push(x); return m; }

export function profile(runs) {
  const real = runs.filter((r) => r.status === 'completed');
  const byAgent = groupBy(real, agentKey);
  return Object.entries(byAgent).map(([agent, rs]) => {
    const fam = Object.entries(groupBy(rs, (r) => r.family)).map(([family, x]) => ({ family, ...passRate(x) }));
    const dif = Object.entries(groupBy(rs, (r) => r.difficulty)).map(([d, x]) => ({ difficulty: +d, ...passRate(x) })).sort((a, b) => a.difficulty - b.difficulty);
    const tags = {};
    for (const r of rs) for (const t of r.tags || []) (tags[t] ||= []).push(r);
    const fails = groupBy(rs.filter((r) => r.reward < 1), (r) => r.failure_class);
    return {
      agent, kind: rs[0].agent?.type, ...passRate(rs), families: fam.sort((a, b) => (a.rate ?? 0) - (b.rate ?? 0)), difficulty: dif,
      tags: Object.entries(tags).map(([tag, x]) => ({ tag, ...passRate(x) })).sort((a, b) => (a.rate ?? 0) - (b.rate ?? 0)),
      failures: Object.entries(fails).map(([cls, x]) => ({ cls, n: x.length })).sort((a, b) => b.n - a.n),
      requests: rs.reduce((s, r) => s + (r.requests || 0), 0), tokens: rs.reduce((s, r) => s + (r.tokens || 0), 0),
    };
  }).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0));
}

// Paired comparison of two run sets on the tasks they share. Uses the latest run per (task, agent).
export function pairedCompare(runsA, runsB) {
  const last = (rs) => { const m = {}; for (const r of rs.filter((x) => x.status === 'completed')) m[r.task_id] = r; return m; };
  const A = last(runsA), B = last(runsB);
  const shared = Object.keys(A).filter((t) => B[t]);
  let both = 0, neither = 0, onlyA = 0, onlyB = 0;
  const flips = [];
  const fam = {};
  for (const t of shared) {
    const a = A[t].reward >= 1, b = B[t].reward >= 1;
    if (a && b) both++; else if (!a && !b) neither++; else if (a) { onlyA++; flips.push({ task_id: t, family: A[t].family, difficulty: A[t].difficulty, dir: 'A→fail', a: true, b: false, specChanged: A[t].spec_hash !== B[t].spec_hash }); } else { onlyB++; flips.push({ task_id: t, family: A[t].family, difficulty: A[t].difficulty, dir: 'B→pass', a: false, b: true, specChanged: A[t].spec_hash !== B[t].spec_hash }); }
    (fam[A[t].family] ||= { family: A[t].family, n: 0, a: 0, b: 0 }); fam[A[t].family].n++; fam[A[t].family].a += +a; fam[A[t].family].b += +b;
  }
  const n = shared.length, ra = n ? (both + onlyA) / n : null, rb = n ? (both + onlyB) / n : null;
  return { n, both, neither, onlyA, onlyB, rateA: ra, rateB: rb, delta: n ? rb - ra : null, p: mcnemar(onlyA, onlyB), ciA: wilson(both + onlyA, n), ciB: wilson(both + onlyB, n), flips, families: Object.values(fam), specChanges: flips.filter((f) => f.specChanged).length };
}

// Evaluation drift of one agent over time: rolling pass rate on the *same* task ids, flagging verifier revisions as confounders.
export function drift(runs, agent) {
  const rs = runs.filter((r) => r.status === 'completed' && agentKey(r) === agent).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const byTask = groupBy(rs, (r) => r.task_id);
  const unstable = Object.entries(byTask).filter(([, x]) => x.length > 1 && new Set(x.map((r) => r.reward >= 1)).size > 1).map(([task, x]) => ({ task_id: task, outcomes: x.map((r) => r.reward >= 1 ? 1 : 0), revisions: [...new Set(x.map((r) => r.task_revision))], specs: new Set(x.map((r) => r.spec_hash)).size, family: x[0].family }));
  return { agent, n: rs.length, series: rs.map((r) => ({ t: r.created_at, task_id: r.task_id, pass: r.reward >= 1 ? 1 : 0, rev: r.task_revision })), unstable, flaky_same_spec: unstable.filter((u) => u.specs === 1).length, flaky_spec_changed: unstable.filter((u) => u.specs > 1).length };
}
