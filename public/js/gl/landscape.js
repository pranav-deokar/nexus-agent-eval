import { C, points, rgb, textSprite, hash, rand } from './kit.js';

// Capability landscape: x = task family, z = difficulty, height = observed pass rate, brightness = how much evidence there is.
export function landscapeScene(initial, h = {}) {
  return (S) => {
    const { THREE, scene } = S, g = new THREE.Group(); scene.add(g);
    S.orbit.target.set(0, 0.6, 0);
    const W = 10, D = 5, HMAX = 2.6;
    let dyn = null;
    const col = (v) => { const a = new THREE.Color(C.fail), b = new THREE.Color(C.warn), c = new THREE.Color(C.pass); return v < 0.5 ? a.lerp(b, v * 2) : b.lerp(c, (v - 0.5) * 2); };
    const api = {
      setData({ fams, cells, tasks, label = (f) => f }) {
        if (dyn) { g.remove(dyn); dyn.traverse((n) => { n.geometry?.dispose?.(); n.material?.map?.dispose?.(); n.material?.dispose?.(); }); }
        dyn = new THREE.Group(); g.add(dyn); S.pick.length = 0;
        const F = Math.max(1, fams.length), fx = (i) => (F === 1 ? 0 : (i / (F - 1) - 0.5) * W), dz = (d) => ((d - 1) / 4 - 0.5) * D;
        const list = []; fams.forEach((f, i) => [1, 2, 3, 4, 5].forEach((d) => { const c = cells[f]?.[d]; if (c && c.n) list.push({ fi: i, d, v: c.k / c.n, n: c.n, k: c.k, f }); }));
        const NX = S.lite ? 56 : 96, NZ = S.lite ? 30 : 52, pos = [], colr = [], hts = [];
        const hAt = (x, z) => { const fi = F === 1 ? 0 : (x / W + 0.5) * (F - 1), d = (z / D + 0.5) * 4 + 1; let hs = 0, ws = 0; for (const c of list) { const w = Math.exp(-((fi - c.fi) ** 2 * 1.1 + (d - c.d) ** 2 * 1.6) / 0.5) * (1 - Math.exp(-c.n / 1.5)); hs += w * c.v; ws += w; } return { h: ws ? hs / (ws + 0.1) : 0, cov: Math.min(1, ws), v: ws ? hs / ws : 0 }; };
        const idx = [];
        for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
          const x = (i / NX - 0.5) * (W + 1), z = (j / NZ - 0.5) * (D + 0.8), s = hAt(x, z), c = col(s.v), base = new THREE.Color(0x0c1a21);
          const m = base.clone().lerp(c, Math.min(1, s.cov * 1.1)); const y = s.h * HMAX; pos.push(x, y, z); colr.push(m.r, m.g, m.b); hts.push(y);
        }
        for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); geo.setIndex(idx);
        dyn.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })));
        // contour grid
        const lp = [], lc = [], step = S.lite ? 4 : 3;
        const seg = (a, b) => { for (const k of [a, b]) { lp.push(pos[k * 3], pos[k * 3 + 1] + 0.004, pos[k * 3 + 2]); lc.push(colr[k * 3] * 1.9 + 0.04, colr[k * 3 + 1] * 1.9 + 0.05, colr[k * 3 + 2] * 1.9 + 0.06); } };
        for (let j = 0; j <= NZ; j += step) for (let i = 0; i < NX; i++) seg(j * (NX + 1) + i, j * (NX + 1) + i + 1);
        for (let i = 0; i <= NX; i += step) for (let j = 0; j < NZ; j++) seg(j * (NX + 1) + i, (j + 1) * (NX + 1) + i);
        const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)); lg.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
        dyn.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })));
        // axis labels
        fams.forEach((f, i) => { const s = textSprite(S, label(f), { size: 0.42, color: '#a2b6ba' }); s.position.set(fx(i), 0.05, D / 2 + 0.95); dyn.add(s); });
        [1, 2, 3, 4, 5].forEach((d) => { const s = textSprite(S, 'd' + d, { size: 0.4, color: '#6b8187' }); s.position.set(-W / 2 - 1.05, 0.05, dz(d)); dyn.add(s); });
        // evidence pillars
        const P = [], K = [], Z = [], B = [];
        for (const c of list) { const x = fx(c.fi), z = dz(c.d), y = c.v * HMAX; P.push(x, y + 0.1, z); K.push(...rgb(THREE, col(c.v).getHex())); Z.push(0.18 + Math.min(0.3, c.n * 0.025)); B.push(0.1 + (c.fi / F) * 0.5);
          S.pick.push({ p: new THREE.Vector3(x, y + 0.1, z), r: 16, title: `${label(c.f)}, difficulty ${c.d}`, lines: [`${c.k} of ${c.n} runs passed (${Math.round(c.v * 100)}%)`], kind: 'cell', id: c.f + ':' + c.d });
          const l = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 0, z), new THREE.Vector3(x, y, z)]); dyn.add(new THREE.Line(l, new THREE.LineBasicMaterial({ color: col(c.v).getHex(), transparent: true, opacity: 0.55, depthWrite: false }))); }
        if (P.length) dyn.add(points(S, P, K, Z, B));
        // task markers
        const TP = [], TK = [], TZ = [], TB = [], seen = {};
        for (const t of tasks || []) { const i = fams.indexOf(t.family); if (i < 0) continue; const key = t.family + t.difficulty, n = seen[key] = (seen[key] || 0) + 1, r = rand(hash(t.id)), x = fx(i) + (r() - 0.5) * 0.9, z = dz(t.difficulty) + (r() - 0.5) * 0.5, y = hAt(x, z).h * HMAX + 0.32 + n * 0.03;
          TP.push(x, y, z); const c = t.status === 'rejected' ? C.fail : 0xe8f2f3; TK.push(...rgb(THREE, c)); TZ.push(0.2); TB.push(0.4 + r() * 0.5);
          S.pick.push({ p: new THREE.Vector3(x, y, z), r: 11, title: t.id, lines: [`${label(t.family)}, difficulty ${t.difficulty}`, `${t.cases ?? '?'} checks, ${t.mutants ?? '?'} mutants`, t.status], kind: 'task', id: t.id }); }
        if (TP.length) dyn.add(points(S, TP, TK, TZ, TB));
        S.dirty = true;
      },
    };
    S.onPick = (it) => { if (it.kind === 'task') h.task?.(it.id); };
    api.setData(initial);
    return api;
  };
}
