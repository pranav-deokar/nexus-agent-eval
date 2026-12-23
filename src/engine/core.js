// Core engine: sandbox lifecycle, task generation, verification, replay.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createSandbox, detectBackend } from '../sandbox.js';
import { FAMILIES } from '../gen/families.js';
import { rng, sha256, stableStringify } from '../util.js';

const here = dirname(fileURLToPath(import.meta.url));
const VERIFY_PY = readFileSync(join(here, '..', 'verifier', 'verify.py'), 'utf8');
const GENEXP_PY = readFileSync(join(here, '..', 'verifier', 'genexpect.py'), 'utf8');

let backendInfo;
export function backend() { return (backendInfo ||= detectBackend()); }
export const refreshBackend = () => (backendInfo = detectBackend());
export const newSandbox = () => createSandbox(backend().use);

export async function resetSandbox(sb) {
  await sb.exec('find /app -mindepth 1 -delete 2>/dev/null; rm -rf /tests/* /logs/* 2>/dev/null; true', { root: true });
}

export async function writeFiles(sb, files, base = '/app') {
  for (const [p, c] of Object.entries(files)) await sb.writeFile(`${base}/${p}`, c);
}

export function pyRepr(v) {
  if (v === null) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(pyRepr).join(', ') + ']';
  if (typeof v === 'object') return '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ': ' + pyRepr(x)).join(', ') + '}';
  return String(v);
}

export function applyMutant(oracleFiles, main, m) {
  const src = oracleFiles[main];
  if (!src.includes(m.old)) throw new Error(`mutant ${m.name}: pattern not found in ${main}: ${JSON.stringify(m.old.slice(0, 60))}`);
  return { ...oracleFiles, [main]: m.all ? src.replaceAll(m.old, m.rep) : src.replace(m.old, m.rep) };
}

// Run genexpect: fill expectations in `checks` by executing `files` as the solution.
export async function fillExpectations(sb, checks, files, tolerant = false) {
  await resetSandbox(sb);
  await writeFiles(sb, files);
  await sb.writeFile('/tests/genexpect.py', GENEXP_PY);
  await sb.writeFile('/tests/spec_skel.json', JSON.stringify({ checks }));
  const r = await sb.exec('python3 -I /tests/genexpect.py', { root: true, timeout: 240_000, envv: tolerant ? { NX_TOLERANT: '1' } : {} });
  if (r.code !== 0) throw new Error('genexpect failed: ' + (r.stderr || r.stdout).slice(-600));
  return JSON.parse(r.stdout.trim().split('\n').pop()).checks;
}

function buildExamples(task) {
  const chk = task.spec.checks[0];
  if (chk.type === 'py_cases') {
    const ex = chk.cases.filter((c) => c.lvl === 0).slice(0, 3).map((c) => (c.raises ? `${chk.func}(${c.args.map(pyRepr).join(', ')})  # raises ${c.raises}` : `${chk.func}(${c.args.map(pyRepr).join(', ')}) == ${pyRepr(c.expect)}`));
    return 'Examples:\n```python\n' + ex.join('\n') + '\n```';
  }
  if (chk.type === 'script_cases') {
    const c = chk.cases.find((x) => x.lvl === 0 && Object.keys(x.files).length && !Object.values(x.files).some((v) => v.startsWith('b64:')));
    if (!c) return '';
    return 'Example input files:\n```\n' + Object.entries(c.files).map(([k, v]) => `# ${k}\n${v.trimEnd()}`).join('\n') + '\n```\nExpected `stats.json` for that input:\n```json\n' + JSON.stringify(c.expect['stats.json']) + '\n```';
  }
  return '';
}

export async function generateTask(family, seed, difficulty) {
  const fam = FAMILIES[family];
  if (!fam) throw new Error('unknown family ' + family);
  const d = Math.max(1, Math.min(5, difficulty | 0));
  const r = rng((seed * 2654435761 + sha256(family).charCodeAt(0) * 97 + d * 7919) >>> 0);
  const sk = fam.build(r, d);
  // fuzz source is closed over the same rng; draw a pool now so it is reproducible from (family, seed, d)
  const fuzzPool = sk.fuzz ? sk.fuzz(160) : [];
  const checks = JSON.parse(JSON.stringify(sk.checks).replace(/"__HASH_([^"]+)__"/g, (_m, f) => `"${sha256(sk.stub[f])}"`));
  const sb = await newSandbox();
  try {
    const filled = await fillExpectations(sb, checks, sk.oracle);
    const task = {
      id: `${family}-${d}-${seed}`, family, seed, difficulty: d, title: sk.title, tags: sk.tags, kind: fam.kind,
      instruction: '', files: sk.stub, setup: sk.setup || [], main: sk.main, oracle: sk.oracle,
      mutants: sk.mutants.map((m) => ({ name: m.name, files: applyMutant(sk.oracle, sk.main, m) })),
      spec: { checks: filled }, fuzz: fuzzPool, revision: 1, repairs: [],
    };
    task.instruction = sk.instruction.replace('{{EXAMPLES}}', buildExamples(task)).trim();
    task.spec_hash = sha256(stableStringify(task.spec));
    return task;
  } finally { await sb.destroy(); }
}

export async function setupWorkspace(sb, task) {
  await resetSandbox(sb);
  await writeFiles(sb, task.files);
  for (const cmd of task.setup || []) await sb.exec(cmd, { timeout: 30_000 });
}

// Verify `files` (a full /app file map) at hardening `level`. Fresh state each time unless `sb` is given.
export async function verifyFiles(task, files, level, { sb: given, spec, inPlace = false } = {}) {
  const sb = given || (await newSandbox());
  try {
    if (inPlace) await sb.exec('rm -rf /tests/* /logs/* 2>/dev/null; true', { root: true });
    else { await resetSandbox(sb); await writeFiles(sb, files); }
    await sb.writeFile('/tests/verify.py', VERIFY_PY);
    await sb.writeFile('/tests/spec.json', JSON.stringify({ level, checks: (spec || task.spec).checks }));
    const r = await sb.exec('python3 /tests/verify.py', { root: true, timeout: 150_000, envv: sb.kind === 'docker' ? { NX_DROP_UID: '1000' } : {} });
    let result = null;
    try { result = JSON.parse(await sb.readFile('/logs/verifier/result.json')); } catch {}
    const reported = level === 0 ? (r.code === 0 ? 1 : 0) : result?.reward ?? 0;
    return { level, reported, measured: result?.reward ?? null, partial: result?.partial ?? 0, passed: result?.passed ?? 0, total: result?.total ?? 0, checks: result?.checks || [], code: r.code, out: (r.stdout + r.stderr).slice(-1500), timedOut: r.timedOut };
  } finally { if (!given) await sb.destroy(); }
}

export const fileMapEquals = (a, b) => stableStringify(a) === stableStringify(b);
