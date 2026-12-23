#!/usr/bin/env node
// Standalone worker: executes jobs queued by a deployed NEXUS UI. Needs the same Supabase env as the deployment.
import './env.js';
import { getDB } from './db.js';
import { startWorker } from './worker.js';
import { backend } from './engine/core.js';
const db = getDB();
if (db.kind !== 'supabase') console.warn('warning: no SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY, this worker only serves the local SQLite file');
const w = startWorker({ embedded: false, concurrency: +(process.env.NEXUS_JOB_CONCURRENCY || 2) });
console.log(`NEXUS worker ${w.id}\n  database: ${db.kind}\n  sandbox : ${backend().use} (${backend().isolation})\n  waiting for jobs…`);
process.on('SIGINT', () => { w.stop(); setTimeout(() => process.exit(0), 500); });
