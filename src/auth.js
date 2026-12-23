// Auth. Two modes:
//   local    NEXUS_ACCESS_KEY from .env, single owner "local"
//   supabase email + password through Supabase Auth; every row is owned by the user id and protected by RLS
import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from './util.js';

export const supabaseMode = () => !!(env('SUPABASE_URL') && env('SUPABASE_ANON_KEY'));
const sess = (key) => createHash('sha256').update('nexus-session:' + key).digest('hex');
const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

const cache = new Map();
const attempts = new Map();
export function throttle(ip, max = 10) {
  const now = Date.now(), list = (attempts.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now); attempts.set(ip, list);
  return list.length <= max;
}

const sbHeaders = () => ({ apikey: env('SUPABASE_ANON_KEY'), 'Content-Type': 'application/json' });

export async function login(body) {
  if (supabaseMode()) {
    const r = await fetch(env('SUPABASE_URL') + '/auth/v1/token?grant_type=password', { method: 'POST', headers: sbHeaders(), body: JSON.stringify({ email: body.email, password: body.password }) });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.error_description || j.msg || 'login failed'), { status: 401 });
    return { token: j.access_token, user: { id: j.user.id, email: j.user.email } };
  }
  const key = env('NEXUS_ACCESS_KEY');
  if (!key) throw Object.assign(new Error('NEXUS_ACCESS_KEY is not set. Run `npm run setup`.'), { status: 500 });
  if (!body.key || !eq(String(body.key), key)) throw Object.assign(new Error('wrong access key'), { status: 401 });
  return { token: sess(key), user: { id: 'local', email: 'local' } };
}

export async function signup(body) {
  if (!supabaseMode() || env('NEXUS_ALLOW_SIGNUP', '1') === '0') throw Object.assign(new Error('sign-up is disabled'), { status: 403 });
  const r = await fetch(env('SUPABASE_URL') + '/auth/v1/signup', { method: 'POST', headers: sbHeaders(), body: JSON.stringify({ email: body.email, password: body.password }) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.msg || j.error_description || 'sign-up failed'), { status: 400 });
  return j.access_token ? { token: j.access_token, user: { id: j.user.id, email: j.user.email } } : { confirm: true };
}

export async function authenticate(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return null;
  if (!supabaseMode()) {
    const key = env('NEXUS_ACCESS_KEY');
    return key && eq(token, sess(key)) ? { id: 'local', email: 'local' } : null;
  }
  const hit = cache.get(token);
  if (hit && hit.exp > Date.now()) return hit.user;
  try {
    const r = await fetch(env('SUPABASE_URL') + '/auth/v1/user', { headers: { apikey: env('SUPABASE_ANON_KEY'), Authorization: 'Bearer ' + token } });
    if (!r.ok) return null;
    const j = await r.json();
    const user = { id: j.id, email: j.email };
    cache.set(token, { user, exp: Date.now() + 60_000 });
    return user;
  } catch { return null; }
}
