#!/usr/bin/env python3
"""Fills expected values in a spec skeleton by executing the reference solution. Stdlib only.
Reads $NX_TESTS/spec_skel.json, solution in $NX_APP, prints the completed spec as JSON."""
import base64, json, os, sys, subprocess, tempfile, shutil, sqlite3

APP = os.environ.get("NX_APP", "/app")
TESTS = os.environ.get("NX_TESTS", "/tests")
TOL = bool(os.environ.get("NX_TOLERANT"))
skel = json.load(open(os.path.join(TESTS, "spec_skel.json")))

CHILD = r"""
import sys, json, importlib.util
d = json.load(sys.stdin)
s = importlib.util.spec_from_file_location('m', d['module'])
m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
f = getattr(m, d['func'])
try:
    out = {'v': json.loads(json.dumps(f(*d['args']), allow_nan=False))}
except Exception as e:
    out = {'raised': type(e).__name__}
sys.stdout.write('\n' + json.dumps(out) + '\n')
"""


def py_cases(chk):
    mod = os.path.join(APP, chk["module"])
    for c in chk["cases"]:
        for k in ("expect", "raises"): c.pop(k, None)
        try:
            p = subprocess.run([sys.executable, "-I", "-c", CHILD], input=json.dumps({"module": mod, "func": chk["func"], "args": c["args"]}),
                               capture_output=True, text=True, timeout=10, cwd=tempfile.gettempdir())
        except subprocess.TimeoutExpired:
            if TOL: c["raises"] = "__timeout__"; continue
            raise SystemExit("oracle timed out")
        line = (p.stdout.strip().splitlines() or [""])[-1]
        if not line:
            if TOL: c["raises"] = "__crash__"; continue
            raise SystemExit(f"oracle crashed on {c['args']}: {p.stderr[-300:]}")
        d = json.loads(line)
        if "raised" in d: c["raises"] = d["raised"]
        else: c["expect"] = d["v"]


def script_cases(chk):
    script = os.path.join(APP, chk["script"])
    for c in chk["cases"]:
        tmp = tempfile.mkdtemp()
        ind, outd = os.path.join(tmp, "in"), os.path.join(tmp, "out")
        os.makedirs(ind); os.makedirs(outd)
        for rel, content in c["files"].items():
            p = os.path.join(ind, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
            if content.startswith("b64:"): open(p, "wb").write(base64.b64decode(content[4:]))
            else: open(p, "w", encoding="utf8").write(content)
        try:
            r = subprocess.run(["bash", script, ind, outd], capture_output=True, text=True, timeout=15, cwd=tmp)
        except subprocess.TimeoutExpired:
            if not TOL: raise SystemExit("oracle timed out")
            c["expect"] = {rel: {"__timeout__": 1} for rel in c["outputs"]}; shutil.rmtree(tmp, ignore_errors=True); continue
        exp = {}
        for rel in c["outputs"]:
            fp = os.path.join(outd, rel)
            if not os.path.exists(fp):
                if TOL: exp[rel] = {"__missing__": 1}; continue
                raise SystemExit(f"oracle produced no {rel}: {r.stderr[-300:]}")
            try: exp[rel] = json.load(open(fp)) if rel.endswith(".json") else open(fp).read().strip()
            except Exception:
                if TOL: exp[rel] = {"__invalid__": 1}; continue
                raise
        c["expect"] = exp
        shutil.rmtree(tmp, ignore_errors=True)


def sql(chk):
    tmp = tempfile.mkdtemp(); db = os.path.join(tmp, "w.db")
    con = sqlite3.connect(db)
    con.executescript(chk["seed_sql"]); con.commit()
    try:
        con.executescript(open(os.path.join(APP, chk["script"])).read()); con.commit()
    except Exception as e:
        if not TOL: raise
        for inv in chk["invariants"]: inv["expect"] = "__apply_failed__"
        return
    for inv in chk["invariants"]:
        try:
            rows = con.execute(inv["sql"]).fetchall()
            inv["expect"] = rows[0][0] if len(rows) == 1 and len(rows[0]) == 1 else [list(r) for r in rows]
        except Exception as e:
            if not TOL: raise
            inv["expect"] = "__error__"
    shutil.rmtree(tmp, ignore_errors=True)


for chk in skel["checks"]:
    {"py_cases": py_cases, "script_cases": script_cases, "sql_invariants": sql}.get(chk["type"], lambda c: None)(chk)
print(json.dumps(skel))
