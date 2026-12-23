// Execution sandboxes. Layout inside every sandbox:  /app (agent workspace)  /tests (verifier, copied at verify time)  /logs
//   docker : hardened container (no network, cap-drop ALL, pids/mem/cpu limits, non-root agent user, read-only rootfs)
//   process: dev fallback. rlimits + process-group kill + optional network namespace. NOT a security boundary.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { sha256, env, truncate } from './util.js';

const IMAGE = () => env('NEXUS_IMAGE', 'python:3.12-slim');
const MAX_OUT = 200_000;

export function detectBackend() {
  const want = env('NEXUS_SANDBOX', 'auto');
  const dk = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 8000 });
  const dockerOk = dk.status === 0 && /\d/.test(dk.stdout || '');
  let imageOk = false;
  if (dockerOk) imageOk = spawnSync('docker', ['image', 'inspect', IMAGE()], { encoding: 'utf8', timeout: 8000 }).status === 0;
  const py = spawnSync('python3', ['--version'], { encoding: 'utf8' });
  const ns = spawnSync('unshare', ['-rn', 'true'], { timeout: 4000 }).status === 0;
  const info = { docker: dockerOk, image: IMAGE(), imageReady: imageOk, python: py.status === 0, netns: ns };
  if (want === 'docker') info.use = 'docker';
  else if (want === 'process') info.use = 'process';
  else info.use = dockerOk && imageOk ? 'docker' : 'process';
  info.isolation = info.use === 'docker' ? 'container: no network, caps dropped, non-root agent, resource limits' : ns ? 'process: rlimits + private network namespace (dev only)' : 'process: rlimits only (dev only, no network isolation)';
  return info;
}

function run(cmd, args, { input, timeout = 60_000, cwd, envv, pgroup = true } = {}) {
  return new Promise((res) => {
    const t0 = Date.now();
    const p = spawn(cmd, args, { cwd, env: envv, detached: pgroup, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false, done = false;
    const kill = () => { try { process.kill(pgroup ? -p.pid : p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch {} } };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeout);
    p.stdout.on('data', (d) => { if (out.length < MAX_OUT) out += d; });
    p.stderr.on('data', (d) => { if (err.length < MAX_OUT) err += d; });
    p.stdin.on('error', () => {});
    if (input != null) p.stdin.end(input); else p.stdin.end();
    const fin = (code) => { if (done) return; done = true; clearTimeout(timer); res({ code: timedOut ? 124 : code ?? 1, stdout: out, stderr: err, ms: Date.now() - t0, timedOut }); };
    p.on('close', fin);
    p.on('error', (e) => { err += String(e); fin(127); });
  });
}

class ProcessSandbox {
  kind = 'process';
  constructor(root, netns, limits) { this.root = root; this.netns = netns; this.limits = limits; this.dirs = { '/app': join(root, 'app'), '/tests': join(root, 'tests'), '/logs': join(root, 'logs') }; for (const d of Object.values(this.dirs)) mkdirSync(d, { recursive: true }); }
  map(p) {
    for (const [k, v] of Object.entries(this.dirs)) if (p === k || p.startsWith(k + '/')) return v + p.slice(k.length);
    return p.startsWith('/') ? join(this.root, p) : join(this.dirs['/app'], p);
  }
  rewrite(cmd) { return cmd.replace(/(^|[\s"'=:(<>|;&])\/(app|tests|logs)(?=[\/\s"';)|&]|$)/g, (_m, pre, d) => pre + this.dirs['/' + d]); }
  async exec(cmd, { timeout = 30_000, stdin, root = false, envv = {}, cwd } = {}) {
    const lim = this.limits;
    const pre = `ulimit -t ${Math.ceil(timeout / 1000) + 5} 2>/dev/null; ulimit -v ${lim.memKb} 2>/dev/null; ulimit -f 131072 2>/dev/null; ulimit -u 512 2>/dev/null; `;
    const full = pre + this.rewrite(cmd);
    const e = { PATH: process.env.PATH, HOME: this.root, LANG: 'C.UTF-8', TZ: 'UTC', PYTHONDONTWRITEBYTECODE: '1', NX_APP: this.dirs['/app'], NX_TESTS: this.dirs['/tests'], NX_LOGS: this.dirs['/logs'], ...envv };
    const argv = this.netns && !envv.NX_ALLOW_NET ? ['unshare', '-rn', 'bash', '-c', full] : ['bash', '-c', full];
    return run(argv[0], argv.slice(1), { input: stdin, timeout, cwd: cwd ? this.map(cwd) : this.dirs['/app'], envv: e });
  }
  async writeFile(path, content) { const p = this.map(path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, content); }
  async readFile(path) { return readFileSync(this.map(path), 'utf8'); }
  async exists(path) { return existsSync(this.map(path)); }
  async snapshot(dir = '/app') {
    const base = this.map(dir), out = {};
    const walk = (d) => { for (const n of readdirSync(d)) { if (n === '__pycache__' || n.endsWith('.pyc')) continue; const f = join(d, n); const s = statSync(f); if (s.isDirectory()) walk(f); else if (s.size < 512_000) { const b = readFileSync(f); out[relative(base, f)] = b.includes(0) ? '[binary ' + b.length + 'B]' : b.toString('utf8'); } } };
    if (existsSync(base)) walk(base);
    return out;
  }
  async destroy() { rmSync(this.root, { recursive: true, force: true }); }
}

class DockerSandbox {
  kind = 'docker';
  constructor(id, limits) { this.id = id; this.limits = limits; }
  static async create(limits) {
    const name = 'nexus-' + sha256(String(Math.random()) + Date.now()).slice(0, 12);
    const args = ['run', '-d', '--name', name, '--network', 'none', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', String(limits.pids),
      '--memory', limits.mem, '--memory-swap', limits.mem, '--cpus', String(limits.cpus), '--read-only', '--tmpfs', '/tmp:rw,exec,size=128m',
      '--tmpfs', '/app:rw,exec,size=128m,uid=1000,gid=1000', '--tmpfs', '/tests:rw,exec,size=16m', '--tmpfs', '/logs:rw,size=16m,uid=1000,gid=1000', '--tmpfs', '/home/agent:rw,size=32m,uid=1000,gid=1000',
      '--label', 'nexus=1', '--entrypoint', 'sleep', IMAGE(), 'infinity'];
    const r = await run('docker', args, { timeout: 60_000, pgroup: false });
    if (r.code !== 0) throw new Error('docker run failed: ' + r.stderr.slice(0, 400));
    const sb = new DockerSandbox(name, limits);
    await sb.sh(`mkdir -p /app /tests /logs && chmod 755 /tests`, { root: true });
    return sb;
  }
  async sh(cmd, o = {}) { return this.exec(cmd, { ...o, raw: true }); }
  async exec(cmd, { timeout = 30_000, stdin, root = false, envv = {}, cwd = '/app', raw = false } = {}) {
    const a = ['exec', '-i', '-w', cwd, '-u', root ? '0' : '1000:1000', '-e', 'HOME=/home/agent', '-e', 'PYTHONDONTWRITEBYTECODE=1', '-e', 'NX_APP=/app', '-e', 'NX_TESTS=/tests', '-e', 'NX_LOGS=/logs'];
    for (const [k, v] of Object.entries(envv)) a.push('-e', `${k}=${v}`);
    a.push(this.id, 'bash', '-c', `ulimit -t ${Math.ceil(timeout / 1000) + 5}; ${cmd}`);
    const r = await run('docker', a, { input: stdin, timeout: timeout + 3000, pgroup: false });
    if (r.timedOut) spawnSync('docker', ['exec', '-u', '0', this.id, 'sh', '-c', 'kill -9 -1 2>/dev/null; true']);
    return r;
  }
  async writeFile(path, content, { root = false } = {}) {
    const dir = dirname(path);
    const r = await this.exec(`mkdir -p '${dir}' && cat > '${path}' && chown 1000:1000 '${path}' 2>/dev/null; true`, { stdin: content, root: true });
    if (r.code !== 0) throw new Error('write failed ' + path + ': ' + r.stderr);
  }
  async readFile(path) { const r = await this.exec(`cat '${path}'`, { root: true }); if (r.code) throw new Error('read failed ' + path); return r.stdout; }
  async exists(path) { return (await this.exec(`test -e '${path}'`, { root: true })).code === 0; }
  async snapshot(dir = '/app') {
    const py = `import os,json,sys\nb=sys.argv[1];o={}\nfor r,ds,fs in os.walk(b):\n  ds[:]=[d for d in ds if d!='__pycache__']\n  for f in fs:\n    p=os.path.join(r,f)\n    if f.endswith('.pyc') or os.path.getsize(p)>512000: continue\n    d=open(p,'rb').read()\n    o[os.path.relpath(p,b)]='[binary %dB]'%len(d) if b'\\0' in d else d.decode('utf8','replace')\nprint(json.dumps(o))`;
    const r = await this.exec(`python3 -I -c "$(cat)" '${dir}'`, { stdin: py, root: true });
    return r.code === 0 ? JSON.parse(r.stdout) : {};
  }
  async destroy() { spawnSync('docker', ['rm', '-f', this.id], { timeout: 30_000 }); }
}

export async function createSandbox(backend, limits = {}) {
  const lim = { mem: env('NEXUS_MEM', '512m'), memKb: 1_500_000, cpus: Number(env('NEXUS_CPUS', '1')), pids: 256, ...limits };
  if (backend === 'docker') return DockerSandbox.create(lim);
  const root = mkdtempSync(join(tmpdir(), 'nx-sb-'));
  return new ProcessSandbox(root, spawnSync('unshare', ['-rn', 'true'], { timeout: 4000 }).status === 0, lim);
}

export function cleanupStrayContainers() { spawnSync('sh', ['-c', "docker ps -aq --filter label=nexus=1 | xargs -r docker rm -f"], { timeout: 30_000 }); }
export { truncate };
