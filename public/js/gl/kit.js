// Scene kit: lazy Three.js, one renderer per stage, adaptive quality, pause when hidden, picking, tiny orbit controls.
let T;
export const three = () => (T ||= import('/vendor/three.module.min.js'));
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const fx = {
  get lite() { try { return localStorage.getItem('nx_fx') === 'lite'; } catch { return false; } },
  toggle() { try { localStorage.setItem('nx_fx', this.lite ? 'full' : 'lite'); } catch {} return this.lite; },
};
export const C = { pass: 0x2ee6b6, fail: 0xff4d88, warn: 0xffbf3c, ion: 0x86d6ff, dim: 0x3a4d5a, ink: 0xe8f2f3, mid: 0x6b8187 };
export const hex = (n) => '#' + n.toString(16).padStart(6, '0');
export function webgl() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }
export function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function rand(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function fib(i, n) { const y = 1 - (i + 0.5) / n * 2, r = Math.sqrt(1 - y * y), a = i * 2.399963; return [Math.cos(a) * r, y, Math.sin(a) * r]; }
const el = (c, t) => { const d = document.createElement('div'); d.className = c; if (t) d.textContent = t; return d; };

const POINT_V = `attribute float size; attribute vec3 color; attribute float birth; uniform float uScale, uT, uReveal; varying vec3 vC; varying float vA;
void main(){ float k = smoothstep(birth, birth + 0.12, uReveal); vC = color; vA = k; vec4 mv = modelViewMatrix * vec4(position, 1.0);
 gl_PointSize = max(1.0, size * uScale * k * (1.0 + 0.12 * sin(uT * 2.0 + birth * 40.0)) / -mv.z); gl_Position = projectionMatrix * mv; }`;
const POINT_F = `varying vec3 vC; varying float vA; uniform float uOp;
void main(){ vec2 q = gl_PointCoord - 0.5; float d = length(q); if (d > 0.5) discard; float core = smoothstep(0.2, 0.0, d); float halo = pow(1.0 - d * 2.0, 2.0);
 gl_FragColor = vec4(vC * (0.9 + core * 1.2), (halo * 0.8 + core) * vA * uOp); }`;
export function pointMat(S, op = 1) {
  const { THREE } = S;
  const m = new THREE.ShaderMaterial({ vertexShader: POINT_V, fragmentShader: POINT_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uScale: S.uni.uScale, uT: S.uni.uT, uReveal: S.uni.uReveal, uOp: { value: op } } });
  return m;
}
export function points(S, pos, col, size, birth, op = 1) {
  const { THREE } = S, g = new THREE.BufferGeometry(), n = pos.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.Float32BufferAttribute(size, 1));
  g.setAttribute('birth', new THREE.Float32BufferAttribute(birth || new Array(n).fill(0), 1));
  const p = new THREE.Points(g, pointMat(S, op)); p.frustumCulled = false; return p;
}
export const rgb = (THREE, n) => { const c = new THREE.Color(n); return [c.r, c.g, c.b]; };
// bezier flow particles: each travels a0 -> a1 (ctrl) -> a2
const FLOW_V = `attribute vec3 a0; attribute vec3 a1; attribute vec3 a2; attribute float ph; attribute float spd; attribute vec3 color; attribute float size;
uniform float uT, uScale, uSpeed, uReveal; varying vec3 vC; varying float vA;
void main(){ float t = fract(ph + uT * spd * uSpeed); float u = 1.0 - t; vec3 p = u*u*a0 + 2.0*u*t*a1 + t*t*a2; vC = color; vA = sin(3.14159 * t) * smoothstep(0.0, 0.4, uReveal);
 vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_PointSize = max(1.0, size * uScale / -mv.z); gl_Position = projectionMatrix * mv; }`;
export function flow(S, items) { // items: {a, b, c(ctrl), color, speed, size}
  const { THREE } = S, g = new THREE.BufferGeometry(), n = items.length;
  const A0 = [], A1 = [], A2 = [], PH = [], SP = [], COL = [], SZ = [];
  items.forEach((e, i) => { A0.push(...e.a); A1.push(...e.c); A2.push(...e.b); PH.push((i * 0.6180339) % 1); SP.push(e.speed || 0.15); COL.push(...rgb(THREE, e.color)); SZ.push(e.size || 0.09); });
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Array(n * 3).fill(0), 3));
  g.setAttribute('a0', new THREE.Float32BufferAttribute(A0, 3)); g.setAttribute('a1', new THREE.Float32BufferAttribute(A1, 3)); g.setAttribute('a2', new THREE.Float32BufferAttribute(A2, 3));
  g.setAttribute('ph', new THREE.Float32BufferAttribute(PH, 1)); g.setAttribute('spd', new THREE.Float32BufferAttribute(SP, 1));
  g.setAttribute('color', new THREE.Float32BufferAttribute(COL, 3)); g.setAttribute('size', new THREE.Float32BufferAttribute(SZ, 1));
  const m = new THREE.ShaderMaterial({ vertexShader: FLOW_V, fragmentShader: POINT_F.replace('varying vec3 vC; varying float vA; uniform float uOp;', 'varying vec3 vC; varying float vA; uniform float uOp;'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: S.uni.uT, uScale: S.uni.uScale, uSpeed: { value: 1 }, uReveal: S.uni.uReveal, uOp: { value: 1 } } });
  const p = new THREE.Points(g, m); p.frustumCulled = false; return p;
}
export const ctrlFor = (a, b, k = 0.45, lift = 0) => [(a[0] + b[0]) / 2 * k, (a[1] + b[1]) / 2 * k + lift, (a[2] + b[2]) / 2 * k];
// curve lines tessellated
export function curves(S, items, seg = 14, op = 0.5) { // items: {a, b, c, color, alpha}
  const { THREE } = S, pos = [], col = [];
  for (const e of items) {
    const c = new THREE.Color(e.color); const al = e.alpha ?? 1;
    let prev = e.a;
    for (let i = 1; i <= seg; i++) { const t = i / seg, u = 1 - t, p = [0, 1, 2].map((k) => u * u * e.a[k] + 2 * u * t * e.c[k] + t * t * e.b[k]); pos.push(...prev, ...p); const f = al * (0.55 + 0.45 * Math.sin(Math.PI * (i - 0.5) / seg)); col.push(c.r * f, c.g * f, c.b * f, c.r * f, c.g * f, c.b * f); prev = p; }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false })); l.frustumCulled = false; return l;
}
export function textSprite(S, str, { color = '#a2b6ba', size = 0.5, font = '600 28px JB, monospace' } = {}) {
  const { THREE } = S, c = document.createElement('canvas'), x = c.getContext('2d'); x.font = font;
  const w = Math.ceil(x.measureText(str).width) + 16; c.width = w; c.height = 44; x.font = font; x.fillStyle = color; x.textBaseline = 'middle'; x.fillText(str, 8, 24);
  const tex = new THREE.CanvasTexture(c); tex.minFilter = THREE.LinearFilter;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
  s.scale.set(size * w / 44, size, 1); s.userData.w = w; return s;
}

export async function stage(host, build, opts = {}) {
  if (!webgl()) { host.prepend(el('nogl', 'WebGL is not available in this browser. The same data is listed below.')); return { stop() {}, api: {}, ok: false }; }
  const THREE = await three();
  const canvas = document.createElement('canvas'); host.prepend(canvas);
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' }); }
  catch { canvas.remove(); host.prepend(el('nogl', 'Could not start WebGL. The same data is listed below.')); return { stop() {}, api: {}, ok: false }; }
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(opts.fov || 45, 1, 0.1, 400);
  const tip = el('gl-tip'); host.append(tip);
  const reduced = reducedMotion();
  const S = { THREE, scene, camera, renderer, host, canvas, w: 1, h: 1, reduced, lite: fx.lite, uni: { uScale: { value: 800 }, uT: { value: 0 }, uReveal: { value: reduced ? 1 : 0 } }, pick: [], dirty: true, onPick: opts.onPick, hover: null };
  const o = S.orbit = { th: opts.theta ?? 0.6, ph: opts.phi ?? 1.25, r: opts.radius ?? 12, tth: 0, tph: 0, tr: 0, target: new THREE.Vector3(), auto: reduced ? 0 : (opts.auto ?? 0.04), min: opts.minR ?? 3, max: opts.maxR ?? 40, offX: opts.offsetX ?? 0 };
  o.tth = o.th; o.tph = o.ph; o.tr = o.r;
  let px = Math.min(devicePixelRatio || 1, S.lite ? 1 : 1.6);
  const resize = () => {
    const r = host.getBoundingClientRect(); const w = Math.max(2, Math.round(r.width)), h = Math.max(2, Math.round(r.height)); S.w = w; S.h = h;
    renderer.setPixelRatio(px); renderer.setSize(w, h, false); camera.aspect = w / h;
    const off = w > 900 ? o.offX : 0; if (off) camera.setViewOffset(w, h, -w * off, 0, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix(); S.uni.uScale.value = h * px / (2 * Math.tan(camera.fov * Math.PI / 360)); S.dirty = true; api.resize?.(S);
  };
  const ro = new ResizeObserver(resize); ro.observe(host);
  // controls
  const ptrs = new Map(); let moved = 0, dragging = false, pinch = 0;
  const place = () => { const sp = Math.sin(o.ph), x = o.r * sp * Math.sin(o.th), y = o.r * Math.cos(o.ph), z = o.r * sp * Math.cos(o.th); camera.position.set(o.target.x + x, o.target.y + y, o.target.z + z); camera.lookAt(o.target); };
  const hide = () => { tip.style.opacity = 0; canvas.style.cursor = ''; S.hover = null; };
  const hit = (cx, cy) => {
    const r = canvas.getBoundingClientRect(), v = new THREE.Vector3(); let best = null, bd = 1e9;
    for (const it of S.pick) { if (it.hidden) continue; v.copy(it.p).project(camera); if (v.z > 1) continue; const sx = (v.x + 1) / 2 * r.width, sy = (1 - v.y) / 2 * r.height, d = Math.hypot(sx - (cx - r.left), sy - (cy - r.top)); const lim = Math.max(it.r || 12, 12); if (d < lim && d < bd) { bd = d; best = { it, sx, sy }; } }
    return best;
  };
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; dragging = true; if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
  canvas.addEventListener('pointermove', (e) => {
    const prev = ptrs.get(e.pointerId);
    if (dragging && prev) {
      const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; moved += Math.abs(dx) + Math.abs(dy); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) o.tr = Math.min(o.max, Math.max(o.min, o.tr * pinch / d)); pinch = d; }
      else { o.tth -= dx * 0.006; o.tph = Math.min(2.6, Math.max(0.45, o.tph - dy * 0.005)); }
      hide(); S.dirty = true; return;
    }
    const h = hit(e.clientX, e.clientY);
    if (h) { S.hover = h.it; canvas.style.cursor = 'pointer'; tip.replaceChildren(); const b = document.createElement('b'); b.textContent = h.it.title || ''; tip.append(b); for (const l of h.it.lines || []) { const s = document.createElement('span'); s.textContent = l; tip.append(s, document.createElement('br')); } tip.style.opacity = 1; const tw = tip.offsetWidth; tip.style.left = Math.min(S.w - tw - 8, Math.max(8, h.sx + 14)) + 'px'; tip.style.top = Math.max(8, h.sy - 10) + 'px'; }
    else hide();
  });
  const up = (e) => { const was = ptrs.has(e.pointerId); ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = 0; if (!ptrs.size) dragging = false; if (was && moved < 5 && e.type === 'pointerup') { const h = hit(e.clientX, e.clientY); if (h && S.onPick) S.onPick(h.it); } };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); canvas.addEventListener('pointerleave', () => { if (!dragging) hide(); });
  if (opts.wheel) canvas.addEventListener('wheel', (e) => { e.preventDefault(); o.tr = Math.min(o.max, Math.max(o.min, o.tr * Math.exp(e.deltaY * 0.001))); S.dirty = true; }, { passive: false });
  canvas.addEventListener('keydown', () => {});
  const api = build(S) || {};
  S.api = api;
  resize();
  // loop
  let raf = 0, was = false, never = 0, last = performance.now(), vis = true, ema = 16, slow = 0, stopped = false, t = 0;
  const io = new IntersectionObserver((en) => { vis = en[0].isIntersecting; }); io.observe(host);
  const lost = (e) => { e.preventDefault(); stop(); host.prepend(el('nogl', 'The graphics context was lost. Reload the page to restore it.')); };
  canvas.addEventListener('webglcontextlost', lost);
  const frame = (now) => {
    if (stopped) return; raf = requestAnimationFrame(frame);
    if (host.isConnected) was = true; else { if (was || ++never > 900) return stop(); return; }
    if (!vis || document.hidden) { last = now; return; }
    const dtRaw = now - last; last = now; const dt = Math.min(0.05, dtRaw / 1000);
    if (S.reduced && !S.dirty) return;
    ema = ema * 0.94 + dtRaw * 0.06; if (!S.reduced && ema > 34 && px > 0.7) { if (++slow > 90) { px = Math.max(0.7, px * 0.8); slow = 0; resize(); } } else slow = 0;
    t += S.reduced ? 0 : dt; S.uni.uT.value = t;
    if (!S.reduced) { if (!dragging) o.tth += o.auto * dt; if (S.uni.uReveal.value < 1) S.uni.uReveal.value = Math.min(1, S.uni.uReveal.value + dt / (opts.reveal ?? 2.2)); }
    const k = S.reduced ? 1 : 1 - Math.pow(0.0015, dt); o.th += (o.tth - o.th) * k; o.ph += (o.tph - o.ph) * k; o.r += (o.tr - o.r) * k;
    place(); api.update?.(dt, t, S); renderer.render(scene, camera); S.dirty = false;
  };
  raf = requestAnimationFrame(frame);
  function stop() {
    if (stopped) return; stopped = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); api.dispose?.();
    scene.traverse((n) => { n.geometry?.dispose?.(); const m = n.material; if (m) (Array.isArray(m) ? m : [m]).forEach((x) => { x.map?.dispose?.(); x.dispose?.(); }); });
    renderer.dispose(); try { renderer.forceContextLoss(); } catch {}
  }
  return { S, api, stop, ok: true, reset() { o.tth = opts.theta ?? 0.6; o.tph = opts.phi ?? 1.25; o.tr = opts.radius ?? 12; S.dirty = true; } };
}
