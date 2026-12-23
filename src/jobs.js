// Job handlers. Every long operation is a job row so it survives restarts and can run on a remote worker.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getDB } from './db.js';
import { generateTask, backend } from './engine/core.js';
import { admitTask, auditTask, repairVerifier } from './engine/audit.js';
import { runEpisode } from './engine/episode.js';
import { replayRun, counterfactuals } from './engine/lab.js';
import { FAMILY_IDS } from './gen/families.js';
import { agentLabel } from './agents.js';
import { fitAbility, frontier, predict } from './analytics.js';
import { buildExports } from './exporter.js';
import { sha256, now, uid, env } from './util.js';

const VERIFY_SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'verifier', 'verify.py'), 'utf8');
const tag = (owner) => sha256(owner).slice(0, 5);

export class Cancelled extends Error {}

async function storeTask(db, owner, task, admission) {
  const key = task.id, id = `${key}-${tag(owner)}`;
  const existing = await db.get('tasks', id);
  if (existing) return existing;
  const doc = { ...task, id, key, status: admission.admitted ? 'admitted' : 'rejected', admission: { reasons: admission.reasons, report: admission.report, repair: admission.repair, at: now() } };
  if (admission.spec) { doc.spec = admission.spec; if (admission.repair?.added?.length) { doc.revision = 2; doc.repairs = [{ at: now(), ...admission.repair }]; } }
  const { id: _i, ...rest } = doc;
  return db.insert('tasks', { id, ...rest }, owner);
}

export async function listAll(db, table, owner, where = {}, limit = 1000) { return db.list(table, { owner, where, limit }); }

const handlers = {
  async generate({ params, owner, ctx }) {
    const db = getDB();
    const fams = !params.families || params.families === 'all' || !params.families.length ? FAMILY_IDS : params.families;
    const count = Math.min(40, Math.max(1, params.count | 0 || 3));
    const base = Number.isFinite(+params.seed) ? +params.seed : Math.floor(Math.random() * 1e6);
    const out = { admitted: [], rejected: [], skipped: [] };
    for (let i = 0; i < count; i++) {
      ctx.check();
      const fam = fams[i % fams.length];
      const d = params.difficulty === 'ramp' || !params.difficulty ? 1 + (Math.floor(i / fams.length) % 5) : Math.max(1, Math.min(5, +params.difficulty));
      const seed = base + i;
      ctx.log(`generating ${fam} d${d} seed ${seed}`);
      const t = await generateTask(fam, seed, d);
      const id = `${t.id}-${tag(owner)}`;
      if (await db.get('tasks', id)) { out.skipped.push(id); continue; }
      ctx.log(`admission gate: ${t.id} (${t.mutants.length} mutants)`);
      const adm = await admitTask(t);
      const doc = await storeTask(db, owner, t, adm);
      (adm.admitted ? out.admitted : out.rejected).push(doc.id);
      ctx.log(`${adm.admitted ? 'admitted' : 'REJECTED'} ${doc.id}${adm.reasons.length ? ' — ' + adm.reasons.join('; ') : ''}`);
      ctx.progress((i + 1) / count);
    }
    return out;
  },

  async evaluate({ params, owner, job, ctx }) {
    const db = getDB();
    const state = job.state || {};
    let runIds = state.run_ids;
    const conc = Math.max(1, Math.min(6, +env('NEXUS_CONCURRENCY', '2')));
    if (!runIds) {
      runIds = [];
      for (const tid of params.task_ids) {
        const t = await db.get('tasks', tid);
        if (!t || t.status !== 'admitted') { ctx.log(`skip ${tid}: not an admitted task`); continue; }
        for (const agent of params.agents) for (let k = 0; k < (params.repeats || 1); k++) {
          const run = await db.insert('runs', { task_id: tid, family: t.family, difficulty: t.difficulty, tags: t.tags, agent, agent_label: agentLabel(agent), experiment: params.experiment || job.id, status: 'queued', level: params.level ?? 2, job_id: job.id, task_revision: t.revision, spec_hash: t.spec_hash }, owner);
          runIds.push(run.id);
        }
      }
      await db.patch('jobs', job.id, { state: { run_ids: runIds } });
    }
    const queue = [];
    for (const id of runIds) { const r = await db.get('runs', id); if (r && (r.status === 'queued' || r.status === 'running')) queue.push(id); }
    let done = runIds.length - queue.length;
    ctx.log(`${runIds.length} runs (${queue.length} to execute), concurrency ${conc}, backend ${backend().use}`);
    let budgetHit = false;
    const work = async () => {
      for (;;) {
        ctx.check();
        const id = queue.shift();
        if (!id || budgetHit) return;
        const run = await db.get('runs', id), task = await db.get('tasks', run.task_id);
        await db.patch('runs', id, { status: 'running', started_at: now() });
        ctx.log(`▶ ${run.agent_label} on ${run.task_id}`);
        try {
          const res = await runEpisode({ task, agent: run.agent, level: run.level, owner, runId: id, signal: ctx.signal });
          await db.patch('runs', id, res);
          ctx.log(`${res.reward === 1 ? '✓' : '✗'} ${run.agent_label} · ${run.task_id} · ${res.failure_class} · ${res.passed}/${res.total}`);
          if (res.failure_class === 'budget_exhausted') { budgetHit = true; ctx.log('free-request budget exhausted; pausing remaining runs'); const rest = queue.splice(0); for (const q of rest) await db.patch('runs', q, { status: 'queued', note: 'waiting for quota' }); }
        } catch (e) {
          await db.patch('runs', id, { status: 'errored', error: String(e.message).slice(0, 400), failure_class: 'infrastructure_error', reward: 0, partial: 0 });
          ctx.log('error: ' + e.message);
        }
        ctx.progress(++done / runIds.length);
      }
    };
    await Promise.all(Array.from({ length: conc }, work));
    const rs = await Promise.all(runIds.map((i) => db.get('runs', i)));
    return { runs: runIds.length, passed: rs.filter((r) => r?.reward === 1).length, budget_paused: budgetHit, run_ids: runIds };
  },

  async audit({ params, owner, ctx }) {
    const db = getDB();
    const t = await db.get('tasks', params.task_id);
    if (!t) throw new Error('task not found');
    const res = await auditTask(t, { onProgress: (p, id) => { ctx.check(); ctx.progress(p); ctx.log('probe ' + id); } });
    await db.removeWhere('audits', { kind: 'verifier', task_id: t.id }).catch(() => {});
    const a = await db.insert('audits', { kind: 'verifier', task_id: t.id, family: t.family, difficulty: t.difficulty, revision: t.revision, ...res }, owner);
    return { audit_id: a.id, levels: res.levels };
  },

  async repair({ params, owner, ctx }) {
    const db = getDB();
    const t = await db.get('tasks', params.task_id);
    if (!t) throw new Error('task not found');
    const { spec, log } = await repairVerifier(t, { onProgress: (m) => ctx.log('repairing against ' + m) });
    if (log.added.length) {
      const specHash = sha256(JSON.stringify(spec));
      await db.patch('tasks', t.id, { spec, spec_hash: specHash, revision: t.revision + 1, repairs: [...(t.repairs || []), { at: now(), ...log }] });
    }
    await db.insert('audits', { kind: 'repair', task_id: t.id, log }, owner);
    return log;
  },

  async replay({ params, owner }) {
    const db = getDB();
    const run = await db.get('runs', params.run_id), task = await db.get('tasks', run.task_id);
    const res = await replayRun(task, run, params.times || 2);
    await db.insert('audits', { kind: 'replay', run_id: run.id, task_id: task.id, ...res }, owner);
    return res;
  },

  async counterfactual({ params, owner, ctx }) {
    const db = getDB();
    const run = await db.get('runs', params.run_id), task = await db.get('tasks', run.task_id);
    const res = await counterfactuals(task, run, { onProgress: (p) => { ctx.check(); ctx.progress(p); } });
    await db.insert('audits', { kind: 'counterfactual', run_id: run.id, task_id: task.id, agent_label: run.agent_label, ...res }, owner);
    return { necessary: res.necessary_steps, solve_prefix: res.solve_prefix };
  },

  async export({ params, owner }) {
    const db = getDB();
    const tasks = await listAll(db, 'tasks', owner), runs = (await listAll(db, 'runs', owner, {}, 2000)).filter((r) => !params.experiment || r.experiment === params.experiment);
    const { files, bundle, manifest } = buildExports({ tasks, runs, includeReference: params.include_reference !== false, verifySrc: VERIFY_SRC });
    const ex = await db.insert('exports', { label: params.label || 'dataset ' + now().slice(0, 16), manifest, files, bundle_b64: bundle.toString('base64') }, owner);
    return { export_id: ex.id, manifest };
  },

  async campaign({ params, owner, job, ctx }) {
    const db = getDB();
    const rounds = Math.min(6, params.rounds || 2), per = Math.min(8, params.tasks_per_round || 3);
    const agents = params.agents.filter((a) => a.type === 'llm');
    if (!agents.length) throw new Error('a campaign needs at least one LLM agent');
    const fams = params.families?.length ? params.families : FAMILY_IDS;
    const out = [];
    for (let r = 1; r <= rounds; r++) {
      ctx.check();
      const runs = await listAll(db, 'runs', owner, {}, 2000);
      const fit = fitAbility(runs);
      const labels = agents.map(agentLabel);
      // aim at the frontier of the weakest agent first (informative for everyone), spread over the families it is worst at
      const cand = [];
      for (const l of labels) for (const f of frontier(fit, l, fams)) cand.push({ ...f, agent: l });
      cand.sort((a, b) => b.info - a.info || a.p - b.p);
      const picks = [], seen = new Set();
      for (const c of cand) { const k = c.family + c.difficulty; if (!seen.has(k)) { seen.add(k); picks.push(c); } if (picks.length >= per) break; }
      while (picks.length < per) picks.push({ family: fams[picks.length % fams.length], difficulty: 2 + (picks.length % 3), p: null });
      ctx.log(`round ${r}: fit on ${fit.n} runs · targets ${picks.map((p) => `${p.family}@d${p.difficulty}${p.p != null ? ` (p≈${p.p.toFixed(2)})` : ''}`).join(', ')}`);
      const taskIds = [];
      for (const [i, p] of picks.entries()) {
        const seed = (params.seed ?? 1000) + r * 100 + i;
        const t = await generateTask(p.family, seed, p.difficulty);
        const id = `${t.id}-${tag(owner)}`;
        let doc = await db.get('tasks', id);
        if (!doc) doc = await storeTask(db, owner, t, await admitTask(t));
        if (doc.status === 'admitted') taskIds.push(doc.id); else ctx.log(`rejected by admission gate: ${doc.id}`);
      }
      const sub = await handlers.evaluate({ params: { task_ids: taskIds, agents, level: 2, experiment: params.experiment || job.id }, owner, job: { ...job, state: null, id: job.id }, ctx: { ...ctx, progress: () => {} } });
      out.push({ round: r, fit_n: fit.n, targets: picks.map((p) => ({ family: p.family, difficulty: p.difficulty, predicted: p.p })), tasks: taskIds, passed: sub.passed, runs: sub.runs });
      ctx.progress(r / rounds);
      if (sub.budget_paused) { ctx.log('stopping campaign: free quota exhausted'); break; }
    }
    return { rounds: out };
  },
};

export async function enqueue(owner, type, params = {}) {
  if (!handlers[type]) throw new Error('unknown job type ' + type);
  return getDB().insert('jobs', { type, params, status: 'queued', progress: 0, message: '', log: [], cancel: false }, owner);
}
export const JOB_TYPES = Object.keys(handlers);

export async function runJob(job, worker, signal) {
  const db = getDB();
  const logs = job.log || [];
  let lastFlush = 0;
  const flush = async (force) => { if (force || Date.now() - lastFlush > 700) { lastFlush = Date.now(); await db.patch('jobs', job.id, { log: logs.slice(-200), progress: ctx.p, heartbeat: now() }).catch(() => {}); } };
  const ctx = {
    p: 0, signal,
    log: (m) => { logs.push({ t: now(), m }); flush(); },
    progress: (p) => { ctx.p = p; flush(); },
    check: () => { if (signal?.aborted) throw new Cancelled('cancelled'); },
  };
  try {
    const res = await handlers[job.type]({ params: job.params, owner: job.owner, job, ctx });
    await db.patch('jobs', job.id, { status: 'done', progress: 1, result: res, log: logs.slice(-200), finished_at: now() });
  } catch (e) {
    const cancelled = e instanceof Cancelled || signal?.aborted;
    await db.patch('jobs', job.id, { status: cancelled ? 'cancelled' : 'failed', error: cancelled ? null : String(e.message).slice(0, 600), log: [...logs, { t: now(), m: (cancelled ? 'cancelled' : 'failed: ' + e.message) }].slice(-200), finished_at: now() });
  }
}
export { predict };
