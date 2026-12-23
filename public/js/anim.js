// GSAP helpers. Everything degrades to no animation when gsap is missing or motion is reduced.
const ok = () => window.gsap && !matchMedia('(prefers-reduced-motion: reduce)').matches;
export const enter = (root) => {
  const els = root.querySelectorAll('[data-a]'); if (!els.length || !ok()) return;
  window.gsap.fromTo(els, { opacity: 0, y: 16, filter: 'blur(5px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.7, ease: 'power3.out', stagger: 0.06, clearProps: 'opacity,transform,filter', overwrite: 'auto' });
};
export const countUp = (el, to, { dur = 1.3, dec = 0, suffix = '' } = {}) => {
  const fmt = (v) => (dec ? v.toFixed(dec) : Math.round(v).toLocaleString()) + suffix;
  if (!ok() || !isFinite(to)) { el.textContent = fmt(to || 0); return; }
  const o = { v: 0 }; window.gsap.to(o, { v: to, duration: dur, ease: 'power2.out', onUpdate: () => { el.textContent = fmt(o.v); } });
};
export const reveal = (root, sel = '[data-r]') => {
  const els = [...root.querySelectorAll(sel)]; if (!els.length) return;
  if (!ok()) return;
  const io = new IntersectionObserver((en) => en.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); window.gsap.fromTo(e.target, { opacity: 0, y: 22 }, { opacity: 1, y: 0, duration: 0.7, ease: 'power3.out', clearProps: 'all' }); } }), { root: root.closest('.view') || null, threshold: 0.08 });
  els.forEach((e) => { e.style.opacity = 0; io.observe(e); });
};
export const out = (node) => new Promise((res) => { if (!node || !ok()) return res(); window.gsap.to(node, { opacity: 0, y: -8, duration: 0.14, ease: 'power1.in', onComplete: res }); });
export const pop = (nodes, delay = 0) => { if (ok()) window.gsap.from(nodes, { scale: 0.6, opacity: 0, duration: 0.5, ease: 'back.out(2)', stagger: 0.03, delay, clearProps: 'all' }); };
export const draw = (paths, dur = 1.1) => { if (!ok()) return; paths.forEach((p, i) => { const L = p.getTotalLength?.() || 0; if (!L) return; p.style.strokeDasharray = L; window.gsap.fromTo(p, { strokeDashoffset: L }, { strokeDashoffset: 0, duration: dur, delay: i * 0.03, ease: 'power2.out', onComplete: () => { p.style.strokeDasharray = ''; p.style.strokeDashoffset = ''; } }); }); };
export const gsapOK = ok;
