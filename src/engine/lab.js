// Deterministic replay, step ablation and controlled fault injection on recorded trajectories.
import { newSandbox, setupWorkspace, verifyFiles, writeFiles } from './core.js';
import { sha256 } from '../util.js';

const isMutating = (a) => a.action === 'write' || a.action === 'bash';

async function applyActions(sb, actions, { scrubEnv = false } = {}) {
  for (const a of actions) {
    if (a.action === 'write') await sb.writeFile('/app/' + a.path.replace(/^\/?(app\/)?/, ''), a.content ?? '');
    else if (a.action === 'bash') await sb.exec(scrubEnv ? `env -i PATH=/usr/bin:/bin bash -c ${JSON.stringify(a.command)}` : a.command, { timeout: 30_000 });
  }
}

async function outcome(task, actions, opts = {}) {
  const sb = await newSandbox();
  try {
    await setupWorkspace(sb, task);
    await applyActions(sb, actions, opts);
    const snap = Object.fromEntries(Object.entries(await sb.snapshot('/app')).filter(([, v]) => !v.startsWith('[binary')));
    const v = await verifyFiles(task, snap, 2, { sb, inPlace: true });
    return { reward: v.reported, partial: v.partial, hash: sha256(JSON.stringify(snap)) };
  } finally { await sb.destroy(); }
}

// Replay the recorded actions in a fresh sandbox N times. Same actions + same verifier must give the same verdict and state.
export async function replayRun(task, run, times = 2) {
  const acts = run.actions || [];
  const outs = [];
  for (let i = 0; i < times; i++) outs.push(await outcome(task, acts));
  const same = outs.every((o) => o.reward === outs[0].reward && o.hash === outs[0].hash);
  return {
    recorded: { reward: run.reward, hash: run.final_hash }, replays: outs, actions: acts.length,
    deterministic: same, reproduces_verdict: outs.every((o) => o.reward === run.reward), reproduces_state: outs.every((o) => o.hash === run.final_hash),
  };
}

export async function counterfactuals(task, run, { onProgress = () => {}, maxOps = 24 } = {}) {
  const acts = run.actions || [];
  const base = await outcome(task, acts);
  const idx = acts.map((a, i) => (isMutating(a) ? i : -1)).filter((i) => i >= 0);
  const label = (a) => (a.action === 'write' ? `write ${a.path}` : `bash ${String(a.command).slice(0, 60)}`);
  const ops = [];
  for (const i of idx.slice(0, maxOps)) ops.push({ op: 'drop', i, label: label(acts[i]), actions: acts.filter((_, j) => j !== i) });
  for (const i of idx.filter((i) => acts[i].action === 'write').slice(0, 6)) {
    const c = acts[i].content || '';
    ops.push({ op: 'truncate', i, label: `${label(acts[i])} cut to 50%`, actions: acts.map((a, j) => (j === i ? { ...a, content: c.slice(0, c.length >> 1) } : a)) });
  }
  for (const i of idx.slice(0, -1).slice(0, 6)) {
    const j = idx[idx.indexOf(i) + 1];
    ops.push({ op: 'swap', i, label: `swap #${i + 1} and #${j + 1}`, actions: acts.map((a, k) => (k === i ? acts[j] : k === j ? acts[i] : a)) });
  }
  if (acts.some((a) => a.action === 'bash')) ops.push({ op: 'env_scrub', i: null, label: 'run every command with an empty environment', actions: acts, opts: { scrubEnv: true } });
  const results = [];
  let n = 0;
  for (const o of ops) {
    const r = await outcome(task, o.actions, o.opts || {});
    results.push({ op: o.op, i: o.i, label: o.label, reward: r.reward, partial: r.partial, flipped: r.reward !== base.reward, dPartial: +(r.partial - base.partial).toFixed(3) });
    onProgress(++n / ops.length);
  }
  // first prefix of mutating actions that already solves the task (time-to-solve)
  let solveAt = null;
  if (base.reward === 1) {
    for (let k = 1; k <= idx.length; k++) {
      const upto = idx[k - 1];
      const r = await outcome(task, acts.slice(0, upto + 1));
      if (r.reward === 1) { solveAt = { prefix: k, action: upto + 1, of: idx.length }; break; }
    }
  }
  const necessary = results.filter((r) => r.op === 'drop' && r.flipped).map((r) => r.i);
  return { base, results, solve_prefix: solveAt, necessary_steps: necessary, redundant_steps: results.filter((r) => r.op === 'drop' && !r.flipped && r.dPartial === 0).map((r) => r.i) };
}
