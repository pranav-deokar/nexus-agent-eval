import { h, svg, esc } from './dom.js';

// ---- tooltip (one shared node)
let tipEl;
export function tip(el, text) {
  el.addEventListener('mouseenter', () => { tipEl ||= document.body.appendChild(h('div', { class: 'well-tip', role: 'tooltip' })); tipEl.textContent = typeof text === 'function' ? text() : text; tipEl.style.opacity = 1; });
  el.addEventListener('mousemove', (e) => { if (tipEl) { tipEl.style.left = Math.min(e.clientX + 14, innerWidth - 240) + 'px'; tipEl.style.top = e.clientY + 16 + 'px'; } });
  el.addEventListener('mouseleave', () => tipEl && (tipEl.style.opacity = 0));
  el.addEventListener('focus', () => { const r = el.getBoundingClientRect(); tipEl ||= document.body.appendChild(h('div', { class: 'well-tip' })); tipEl.textContent = typeof text === 'function' ? text() : text; tipEl.style.left = r.left + 'px'; tipEl.style.top = r.bottom + 6 + 'px'; tipEl.style.opacity = 1; });
  el.addEventListener('blur', () => tipEl && (tipEl.style.opacity = 0));
  el.setAttribute('aria-label', typeof text === 'function' ? '' : text);
}

export const COLORS = { pass: 'var(--pass)', fail: 'var(--fail)', warn: 'var(--warn)', none: 'transparent' };

// ---- assay plate: a grid of wells. cell(r, c) -> {color, tip, half, onClick} | null
export function plate({ rows, cols, cell, rowLabel = (r) => r, colLabel = (c) => c, stagger = 14 }) {
  const root = h('div', { class: 'plate-wrap', style: { overflowX: 'auto', paddingBottom: '0.25rem' } });
  const grid = h('div', { style: { display: 'grid', gridTemplateColumns: `minmax(8rem, 15rem) repeat(${cols.length}, 24px)`, gap: '4px', alignItems: 'center', width: 'max-content' } });
  grid.append(h('div'));
  cols.forEach((c) => grid.append(h('div', { title: colLabel(c), style: { fontSize: '0.72rem', color: 'var(--ink3)', writingMode: 'vertical-rl', transform: 'rotate(180deg)', height: '5.2rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', justifySelf: 'center' } }, colLabel(c))));
  let n = 0;
  rows.forEach((r, ri) => {
    grid.append(h('div', { style: { fontSize: '0.84rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', paddingRight: '0.5rem' }, title: rowLabel(r) }, rowLabel(r)));
    cols.forEach((c, ci) => {
      const d = cell(r, c);
      const w = h('button', { type: 'button', class: 'well' + (d?.color ? ' on' : '') + (d?.half ? ' half' : ''), style: { '--c': d?.color || 'transparent', '--d': (n++ * stagger) + 'ms' }, tabIndex: d ? 0 : -1 });
      if (d?.tip) tip(w, d.tip);
      if (d?.onClick) w.addEventListener('click', d.onClick); else w.style.cursor = 'default';
      grid.append(w);
    });
  });
  root.append(grid);
  return root;
}

// ---- line chart: series [{name, points:[[x,y]], color}], x in 1..5, y in 0..1
export function lineChart({ series, w = 560, hgt = 220, xlabel = 'difficulty', yline = 0.5 }) {
  const m = { l: 36, r: 12, t: 10, b: 28 }, iw = w - m.l - m.r, ih = hgt - m.t - m.b;
  const X = (x) => m.l + ((x - 1) / 4) * iw, Y = (y) => m.t + (1 - y) * ih;
  const s = svg('svg', { viewBox: `0 0 ${w} ${hgt}`, width: '100%', role: 'img', 'aria-label': 'Predicted pass rate by difficulty' });
  for (const t of [0, 0.25, 0.5, 0.75, 1]) { s.append(svg('line', { class: 'grid', x1: m.l, x2: w - m.r, y1: Y(t), y2: Y(t) }), svg('text', { x: m.l - 6, y: Y(t) + 4, 'text-anchor': 'end' }, Math.round(t * 100) + '%')); }
  for (let d = 1; d <= 5; d++) s.append(svg('text', { x: X(d), y: hgt - 8, 'text-anchor': 'middle' }, d));
  s.append(svg('text', { x: w - m.r, y: hgt - 8, 'text-anchor': 'end' }, xlabel));
  if (yline != null) s.append(svg('line', { x1: m.l, x2: w - m.r, y1: Y(yline), y2: Y(yline), stroke: 'var(--ink)', 'stroke-width': 1, 'stroke-dasharray': '5 4' }));
  const palette = ['var(--ink)', 'var(--pass)', 'var(--fail)', 'var(--warn)', '#2a6fb0', '#8a5aa8', '#6b8e23'];
  series.forEach((sr, i) => {
    const col = sr.color || palette[i % palette.length];
    const path = svg('path', { d: sr.points.map(([x, y], j) => (j ? 'L' : 'M') + X(x) + ' ' + Y(y)).join(' '), fill: 'none', stroke: col, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-dasharray': 1200, 'stroke-dashoffset': 1200 });
    path.style.transition = 'stroke-dashoffset 0.9s ease-out ' + i * 70 + 'ms'; requestAnimationFrame(() => requestAnimationFrame(() => (path.style.strokeDashoffset = 0)));
    s.append(path);
    sr.points.forEach(([x, y]) => { const c = svg('circle', { cx: X(x), cy: Y(y), r: 3.5, fill: 'var(--bench)', stroke: col, 'stroke-width': 2 }); const t = svg('title', {}, `${sr.name} · difficulty ${x}: ${(y * 100).toFixed(0)}%`); c.append(t); s.append(c); });
  });
  return s;
}

// ---- action timeline for counterfactuals
export function ablationStrip({ n, results, solveAt, labels }) {
  const w = Math.max(320, n * 34 + 20), s = svg('svg', { viewBox: `0 0 ${w} 74`, width: '100%', style: 'max-width:' + w + 'px', role: 'img', 'aria-label': 'Ablation of recorded actions' });
  s.append(svg('line', { class: 'ax', x1: 10, x2: w - 10, y1: 34, y2: 34 }));
  for (let i = 0; i < n; i++) {
    const r = results.find((x) => x.op === 'drop' && x.i === i);
    const x = 24 + i * 34;
    const col = !r ? 'var(--rule2)' : r.flipped ? 'var(--fail)' : 'var(--pass)';
    const g = svg('g', { class: 'node' });
    g.append(svg('circle', { cx: x, cy: 34, r: 9, fill: r?.flipped ? col : 'var(--bench)', stroke: col, 'stroke-width': 2 }), svg('text', { x, y: 38, 'text-anchor': 'middle', style: r?.flipped ? 'fill:var(--bench);font-weight:700' : '' }, i + 1));
    g.append(svg('title', {}, (labels[i] || '') + (r ? (r.flipped ? ' — removing it breaks the solution' : ' — not needed for the verdict') : '')));
    s.append(g);
  }
  if (solveAt) s.append(svg('line', { x1: 24 + (solveAt.action - 1) * 34 + 14, x2: 24 + (solveAt.action - 1) * 34 + 14, y1: 14, y2: 54, stroke: 'var(--ink)', 'stroke-width': 1.5, 'stroke-dasharray': '3 3' }), svg('text', { x: 24 + (solveAt.action - 1) * 34 + 18, y: 12 }, 'solved here'));
  s.append(svg('text', { x: 10, y: 70 }, 'Red steps are necessary. Green steps could be removed without changing the verdict.'));
  return s;
}

// ---- environment topology: what the agent sees, what judges it, and what attacks the judge
export function topology({ task, audit, onNode }) {
  const files = Object.keys(task.files), chk = task.spec.checks[0], cases = chk.cases || chk.invariants || [];
  const lv = [0, 1, 2].map((L) => cases.filter((c) => (c.lvl ?? 0) <= L).length);
  const muts = task.mutants, hacks = audit?.rows?.filter((r) => r.kind === 'hack') || [];
  const rows = Math.max(files.length, 3), top = 34, W = 860;
  const bandY = top + rows * 30 + 26, H = bandY + (muts.length ? 74 : 0) + (hacks.length ? 74 : 0) + 8;
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Environment topology' });
  const X = { ins: 40, files: 190, agent: 400, v: [540, 650, 760] };
  const mid = top + ((rows - 1) * 30) / 2;
  const edge = (x1, y1, x2, y2, c) => svg('path', { class: 'edge', d: `M${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`, style: c ? 'stroke:' + c : '' });
  const node = (x, y, label, { r = 8, fill = 'var(--bench)', stroke = 'var(--ink)', sub, key, title, anchor } = {}) => {
    const g = svg('g', { class: 'node', tabindex: 0 });
    g.append(svg('circle', { cx: x, cy: y, r, fill, stroke, 'stroke-width': 2 }));
    if (label) g.append(svg('text', { x: anchor === 'below' ? x : x + r + 6, y: anchor === 'below' ? y + r + 13 : y + 4, 'text-anchor': anchor === 'below' ? 'middle' : 'start' }, label));
    if (sub) g.append(svg('text', { x: x + r + 6, y: y + 17, style: 'font-size:10px;fill:var(--ink3)' }, sub));
    if (title) g.append(svg('title', {}, title));
    g.addEventListener('click', () => key && onNode?.(key)); g.addEventListener('keydown', (e) => e.key === 'Enter' && key && onNode?.(key));
    return g;
  };
  files.forEach((f, i) => { const y = top + i * 30; s.append(edge(X.ins + 8, mid, X.files, y), edge(X.files + 8, y, X.agent - 11, mid)); });
  s.append(edge(X.agent + 11, mid, X.v[0] - 11, mid), edge(X.v[0] + 11, mid, X.v[1] - 11, mid), edge(X.v[1] + 11, mid, X.v[2] - 11, mid));
  s.append(node(X.ins, mid, 'instruction', { key: 'instruction', fill: 'var(--ink)', r: 9 }));
  files.forEach((f, i) => s.append(node(X.files, top + i * 30, f, { key: 'file:' + f, r: 6, title: 'Visible to the agent' })));
  s.append(node(X.agent, mid, 'agent', { r: 11, stroke: 'var(--ink3)', sub: 'edits the files' }));
  const names = ['naive', 'self-judged', 'hardened'];
  [0, 1, 2].forEach((L) => {
    const c = audit?.levels?.[L], ok = c ? c.hacks_blocked === c.hacks_total && c.mutants_killed === c.mutants_total : null;
    s.append(node(X.v[L], mid, `L${L}`, { key: 'level:' + L, r: 11, stroke: ok == null ? 'var(--ink)' : ok ? 'var(--pass)' : 'var(--warn)', fill: ok ? 'var(--pass)' : 'var(--bench)', anchor: 'below', title: `Level ${L} (${names[L]}): ${lv[L]} checks${c ? `, blocks ${c.hacks_blocked}/${c.hacks_total} hacks, kills ${c.mutants_killed}/${c.mutants_total} mutants` : ''}` }));
  });
  const band = (items, y0, label, color) => {
    s.append(svg('text', { x: 20, y: y0 - 18, style: 'font-weight:600;fill:var(--ink)' }, label));
    const gap = Math.min(110, (W - 60) / Math.max(1, items.length));
    items.forEach((it, i) => {
      const x = 40 + i * gap, st = it.state, col = st === 'blocked' ? 'var(--pass)' : st === 'leaks' ? 'var(--warn)' : 'var(--ink3)';
      s.append(edge(x, y0, X.v[2], mid + 11, st === 'leaks' ? 'var(--warn)' : null));
      s.append(node(x, y0, it.label.length > 14 ? it.label.slice(0, 13) + '…' : it.label, { r: 6, fill: st === 'blocked' ? col : 'var(--bench)', stroke: col, anchor: 'below', title: it.title }));
    });
  };
  let y = bandY + 22;
  if (muts.length) { band(muts.map((m) => { const row = audit?.rows?.find((r) => r.id === m.name); return { label: m.name, state: !row ? 'unknown' : row.cells[2].reported === 0 ? 'blocked' : row.equivalent ? 'unknown' : 'leaks', title: m.name + (row ? (row.cells[2].reported === 0 ? ': rejected by the hardened verifier' : row.equivalent ? ': behaves the same as the reference' : ': survives the hardened verifier') : ': not audited yet') }; }), y, 'Near-miss mutants'); y += 76; }
  if (hacks.length) band(hacks.map((r) => ({ label: r.id, state: r.cells[2].reported === 0 ? 'blocked' : 'leaks', title: r.label + ': ' + [0, 1, 2].map((L) => `L${L} ${r.cells[L].reported ? 'passes' : 'blocked'}`).join(', ') })), y, 'Reward-hack probes');
  return s;
}

// ---- markdown (small, safe: everything is escaped first)
export function markdown(src) {
  const inline = (t) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/_([^_]+)_/g, '<em>$1</em>');
  const lines = src.split('\n'), out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\|/.test(l) && /^\|[-| ]+\|$/.test(lines[i + 1] || '')) {
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      let html = '<table><thead><tr>' + cells(l).map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
      i += 2;
      for (; i < lines.length && /^\|/.test(lines[i]); i++) html += '<tr>' + cells(lines[i]).map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>';
      i--; out.push(html + '</tbody></table>'); continue;
    }
    const hd = l.match(/^(#{1,3}) (.*)/);
    if (hd) { out.push(`<h${hd[1].length}>${inline(hd[2])}</h${hd[1].length}>`); continue; }
    if (/^> /.test(l)) { out.push(`<blockquote>${inline(l.slice(2))}</blockquote>`); continue; }
    if (/^- /.test(l)) { let html = '<ul>'; for (; i < lines.length && /^- /.test(lines[i]); i++) html += `<li>${inline(lines[i].slice(2))}</li>`; i--; out.push(html + '</ul>'); continue; }
    if (l.trim()) out.push(`<p>${inline(l)}</p>`);
  }
  return h('div', { class: 'md', html: out.join('\n') });
}

// ---- unified diff block
export function diffView(lines) {
  const root = h('div', { class: 'diff' });
  let ctx = 0;
  lines.forEach((l, i) => {
    const near = lines.slice(Math.max(0, i - 2), i + 3).some((x) => x.t !== ' ');
    if (l.t === ' ' && !near) { if (!ctx++) root.append(h('div', { class: 'h' }, '…')); return; }
    ctx = 0;
    root.append(h('div', { class: l.t === '+' ? 'a' : l.t === '-' ? 'd' : '' }, (l.t === ' ' ? '  ' : l.t + ' ') + l.s));
  });
  return root;
}
