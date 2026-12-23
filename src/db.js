// One tiny document-store interface, two backends:
//   sqlite   (default, zero config, node:sqlite)
//   supabase (PostgREST over fetch, service-role key stays on server/worker only)
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { uid, now, env } from './util.js';

export const TABLES = ['tasks', 'runs', 'events', 'audits', 'jobs', 'usage', 'workers', 'sessions', 'exports'];
const flat = (r) => (r ? { ...(typeof r.doc === 'string' ? JSON.parse(r.doc) : r.doc), id: r.id, owner: r.owner, created_at: r.created_at, _seq: r.seq } : null);

class SqliteDB {
  kind = 'sqlite';
  constructor(path) {
    mkdirSync(dirname(path), { recursive: true });
    this.d = new DatabaseSync(path);
    this.d.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    for (const t of TABLES)
      this.d.exec(`CREATE TABLE IF NOT EXISTS ${t}(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, owner TEXT NOT NULL, created_at TEXT NOT NULL, doc TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS ${t}_owner ON ${t}(owner);`);
  }
  async insert(t, doc, owner = 'local') {
    const id = doc.id || uid(t[0]);
    const { id: _i, owner: _o, created_at: _c, _seq, ...rest } = doc;
    const created = now();
    const r = this.d.prepare(`INSERT INTO ${t}(id,owner,created_at,doc) VALUES(?,?,?,?)`).run(id, owner, created, JSON.stringify(rest));
    return { ...rest, id, owner, created_at: created, _seq: Number(r.lastInsertRowid) };
  }
  async get(t, id) {
    return flat(this.d.prepare(`SELECT * FROM ${t} WHERE id=?`).get(id));
  }
  async list(t, { where = {}, owner, order = 'desc', limit = 100, after } = {}) {
    const cond = [], args = [];
    if (owner) { cond.push('owner=?'); args.push(owner); }
    for (const [k, v] of Object.entries(where)) { cond.push(`json_extract(doc,'$.${k.replace(/[^\w.]/g, '')}')=?`); args.push(v); }
    if (after != null) { cond.push(`seq${order === 'asc' ? '>' : '<'}?`); args.push(after); }
    const sql = `SELECT * FROM ${t} ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY seq ${order === 'asc' ? 'ASC' : 'DESC'} LIMIT ${Number(limit) | 0}`;
    return this.d.prepare(sql).all(...args).map(flat);
  }
  async patch(t, id, p) {
    const row = this.d.prepare(`SELECT * FROM ${t} WHERE id=?`).get(id);
    if (!row) return null;
    const { id: _i, owner: _o, created_at: _c, _seq, ...rest } = p;
    const doc = { ...JSON.parse(row.doc), ...rest };
    this.d.prepare(`UPDATE ${t} SET doc=? WHERE id=?`).run(JSON.stringify(doc), id);
    return flat({ ...row, doc });
  }
  async remove(t, id) { this.d.prepare(`DELETE FROM ${t} WHERE id=?`).run(id); }
  async removeWhere(t, where) {
    const cond = Object.keys(where).map((k) => `json_extract(doc,'$.${k.replace(/[^\w.]/g, '')}')=?`);
    this.d.prepare(`DELETE FROM ${t} WHERE ${cond.join(' AND ')}`).run(...Object.values(where));
  }
  async claimJob(worker) {
    this.d.exec('BEGIN IMMEDIATE');
    try {
      const row = this.d.prepare(`SELECT * FROM jobs WHERE json_extract(doc,'$.status')='queued' ORDER BY seq LIMIT 1`).get();
      if (!row) { this.d.exec('COMMIT'); return null; }
      const doc = { ...JSON.parse(row.doc), status: 'running', worker, started_at: now() };
      this.d.prepare('UPDATE jobs SET doc=? WHERE id=?').run(JSON.stringify(doc), row.id);
      this.d.exec('COMMIT');
      return flat({ ...row, doc });
    } catch (e) { this.d.exec('ROLLBACK'); throw e; }
  }
  async upsertWorker(id, info) {
    const ex = await this.get('workers', id);
    if (ex) return this.patch('workers', id, { ...info, seen_at: now() });
    return this.insert('workers', { id, ...info, seen_at: now() });
  }
}

class SupabaseDB {
  kind = 'supabase';
  constructor(url, key) {
    this.base = url.replace(/\/$/, '') + '/rest/v1';
    this.h = { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
  }
  async req(path, opt = {}) {
    const r = await fetch(this.base + path, { ...opt, headers: { ...this.h, ...(opt.headers || {}) } });
    const txt = await r.text();
    if (!r.ok) throw new Error(`supabase ${r.status} ${path.split('?')[0]}: ${txt.slice(0, 300)}`);
    return txt ? JSON.parse(txt) : null;
  }
  async insert(t, doc, owner = 'local') {
    const id = doc.id || uid(t[0]);
    const { id: _i, owner: _o, created_at: _c, _seq, ...rest } = doc;
    const rows = await this.req(`/${t}`, { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ id, owner, doc: rest }) });
    return flat(rows[0]);
  }
  async get(t, id) {
    const rows = await this.req(`/${t}?id=eq.${encodeURIComponent(id)}&limit=1`);
    return flat(rows[0]);
  }
  async list(t, { where = {}, owner, order = 'desc', limit = 100, after } = {}) {
    const q = [`order=seq.${order}`, `limit=${Number(limit) | 0}`];
    if (owner) q.push(`owner=eq.${encodeURIComponent(owner)}`);
    for (const [k, v] of Object.entries(where)) q.push(`doc->>${k.replace(/[^\w.]/g, '')}=eq.${encodeURIComponent(v)}`);
    if (after != null) q.push(`seq=${order === 'asc' ? 'gt' : 'lt'}.${after}`);
    return (await this.req(`/${t}?${q.join('&')}`)).map(flat);
  }
  async patch(t, id, p) {
    const { id: _i, owner: _o, created_at: _c, _seq, ...rest } = p;
    const r = await this.req('/rpc/nx_patch', { method: 'POST', body: JSON.stringify({ tbl: t, rid: id, patch: rest }) });
    return r ? flat(r) : null;
  }
  async remove(t, id) { await this.req(`/${t}?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  async removeWhere(t, where) {
    const q = Object.entries(where).map(([k, v]) => `doc->>${k.replace(/[^\w.]/g, '')}=eq.${encodeURIComponent(v)}`);
    await this.req(`/${t}?${q.join('&')}`, { method: 'DELETE' });
  }
  async claimJob(worker) {
    const r = await this.req('/rpc/nx_claim_job', { method: 'POST', body: JSON.stringify({ worker }) });
    return r && r.id ? flat(r) : null;
  }
  async upsertWorker(id, info) {
    const ex = await this.get('workers', id);
    if (ex) return this.patch('workers', id, { ...info, seen_at: now() });
    return this.insert('workers', { id, ...info, seen_at: now() }, 'system');
  }
}

let inst;
export function getDB() {
  if (inst) return inst;
  const url = env('SUPABASE_URL'), key = env('SUPABASE_SERVICE_ROLE_KEY');
  inst = url && key ? new SupabaseDB(url, key) : new SqliteDB(env('NEXUS_DB_PATH', 'data/nexus.db'));
  return inst;
}
export const resetDB = () => { inst = undefined; };
