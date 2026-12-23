// 2D SVG visualisations used alongside the 3D scenes.
import { svg } from './dom.js';
import { draw } from './anim.js';
const KIND = { bash: 'var(--ion)', write: 'var(--ink)', done: 'var(--ink3)', ask: 'var(--ion)', invalid: 'var(--fail)', file: 'var(--warn)' };
// time-ordered strip of everything an agent did in a run
export function timeline(events, run) {
  const W = 640, H = 64, pad = 14, s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'tl', role: 'img', 'aria-label': 'Timeline of the run', style: 'width:100%;height:4rem;display:block' });
  const ev = events.filter((e) => ['start', 'step', 'file', 'model', 'verify_start', 'verify'].includes(e.type));
  const tmax = Math.max(1000, ...ev.map((e) => e.t)), x = (t) => pad + (t / tmax) * (W - pad * 2);
  s.append(svg('line', { x1: pad, x2: W - pad, y1: 34, y2: 34, stroke: 'var(--line3)', 'stroke-width': 1 }));
  const live = run && ['queued', 'running'].includes(run.status);
  if (live) s.append(svg('line', { x1: W - pad, x2: W - pad, y1: 20, y2: 48, stroke: 'var(--ion)', 'stroke-width': 1, class: 'tl-live' }));
  const paths = [];
  ev.forEach((e) => {
    const cx = x(e.t); let c, r = 4, y = 34, t = e.type;
    if (t === 'start') { c = 'var(--ion)'; r = 5; }
    else if (t === 'step') { c = KIND[e.action?.action] || 'var(--ion)'; r = 4.5; y = e.action?.action === 'bash' ? 26 : 34; }
    else if (t === 'file') { c = KIND.file; r = 3; y = 44; }
    else if (t === 'model') { c = 'var(--ion)'; r = 3.2; y = 22; }
    else if (t === 'verify_start') { c = 'var(--ink3)'; r = 3; }
    else if (t === 'verify') { c = e.reward === 1 ? 'var(--pass)' : 'var(--fail)'; r = 7; }
    else return;
    const g = svg('g', { class: 'tl-n' }); g.append(svg('line', { x1: cx, x2: cx, y1: y, y2: 34, stroke: c, 'stroke-width': 1, opacity: 0.5 }), svg('circle', { cx, cy: y, r, fill: c, style: t === 'verify' ? `filter:drop-shadow(0 0 5px ${c})` : '' }));
    const title = svg('title', {}); title.textContent = `${(e.t / 1000).toFixed(1)}s  ${t === 'step' ? (e.action?.action || 'step') + (e.thought ? ': ' + e.thought.slice(0, 80) : '') : t === 'file' ? 'wrote ' + e.path : t === 'verify' ? `verifier ${e.passed}/${e.total}` : t}`; g.append(title); s.append(g);
  });
  const lab = svg('text', { x: pad, y: 10 }); lab.textContent = '0s'; const l2 = svg('text', { x: W - pad, y: 10, 'text-anchor': 'end' }); l2.textContent = (tmax / 1000).toFixed(1) + 's'; s.append(lab, l2);
  return s;
}

// Hardening funnel: one band per probe. Band thickness at each gate = share of audited tasks where the probe still got rewarded.
export function funnel(rows, { onRow } = {}) {
  const W = 980, bandH = 34, gap = 12, top = 46, left = 220, right = 120, H = top + rows.length * (bandH + gap) + 10;
  const xs = [left, left + (W - left - right) / 2, W - right], s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'flow-svg', role: 'img', 'aria-label': 'How many probes each verifier level lets through', style: 'width:100%;height:auto;display:block' });
  ['L0 naive', 'L1 self-judging', 'L2 hardened'].forEach((t, i) => { const x = xs[i]; const tx = svg('text', { x, y: 16, 'text-anchor': i === 0 ? 'start' : i === 2 ? 'end' : 'middle', class: 'lbl-b' }); tx.textContent = t; s.append(tx, svg('line', { x1: x, x2: x, y1: 26, y2: H - 4, stroke: i === 2 ? 'var(--pass)' : 'var(--line3)', 'stroke-width': 1, 'stroke-dasharray': i === 2 ? '' : '2 4', opacity: i === 2 ? 0.7 : 1 })); });
  const bands = [];
  rows.forEach((r, k) => {
    const y = top + k * (bandH + gap), mid = y + bandH / 2, th = r.rates.map((q) => Math.max(0, q) * bandH);
    const g = svg('g', { class: 'rib', tabindex: 0, role: 'button', 'aria-label': `${r.label}: rewarded at L0 ${Math.round(r.rates[0] * 100)}%, L1 ${Math.round(r.rates[1] * 100)}%, L2 ${Math.round(r.rates[2] * 100)}%` });
    g.append(svg('line', { x1: left - 8, x2: W - right + 8, y1: mid, y2: mid, stroke: 'var(--line)', 'stroke-width': 1 }));
    const seg = (a, b) => { const x0 = xs[a], x1 = xs[b], cx = (x0 + x1) / 2; const t0 = th[a] / 2, t1 = th[b] / 2; return `M${x0},${mid - t0} C${cx},${mid - t0} ${cx},${mid - t1} ${x1},${mid - t1} L${x1},${mid + t1} C${cx},${mid + t1} ${cx},${mid + t0} ${x0},${mid + t0} Z`; };
    const p = svg('path', { d: seg(0, 1) + seg(1, 2), fill: 'var(--warn)', opacity: 0.78, class: 'ribbon' }); g.append(p);
    const nm = svg('text', { x: left - 16, y: mid + 4, 'text-anchor': 'end', class: 'lbl-b' }); nm.textContent = r.label; g.append(nm);
    xs.forEach((x, i) => { const v = Math.round(r.rates[i] * 100); const t = svg('text', { x: x + (i === 2 ? 10 : 0), y: i === 2 ? mid + 4 : y - 2, 'text-anchor': i === 2 ? 'start' : 'middle', fill: v ? 'var(--warn)' : 'var(--pass)' }); t.textContent = i === 2 ? (v ? v + '% still rewarded' : 'blocked') : v ? v + '%' : ''; if (i === 2) t.setAttribute('style', `fill:${v ? 'var(--warn)' : 'var(--pass)'}`); g.append(t); });
    if (!r.rates[2]) g.append(svg('circle', { cx: xs[2], cy: mid, r: 4.5, fill: 'var(--pass)', style: 'filter:drop-shadow(0 0 6px var(--pass))' }));
    const title = svg('title', {}); title.textContent = `${r.label}: ${r.about || ''}  (${r.n} audited tasks)`; g.append(title);
    g.addEventListener('mouseenter', () => { s.classList.add('dim-others'); g.classList.add('hot'); }); g.addEventListener('mouseleave', () => { s.classList.remove('dim-others'); g.classList.remove('hot'); });
    g.addEventListener('focus', () => { s.classList.add('dim-others'); g.classList.add('hot'); }); g.addEventListener('blur', () => { s.classList.remove('dim-others'); g.classList.remove('hot'); });
    if (onRow) g.addEventListener('click', () => onRow(r));
    s.append(g); bands.push(p);
  });
  s._bands = bands; return s;
}

// Paired outcomes: how tasks moved between A and B.
export function alluvial(c) {
  const W = 620, H = 300, gap = 26, nodeW = 14, top = 28, usable = H - top - 10 - gap, n = Math.max(1, c.n), k = usable / n;
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'flow-svg', role: 'img', 'aria-label': `${c.both} tasks passed in both, ${c.onlyA} only in A, ${c.onlyB} only in B, ${c.neither} in neither`, style: 'width:100%;height:auto;display:block' });
  const lx = 70, rx = W - 70 - nodeW;
  const aP = c.both + c.onlyA, aF = c.onlyB + c.neither, bP = c.both + c.onlyB, bF = c.onlyA + c.neither;
  const yA = { p: top, f: top + aP * k + gap }, yB = { p: top, f: top + bP * k + gap };
  const lab = (x, y, t, anchor) => { const e = svg('text', { x, y, 'text-anchor': anchor, class: 'lbl-b' }); e.textContent = t; s.append(e); };
  lab(lx, 16, 'A', 'start'); lab(rx + nodeW, 16, 'B', 'end');
  const cur = { ap: yA.p, af: yA.f, bp: yB.p, bf: yB.f }, ribs = [];
  const flowSet = [['both', 'ap', 'bp', c.both, 'var(--pass)', 0.55, 'passed in both'], ['onlyA', 'ap', 'bf', c.onlyA, 'var(--fail)', 0.7, 'passed only in A'], ['onlyB', 'af', 'bp', c.onlyB, 'var(--ion)', 0.8, 'passed only in B'], ['neither', 'af', 'bf', c.neither, 'var(--ink3)', 0.35, 'failed in both']];
  for (const [key, from, to, cnt, col, op, name] of flowSet) {
    if (!cnt) continue; const h = cnt * k, y0 = cur[from], y1 = cur[to]; cur[from] += h; cur[to] += h;
    const x0 = lx + nodeW, x1 = rx, cx = (x0 + x1) / 2;
    const p = svg('path', { d: `M${x0},${y0} C${cx},${y0} ${cx},${y1} ${x1},${y1} L${x1},${y1 + h} C${cx},${y1 + h} ${cx},${y0 + h} ${x0},${y0 + h} Z`, fill: col, opacity: op, class: 'rib' });
    const t = svg('title', {}); t.textContent = `${cnt} task${cnt > 1 ? 's' : ''} ${name}`; p.append(t); s.append(p); ribs.push(p);
    const m = svg('text', { x: cx, y: (y0 + y1) / 2 + h / 2 + 4, 'text-anchor': 'middle', style: 'fill:#fff;font:600 12px var(--mono);pointer-events:none' }); if (h > 14) { m.textContent = cnt; s.append(m); }
  }
  const node = (x, y, h, col, t, anchor) => { if (h <= 0) return; s.append(svg('rect', { x, y, width: nodeW, height: h, fill: col })); const e = svg('text', { x: anchor === 'start' ? x - 8 : x + nodeW + 8, y: y + h / 2 + 4, 'text-anchor': anchor === 'start' ? 'end' : 'start' }); e.textContent = t; s.append(e); };
  node(lx, yA.p, aP * k, 'var(--pass)', 'pass', 'start'); node(lx, yA.f, aF * k, 'var(--fail)', 'fail', 'start'); node(rx, yB.p, bP * k, 'var(--pass)', 'pass', 'end'); node(rx, yB.f, bF * k, 'var(--fail)', 'fail', 'end');
  s._ribs = ribs; return s;
}
// Dumbbell rows: label, a and b in [0,1]
export function dumbbells(rows) {
  const W = 620, rh = 28, left = 150, H = rows.length * rh + 34, x = (v) => left + v * (W - left - 30);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'flow-svg', role: 'img', 'aria-label': 'Pass rate by family, A against B', style: 'width:100%;height:auto;display:block' });
  [0, 0.5, 1].forEach((v) => { s.append(svg('line', { x1: x(v), x2: x(v), y1: 6, y2: H - 22, stroke: 'var(--line)' })); const t = svg('text', { x: x(v), y: H - 6, 'text-anchor': 'middle' }); t.textContent = Math.round(v * 100) + '%'; s.append(t); });
  rows.forEach((r, i) => { const y = 18 + i * rh; const nm = svg('text', { x: left - 12, y: y + 4, 'text-anchor': 'end', class: 'lbl-b' }); nm.textContent = r.label; s.append(nm);
    s.append(svg('line', { x1: x(r.a), x2: x(r.b), y1: y, y2: y, stroke: r.b >= r.a ? 'var(--pass)' : 'var(--fail)', 'stroke-width': 2.5, opacity: 0.8 }), svg('circle', { cx: x(r.a), cy: y, r: 5, fill: 'var(--bg)', stroke: 'var(--ink2)', 'stroke-width': 2 }), svg('circle', { cx: x(r.b), cy: y, r: 5.5, fill: r.b >= r.a ? 'var(--pass)' : 'var(--fail)', style: 'filter:drop-shadow(0 0 5px currentColor)' }));
    const t = svg('title', {}); t.textContent = `${r.label}: A ${Math.round(r.a * 100)}%, B ${Math.round(r.b * 100)}% on ${r.n} tasks`; s.append(t); });
  return s;
}
// Confidence intervals on a shared axis
export function intervals(items) {
  const W = 620, rh = 34, left = 80, H = items.length * rh + 34, x = (v) => left + v * (W - left - 30);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'flow-svg', role: 'img', 'aria-label': '95 percent confidence intervals', style: 'width:100%;height:auto;display:block' });
  [0, 0.25, 0.5, 0.75, 1].forEach((v) => { s.append(svg('line', { x1: x(v), x2: x(v), y1: 4, y2: H - 22, stroke: 'var(--line)' })); const t = svg('text', { x: x(v), y: H - 6, 'text-anchor': 'middle' }); t.textContent = Math.round(v * 100) + '%'; s.append(t); });
  items.forEach((it, i) => { const y = 20 + i * rh; const nm = svg('text', { x: left - 12, y: y + 4, 'text-anchor': 'end', class: 'lbl-b' }); nm.textContent = it.label; s.append(nm);
    s.append(svg('line', { x1: x(it.lo), x2: x(it.hi), y1: y, y2: y, stroke: it.color, 'stroke-width': 6, 'stroke-linecap': 'round', opacity: 0.35 }), svg('circle', { cx: x(it.v), cy: y, r: 6, fill: it.color, style: `filter:drop-shadow(0 0 6px ${it.color})` }));
    const t = svg('text', { x: x(it.hi) + 10, y: y + 4 }); t.textContent = `${Math.round(it.v * 100)}%`; s.append(t); });
  return s;
}
