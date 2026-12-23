// Job worker. Runs embedded in the local server, or standalone (`npm run worker`) on any machine with Docker,
// pointed at the same Supabase project as a deployed UI.
import { hostname } from 'node:os';
import { getDB } from './db.js';
import { runJob } from './jobs.js';
import { backend, refreshBackend } from './engine/core.js';
import { cleanupStrayContainers } from './sandbox.js';
import { sleep, now, uid } from './util.js';

export function startWorker({ embedded = false, concurrency = 1 } = {}) {
  const db = getDB();
  const id = `${embedded ? 'embedded' : 'remote'}-${hostname()}-${uid()}`;
  let stop = false;
  const running = new Map();

  const beat = async () => {
    try { await db.upsertWorker(id, { host: hostname(), embedded, backend: backend().use, isolation: backend().isolation, docker: backend().docker, running: running.size }); } catch {}
  };

  (async () => {
    refreshBackend();
    if (backend().use === 'docker') cleanupStrayContainers();
    // requeue jobs orphaned by a crash: running with a stale heartbeat
    try {
      const stale = await db.list('jobs', { where: { status: 'running' }, limit: 50 });
      for (const j of stale) if (!j.heartbeat || Date.now() - Date.parse(j.heartbeat) > 90_000) await db.patch('jobs', j.id, { status: 'queued', message: 'resumed after worker restart' });
    } catch {}
    const hb = setInterval(beat, 5000); beat();
    const cancelWatch = setInterval(async () => {
      for (const [jid, ctrl] of running) { try { const j = await db.get('jobs', jid); if (j?.cancel) ctrl.abort(); } catch {} }
    }, 2000);
    while (!stop) {
      try {
        if (running.size < concurrency) {
          const job = await db.claimJob(id);
          if (job) {
            const ctrl = new AbortController();
            running.set(job.id, ctrl);
            runJob(job, id, ctrl.signal).finally(() => running.delete(job.id));
            continue;
          }
        }
      } catch (e) { console.error('[worker]', e.message); await sleep(3000); }
      await sleep(running.size ? 1500 : 900);
    }
    clearInterval(hb); clearInterval(cancelWatch);
  })();
  return { id, stop: () => { stop = true; for (const c of running.values()) c.abort(); } };
}
