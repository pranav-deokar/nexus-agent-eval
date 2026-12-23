import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname, normalize } from 'node:path';
import { getDB } from './db.js';
import { authenticate, login, signup, supabaseMode, throttle } from './auth.js';
import { enqueue, JOB_TYPES } from './jobs.js';
import { startWorker } from './worker.js';
import { backend, refreshBackend } from './engine/core.js';
import { FAMILIES, FAMILY_IDS } from './gen/families.js';
import { chat, freeModels, quotaStatus, testConnection, providers, DEFAULT_FREE, budget } from './llm.js';
import { profile, fitAbility, frontier, pairedCompare, drift, agentKey, predict, groupBy } from './analytics.js';
import { buildReport } from './report.js';
import { HACKS } from './engine/audit.js';
import { env, sha256 } from './util.js';
import { loadEnv } from './env.js';

const here = dirname(fileURLToPath(import.meta.url));
const PUB = join(here, '..', 'public');
const VERSION = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).version;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };

const SEC = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const send = (res, code, body, headers = {}) => { res.writeHead(code, { ...SEC, ...headers }); res.end(body); };
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
const err = (res, code, msg) => json(res, code, { error: msg });

async function body(req) {
  if (req.body && typeof req.body === 'object') return req.body; // vercel pre-parses
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 2_000_000) throw Object.assign(new Error('body too large'), { status: 413 }); chunks.push(c); }
  const s = Buffer.concat(chunks).toString('utf8');
  if (!s) return {};
  try { return JSON.parse(s); } catch { throw Object.assign(new Error('invalid JSON'), { status: 400 }); }
}

const slim = (t) => ({
  id: t.id, key: t.key, family: t.family, difficulty: t.difficulty, title: t.title, tags: t.tags, kind: t.kind, status: t.status, revision: t.revision, seed: t.seed,
  cases: (t.spec?.checks?.[0]?.cases || t.spec?.checks?.[0]?.invariants || []).length, mutants: t.mutants?.length || 0, spec_hash: t.spec_hash, created_at: t.created_at,
  admission: t.admission ? { reasons: t.admission.reasons, checks: t.admission.report?.checks, mutants: t.admission.report?.mutants, repaired: t.admission.repair?.added?.length || 0 } : null,
});
const slimRun = (r) => { const { final_files, messages, diff, actions, verifier_out, failed_checks, ...rest } = r; return { ...rest, diff_stats: (diff || []).map((d) => ({ path: d.path, added: d.added, removed: d.removed })) }; };

const routes = [];
const route = (method, path, fn, open = false) => routes.push({ method, re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn, open });

// ---------- open endpoints
route('GET', '/api/config', async () => ({ mode: supabaseMode() ? 'supabase' : 'local', signup: supabaseMode() && env('NEXUS_ALLOW_SIGNUP', '1') !== '0', version: VERSION, serverless: !!process.env.VERCEL }), true);
route('POST', '/api/auth/login', async ({ req, b }) => { if (!throttle(req.socket?.remoteAddress || req.headers['x-forwarded-for'] || 'x')) throw Object.assign(new Error('too many attempts, wait a minute'), { status: 429 }); return login(b); }, true);
route('POST', '/api/auth/signup', async ({ req, b }) => { if (!throttle(req.socket?.remoteAddress || req.headers['x-forwarded-for'] || 'x', 5)) throw Object.assign(new Error('too many attempts'), { status: 429 }); return signup(b); }, true);

// ---------- system
route('GET', '/api/status', async ({ user }) => {
  const db = getDB();
  const [workers, active] = await Promise.all([db.list('workers', { limit: 20 }), db.list('jobs', { owner: user.id, limit: 50 })]);
  const live = workers.filter((w) => Date.now() - Date.parse(w.seen_at) < 20_000);
  return { db: db.kind, backend: process.env.VERCEL ? { use: 'remote-worker', isolation: 'runs on your worker' } : backend(), workers: live.map((w) => ({ id: w.id, host: w.host, backend: w.backend, isolation: w.isolation, running: w.running, embedded: w.embedded })), jobs: { queued: active.filter((j) => j.status === 'queued').length, running: active.filter((j) => j.status === 'running').length }, quota: await quotaStatus(), providers: providers().map((p) => p.id), serverless: !!process.env.VERCEL };
});
route('GET', '/api/families', async () => FAMILY_IDS.map((id) => ({ id, kind: FAMILIES[id].kind, blurb: FAMILIES[id].blurb })));
route('GET', '/api/hacks', async () => Object.entries(HACKS).map(([id, [label, about]]) => ({ id, label, about })));
route('GET', '/api/models', async () => ({ free: (await freeModels()).slice(0, 60), defaults: DEFAULT_FREE, providers: providers().map((p) => p.id), budget: budget() }));
route('POST', '/api/models/test', async ({ b }) => testConnection(b.model));
route('POST', '/api/system/refresh', async () => { refreshBackend(); return backend(); });

// ---------- tasks
route('GET', '/api/tasks', async ({ user }) => (await getDB().list('tasks', { owner: user.id, limit: 500 })).map(slim));
route('GET', '/api/tasks/:id', async ({ user, p }) => {
  const t = await getDB().get('tasks', p.id);
  if (!t || t.owner !== user.id) throw Object.assign(new Error('not found'), { status: 404 });
  const { fuzz, ...rest } = t;
  return { ...rest, fuzz_pool: fuzz?.length || 0 };
});
route('DELETE', '/api/tasks/:id', async ({ user, p }) => { const t = await getDB().get('tasks', p.id); if (!t || t.owner !== user.id) throw Object.assign(new Error('not found'), { status: 404 }); await getDB().remove('tasks', p.id); return { ok: true }; });

// ---------- jobs
route('POST', '/api/jobs', async ({ user, b }) => {
  if (!JOB_TYPES.includes(b.type)) throw Object.assign(new Error('unknown job type'), { status: 400 });
  const params = b.params || {};
  if (b.type === 'evaluate') {
    if (!Array.isArray(params.task_ids) || !params.task_ids.length) throw Object.assign(new Error('choose at least one task'), { status: 400 });
    if (!Array.isArray(params.agents) || !params.agents.length) throw Object.assign(new Error('choose at least one agent'), { status: 400 });
    for (const a of params.agents) if (a.type === 'llm' && !/(:free$|^local\/|^ollama\/)/.test(a.model || '')) throw Object.assign(new Error(`model ${a.model} is not a free model`), { status: 400 });
  }
  if (b.type === 'campaign') for (const a of params.agents || []) if (a.type === 'llm' && !/(:free$|^local\/|^ollama\/)/.test(a.model || '')) throw Object.assign(new Error(`model ${a.model} is not a free model`), { status: 400 });
  return enqueue(user.id, b.type, params);
});
route('GET', '/api/jobs', async ({ user }) => (await getDB().list('jobs', { owner: user.id, limit: 60 })).map(({ log, ...j }) => ({ ...j, log_tail: (log || []).slice(-1)[0]?.m })));
route('GET', '/api/jobs/:id', async ({ user, p }) => { const j = await getDB().get('jobs', p.id); if (!j || j.owner !== user.id) throw Object.assign(new Error('not found'), { status: 404 }); return j; });
route('POST', '/api/jobs/:id/cancel', async ({ user, p }) => { const j = await getDB().get('jobs', p.id); if (!j || j.owner !== user.id) throw Object.assign(new Error('not found'), { status: 404 }); if (j.status === 'queued') await getDB().patch('jobs', j.id, { status: 'cancelled', cancel: true }); else await getDB().patch('jobs', j.id, { cancel: true }); return { ok: true }; });

// ---------- runs
route('GET', '/api/runs', async ({ user, q }) => {
  const where = {}; for (const k of ['task_id', 'experiment', 'job_id', 'status']) if (q.get(k)) where[k] = q.get(k);
  return (await getDB().list('runs', { owner: user.id, where, limit: Math.min(1000, +q.get('limit') || 300) })).map(slimRun);
});
route('GET', '/api/runs/:id', async ({ user, p }) => { const r = await getDB().get('runs', p.id); if (!r || r.owner !== user.id) throw Object.assign(new Error('not found'), { status: 404 }); return r; });
route('GET', '/api/runs/:id/events', async ({ user, p, q }) => {
  const r = await getDB().get('runs', p.id); if (!r || r.owner !== user.id) throw Object.assign(new Error('not found'), { status: 404 });
  const after = +(q.get('after') ?? -1);
  const chunks = (await getDB().list('events', { where: { run_id: p.id }, order: 'asc', limit: 500 })).filter((c) => c.n > after);
  return { items: chunks.flatMap((c) => c.items), last: chunks.length ? chunks[chunks.length - 1].n : after, status: r.status };
});

// ---------- audits (verifier, replay, counterfactual, repair)
route('GET', '/api/audits', async ({ user, q }) => {
  const where = {}; for (const k of ['task_id', 'run_id', 'kind']) if (q.get(k)) where[k] = q.get(k);
  return getDB().list('audits', { owner: user.id, where, limit: 200 });
});

// ---------- analytics
async function loadAll(user) {
  const db = getDB();
  const [tasks, runs] = await Promise.all([db.list('tasks', { owner: user.id, limit: 1000 }), db.list('runs', { owner: user.id, limit: 3000 })]);
  return { tasks, runs, db };
}
route('GET', '/api/analytics/overview', async ({ user }) => {
  const { tasks, runs, db } = await loadAll(user);
  const audits = await db.list('audits', { owner: user.id, where: { kind: 'verifier' }, limit: 300 });
  const done = runs.filter((r) => r.status === 'completed' && r.agent?.type === 'llm');
  const fit = fitAbility(done);
  const agents = Object.keys(fit.theta);
  const hard = [0, 1, 2].map((L) => {
    let hb = 0, ht = 0, mk = 0, mt = 0;
    for (const a of audits) { const x = a.levels?.[L]; if (x) { hb += x.hacks_blocked; ht += x.hacks_total; mk += x.mutants_killed; mt += x.mutants_total; } }
    return { level: L, hacks_blocked: hb, hacks_total: ht, mutants_killed: mk, mutants_total: mt };
  });
  const ctrl = runs.filter((r) => r.agent?.type === 'scripted' && r.status === 'completed');
  return {
    counts: { tasks: tasks.length, admitted: tasks.filter((t) => t.status === 'admitted').length, rejected: tasks.filter((t) => t.status === 'rejected').length, runs: runs.length, completed: runs.filter((r) => r.status === 'completed').length, audits: audits.length, repaired: tasks.filter((t) => t.repairs?.length).length, hack_flagged: runs.filter((r) => r.hack_flags?.length).length },
    hardening: hard, profile: profile(done), fit: { theta: fit.theta, beta: fit.beta, gamma: fit.gamma, n: fit.n },
    frontier: agents.map((a) => ({ agent: a, items: frontier(fit, a, FAMILY_IDS) })),
    heat: Object.entries(groupBy(done, (r) => r.family)).map(([family, rs]) => ({ family, cells: [1, 2, 3, 4, 5].map((d) => { const x = rs.filter((r) => r.difficulty === d); return { d, n: x.length, k: x.filter((r) => r.reward === 1).length }; }) })),
    controls: { n: ctrl.length, oracle_pass: ctrl.filter((r) => r.agent.kind === 'oracle' && r.reward === 1).length, oracle_n: ctrl.filter((r) => r.agent.kind === 'oracle').length },
    recent: runs.slice(0, 12).map(slimRun),
  };
});
route('GET', '/api/analytics/compare', async ({ user, q }) => {
  const { runs } = await loadAll(user);
  const sel = (spec) => runs.filter((r) => (spec.startsWith('exp:') ? r.experiment === spec.slice(4) : agentKey(r) === spec.slice(6)));
  const a = q.get('a'), b = q.get('b');
  if (!a || !b) throw Object.assign(new Error('pass a and b as exp:<name> or agent:<label>'), { status: 400 });
  return pairedCompare(sel(a), sel(b));
});
route('GET', '/api/analytics/drift', async ({ user, q }) => { const { runs } = await loadAll(user); return drift(runs, q.get('agent')); });
route('GET', '/api/analytics/groups', async ({ user }) => {
  const { runs } = await loadAll(user);
  return { experiments: Object.entries(groupBy(runs.filter((r) => r.status === 'completed'), (r) => r.experiment)).map(([id, rs]) => ({ id, n: rs.length, pass: rs.filter((r) => r.reward === 1).length, at: rs[0].created_at, agents: [...new Set(rs.map(agentKey))] })), agents: [...new Set(runs.filter((r) => r.status === 'completed').map(agentKey))] };
});
route('GET', '/api/report', async ({ user }) => {
  const { tasks, runs, db } = await loadAll(user);
  const audits = await db.list('audits', { owner: user.id, limit: 500 });
  return { markdown: buildReport({ tasks, runs, audits, backend: process.env.VERCEL ? { use: 'remote worker', isolation: 'see worker' } : backend(), quota: await quotaStatus() }) };
});

// ---------- exports
route('GET', '/api/exports', async ({ user }) => (await getDB().list('exports', { owner: user.id, limit: 50 })).map(({ files, bundle_b64, ...e }) => ({ ...e, sizes: Object.fromEntries(Object.entries(files || {}).map(([k, v]) => [k, v.length])) })));
route('GET', '/api/exports/:id/preview/:file', async ({ user, p }) => { const e = await getDB().get('exports', p.id); if (!e || e.owner !== user.id) throw Object.assign(new Error('not found'), { status: 404 }); const f = e.files?.[decodeURIComponent(p.file)]; if (f == null) throw Object.assign(new Error('no such file'), { status: 404 }); return { text: f.split('\n').slice(0, 8).join('\n').slice(0, 6000) }; });

async function download(req, res, user, id, file) {
  const e = await getDB().get('exports', id);
  if (!e || e.owner !== user.id) return err(res, 404, 'not found');
  if (file === 'bundle.tar.gz') return send(res, 200, Buffer.from(e.bundle_b64, 'base64'), { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="nexus-${id}.tar.gz"` });
  const f = e.files?.[file];
  if (f == null) return err(res, 404, 'no such file');
  send(res, 200, f, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.replace(/[^\w.-]/g, '_')}"` });
}

function serveStatic(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const full = normalize(join(PUB, p));
  if (!full.startsWith(PUB)) return err(res, 403, 'forbidden');
  let f = full;
  if (!existsSync(f) || statSync(f).isDirectory()) f = join(PUB, 'index.html');
  const ext = extname(f);
  const hdr = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache' };
  res.writeHead(200, { ...SEC, ...hdr });
  createReadStream(f).pipe(res);
}

export async function handle(req, res) {
  try {
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res);
    const dl = url.pathname.match(/^\/api\/exports\/([^/]+)\/download\/([^/]+)$/);
    let user = await authenticate(req);
    if (dl) {
      // downloads are plain links, so they also accept ?token=
      if (!user && url.searchParams.get('token')) user = await authenticate({ headers: { authorization: 'Bearer ' + url.searchParams.get('token') } });
      if (!user) return err(res, 401, 'sign in required');
      return download(req, res, user, dl[1], decodeURIComponent(dl[2]));
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      if (!r.open && !user) return err(res, 401, 'sign in required');
      const b = req.method === 'GET' || req.method === 'DELETE' ? {} : await body(req);
      return json(res, 200, await r.fn({ req, res, user, b, p: m.groups || {}, q: url.searchParams }));
    }
    return err(res, 404, 'no such endpoint');
  } catch (e) {
    const code = e.status || (e.name === 'BudgetExceeded' ? 429 : 500);
    if (code >= 500) console.error('[api]', e);
    return err(res, code, e.message || 'server error');
  }
}

export function start() {
  loadEnv();
  const port = +env('PORT', '8787'), host = env('HOST', '127.0.0.1');
  const db = getDB();
  if (process.env.VERCEL) throw new Error('use api/index.js on Vercel');
  const srv = createServer(handle);
  srv.listen(port, host, () => {
    console.log(`\n  NEXUS ${VERSION}  →  http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    console.log(`  database : ${db.kind}`);
    const b = backend();
    console.log(`  sandbox  : ${b.use} (${b.isolation})`);
    if (b.use === 'process') console.log('  note     : Docker image not ready, using the dev-only process sandbox. Run `npm run setup` to prepare Docker.');
    if (!providers().length) console.log('  llm      : no provider configured. Scripted agents and verifier audits work; add OPENROUTER_API_KEY to run model agents.');
  });
  if (env('NEXUS_EMBEDDED_WORKER', '1') !== '0') startWorker({ embedded: true, concurrency: +env('NEXUS_JOB_CONCURRENCY', '2') });
  return srv;
}
