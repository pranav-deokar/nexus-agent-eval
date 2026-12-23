import { h } from '../dom.js';
// Two panes with a draggable divider. Width is remembered per view.
export function splitPane(left, right, key, def = 38) {
  const root = h('div', { class: 'split' });
  let w = def; try { w = +localStorage.getItem('nx_split_' + key) || def; } catch {}
  root.style.setProperty('--split', w + '%');
  const gut = h('div', { class: 'gutter', role: 'separator', 'aria-orientation': 'vertical', tabIndex: 0, 'aria-label': 'Resize panes' });
  const set = (v) => { w = Math.max(22, Math.min(70, v)); root.style.setProperty('--split', w + '%'); try { localStorage.setItem('nx_split_' + key, w); } catch {} };
  gut.addEventListener('pointerdown', (e) => { gut.setPointerCapture(e.pointerId); gut.classList.add('drag'); const move = (m) => { const r = root.getBoundingClientRect(); set(((m.clientX - r.left) / r.width) * 100); }; const up = () => { gut.classList.remove('drag'); gut.removeEventListener('pointermove', move); gut.removeEventListener('pointerup', up); }; gut.addEventListener('pointermove', move); gut.addEventListener('pointerup', up); });
  gut.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') set(w - 3); if (e.key === 'ArrowRight') set(w + 3); });
  left.classList.add('pane'); right.classList.add('pane');
  root.append(left, gut, right);
  return root;
}
