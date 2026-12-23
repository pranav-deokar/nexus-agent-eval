import { h } from '../dom.js';
import { get } from '../api.js';
import { markdown } from '../viz.js';
import { reveal } from '../anim.js';

export default async function report({ onLeave }) {
  const r = await get('/report'), md = markdown(r.markdown);
  const h1 = md.querySelector('h1'), title = h1?.textContent || 'Research report'; h1?.remove();
  const heads = [...md.querySelectorAll('h2')]; heads.forEach((x, i) => { x.id = 'sec-' + i; x.dataset.r = ''; });
  const dl = h('button', { class: 'btn', onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([r.markdown], { type: 'text/markdown' })), download: 'nexus-report.md' }); document.body.append(a); a.click(); a.remove(); } }, 'Download markdown');
  const links = heads.map((x, i) => h('a', { href: '#/report', onclick: (e) => { e.preventDefault(); x.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); } }, x.textContent));
  const prog = h('div', { class: 'progress-line' });
  const toc = h('nav', { class: 'toc', 'aria-label': 'Report sections' }, h('div', { class: 'kicker' }, 'contents'), links, h('div', { style: { marginTop: '1.6rem', display: 'grid', gap: '.5rem', justifyItems: 'start' } }, dl, h('button', { class: 'btn noprint', onclick: () => print() }, 'Print or save as PDF')));
  const root = h('div', { class: 'report' }, prog,
    h('header', { class: 'band', style: { gridTemplateColumns: '1fr' } }, h('div', { class: 'corners' }), h('div', { class: 'kicker', 'data-a': '' }, 'research report'), h('h1', { class: 'display', 'data-a': '', style: { maxWidth: '16ch' } }, title), h('p', { class: 'lede', 'data-a': '' }, 'Written from the stored runs, audits and analyses. Every number links back to something that was executed.')),
    h('div', { class: 'pub' }, toc, h('article', {}, md), h('div')));
  // scroll spy and progress, bound to the scrolling view
  queueMicrotask(() => {
    const sc = root.closest('.view'); if (!sc) return;
    const on = () => { const max = sc.scrollHeight - sc.clientHeight; prog.style.width = (max > 0 ? sc.scrollTop / max * 100 : 0) + '%'; prog.style.top = sc.scrollTop + 'px'; let cur = 0; heads.forEach((x, i) => { if (x.getBoundingClientRect().top < sc.getBoundingClientRect().top + 140) cur = i; }); links.forEach((a, i) => a.classList.toggle('on', i === cur)); };
    sc.addEventListener('scroll', on, { passive: true }); on(); onLeave(() => sc.removeEventListener('scroll', on));
    reveal(root, 'h2[data-r]');
  });
  return root;
}
