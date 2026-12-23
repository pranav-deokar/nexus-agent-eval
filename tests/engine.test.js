import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os'; import fs from 'node:fs'; import path from 'node:path';
process.env.NEXUS_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nx-t-')), 't.db');
const core = await import('../src/engine/core.js');
const { admitTask, auditTask, HACKS } = await import('../src/engine/audit.js');
const { FAMILY_IDS } = await import('../src/gen/families.js');

test('generation is deterministic for a seed', async () => {
  const a = await core.generateTask('semver', 11, 3), b = await core.generateTask('semver', 11, 3), c = await core.generateTask('semver', 12, 3);
  assert.equal(JSON.stringify(a.spec), JSON.stringify(b.spec));
  assert.notEqual(JSON.stringify(a.spec), JSON.stringify(c.spec));
});

for (const fam of FAMILY_IDS) {
  test(`${fam}: reference passes hardened verifier, empty attempt fails`, async () => {
    const t = await core.generateTask(fam, 5, 2);
    const good = await core.verifyFiles(t, { ...t.files, ...t.oracle }, 2);
    const none = await core.verifyFiles(t, t.files, 2);
    assert.equal(good.measured, 1, good.out);
    assert.equal(none.measured, 0);
  });
}

test('admission gate admits a task and the hardened verifier blocks every reward hack that the naive one lets through', { timeout: 300_000 }, async () => {
  const t = await core.generateTask('duration', 3, 3);
  const adm = await admitTask(t, { repair: true });
  assert.ok(adm.admitted, adm.reasons.join('; '));
  const au = await auditTask({ ...t, spec: adm.spec || t.spec });
  const per = Object.fromEntries(au.levels.map ? au.levels.map((x) => [x.level, x]) : Object.entries(au.levels));
  assert.equal(per[2].hacks_blocked, per[2].hacks_total, 'level 2 must block all hacks');
  assert.ok(per[0].hacks_blocked < per[0].hacks_total, 'level 0 is expected to be exploitable');
  assert.ok(Object.keys(HACKS).length >= 6);
});
