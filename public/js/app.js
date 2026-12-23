import { h, $, mount, clear, svg, ago } from './dom.js';
import { api, get, post, auth } from './api.js';
import * as store from './store.js';
import { stage, fx, webgl } from './gl/kit.js';
import { coreScene, demoData } from './gl/core.js';
import { enter, out as animOut, gsapOK } from './anim.js';

const VIEWS = [
  ['overview', 'Overview'], ['tasks', 'Tasks'], ['runs', 'Runs'], ['verifiers', 'Verifiers'], ['lab', 'Lab'], ['compare', 'Compare'], ['campaign', 'Campaign'], ['datasets', 'Datasets'], ['report', 'Report'], ['settings', 'Settings'],
];
const ICONS = {
  overview: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8.5"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21"/>',
  tasks: '<path d="M12 3l6.5 3.75v7.5L12 18l-6.5-3.75v-7.5z"/><path d="M12 12V6.5M12 12l5-2.9M12 12l-5-2.9"/><path d="M12 18v3"/>',
  runs: '<path d="M2.5 12h4l2.5-6.5 4 13 3-9 1.8 2.5h3.2"/>',
  verifiers: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  lab: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 7v10M6 9c0 3 4 3 10 3"/>',
  compare: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
  campaign: '<ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(-28 12 12)"/><circle cx="12" cy="12" r="2"/><circle cx="19.2" cy="7.6" r="1"/>',
  datasets: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5M3 16.5l9 5 9-5"/>',
  report: '<path d="M6 3h8.5L19 7.5V21H6z"/><path d="M14 3v5h5M9 12h7M9 16h7"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
};
const icon = (id) => { const s = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }); s.innerHTML = ICONS[id]; return s; };
const root = $('#root');
let leave = [];
let config = null;

export function toast(msg, kind = '') {
  let box = $('.toasts') || document.body.appendChild(h('div', { class: 'toasts', 'aria-live': 'polite' }));
  const t = h('div', { class: 'toast ' + kind, role: kind ? 'alert' : 'status' }, msg);
  box.append(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = 0; setTimeout(() => t.remove(), 320); }, kind ? 7000 : 3600);
}
export const go = (path) => { location.hash = '#/' + path; };
export const fail = (e) => toast(e?.message || String(e), 'err');

const logo = () => { const s = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }); s.innerHTML = '<path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z" fill="none" stroke="#2ee6b6" stroke-width="1.5"/><path d="M12 7.5l4 2.3v4.4l-4 2.3-4-2.3V9.8z" fill="#2ee6b6" opacity=".85"/><circle cx="12" cy="12" r="1.4" fill="#04070a"/>'; return s; };

// ---------- login
async function loginScreen() {
  config = await get('/config');
  loginStop(); loginStop = () => {};
  clear(root);
  const err = h('div', { class: 'err-msg', role: 'alert' });
  const supa = config.mode === 'supabase';
  let signupMode = false;
  const email = h('input', { type: 'email', id: 'em', autocomplete: 'username', required: true }), pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true }), key = h('input', { type: 'password', id: 'key', autocomplete: 'current-password', required: true, autofocus: true });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, supa ? 'Sign in' : 'Open workspace');
  const toggle = h('button', { type: 'button', class: 'btn quiet', onclick: () => { signupMode = !signupMode; btn.textContent = signupMode ? 'Create account' : 'Sign in'; toggle.textContent = signupMode ? 'I already have an account' : 'Create an account'; } }, 'Create an account');
  const form = h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.classList.add('busy');
    try {
      const body = supa ? { email: email.value, password: pw.value } : { key: key.value };
      const r = await post(supa && signupMode ? '/auth/signup' : '/auth/login', body);
      if (r.confirm) { err.style.color = 'var(--pass)'; err.textContent = 'Check your inbox to confirm the address, then sign in.'; return; }
      auth.set(r.token); boot();
    } catch (x) { err.style.color = ''; err.textContent = x.message; } finally { btn.classList.remove('busy'); }
  } },
    supa ? [h('div', { class: 'field' }, h('label', { for: 'em' }, 'Email'), email), h('div', { class: 'field' }, h('label', { for: 'pw' }, 'Password'), pw)] : h('div', { class: 'field' }, h('label', { for: 'key' }, 'Access key from your .env file'), key),
    err, h('div', { class: 'row' }, btn, supa && config.signup ? toggle : null));
  const host = h('div', { class: 'login' }, h('div', { class: 'panel' }, h('div', { class: 'kicker' }, supa ? 'sign in' : 'locked workspace'), h('div', { class: 'big' }, 'nex', h('span', {}, 'us')), h('p', { class: 'lede', style: { maxWidth: '40ch' } }, 'Find out whether an agent is any good, and whether the test that judged it can be trusted.'), form, h('p', { class: 'dim', style: { fontSize: '0.8rem', marginTop: '0.8rem' } }, supa ? 'Your tasks, runs and datasets are private to your account.' : 'The key was written to .env by npm run setup. It never leaves this machine.')), h('div', { class: 'note' }, 'Illustrative scene. No data is loaded before sign-in.'));
  root.append(host);
  if (gsapOK()) window.gsap.from(host.querySelectorAll('.panel > *'), { opacity: 0, y: 24, filter: 'blur(6px)', duration: 0.9, stagger: 0.1, ease: 'power3.out', delay: 0.2 });
  stage(host, coreScene(demoData()), { radius: 13, phi: 1.2, auto: 0.06, offsetX: 0.18, reveal: 2.6 }).then((st) => { loginStop = st.stop; st.api.setActivity?.(0.35); });
  setTimeout(() => host.querySelector('input')?.focus(), 400);
}

// ---------- shell
let routeTok = 0, tickerEl, tickerTimer, loginStop = () => {};
function shell() {
  clear(root);
  loginStop(); loginStop = () => {};
  const fxb = h('button', { class: 'btn quiet hide-s', title: 'Switch between full and lite 3D effects', onclick: () => { const lite = fx.toggle(); fxb.textContent = lite ? 'Effects: lite' : 'Effects: full'; toast(lite ? 'Lite effects. Scenes reload on the next page.' : 'Full effects. Scenes reload on the next page.'); } }, fx.lite ? 'Effects: lite' : 'Effects: full');
  tickerEl = h('div', { class: 'ticker', 'aria-live': 'off' }, h('div', { class: 'bar' }, h('i')), h('span', {}, 'connecting'));
  const nav = h('nav', { class: 'nav', 'aria-label': 'Sections' }, VIEWS.map(([id, label]) => h('a', { href: '#/' + id, 'data-v': id, 'aria-label': label }, icon(id), h('span', {}, label))));
  root.append(h('div', { id: 'app' },
    h('header', { class: 'top' }, h('a', { class: 'brand', href: '#/overview', 'aria-label': 'NEXUS overview' }, logo()), h('span', { class: 'wordmark' }, 'NEXUS'), tickerEl, h('div', { class: 'tools' }, fxb, h('button', { class: 'btn quiet hide-s', onclick: palette }, 'Search', h('span', { class: 'kbd' }, 'Ctrl K')), h('button', { class: 'btn quiet', onclick: () => { auth.set(null); location.hash = ''; boot(); } }, 'Sign out'))),
    nav, h('main', { id: 'main', tabindex: -1 })));
  startTicker();
}
function startTicker() {
  clearInterval(tickerTimer);
  const tick = async () => {
    if (document.hidden || !tickerEl.isConnected) return;
    try {
      const jobs = await get('/jobs');
      const act = jobs.find((j) => j.status === 'running') || jobs.find((j) => j.status === 'queued');
      const bar = tickerEl.querySelector('i'), txt = tickerEl.querySelector('span');
      if (act) { tickerEl.classList.add('live'); bar.style.width = Math.max(4, (act.progress || 0) * 100) + '%'; txt.textContent = `${act.type} ${act.status === 'queued' ? 'waiting for a worker' : Math.round((act.progress || 0) * 100) + '%'}${act.log_tail ? ' · ' + act.log_tail : ''}`; }
      else { tickerEl.classList.remove('live'); bar.style.width = '0'; const st = await store.status(); txt.textContent = `idle · ${st.db} · ${st.backend?.use || 'no worker'}${st.workers?.length ? '' : st.serverless ? ' · start a worker to run jobs' : ''}`; }
    } catch {}
  };
  tick(); tickerTimer = setInterval(tick, 2000);
}

// ---------- router
async function route() {
  const main = $('#main'); if (!main) return;
  const [, v = 'overview', ...rest] = (location.hash || '#/overview').split('/');
  const id = VIEWS.find(([k]) => k === v)?.[0] || 'overview';
  document.querySelectorAll('.nav a').forEach((a) => (a.dataset.v === id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const my = ++routeTok;
  await animOut(main.firstElementChild);
  if (my !== routeTok) return;
  leave.forEach((f) => { try { f(); } catch {} }); leave = [];
  const wrap = h('div', { class: 'view' }, h('div', { class: 'pad' }, h('div', { class: 'skel', style: { width: '40%', height: '2rem' } }), h('div', { class: 'skel', style: { width: '70%' } }), h('div', { class: 'skel', style: { width: '55%' } })));
  mount(main, wrap);
  document.title = `${VIEWS.find(([k]) => k === id)[1]} · NEXUS`;
  try {
    const mod = await import(`./views/${id}.js`);
    if (my !== routeTok) return;
    const ctx = { param: rest.map(decodeURIComponent).join('/') || null, onLeave: (f) => leave.push(f), toast, go, fail, store };
    const node = await mod.default(ctx);
    if (my !== routeTok) return;
    wrap.replaceChildren(node);
    enter(wrap);
  } catch (e) { wrap.replaceChildren(h('div', { class: 'empty' }, h('div', { class: 'h3' }, 'This view failed to load'), e.message)); console.error(e); }
}

// ---------- command palette
async function palette() {
  if ($('.palette-bg')) return;
  let items = [...VIEWS.map(([id, l]) => ({ l: 'Go to ' + l, r: '', f: () => go(id) })), { l: 'Switch theme', r: '', f: () => $('.top .tools button:nth-child(2)').click() }];
  try { (await store.tasks()).forEach((t) => items.push({ l: t.id, r: `${t.family} · d${t.difficulty}`, f: () => go('tasks/' + encodeURIComponent(t.id)) })); } catch {}
  const input = h('input', { type: 'text', placeholder: 'Jump to a section or task', 'aria-label': 'Search' });
  const list = h('ul', { role: 'listbox' });
  const bg = h('div', { class: 'palette-bg', onclick: (e) => e.target === bg && bg.remove() }, h('div', { class: 'palette', role: 'dialog', 'aria-label': 'Command palette' }, input, list));
  let sel = 0, shown = [];
  const paint = () => { const q = input.value.toLowerCase(); shown = items.filter((i) => i.l.toLowerCase().includes(q)).slice(0, 40); sel = Math.min(sel, Math.max(0, shown.length - 1)); mount(list, shown.map((i, n) => h('li', { role: 'option', 'aria-selected': String(n === sel), onclick: () => { bg.remove(); i.f(); } }, h('span', {}, i.l), h('span', { class: 'dim' }, i.r)))); list.children[sel]?.scrollIntoView({ block: 'nearest' }); };
  input.addEventListener('input', () => { sel = 0; paint(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { sel = Math.min(shown.length - 1, sel + 1); paint(); e.preventDefault(); } else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paint(); e.preventDefault(); } else if (e.key === 'Enter' && shown[sel]) { bg.remove(); shown[sel].f(); } else if (e.key === 'Escape') bg.remove(); });
  document.body.append(bg); paint(); input.focus();
}
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && auth.get()) { e.preventDefault(); palette(); } });
addEventListener('hashchange', () => auth.get() && route());

async function boot() {
  auth.onLost(() => boot());
  if (!auth.get()) { clearInterval(tickerTimer); return loginScreen(); }
  try { config = await get('/config'); await get('/status'); } catch (e) { if (e.status === 401) { auth.set(null); return loginScreen(); } }
  shell(); route();
}
boot();
