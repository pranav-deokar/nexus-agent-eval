// Tiny DOM helpers. No framework: views are functions that build nodes and return them.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(3)) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
export const svg = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
};
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const mount = (el, ...kids) => { clear(el).append(...kids.flat().filter(Boolean)); return el; };
export const pct = (x, d = 0) => (x == null ? '–' : (x * 100).toFixed(d) + '%');
export const ago = (iso) => { if (!iso) return ''; const s = (Date.now() - Date.parse(iso)) / 1000; return s < 5 ? 'just now' : s < 60 ? Math.floor(s) + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; };
export const dur = (ms) => (ms == null ? '' : ms < 1000 ? ms + 'ms' : (ms / 1000).toFixed(1) + 's');
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function busy(btn, fn) {
  return async (...a) => {
    btn.classList.add('busy'); btn.disabled = true;
    try { return await fn(...a); } finally { btn.classList.remove('busy'); btn.disabled = false; }
  };
}
export function toggleGroup(options, value, onChange, { multi = false, cls = 'chips', item = 'chip' } = {}) {
  let sel = multi ? new Set(value || []) : value;
  const root = h('div', { class: cls, role: multi ? 'group' : 'radiogroup' });
  const paint = () => root.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(multi ? sel.has(b.dataset.v) : sel === b.dataset.v)));
  for (const o of options) {
    const [v, label] = Array.isArray(o) ? o : [o, o];
    root.append(h('button', { type: 'button', class: item, 'data-v': v, onclick: () => { if (multi) { sel.has(v) ? sel.delete(v) : sel.add(v); } else sel = v; paint(); onChange?.(multi ? [...sel] : sel); } }, label));
  }
  paint();
  root.get = () => (multi ? [...sel] : sel);
  root.set = (v) => { sel = multi ? new Set(v) : v; paint(); };
  return root;
}
