import { C, points, flow, curves, rgb, textSprite } from './kit.js';

// Generic 3D graph. model = { nodes:[{id,x,y,z,color,size,title,lines,kind,data,label}], edges:[{a,b,color,flow,alpha}], pulse? (node id) }
export function graphScene(initial, h = {}) {
  return (S) => {
    const { THREE, scene } = S, g = new THREE.Group(); scene.add(g);
    { // faint floor grid for orientation
      const pts = [], n = 14; for (let i = -n; i <= n; i += 2) { pts.push(new THREE.Vector3(i, 0, -n), new THREE.Vector3(i, 0, n), new THREE.Vector3(-n, 0, i), new THREE.Vector3(n, 0, i)); }
      const f = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x1b2a33, transparent: true, opacity: 0.55, depthWrite: false })); f.position.y = -3.2; g.add(f); S.floor = f; }
    let dyn = null, pulseObj = null, first = true;
    const api = {
      setModel(m) {
        if (dyn) { g.remove(dyn); dyn.traverse((n) => { n.geometry?.dispose?.(); n.material?.map?.dispose?.(); n.material?.dispose?.(); }); }
        dyn = new THREE.Group(); g.add(dyn); S.pick.length = 0; pulseObj = null;
        const nodes = m.nodes || [], by = new Map(nodes.map((n) => [n.id, n]));
        if (!nodes.length) { S.dirty = true; return; }
        const P = [], K = [], Z = [], B = [];
        nodes.forEach((n, i) => { P.push(n.x, n.y, n.z || 0); K.push(...rgb(THREE, n.color ?? C.ion)); Z.push(n.size ?? 0.3); B.push(Math.min(0.85, i / Math.max(1, nodes.length) * 0.8)); S.pick.push({ p: new THREE.Vector3(n.x, n.y, n.z || 0), r: 14, title: n.title || n.id, lines: n.lines || [], kind: n.kind, id: n.id, data: n.data });
          if (n.label) { const s = textSprite(S, n.label, { size: 0.3, color: '#8aa0a5' }); s.position.set(n.x, n.y + (n.size ?? 0.3) + 0.35, n.z || 0); dyn.add(s); } });
        dyn.add(points(S, P, K, Z, B));
        const E = [], F = [];
        for (const e of m.edges || []) { const a = by.get(e.a), b = by.get(e.b); if (!a || !b) continue; const A = [a.x, a.y, a.z || 0], Bp = [b.x, b.y, b.z || 0], len = Math.hypot(Bp[0] - A[0], Bp[1] - A[1], Bp[2] - A[2]); const c = [(A[0] + Bp[0]) / 2, (A[1] + Bp[1]) / 2 + len * (e.lift ?? 0.12), (A[2] + Bp[2]) / 2]; E.push({ a: A, b: Bp, c, color: e.color ?? C.dim, alpha: e.alpha ?? 0.8 }); if (e.flow) F.push({ a: A, b: Bp, c, color: e.color ?? C.ion, speed: e.speed ?? 0.22, size: 0.1 }); }
        if (E.length) dyn.add(curves(S, E, 10, 0.75));
        if (F.length) dyn.add(flow(S, F));
        if (m.pulse && by.get(m.pulse)) { const n = by.get(m.pulse); const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.46, 48), new THREE.MeshBasicMaterial({ color: n.color ?? C.ion, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })); ring.position.set(n.x, n.y, n.z || 0); pulseObj = ring; dyn.add(ring); }
        // fit camera on first model or when asked
        if (first || m.fit) { first = false; const c = new THREE.Vector3(); nodes.forEach((n) => c.add(new THREE.Vector3(n.x, n.y, n.z || 0))); c.divideScalar(nodes.length); let r = 1; nodes.forEach((n) => { r = Math.max(r, c.distanceTo(new THREE.Vector3(n.x, n.y, n.z || 0))); }); S.orbit.target.copy(c); S.orbit.tr = Math.min(S.orbit.max, Math.max(S.orbit.min, r * (m.fitK ?? 1.75) + 2.2)); S.orbit.r = S.orbit.tr * 1.25; if (S.floor) S.floor.position.y = c.y - r - 0.6; }
        S.dirty = true;
      },
      update(dt, t) { if (pulseObj) { pulseObj.lookAt(S.camera.position); const s = 1 + 0.35 * Math.sin(t * 4); pulseObj.scale.setScalar(s); pulseObj.material.opacity = 0.35 + 0.4 * (0.5 + 0.5 * Math.sin(t * 4)); } },
    };
    S.onPick = (it) => h.pick?.(it);
    api.setModel(initial);
    return api;
  };
}
// layouts
export const helix = (i, n, { r = 2.4, rise = 0.7, turn = 0.9 } = {}) => { const a = i * turn; return [Math.cos(a) * r, (i - n / 2) * rise * 0.5, Math.sin(a) * r]; };
export const ring = (i, n, r, y = 0) => { const a = (i / Math.max(1, n)) * Math.PI * 2; return [Math.cos(a) * r, y, Math.sin(a) * r]; };
