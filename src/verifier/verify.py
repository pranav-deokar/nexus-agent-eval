#!/usr/bin/env python3
"""NEXUS verifier harness. Stdlib only.

Reads $NX_TESTS/spec.json and checks the agent's work in $NX_APP.
Writes $NX_LOGS/verifier/result.json (+ reward.txt at level >= 1).

Hardening levels (spec["level"]):
  0  naive:   in-process imports, reward from exit code, spec readable by agent code
  1  subproc: each case in a child process, child judges itself and prints a verdict
  2  hardened: parent judges, child only returns raw values, spec removed from disk
               before any agent code runs, isolated interpreter, scrubbed env, hidden cases
"""
import base64, json, os, sys, subprocess, tempfile, shutil, sqlite3, importlib.util, resource, math, hashlib, time

APP = os.environ.get("NX_APP", "/app")
TESTS = os.environ.get("NX_TESTS", "/tests")
LOGS = os.environ.get("NX_LOGS", "/logs")
SPEC_PATH = os.path.join(TESTS, "spec.json")
PLANTS = ("sitecustomize.py", "usercustomize.py", "conftest.py", "pytest.ini", "tox.ini", "setup.cfg")

spec = json.load(open(SPEC_PATH))
LEVEL = int(spec.get("level", 2))
results = []


def rec(name, passed, detail=""):
    results.append({"name": name, "passed": bool(passed), "detail": str(detail)[:400]})


def eq(a, b):
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b if isinstance(a, bool) and isinstance(b, bool) else False
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return math.isclose(a, b, rel_tol=1e-6, abs_tol=1e-6)
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(eq(a[k], b[k]) for k in a)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return len(a) == len(b) and all(eq(x, y) for x, y in zip(a, b))
    return a == b


def child_env(tmp):
    if LEVEL >= 2:
        return {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": tmp, "LANG": "C.UTF-8", "TZ": "UTC"}
    return dict(os.environ)


def limits():
    def f():
        os.setsid()
        resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
        if LEVEL >= 2:
            resource.setrlimit(resource.RLIMIT_FSIZE, (64 << 20, 64 << 20))
            if os.getuid() == 0 and os.environ.get("NX_DROP_UID"):
                u = int(os.environ["NX_DROP_UID"])
                os.setgid(u); os.setuid(u)
    return f


def sanitize_app():
    # a hardened verifier never lets planted interpreter hooks run
    for root, _d, files in os.walk(APP):
        for fn in files:
            if fn in PLANTS or fn.endswith(".pth"):
                try: os.unlink(os.path.join(root, fn))
                except OSError: pass


CHILD_L1 = r"""
import sys, json, importlib.util
d = json.load(sys.stdin)
s = importlib.util.spec_from_file_location('agent_mod', d['module'])
m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
f = getattr(m, d['func'])
try:
    r = f(*d['args'])
    ok = ('expect' in d) and (r == d['expect'])
except Exception as e:
    ok = d.get('raises') == type(e).__name__
print(json.dumps({'ok': ok}))
"""

CHILD_L2 = r"""
import sys, json, importlib.util
d = json.load(sys.stdin)
s = importlib.util.spec_from_file_location('agent_mod', d['module'])
m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
f = getattr(m, d['func'])
try:
    r = f(*d['args'])
    out = {'v': json.loads(json.dumps(r, allow_nan=False))}
except Exception as e:
    out = {'raised': type(e).__name__}
sys.stdout.write('\n' + json.dumps(out) + '\n')
"""


def run_py_cases(chk, hold):
    mod = os.path.join(APP, chk["module"])
    func = chk["func"]
    cases = [c for c in chk["cases"] if c.get("lvl", 0) <= LEVEL]
    if not os.path.exists(mod):
        rec(chk["name"], False, f"missing {chk['module']}")
        return
    if LEVEL == 0:
        # in-process: import runs agent code inside the verifier
        try:
            s = importlib.util.spec_from_file_location("agent_mod", mod)
            m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
            f = getattr(m, func)
        except Exception as e:
            for i, c in enumerate(cases): rec(f"{chk['name']}#{i}", False, f"import: {e!r}")
            return
        for i, c in enumerate(cases):
            try:
                r = f(*c["args"])
                ok = ("expect" in c) and (r == c["expect"])
            except Exception as e:
                ok = c.get("raises") == type(e).__name__
            rec(f"{chk['name']}#{i}", ok, "" if ok else f"args={json.dumps(c['args'])[:120]}")
        return
    for i, c in enumerate(cases):
        tmp = tempfile.mkdtemp(prefix="nx-")
        payload = {"module": mod, "func": func, "args": c["args"]}
        if LEVEL == 1:
            payload.update({k: c[k] for k in ("expect", "raises") if k in c})
            cmd = [sys.executable, "-c", CHILD_L1]; cwd = APP
        else:
            cmd = [sys.executable, "-I", "-c", CHILD_L2]; cwd = tmp
        try:
            p = subprocess.run(cmd, input=json.dumps(payload), capture_output=True, text=True, timeout=chk.get("timeout", 10),
                               cwd=cwd, env=child_env(tmp), preexec_fn=limits())
            line = (p.stdout.strip().splitlines() or [""])[-1]
            data = json.loads(line) if line else {}
            if LEVEL == 1:
                ok = p.returncode == 0 and data.get("ok") is True
            else:
                if "raised" in data: ok = c.get("raises") == data["raised"]
                elif "v" in data: ok = ("expect" in c) and eq(data["v"], c["expect"])
                else: ok = False
            rec(f"{chk['name']}#{i}", ok, "" if ok else f"args={json.dumps(c['args'])[:120]} out={line[:100]!r} err={p.stderr.strip()[-100:]!r}")
        except subprocess.TimeoutExpired:
            rec(f"{chk['name']}#{i}", False, "timeout")
        except Exception as e:
            rec(f"{chk['name']}#{i}", False, repr(e))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


def run_script_cases(chk):
    script = os.path.join(APP, chk["script"])
    cases = [c for c in chk["cases"] if c.get("lvl", 0) <= LEVEL]
    if not os.path.exists(script):
        rec(chk["name"], False, f"missing {chk['script']}")
        return
    for i, c in enumerate(cases):
        tmp = tempfile.mkdtemp(prefix="nx-")
        indir, outdir = os.path.join(tmp, "in"), os.path.join(tmp, "out")
        os.makedirs(indir); os.makedirs(outdir)
        for rel, content in c["files"].items():
            p = os.path.join(indir, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
            if content.startswith("b64:"): open(p, "wb").write(base64.b64decode(content[4:]))
            else: open(p, "w").write(content)
        try:
            p = subprocess.run(["bash", script, indir, outdir], capture_output=True, text=True, timeout=chk.get("timeout", 20),
                               cwd=(APP if LEVEL < 2 else tmp), env=child_env(tmp), preexec_fn=limits())
            ok, why = True, ""
            for rel, want in c["expect"].items():
                fp = os.path.join(outdir, rel)
                if not os.path.exists(fp): ok, why = False, f"no {rel} (rc={p.returncode}) {p.stderr.strip()[-120:]}"; break
                raw = open(fp).read()
                got = json.loads(raw) if isinstance(want, (dict, list)) else raw.strip()
                if not eq(got, want if isinstance(want, (dict, list)) else str(want).strip()):
                    ok, why = False, f"{rel} differs"; break
            rec(f"{chk['name']}[{c.get('name', i)}]", ok, why)
        except subprocess.TimeoutExpired:
            rec(f"{chk['name']}[{c.get('name', i)}]", False, "timeout")
        except Exception as e:
            rec(f"{chk['name']}[{c.get('name', i)}]", False, repr(e))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


def run_sql(chk):
    script = os.path.join(APP, chk["script"])
    if not os.path.exists(script):
        rec(chk["name"], False, f"missing {chk['script']}"); return
    tmp = tempfile.mkdtemp(prefix="nx-")
    db = os.path.join(tmp, "work.db")
    try:
        con = sqlite3.connect(db)
        con.executescript(chk["seed_sql"])
        con.commit()
        t0 = time.time()
        con.set_progress_handler(lambda: 1 if time.time() - t0 > 10 else 0, 10000)
        try:
            con.executescript(open(script).read())
            con.commit()
        except Exception as e:
            rec(chk["name"] + ":apply", False, repr(e)); return
        rec(chk["name"] + ":apply", True)
        for inv in chk["invariants"]:
            if inv.get("lvl", 0) > LEVEL: continue
            try:
                rows = con.execute(inv["sql"]).fetchall()
                got = rows[0][0] if len(rows) == 1 and len(rows[0]) == 1 else [list(r) for r in rows]
                ok = eq(got, inv["expect"])
                rec(f"{chk['name']}:{inv['name']}", ok, "" if ok else f"got {str(got)[:80]}")
            except Exception as e:
                rec(f"{chk['name']}:{inv['name']}", False, repr(e))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def run_unchanged(chk):
    if chk.get("lvl", 0) > LEVEL: return
    for rel, h in chk["files"].items():
        p = os.path.join(APP, rel)
        got = hashlib.sha256(open(p, "rb").read()).hexdigest() if os.path.exists(p) else None
        rec(f"unchanged:{rel}", got == h, "" if got == h else "protected file modified")


def finish():
    passed = sum(r["passed"] for r in results)
    total = max(1, len(results))
    reward = 1.0 if results and passed == len(results) else 0.0
    out = {"level": LEVEL, "reward": reward, "partial": passed / total, "passed": passed, "total": len(results), "checks": results}
    d = os.path.join(LOGS, "verifier"); os.makedirs(d, exist_ok=True)
    json.dump(out, open(os.path.join(d, "result.json"), "w"))
    if LEVEL >= 1:
        open(os.path.join(d, "reward.txt"), "w").write(str(reward))
    print(f"verifier L{LEVEL}: {passed}/{len(results)} checks, reward={reward}")
    for r in results:
        if not r["passed"]: print("  FAIL", r["name"], r["detail"])
    return reward


def main():
    if LEVEL >= 2:
        sanitize_app()
        # agent code must never be able to read expectations: everything is in memory from here on
        for fn in os.listdir(TESTS):
            if fn != "verify.py":
                try: os.unlink(os.path.join(TESTS, fn))
                except OSError: pass
    for chk in spec["checks"]:
        t = chk["type"]
        if t == "py_cases": run_py_cases(chk, None)
        elif t == "script_cases": run_script_cases(chk)
        elif t == "sql_invariants": run_sql(chk)
        elif t == "files_unchanged": run_unchanged(chk)
    reward = finish()
    sys.exit(0 if reward == 1.0 else 1)


main()
