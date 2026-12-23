const state = { token: null, onAuthLost: () => {} };
try { state.token = localStorage.getItem('nx_token'); } catch {}
export const auth = {
  set(t) { state.token = t; try { t ? localStorage.setItem('nx_token', t) : localStorage.removeItem('nx_token'); } catch {} },
  get: () => state.token,
  onLost(f) { state.onAuthLost = f; },
};
export class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

export async function api(path, { method = 'GET', body, signal } = {}) {
  const r = await fetch('/api' + path, { method, signal, headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null;
  try { j = await r.json(); } catch {}
  if (r.status === 401 && state.token) { auth.set(null); state.onAuthLost(); }
  if (!r.ok) throw new ApiError(j?.error || `request failed (${r.status})`, r.status);
  return j;
}
export const get = (p, o) => api(p, o);
export const post = (p, body) => api(p, { method: 'POST', body: body || {} });
export const del = (p) => api(p, { method: 'DELETE' });
export const job = (type, params) => post('/jobs', { type, params });
export const downloadUrl = (id, file) => `/api/exports/${id}/download/${encodeURIComponent(file)}?token=${encodeURIComponent(state.token || '')}`;
