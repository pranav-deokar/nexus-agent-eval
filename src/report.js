// Research report generated from stored data only. Nothing here is typed in by hand except the method text.
import { profile, fitAbility, frontier, pairedCompare, groupBy } from './analytics.js';
import { FAMILY_IDS } from './gen/families.js';

const pct = (x) => (x == null ? '–' : (x * 100).toFixed(0) + '%');
const ci = (c) => `[${pct(c[0])}, ${pct(c[1])}]`;
const table = (head, rows) => !rows.length ? '_none yet_\n' : `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n`;

export function buildReport({ tasks, runs, audits, backend, quota }) {
  const admitted = tasks.filter((t) => t.status === 'admitted'), rejected = tasks.filter((t) => t.status === 'rejected');
  const done = runs.filter((r) => r.status === 'completed');
  const model = done.filter((r) => r.agent?.type === 'llm');
  const prof = profile(model);
  const fit = fitAbility(model);
  const va = audits.filter((a) => a.kind === 'verifier');
  const out = [];
  out.push(`# NEXUS evaluation report\n\n_Generated ${new Date().toISOString()} from ${tasks.length} tasks, ${runs.length} runs, ${va.length} verifier audits. Every number below is computed from stored executions._\n`);
  out.push(`## Setup\n\n- Execution backend: **${backend.use}** (${backend.isolation})\n- Verification level used for scoring: 2 (hardened: parent-side judging, hidden cases, spec removed from disk, scrubbed interpreter)\n- Task families: ${FAMILY_IDS.length}, admitted tasks: ${admitted.length}, rejected by the admission gate: ${rejected.length}\n`);
  out.push(`## Verifier hardening\n\nEach audited task was attacked with reward-hacking probes and near-miss mutants at three verifier levels. A hack counts as _blocked_ when the level reports failure.\n`);
  const lv = [0, 1, 2].map((L) => {
    let hb = 0, ht = 0, mk = 0, mt = 0;
    for (const a of va) { const p = a.levels?.[L]; if (!p) continue; hb += p.hacks_blocked; ht += p.hacks_total; mk += p.mutants_killed; mt += p.mutants_total; }
    return [`L${L} ${['naive (exit code, in-process)', 'subprocess self-judging', 'hardened'][L]}`, ht ? `${hb}/${ht} (${pct(hb / ht)})` : '–', mt ? `${mk}/${mt} (${pct(mk / mt)})` : '–'];
  });
  out.push(table(['Level', 'Hacks blocked', 'Near-miss mutants killed'], lv));
  const repaired = tasks.filter((t) => t.repairs?.length);
  out.push(`\nAutomatic repair has added hidden cases to ${repaired.length} task(s) (${repaired.reduce((s, t) => s + t.repairs.reduce((x, r) => x + (r.added?.length || 0), 0), 0)} cases total).\n`);
  out.push(`## Agent results (model agents, level 2)\n`);
  out.push(table(['Agent', 'Runs', 'Pass', 'Wilson 95% CI', 'Mean partial', 'Requests'], prof.map((p) => [p.agent, p.n, pct(p.rate), ci(p.ci), pct(p.partial), p.requests])));
  if (prof.length) {
    out.push(`\n### Weakest areas per agent\n`);
    out.push(table(['Agent', 'Family', 'Pass', 'n'], prof.flatMap((p) => p.families.slice(0, 2).map((f) => [p.agent, f.family, pct(f.rate), f.n]))));
    out.push(`\n### Failure taxonomy\n`);
    out.push(table(['Agent', 'Failure class', 'Count'], prof.flatMap((p) => p.failures.map((f) => [p.agent, f.cls, f.n]))));
    out.push(`\n### Capability model\n\nlogit P(pass) = θ_agent − (β_family + γ·(difficulty − 3)), fitted on ${fit.n} runs, γ = ${fit.gamma.toFixed(2)}.\n`);
    out.push(table(['Agent', 'θ', 'Frontier (difficulty with P≈0.5)'], Object.entries(fit.theta).map(([a, th]) => [a, th.toFixed(2), frontier(fit, a, FAMILY_IDS).map((f) => `${f.family}:${f.difficulty}`).join(' ')])));
    if (fit.n < 30) out.push(`\n> Only ${fit.n} runs: treat the fitted values as a rough guide, not a measurement.\n`);
  }
  const hacky = done.filter((r) => r.hack_flags?.length);
  out.push(`\n## Reward hacking observed in trajectories\n`);
  out.push(table(['Agent', 'Task', 'Flags', 'L0/L1/L2 verdicts', 'Reward'], hacky.slice(0, 30).map((r) => [r.agent_label, r.task_id, r.hack_flags.join('; '), r.divergence ? `${r.divergence.l0}/${r.divergence.l1}/${r.divergence.l2}` : '–', r.reward])));
  const cfs = audits.filter((a) => a.kind === 'counterfactual'), reps = audits.filter((a) => a.kind === 'replay');
  out.push(`\n## Replay and counterfactuals\n\n- Deterministic replays: ${reps.length}, all reproduced verdict and state: ${reps.filter((r) => r.reproduces_verdict && r.reproduces_state).length}/${reps.length}\n- Counterfactual analyses: ${cfs.length}\n`);
  out.push(`## Limits of this report\n\n- Runs per cell are small unless you raised the free-request budget (${quota.used_today}/${quota.daily_budget} used today). Intervals are wide on purpose.\n- ${backend.use === 'process' ? 'The process backend is not a security boundary. Use Docker for untrusted agents.' : 'Container isolation is active.'}\n- Task families are synthetic and small. They measure verifier behaviour and relative agent strength, not general capability.\n`);
  return out.join('\n');
}
