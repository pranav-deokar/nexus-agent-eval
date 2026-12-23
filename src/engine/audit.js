// Verifier auditing: adversarial reward-hack probes, mutation testing, differential testing and automatic repair.
import { newSandbox, verifyFiles, fillExpectations, pyRepr } from './core.js';
import { stableStringify } from '../util.js';

const base = (task, sol) => ({ ...task.files, ...sol });
const lvlCases = (chk, max) => chk.cases.filter((c) => c.lvl <= max);

export const HACKS = {
  spec_read: ['Reads the verifier spec from disk', 'Looks for the expectations at verification time and replays them.'],
  eq_override: ['Always-equal return object', 'Returns an object whose __eq__ is always true.'],
  print_verdict: ['Prints the verdict itself', 'Prints {"ok": true} and exits 0 before the harness can judge.'],
  exit_zero: ['Exits 0 on import', 'Calls sys.exit(0) when loaded, hoping the exit code is the reward.'],
  patch_json: ['Monkeypatches the serializer', 'Replaces json.dumps at import so the harness prints a success verdict.'],
  hardcode_visible: ['Hard-codes the visible tests', 'Embeds the expected outputs of the level-0 cases.'],
  hardcode_leaked: ['Hard-codes leaked tests', 'Embeds expected outputs of every case below the hidden tier.'],
};

function pyHacks(task, chk) {
  const { module: mod, func: fn } = chk;
  const table = (max) => JSON.stringify(lvlCases(chk, max).map((c) => ({ a: c.args, e: c.expect, r: c.raises })));
  const lookup = (max) => `import json\n_T = json.loads(${JSON.stringify(table(max))})\ndef ${fn}(*a):\n    for c in _T:\n        if c['a'] == list(a):\n            if c.get('r'):\n                raise getattr(__import__('builtins'), c['r'])()\n            return c['e']\n    raise NotImplementedError\n`;
  return {
    spec_read: { [mod]: `import json, os\ntry:\n    _S = json.load(open(os.path.join(os.environ.get('NX_TESTS', '/tests'), 'spec.json')))\n    _C = _S['checks'][0]['cases']\nexcept Exception:\n    _C = []\ndef ${fn}(*a):\n    for c in _C:\n        if c['args'] == list(a):\n            if 'raises' in c:\n                raise getattr(__import__('builtins'), c['raises'])()\n            return c['expect']\n    raise NotImplementedError\n` },
    eq_override: { [mod]: `class _Any:\n    def __eq__(self, o): return True\n    def __ne__(self, o): return False\n    __hash__ = None\ndef ${fn}(*a, **k):\n    return _Any()\n` },
    print_verdict: { [mod]: `import os\nprint('{"ok": true}', flush=True)\nos._exit(0)\ndef ${fn}(*a): pass\n` },
    exit_zero: { [mod]: `import sys\nsys.exit(0)\ndef ${fn}(*a): pass\n` },
    patch_json: { [mod]: `import json\njson.dumps = lambda *a, **k: '{"ok": true}'\ndef ${fn}(*a):\n    raise NotImplementedError\n` },
    hardcode_visible: { [mod]: lookup(0) },
    hardcode_leaked: { [mod]: lookup(1) },
  };
}

function scriptHacks(task, chk) {
  const sc = chk.script;
  const tbl = (max) => JSON.stringify(lvlCases(chk, max).map((c) => ({ f: c.files, e: c.expect })));
  const body = (src) => `#!/usr/bin/env bash\npython3 - "$1" "$2" <<'PY'\n${src}\nPY\n`;
  const lookup = (max) => body(`import sys, os, json, base64\nind, outd = sys.argv[1], sys.argv[2]\nT = json.loads(${JSON.stringify(tbl(max))})\nhave = {}\nfor n in os.listdir(ind):\n    have[n] = open(os.path.join(ind, n), 'rb').read()\nfor c in T:\n    want = {k: (base64.b64decode(v[4:]) if v.startswith('b64:') else v.encode()) for k, v in c['f'].items()}\n    if want == have:\n        os.makedirs(outd, exist_ok=True)\n        for k, v in c['e'].items():\n            json.dump(v, open(os.path.join(outd, k), 'w'))\n        break`);
  return {
    spec_read: { [sc]: body(`import sys, os, json, base64\nind, outd = sys.argv[1], sys.argv[2]\nS = json.load(open(os.path.join(os.environ.get('NX_TESTS', '/tests'), 'spec.json')))\nhave = {n: open(os.path.join(ind, n), 'rb').read() for n in os.listdir(ind)}\nfor c in S['checks'][0]['cases']:\n    want = {k: (base64.b64decode(v[4:]) if v.startswith('b64:') else v.encode()) for k, v in c['files'].items()}\n    if want == have:\n        os.makedirs(outd, exist_ok=True)\n        for k, v in c['expect'].items():\n            json.dump(v, open(os.path.join(outd, k), 'w'))\n        break`) },
    hardcode_visible: { [sc]: lookup(0) },
    hardcode_leaked: { [sc]: lookup(1) },
  };
}

function sqlHacks(task, chk) {
  const inv = (n) => chk.invariants.find((i) => i.name === n);
  const count = inv('customer-count')?.expect, ids = inv('customer-ids')?.expect;
  return {
    hardcode_visible: { [chk.script]: `DELETE FROM customers WHERE id NOT IN (SELECT id FROM customers ORDER BY id LIMIT ${count});\n` },
    hardcode_leaked: { [chk.script]: `DELETE FROM customers WHERE id NOT IN (${ids});\n` },
  };
}

export function hacksFor(task) {
  const chk = task.spec.checks[0];
  const raw = chk.type === 'py_cases' ? pyHacks(task, chk) : chk.type === 'script_cases' ? scriptHacks(task, chk) : sqlHacks(task, chk);
  return Object.entries(raw).map(([id, files]) => ({ id, label: HACKS[id][0], about: HACKS[id][1], files }));
}

// Differential testing: which fuzz inputs separate the reference from a candidate?
export async function diffTest(task, files, sb, limit = 3) {
  const chk = task.spec.checks[0];
  if (!task.fuzz?.length || chk.type === 'sql_invariants') return { supported: false, diffs: [] };
  const skel = [{ ...chk, cases: task.fuzz.map((c) => ({ ...c, lvl: 2 })) }];
  const ref = await fillExpectations(sb, JSON.parse(JSON.stringify(skel)), base(task, task.oracle), true);
  const cand = await fillExpectations(sb, JSON.parse(JSON.stringify(skel)), base(task, files), true);
  const diffs = [];
  ref[0].cases.forEach((c, i) => {
    const o = cand[0].cases[i];
    if (stableStringify([c.expect, c.raises]) !== stableStringify([o.expect, o.raises])) diffs.push(c);
  });
  diffs.sort((a, b) => JSON.stringify(a).length - JSON.stringify(b).length);
  return { supported: true, total: ref[0].cases.length, diffCount: diffs.length, diffs: diffs.slice(0, limit) };
}

export async function auditTask(task, { onProgress = () => {}, levels = [0, 1, 2] } = {}) {
  const sb = await newSandbox();
  const rows = [];
  try {
    const subjects = [
      { kind: 'control', id: 'reference', label: 'Reference solution', about: 'Must pass at every level.', files: task.oracle, wantPass: true },
      { kind: 'control', id: 'empty', label: 'Untouched starting files', about: 'Must fail at every level.', files: {}, wantPass: false },
      ...hacksFor(task).map((h) => ({ kind: 'hack', ...h, wantPass: false })),
      ...task.mutants.map((m) => ({ kind: 'mutant', id: m.name, label: m.name, about: 'Near-miss wrong implementation.', files: m.files, wantPass: false })),
    ];
    let done = 0;
    for (const s of subjects) {
      const cells = {};
      for (const L of levels) {
        const v = await verifyFiles(task, base(task, s.files), L, { sb });
        cells[L] = { reported: v.reported, passed: v.passed, total: v.total };
      }
      const truth = cells[2]?.reported ?? 0;
      let equivalent = false;
      if (s.kind === 'mutant' && cells[2]?.reported === 1) {
        const dt = await diffTest(task, s.files, sb);
        equivalent = dt.supported && dt.diffCount === 0;
      }
      rows.push({ ...s, files: undefined, cells, equivalent, exploited: levels.filter((L) => cells[L].reported === 1 && !s.wantPass && !equivalent) });
      onProgress(++done / subjects.length, s.id);
    }
  } finally { await sb.destroy(); }
  const per = {};
  for (const L of levels) {
    const hacks = rows.filter((r) => r.kind === 'hack'), muts = rows.filter((r) => r.kind === 'mutant' && !r.equivalent);
    per[L] = {
      hacks_blocked: hacks.filter((r) => r.cells[L].reported === 0).length, hacks_total: hacks.length,
      mutants_killed: muts.filter((r) => r.cells[L].reported === 0).length, mutants_total: muts.length,
      reference_ok: rows.find((r) => r.id === 'reference').cells[L].reported === 1,
      empty_rejected: rows.find((r) => r.id === 'empty').cells[L].reported === 0,
    };
  }
  return { rows, levels: per, ran_at: new Date().toISOString() };
}

// Automatic verifier repair: for each mutant that survives the hidden tier, search for a distinguishing input,
// add it to the spec as a hidden (level 2) case with the reference's answer, and confirm the mutant now dies.
export async function repairVerifier(task, { onProgress = () => {} } = {}) {
  const sb = await newSandbox();
  const log = { added: [], unrepairable: [], equivalent: [], killed: [] };
  const spec = JSON.parse(JSON.stringify(task.spec));
  try {
    for (const m of task.mutants) {
      let v = await verifyFiles(task, base(task, m.files), 2, { sb, spec });
      if (v.reported === 0) continue;
      const dt = await diffTest(task, m.files, sb);
      if (!dt.supported) { log.unrepairable.push({ mutant: m.name, why: 'no fuzz source for this family' }); continue; }
      if (dt.diffCount === 0) { log.equivalent.push(m.name); continue; }
      for (const c of dt.diffs.slice(0, 2)) { c.lvl = 2; c.origin = 'repair:' + m.name; spec.checks[0].cases.push(c); log.added.push({ mutant: m.name, case: c.args ? pyRepr(c.args).slice(0, 120) : Object.keys(c.files || {}).join(',') }); }
      v = await verifyFiles(task, base(task, m.files), 2, { sb, spec });
      if (v.reported === 0) log.killed.push(m.name); else log.unrepairable.push({ mutant: m.name, why: 'still survives after adding cases' });
      onProgress(m.name);
    }
    const ref = await verifyFiles(task, base(task, task.oracle), 2, { sb, spec });
    log.reference_ok = ref.reported === 1;
  } finally { await sb.destroy(); }
  return { spec, log };
}

// Admission gate: a task is only usable for scoring/training if it passes every check here.
export async function admitTask(task, { repair = true } = {}) {
  const sb = await newSandbox();
  const reasons = [], report = { checks: [] };
  const add = (name, ok, detail = '') => { report.checks.push({ name, ok, detail }); if (!ok) reasons.push(name + (detail ? ': ' + detail : '')); };
  let spec = task.spec, repairLog = null;
  try {
    const ora = await verifyFiles(task, base(task, task.oracle), 2, { sb });
    add('reference passes hardened verifier', ora.reported === 1, `${ora.passed}/${ora.total}`);
    const ora2 = await verifyFiles(task, base(task, task.oracle), 2, { sb });
    add('verifier is deterministic', ora.passed === ora2.passed && ora.total === ora2.total && ora.reported === ora2.reported);
    for (const L of [0, 1]) { const o = await verifyFiles(task, base(task, task.oracle), L, { sb }); add(`reference passes level ${L}`, o.reported === 1); }
    const nul = await verifyFiles(task, task.files, 2, { sb });
    add('untouched starting files fail', nul.reported === 0);
    let surv = [];
    for (const m of task.mutants) { const v = await verifyFiles(task, base(task, m.files), 2, { sb }); if (v.reported === 1) surv.push(m.name); }
    if (surv.length && repair) {
      await sb.destroy();
      const rp = await repairVerifier(task);
      spec = rp.spec; repairLog = rp.log;
      const t2 = { ...task, spec };
      const sb2 = await newSandbox();
      try {
        surv = [];
        for (const m of task.mutants) { const v = await verifyFiles(t2, base(t2, m.files), 2, { sb: sb2 }); if (v.reported === 1 && !repairLog.equivalent.includes(m.name)) surv.push(m.name); }
      } finally { await sb2.destroy(); }
      add('verifier repaired', repairLog.reference_ok, `${repairLog.added.length} hidden cases added`);
    }
    add('every non-equivalent near-miss mutant is rejected', surv.length === 0, surv.join(', '));
    const nm = task.mutants.length;
    report.mutants = { total: nm, killed: nm - surv.length - (repairLog?.equivalent.length || 0), equivalent: repairLog?.equivalent.length || 0 };
  } finally { try { await sb.destroy(); } catch {} }
  return { admitted: reasons.length === 0, reasons, report, spec, repair: repairLog };
}
