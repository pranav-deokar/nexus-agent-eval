import { C, points, flow, curves, ctrlFor, rgb, hash, rand, fib, textSprite, hex } from './kit.js';

const CORE_V = `attribute float seed; uniform float uT, uScale, uAct, uReveal; varying float vG;
float n3(vec3 p){ return sin(p.x*1.7+uT*.55)*sin(p.y*1.3-uT*.45)*sin(p.z*1.9+uT*.35); }
void main(){ vec3 d = normalize(position); float n = n3(position*1.3+seed) + 0.5*n3(position*2.9+seed*2.0); float amp = 0.10 + 0.34*uAct;
 vec3 p = position + d*n*amp; vG = 0.5 + 0.5*n; vec4 mv = modelViewMatrix*vec4(p,1.0);
 gl_PointSize = (0.026 + 0.03*vG + 0.03*uAct) * uScale * smoothstep(0.0, 0.5, uReveal) / -mv.z; gl_Position = projectionMatrix*mv; }`;
const CORE_F = `varying float vG; void main(){ vec2 q = gl_PointCoord-0.5; float d = length(q); if(d>0.5) discard; float a = pow(1.0-d*2.0,1.6);
 vec3 c = mix(vec3(0.10,0.55,0.62), vec3(0.18,0.90,0.71), vG); gl_FragColor = vec4(c*(0.7+0.9*vG), a*(0.28+0.5*vG)); }`;

export const demoData = () => {
  const R = rand(7), fams = ['intervals', 'semver', 'duration', 'wrapping', 'config', 'logstats', 'sqlfix'];
  const tasks = [], runs = [];
  fams.forEach((f) => [2, 3, 4, 5].forEach((d) => tasks.push({ id: `${f}-${d}-demo`, family: f, difficulty: d, status: 'admitted' })));
  const agents = ['oracle', 'null', 'hack:eq_override', 'model-a', 'model-b'];
  for (const t of tasks) for (const a of agents) if (R() < 0.7) runs.push({ id: t.id + a, task_id: t.id, agent_label: a, reward: a === 'oracle' ? 1 : a.startsWith('model') ? (R() > 0.35 + t.difficulty * 0.08 ? 1 : 0) : 0, status: 'completed', hack_flags: a.startsWith('hack') ? [1] : [] });
  return { tasks, runs, jobs: [] };
};

export function coreScene(initial, h = {}) {
  return (S) => {
    const { THREE, scene } = S, root = new THREE.Group(); scene.add(root);
    S.orbit.target.set(0, 0, 0);
    // starfield
    { const r = rand(3), n = S.lite ? 350 : 900, pos = [], col = [], sz = [];
      for (let i = 0; i < n; i++) { const v = fib(i, n), d = 24 + r() * 40; pos.push(v[0] * d, v[1] * d, v[2] * d); const k = 0.25 + r() * 0.4; col.push(k * 0.6, k * 0.8, k * 0.85); sz.push(0.08 + r() * 0.12); }
      scene.add(points(S, pos, col, sz, null, 0.9)); }
    // core particles
    const cn = S.lite ? 1400 : 3200, cp = [], cs = [];
    for (let i = 0; i < cn; i++) { const v = fib(i, cn), rr = 1.0 + (i % 3) * 0.015; cp.push(v[0] * rr, v[1] * rr, v[2] * rr); cs.push((i * 0.37) % 6.28); }
    const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3)); cg.setAttribute('seed', new THREE.Float32BufferAttribute(cs, 1));
    const actU = { value: 0 };
    const coreMat = new THREE.ShaderMaterial({ vertexShader: CORE_V, fragmentShader: CORE_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: S.uni.uT, uScale: S.uni.uScale, uAct: actU, uReveal: S.uni.uReveal } });
    const core = new THREE.Points(cg, coreMat); core.frustumCulled = false; root.add(core);
    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.62, 1)), new THREE.LineBasicMaterial({ color: C.pass, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false })); root.add(wire);
    const rings = [1.9, 2.55, 3.1].map((r, i) => { const pts = []; for (let k = 0; k <= 96; k++) { const a = k / 96 * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)); }
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: i ? C.dim : C.mid, transparent: true, opacity: i ? 0.35 : 0.22, depthWrite: false })); l.rotation.set(0.5 + i * 0.35, i * 1.1, i * 0.4); root.add(l); return l; });
    const dyn = new THREE.Group(); root.add(dyn);
    let act = 0, actT = 0, flowObj = null, data = null;
    const api = {
      setActivity(v) { actT = Math.max(0, Math.min(1, v)); },
      setData(d) {
        data = d; S.pick.length = 0;
        dyn.children.slice().forEach((c) => { dyn.remove(c); c.geometry?.dispose?.(); c.material?.map?.dispose?.(); c.material?.dispose?.(); });
        const tasks = (d.tasks || []).slice(0, 400), allRuns = (d.runs || []).slice(0, 360);
        const fams = [...new Set(tasks.map((t) => t.family))].sort();
        const tpos = new Map(), tstat = new Map(), astat = new Map();
        for (const r of allRuns) { const ts = tstat.get(r.task_id) || { n: 0, k: 0 }; ts.n++; if (r.reward === 1) ts.k++; tstat.set(r.task_id, ts); const as = astat.get(r.agent_label) || { n: 0, k: 0, hack: 0 }; as.n++; if (r.reward === 1) as.k++; if (r.hack_flags?.length) as.hack++; astat.set(r.agent_label, as); }
        // tasks
        const P = [], K = [], Z = [], B = []; const tl = [];
        tasks.forEach((t, i) => {
          const a = fib(Math.max(0, fams.indexOf(t.family)), Math.max(1, fams.length)), rg = rand(hash(t.id)), rad = 3.5 + t.difficulty * 0.55;
          const v = new THREE.Vector3(a[0] + (rg() - 0.5) * 0.55, a[1] + (rg() - 0.5) * 0.55, a[2] + (rg() - 0.5) * 0.55).normalize().multiplyScalar(rad); tpos.set(t.id, v.toArray());
          const st = tstat.get(t.id), c = t.status === 'rejected' ? C.fail : st && st.k ? C.pass : st ? 0xd6e6e8 : C.mid;
          P.push(v.x, v.y, v.z); K.push(...rgb(THREE, c)); Z.push(0.2 + t.difficulty * 0.05); B.push(rg() * 0.8);
          S.pick.push({ p: v.clone(), r: 13, title: t.id, lines: [`${t.family}, difficulty ${t.difficulty}`, t.status, st ? `${st.k} of ${st.n} runs passed` : 'no runs yet'], kind: 'task', id: t.id });
        });
        if (P.length) dyn.add(points(S, P, K, Z, B));
        fams.forEach((f, i) => { const a = fib(i, fams.length), s = textSprite(S, f, { size: 0.36, color: '#56696f' }); s.position.set(a[0] * 8, a[1] * 8, a[2] * 8); dyn.add(s); });
        // agents on the inner ring
        const labels = [...astat.keys()].slice(0, 16), apos = new Map(), AP = [], AK = [], AZ = [], AB = [];
        labels.forEach((l, i) => { const ang = i / labels.length * Math.PI * 2, v = new THREE.Vector3(Math.cos(ang) * 1.9, 0, Math.sin(ang) * 1.9).applyEuler(rings[0].rotation); apos.set(l, v.toArray());
          const kind = l === 'oracle' ? C.pass : l.startsWith('hack') || l.startsWith('mutant') ? C.warn : l === 'null' ? C.mid : C.ion; AP.push(v.x, v.y, v.z); AK.push(...rgb(THREE, kind)); AZ.push(0.34); AB.push(0.1 + i * 0.02);
          const s = astat.get(l); S.pick.push({ p: v.clone(), r: 14, title: l, lines: [`${s.n} runs, ${s.k} passed`, s.hack ? `${s.hack} flagged for reward hacking` : 'no hacking flags'], kind: 'agent', id: l }); });
        if (AP.length) dyn.add(points(S, AP, AK, AZ, AB));
        // arcs + particles
        const E = [], F = [];
        for (const r of allRuns) { const a = apos.get(r.agent_label), b = tpos.get(r.task_id); if (!a || !b) continue; const flagged = r.hack_flags?.length, run = r.status === 'running', col = run ? C.ion : r.reward === 1 ? C.pass : flagged ? C.warn : C.fail;
          const c = ctrlFor(a, b, 0.5, 0); E.push({ a, b, c, color: col, alpha: r.reward === 1 || flagged || run ? 0.9 : 0.3 }); if (r.reward === 1 || flagged || run || F.length < 140) F.push({ a, b, c, color: col, speed: run ? 0.35 : 0.1 + (hash(r.id || '') % 100) / 1400, size: run ? 0.16 : 0.08 }); }
        if (E.length) dyn.add(curves(S, E, 16, S.lite ? 0.35 : 0.55));
        flowObj = F.length ? flow(S, F) : null; if (flowObj) dyn.add(flowObj);
        S.dirty = true;
      },
      update(dt, t) {
        act += (actT - act) * Math.min(1, dt * 1.5); actU.value = act;
        core.rotation.y += dt * (0.06 + act * 0.25); wire.rotation.y -= dt * (0.15 + act * 0.5); wire.rotation.x += dt * 0.07;
        rings.forEach((r, i) => { if (i) r.rotation.y += dt * (0.03 + i * 0.012) * (1 + act * 3); });
        if (flowObj) flowObj.material.uniforms.uSpeed.value = 1 + act * 2.5;
        wire.material.opacity = 0.25 + 0.2 * act + 0.05 * Math.sin(t * 2);
      },
    };
    S.onPick = (it) => { if (it.kind === 'task') h.task?.(it.id); else if (it.kind === 'agent') h.agent?.(it.id); };
    api.setData(initial);
    return api;
  };
}
