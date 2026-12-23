#!/usr/bin/env bash
# usage: run.sh IN_DIR OUT_DIR
python3 - "$1" "$2" <<'PY'
import sys, os, json, gzip, re, math, glob
D = __D__
ind, outd = sys.argv[1], sys.argv[2]
LINE = re.compile(r'^(\S+) (DEBUG|INFO|WARN|ERROR) (\S+)(?: (.*))?$')
LAT = re.compile(r'\blatency_ms=(\d+)\b')
levels, services, lats, bad, errs = {}, {}, [], 0, {}
files = sorted(glob.glob(os.path.join(ind, '*.log')) + glob.glob(os.path.join(ind, '*.log.gz')))
for f in files:
    op = gzip.open if f.endswith('.gz') else open
    with op(f, 'rt', encoding='utf8') as fh:
        for raw in fh:
            line = raw.rstrip('\n')
            if not line.strip():
                continue
            m = LINE.match(line)
            if not m:
                bad += 1
                continue
            lvl, svc, msg = m.group(2), m.group(3), m.group(4) or ''
            levels[lvl] = levels.get(lvl, 0) + 1
            services.setdefault(svc, {})
            services[svc][lvl] = services[svc].get(lvl, 0) + 1
            lm = LAT.search(msg)
            if lm:
                lats.append(int(lm.group(1)))
            if lvl == 'ERROR':
                text = ' '.join(LAT.sub('', msg).split())
                errs[text] = errs.get(text, 0) + 1
out = {'levels': levels}
if D >= 2:
    out['services'] = services
if D >= 3:
    lats.sort()
    if lats:
        out['latency'] = {'avg': round(sum(lats) / len(lats), 2), 'p95': lats[math.ceil(0.95 * len(lats)) - 1]}
    else:
        out['latency'] = {'avg': None, 'p95': None}
if D >= 4:
    out['malformed'] = bad
if D >= 5:
    top = sorted(errs.items(), key=lambda kv: (-kv[1], kv[0]))[:3]
    out['top_errors'] = [[k, v] for k, v in top]
os.makedirs(outd, exist_ok=True)
with open(os.path.join(outd, 'stats.json'), 'w') as fh:
    json.dump(out, fh)
PY
