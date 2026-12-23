// Task families. Each build(r, d) returns a *skeleton*: stub files for the agent, a reference solution,
// near-miss mutants (for verifier auditing), a spec skeleton (expectations are filled by running the
// reference solution, never hand-written), and a fuzz() source for differential testing.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const ora = (f, d) => readFileSync(join(here, 'oracles', f), 'utf8').replaceAll('__D__', String(d));

const M = (name, old, rep, extra = {}) => ({ name, old, rep, ...extra });
const pyChk = (name, module, func, cases) => ({ type: 'py_cases', name, module, func, cases, timeout: 10 });
const split = (all, a, b) => all.map((c, i) => ({ ...c, lvl: i < a ? 0 : i < b ? 1 : 2 }));

// ---------------------------------------------------------------- intervals
function intervals(r, d) {
  const gen = (n, { sorted = d < 3, reversed = d >= 4, span = 40 } = {}) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      let a = r.int(-5, span), b = a + r.int(0, 9);
      if (reversed && r.chance(0.2)) [a, b] = [b, a];
      out.push([a, b]);
    }
    return sorted ? out.sort((x, y) => Math.min(...x) - Math.min(...y) || x[1] - y[1]) : out;
  };
  const args = (iv) => (d >= 5 ? [iv, r.int(0, 4)] : [iv]);
  const cases = [
    { args: args([[1, 3], [2, 6], [8, 10], [15, 18]]) }, { args: args([[1, 4], [5, 6]]) }, { args: args([[2, 3]]) },
    ...Array.from({ length: 4 }, () => ({ args: args(gen(r.int(4, 8))) })),
    { args: args([]) }, { args: args([[1, 4], [4, 5]]) }, { args: args([[1, 10], [2, 3], [4, 5]]) }, { args: args([[3, 3], [3, 3]]) },
    ...(d >= 3 ? [{ args: args([[8, 9], [1, 2], [2, 3]]) }, { args: args([[5, 6], [1, 9], [0, 1]]) }] : []),
    ...(d >= 4 ? [{ args: args([[9, 2], [1, 3]]) }, { args: args([[6, 5], [4, 1]]) }] : []),
    ...(d >= 5 ? [{ args: [[[1, 2], [4, 5], [7, 9]], 2] }, { args: [[[1, 2], [4, 5]], 1] }, { args: [[[0, 0], [3, 3]], 3] }] : []),
    ...Array.from({ length: 8 }, () => ({ args: args(gen(r.int(0, 12), { span: 25 })) })),
  ];
  const rule = [
    'Intervals that **overlap** (share more than an endpoint) are merged.',
    'Intervals that merely **touch** (`[1,4]` and `[4,5]`) are also merged.',
    'The input may be **unsorted**.',
    'An interval given backwards (`[9, 2]`) means `[2, 9]`.',
    'An optional `gap` argument merges intervals separated by at most `gap`.',
  ].slice(0, d).map((s, i) => `${i + 1}. ${s}`);
  return {
    title: 'Merge intervals', tags: ['algorithms', 'edge-cases', ...(d >= 3 ? ['sorting'] : [])],
    instruction: `Implement \`merge(intervals${d >= 5 ? ', gap=0' : ''})\` in \`intervals.py\`.\n\nIt takes a list of \`[start, end]\` integer pairs and returns a list of merged \`[start, end]\` lists, ordered by start.\n\nRules:\n${rule.join('\n')}\n\nReturn lists, not tuples. Do not mutate the input.\n\n{{EXAMPLES}}`,
    stub: { 'intervals.py': 'def merge(intervals, gap=0):\n    raise NotImplementedError\n' },
    oracle: { 'intervals.py': ora('intervals.py', d) }, main: 'intervals.py',
    mutants: [
      M('keeps-end-of-latest', 'out[-1][1] = max(out[-1][1], b)', 'out[-1][1] = b'),
      ...(d === 1 ? [M('merges-touching', 'else (0 if D >= 2 else -1)', 'else (0 if D >= 1 else -1)')] : []),
      ...(d >= 2 && d < 5 ? [M('touching-not-merged', 'else (0 if D >= 2 else -1)', 'else (-1 if D >= 2 else -1)')] : []),
      ...(d >= 5 ? [M('gap-off-by-one', 'lim = gap if D >= 5', 'lim = gap - 1 if D >= 5')] : []),
      ...(d >= 3 ? [M('no-sort', 'items.sort()', 'pass')] : []),
      ...(d >= 4 ? [M('no-swap', 'if a > b:', 'if False:')] : []),
      ...(d >= 5 ? [M('ignores-gap', 'lim = gap if D >= 5', 'lim = 0 if D >= 5')] : []),
    ],
    checks: [pyChk('merge', 'intervals.py', 'merge', split(cases, 3, 7))],
    fuzz: (n) => Array.from({ length: n }, () => ({ args: args(gen(r.int(0, 10), { span: 20 })) })),
  };
}

// ---------------------------------------------------------------- semver
function semver(r, d) {
  const pre1 = ['alpha', 'beta', 'rc'], pre3 = ['alpha', 'alpha.1', 'alpha.beta', 'beta', 'beta.2', 'beta.11', 'rc.1', 'alpha.2', '1', 'alpha.10'];
  const one = () => {
    let v = `${r.int(0, 2)}.${r.int(0, 12)}.${r.int(0, 12)}`;
    if (d >= 2 && r.chance(0.4)) v += '-' + (d >= 3 ? r.pick(pre3) : r.pick(pre1));
    if (d >= 4 && r.chance(0.3)) v += '+build.' + r.int(1, 99);
    if (d >= 5 && r.chance(0.3)) v = 'v' + v;
    return v;
  };
  const list = (n) => Array.from({ length: n }, one);
  const cases = [
    { args: [['1.2.10', '1.2.9', '1.10.0', '1.9.0']] }, { args: [['2.0.0', '1.0.0', '10.0.0']] }, { args: [['0.0.1']] },
    ...Array.from({ length: 4 }, () => ({ args: [list(r.int(4, 8))] })),
    { args: [[]] }, { args: [['1.0.0', '1.0.0']] },
    ...(d >= 2 ? [{ args: [['1.0.0', '1.0.0-rc', '1.0.0-alpha', '1.0.1-beta']] }] : []),
    ...(d >= 3 ? [{ args: [['1.0.0-alpha.beta', '1.0.0-alpha.1', '1.0.0-alpha', '1.0.0-beta.11', '1.0.0-beta.2', '1.0.0-1']] }, { args: [['1.0.0-alpha.10', '1.0.0-alpha.9']] }] : []),
    ...(d >= 4 ? [{ args: [['1.0.0+b2', '1.0.0+b1', '1.0.0']] }, { args: [['1.0.0+z', '1.0.0+a']] }] : []),
    ...(d >= 5 ? [{ args: [['v1.2.3', '1.2.2', 'v1.10.0']] }, { args: [['1.2']] }, { args: [['x.y.z']] }, { args: [['1.0.0', '']] }, { args: [['1.0.0-', '1.0.0']] }] : []),
    ...Array.from({ length: 8 }, () => ({ args: [list(r.int(0, 12))] })),
  ];
  const rules = [
    'Versions are `MAJOR.MINOR.PATCH`; compare each part as an integer.',
    'A version with a pre-release (`1.0.0-rc`) sorts **before** the same version without one.',
    'Pre-release identifiers are dot-separated. Numeric identifiers compare as integers and sort before alphanumeric ones; alphanumeric compare in ASCII order; a shorter identifier list sorts first if all earlier ones are equal.',
    'Build metadata (`+build.7`) is ignored for ordering. Versions that tie keep their input order.',
    'A leading `v` is accepted. Any string that is not a valid version makes the function raise `ValueError`.',
  ].slice(0, d).map((s, i) => `${i + 1}. ${s}`);
  return {
    title: 'Sort semantic versions', tags: ['parsing', 'spec-following', 'sorting'],
    instruction: `Implement \`sort_versions(versions)\` in \`versions.py\`. It returns a new list of the same strings sorted in ascending precedence.\n\n${rules.join('\n')}\n\n{{EXAMPLES}}`,
    stub: { 'versions.py': 'def sort_versions(versions):\n    raise NotImplementedError\n' },
    oracle: { 'versions.py': ora('semver.py', d) }, main: 'versions.py',
    mutants: [
      M('lexicographic', 'return sorted(versions, key=_key)', 'return sorted(versions)'),
      ...(d >= 2 ? [M('prerelease-after-release', '0 if pre else 1', '1 if pre else 0')] : []),
      ...(d >= 3 ? [M('numeric-ident-as-string', "(0, int(i), '') if i.isdigit() else (1, 0, i)", '(1, 0, i)')] : []),
      ...(d >= 4 ? [M('build-metadata-compared', '0 if pre else 1, ids)', "0 if pre else 1, ids, m.group(5) or '')")] : []),
      ...(d >= 5 ? [M('accepts-invalid', '    if not m:\n        raise ValueError(v)\n', '    if not m:\n        return (0, 0, 0, 1, ())\n'), M('no-v-prefix', "'^v?(", "'^(")] : []),
    ],
    checks: [pyChk('sort_versions', 'versions.py', 'sort_versions', split(cases, 3, 8))],
    fuzz: (n) => Array.from({ length: n }, () => ({ args: [list(r.int(0, 8))] })),
  };
}

// ---------------------------------------------------------------- duration
function duration(r, d) {
  const units = d >= 5 ? ['s', 'm', 'h', 'd', 'w'] : ['s', 'm', 'h', 'd'];
  const tok = () => {
    let n = d >= 4 && r.chance(0.35) ? (r.int(1, 40) / 4).toString() : String(r.int(0, 90));
    let u = r.pick(units);
    if (d >= 3 && r.chance(0.4)) u = u.toUpperCase();
    return n + (d >= 3 && r.chance(0.3) ? ' ' : '') + u;
  };
  const one = () => (d >= 2 ? Array.from({ length: r.int(1, 3) }, tok).join(d >= 3 && r.chance(0.5) ? ' ' : '') : tok());
  const cases = [
    { args: ['90s'] }, { args: ['5m'] }, { args: ['2h'] }, { args: ['1d'] }, { args: ['0s'] },
    ...Array.from({ length: 4 }, () => ({ args: [one()] })),
    ...(d >= 2 ? [{ args: ['1h30m'] }, { args: ['2d4h10m5s'] }] : []),
    ...(d >= 3 ? [{ args: ['  1H 30M '] }, { args: ['10 s'] }, { args: ['1D2h'] }] : []),
    ...(d >= 4 ? [{ args: ['1.5h'] }, { args: ['0.5s'] }, { args: ['2.25m'] }, { args: ['0.4s'] }, { args: ['1.5s'] }, { args: ['0.0166667h'] }] : []),
    ...(d >= 5 ? [{ args: ['1w'] }, { args: [''] }, { args: ['   '] }, { args: ['5'] }, { args: ['5x'] }, { args: ['m5'] }, { args: ['-5m'] }, { args: ['1h bogus'] }, { args: ['1h-30m'] }] : []),
    ...Array.from({ length: 8 }, () => ({ args: [one()] })),
  ];
  const rules = [
    `A single number plus a unit: ${d >= 5 ? '`s m h d w`' : '`s m h d`'} (seconds, minutes, hours, days${d >= 5 ? ', weeks' : ''}). Returns an integer number of seconds.`,
    'Several tokens add up: `1h30m` is 5400.',
    'Units are case-insensitive and whitespace is allowed around and between tokens.',
    'Numbers may be decimals (`1.5h`). The total is rounded to the nearest second, halves round **up**.',
    'Anything else (empty, a bare number, an unknown unit, a negative sign, stray text) raises `ValueError`.',
  ].slice(0, d).map((s, i) => `${i + 1}. ${s}`);
  return {
    title: 'Parse human durations', tags: ['parsing', 'edge-cases', 'numeric'],
    instruction: `Implement \`parse_duration(text)\` in \`durations.py\`, returning whole seconds as an \`int\`.\n\n${rules.join('\n')}\n\n{{EXAMPLES}}`,
    stub: { 'durations.py': 'def parse_duration(text):\n    raise NotImplementedError\n' },
    oracle: { 'durations.py': ora('duration.py', d) }, main: 'durations.py',
    mutants: [
      M('wrong-hour-factor', "'h': 3600", "'h': 360"),
      ...(d >= 2 ? [M('first-token-only', '        pos = m.end()', '        pos = len(s)')] : []),
      ...(d >= 3 ? [M('case-sensitive', 's = text.strip().lower()', 's = text.strip()'), M('no-inner-whitespace', "r'\\s*(\\d+(?:\\.\\d+)?)\\s*([a-z]+)\\s*'", "r'(\\d+(?:\\.\\d+)?)([a-z]+)'")] : []),
      ...(d >= 4 ? [M('truncates', 'return int((total * 2 + 1) // 2)', 'return int(total)'), M('bankers-rounding', 'return int((total * 2 + 1) // 2)', 'return int(round(float(total)))')] : []),
      ...(d >= 5 ? [M('empty-is-zero', "raise ValueError('empty')", 'return 0'), M('unknown-unit-ignored', "        if not m or m.group(2) not in _UNITS:\n            raise ValueError('bad token')\n", "        if not m:\n            raise ValueError('bad token')\n        if m.group(2) not in _UNITS:\n            pos = m.end()\n            continue\n")] : []),
    ],
    checks: [pyChk('parse_duration', 'durations.py', 'parse_duration', split(cases, 5, 11))],
    fuzz: (n) => Array.from({ length: n }, () => ({ args: [one()] })),
  };
}

// ---------------------------------------------------------------- wrap
function wrapping(r, d) {
  const words = ['alpha', 'be', 'cat', 'delta', 'epsilon', 'a', 'forge', 'xi', 'gamma', 'to', 'sandbox', 'run'];
  const long = ['internationalization', 'antidisestablishment', 'supercalifragilistic'];
  const para = (n) => Array.from({ length: n }, () => (d >= 2 && r.chance(0.12) ? r.pick(long) : r.pick(words))).join(d >= 4 && r.chance(0.5) ? '  ' : ' ');
  const text = (n) => (d >= 3 && r.chance(0.5) ? [para(n), para(r.int(1, n))].join(r.pick(['\n\n', '\n\n\n\n'])) : para(n));
  const cases = [
    { args: ['the quick brown fox jumps', 10] }, { args: ['aa bb cc', 5] }, { args: ['', 5] },
    ...Array.from({ length: 4 }, () => ({ args: [text(r.int(3, 12)), r.int(6, 20)] })),
    { args: ['abc def', 7] }, { args: ['abc def', 6] }, { args: ['word', 4] },
    ...(d >= 2 ? [{ args: ['internationalization is long', 8] }, { args: ['abcdefghij', 3] }, { args: ['ab abcdefg', 4] }] : []),
    ...(d >= 3 ? [{ args: ['one two\n\nthree four five', 9] }, { args: ['\n\nlead\n\n\n\nend\n\n', 5] }, { args: ['a\nb\nc', 10] }] : []),
    ...(d >= 4 ? [{ args: ['  lots   of    space\there  ', 8] }, { args: ['a  b', 3] }, { args: ['x\t\ty', 3] }] : []),
    ...(d >= 5 ? [{ args: ['abc', 0] }, { args: ['abc', -2] }, { args: ['', 0] }, { args: [' \n\n ', 3] }] : []),
    ...Array.from({ length: 8 }, () => ({ args: [text(r.int(0, 14)), r.int(1, 14)] })),
  ];
  const rules = [
    'Greedy word wrap: pack as many words per line as fit within `width` characters, joined by single spaces.',
    'A word longer than `width` is split into `width`-sized chunks (the last chunk may be shorter) on its own lines.',
    'A blank line (`\\n\\n`) separates paragraphs; paragraphs are wrapped independently and separated by one empty string in the result. Empty paragraphs are dropped. A single `\\n` is just whitespace.',
    'Runs of any whitespace (spaces, tabs) collapse to one space; leading and trailing whitespace is dropped.',
    '`width < 1` raises `ValueError`.',
  ].slice(0, d).map((s, i) => `${i + 1}. ${s}`);
  return {
    title: 'Word wrap', tags: ['strings', 'edge-cases', 'spec-following'],
    instruction: `Implement \`wrap(text, width)\` in \`wrapping.py\`, returning a list of lines (strings without newlines).\n\n${rules.join('\n')}\n\n{{EXAMPLES}}`,
    stub: { 'wrapping.py': 'def wrap(text, width):\n    raise NotImplementedError\n' },
    oracle: { 'wrapping.py': ora('wrapping.py', d) }, main: 'wrapping.py',
    mutants: [
      M('off-by-one-width', 'elif len(cur) + 1 + len(w) <= width:', 'elif len(cur) + 1 + len(w) < width:'),
      ...(d >= 2 ? [M('no-hard-break', '            while len(w) > width:', '            while False:')] : []),
      ...(d >= 3 ? [M('drops-paragraph-gap', '        if i:\n            out.append(\'\')\n', '        pass\n')] : []),
      ...(d >= 4 ? [M('keeps-double-spaces', 'paras = [p.split() for p in text.split(\'\\n\\n\')]', "paras = [p.replace('\\n', ' ').split(' ') for p in text.split('\\n\\n')]")] : []),
      ...(d >= 5 ? [M('clamps-width', "    if width < 1:\n        raise ValueError('width')\n", '    width = max(width, 1)\n')] : []),
    ],
    checks: [pyChk('wrap', 'wrapping.py', 'wrap', split(cases, 4, 10))],
    fuzz: (n) => Array.from({ length: n }, () => ({ args: [text(r.int(0, 10)), r.int(1, 12)] })),
  };
}

// ---------------------------------------------------------------- config parser
function config(r, d) {
  const keys = ['host', 'port', 'debug', 'name', 'ratio', 'path', 'retries', 'url'];
  const vals = () => r.pick(['localhost', '8080', 'true', 'False', '-3', '0.75', '/var/log', 'hello world', '42', 'x1', '3.0']);
  const line = () => `${r.pick(keys)}${r.int(0, 99)} = ${d >= 3 ? vals() : r.pick(['localhost', 'hello world', 'x1', '/var/log'])}`;
  const doc = (n) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      if (d >= 2 && r.chance(0.2)) out.push(`[sec${r.int(1, 3)}]`);
      else if (r.chance(0.15)) out.push('# a comment');
      else out.push(line());
    }
    return Array.from(new Set(out.filter((l) => !l.includes('=')).concat(out.filter((l) => l.includes('=')).filter((l, i, a) => a.findIndex((x) => x.split('=')[0] + (a.slice(0, a.indexOf(x)).filter((q) => q.startsWith('[')).pop() || '') === l.split('=')[0] + (a.slice(0, i).filter((q) => q.startsWith('[')).pop() || '')) === i)))).join('\n');
  };
  const simple = (n) => Array.from({ length: n }, (_, i) => (r.chance(0.15) ? '# note' : `k${i} = ${d >= 3 ? vals() : r.pick(['abc', 'two words', '/p/q'])}`)).join('\n');
  const mk = (t, env) => ({ args: env ? [t, env] : [t] });
  const cases = [
    mk('name = nexus\nmode = fast'), mk('# only a comment\n\nkey = value  # trailing comment'), mk(''),
    ...Array.from({ length: 4 }, () => mk(simple(r.int(2, 6)))),
    mk('  spaced  =   out  '), mk('a=1\nb = 2'.replace(/\d/g, 'z')),
    ...(d >= 2 ? [mk('top = 1\n[db]\nhost = h\n[cache]\nttl = x'), mk('[a]\nk = v\n[b]\nk = w\n[a]\nj = u'), mk('[ db ]\nx = y')] : []),
    ...(d >= 3 ? [mk('a = 12\nb = -7\nc = 3.14\nd = -0.5\ne = true\nf = False\ng = 1e3\nh = 007\ni = 1.\nj = yes'), mk('[s]\nn = 0')] : []),
    ...(d >= 4 ? [mk('home = ${HOME}/bin\nport = ${PORT:-8080}', { HOME: '/root' }), mk('a = ${A}${B:-}x', { A: '1', B: '2' }), mk('x = ${MISSING}', {}), mk('y = ${M:-}', {}), mk('z = ${N:-a-b}-${N:-c}', {}), mk('p = ${PORT:-80}', { PORT: '9000' })] : []),
    ...(d >= 5 ? [mk('a = "x # not comment"\nb = \'1\'\nc = "true"'), mk('k = 1\nk = 2'), mk('[open\nk = v'), mk('novalue'), mk('= 5'), mk('[a]\nk = 1\n[a]\nk = 2'), mk('x = 1\n[x]\ny = 2'), mk('q = "${V:-d}"', {}), mk('e = ""')] : []),
    ...Array.from({ length: 6 }, () => mk(d >= 2 ? doc(r.int(3, 9)) : simple(r.int(1, 6)))),
  ];
  const rules = [
    'Lines are `key = value`. Whitespace around keys and values is trimmed. Blank lines and `#` comments (full-line or trailing) are ignored. All values are strings. Returns a dict.',
    '`[section]` starts a nested dict; later keys go into it. Reopening a section continues it. Keys before any section are top-level.',
    'Unquoted values are typed: integers (`-7`), floats (`3.14`) and `true`/`false` (any case) become `int`, `float`, `bool`. Everything else stays a string.',
    '`${NAME}` is replaced from the `env` dict (second argument, default empty); `${NAME:-fallback}` uses the fallback if `NAME` is not in `env`. An undefined name without a fallback raises `ValueError`. Interpolation happens before typing.',
    'Quoted values (`"..."` or `\'...\'`) are always strings, are never typed, and a `#` inside quotes is not a comment (interpolation still applies). Duplicate keys in the same section, an unterminated `[section`, a line with no `=`, an empty key, or a section that clashes with an existing scalar key raise `ValueError`.',
  ].slice(0, d).map((s, i) => `${i + 1}. ${s}`);
  const sig = d >= 4 ? 'parse(text, env=None)' : 'parse(text)';
  return {
    title: 'INI-style config parser', tags: ['parsing', 'spec-following', 'edge-cases'],
    instruction: `Implement \`${sig}\` in \`cfgparse.py\`.\n\n${rules.join('\n')}\n\n{{EXAMPLES}}`,
    stub: { 'cfgparse.py': `def parse(text, env=None):\n    raise NotImplementedError\n` },
    oracle: { 'cfgparse.py': ora('cfgparse.py', d) }, main: 'cfgparse.py',
    mutants: [
      ...(d >= 2 ? [M('flat-sections', 'cur = root.setdefault(name, {})', 'cur = root')] : []),
      ...(d >= 3 ? [M('negative-ints-stay-strings', "re.fullmatch(r'-?\\d+', v)", "re.fullmatch(r'\\d+', v)"), M('bool-case-sensitive', "if v.lower() in ('true', 'false'):\n        return v.lower() == 'true'", "if v in ('true', 'false'):\n        return v == 'true'"), M('no-floats', "    if re.fullmatch(r'-?\\d+\\.\\d+', v):\n        return float(v)\n", '')] : []),
      ...(d >= 4 ? [M('fallback-ignored', '        if default is not None:\n            return default\n', ''), M('env-overridden-by-fallback', '        if name in env:\n            return env[name]\n        if default is not None:\n            return default\n', '        if default is not None:\n            return default\n        if name in env:\n            return env[name]\n')] : []),
      ...(d >= 5 ? [M('comment-inside-quotes', "        elif ch in '\"\\'':\n            q = ch\n", ''), M('duplicates-allowed', "        if key in seen:\n            raise ValueError('dup')\n", ''), M('quoted-values-typed', '        if not quoted:\n            v = _coerce(v)', '        v = _coerce(v)')] : []),
      M('keeps-trailing-comment', "        elif ch == '#':\n            break\n", ''),
    ],
    checks: [pyChk('parse', 'cfgparse.py', 'parse', split(cases, 4, 10))],
    fuzz: (n) => Array.from({ length: n }, () => mk(d >= 2 ? doc(r.int(1, 8)) : simple(r.int(1, 6)))),
  };
}

// ---------------------------------------------------------------- logstats (script task)
function logstats(r, d) {
  const svcs = ['api', 'db', 'auth', 'cache'], lv = ['DEBUG', 'INFO', 'WARN', 'ERROR'];
  const msgs = ['request ok', 'timeout talking upstream', 'cache miss', 'user login', 'disk almost full', 'retrying'];
  const logline = (i, { bad = false } = {}) => {
    if (bad) return r.pick(['garbage line here', '2024-05-01T10:00:00Z TRACE api odd level', 'ERROR api no timestamp first', '2024-05-01T10:00:00Z', 'x']);
    const lat = d >= 3 && r.chance(0.7) ? ` latency_ms=${r.int(5, 900)}` : '';
    const lvl = r.pick(lv);
    const m = lvl === 'ERROR' && d >= 5 ? r.pick(msgs.slice(1, 5)) : r.pick(msgs);
    return `2024-05-01T10:${String(i % 60).padStart(2, '0')}:00Z ${lvl} ${r.pick(svcs)} ${m}${lat}`;
  };
  const file = (n) => Array.from({ length: n }, (_, i) => logline(i, { bad: d >= 4 && r.chance(0.15) })).join('\n') + '\n';
  const gz = (s) => 'b64:' + gzipSync(Buffer.from(s)).toString('base64');
  const mkcase = (name, files) => ({ name, files, outputs: ['stats.json'] });
  const cases = [
    mkcase('one-file', { 'a.log': file(6) }),
    mkcase('two-files', { 'a.log': file(12), 'b.log': file(10) }),
    mkcase('ignores-other-files', { 'a.log': file(5), 'notes.txt': 'ERROR api not a log\n' }),
    mkcase('bigger', { 'a.log': file(25), 'b.log': file(25), 'c.log': file(20) }),
    mkcase('empty-dir', {}),
    mkcase('single-line', { 'a.log': logline(0) + '\n' }),
    mkcase('blank-lines-and-no-trailing-newline', { 'a.log': '\n' + logline(1) + '\n\n' + logline(2) }),
    ...(d >= 3 ? [mkcase('p95-n20', { 'a.log': Array.from({ length: 20 }, (_, i) => `2024-05-01T10:00:00Z INFO api m latency_ms=${(i + 1) * 10}`).join('\n') + '\n' }), mkcase('p95-n1', { 'a.log': '2024-05-01T10:00:00Z INFO api m latency_ms=7\n' }), mkcase('p95-n21', { 'a.log': Array.from({ length: 21 }, (_, i) => `2024-05-01T10:00:00Z WARN db slow latency_ms=${100 - i * 3}`).join('\n') + '\n' }), mkcase('latency-word-boundary', { 'a.log': '2024-05-01T10:00:00Z INFO api x_latency_ms=5 latency_ms=10 latency_ms=zz\n' })] : []),
    ...(d >= 4 ? [mkcase('all-malformed', { 'a.log': 'oops\nnope\n' }), mkcase('level-case-matters', { 'a.log': '2024-05-01T10:00:00Z info api lower\n2024-05-01T10:00:00Z INFO api upper\n' }), mkcase('service-only', { 'a.log': '2024-05-01T10:00:00Z ERROR api\n' })] : []),
    ...(d >= 5 ? [mkcase('gz', { 'a.log': file(8), 'old.log.gz': gz(file(9)) }), mkcase('top-errors-ties', { 'a.log': ['b boom', 'a boom', 'c boom', 'b boom', 'a boom', 'd boom', 'e boom'].map((m) => `2024-05-01T10:00:00Z ERROR api ${m}`).join('\n') + '\n' }), mkcase('top-errors-latency-stripped', { 'a.log': ['x  y latency_ms=5', 'x y', 'x   y latency_ms=9'].map((m) => `2024-05-01T10:00:00Z ERROR db ${m}`).join('\n') + '\n' })] : []),
    ...Array.from({ length: 4 }, (_, i) => mkcase('rand-' + i, { 'a.log': file(r.int(1, 30)), ...(r.chance(0.5) ? { 'b.log': file(r.int(1, 15)) } : {}) })),
  ];
  const rules = [
    'Read every `*.log` file directly inside `IN_DIR` (not subdirectories, other extensions are ignored). Each line is `<timestamp> <LEVEL> <service> <message...>` with LEVEL one of `DEBUG INFO WARN ERROR`. Blank lines are ignored. Write `OUT_DIR/stats.json` containing `{"levels": {LEVEL: count}}` (only levels that occur).',
    'Add `"services": {service: {LEVEL: count}}` (only combinations that occur).',
    'Add `"latency": {"avg": ..., "p95": ...}` over every `latency_ms=<digits>` token (a whole word, first one per line) found in the message. `avg` is rounded to 2 decimals. `p95` is the nearest-rank percentile: sorted values, index `ceil(0.95*n)-1`. With no samples both are `null`.',
    'Lines that do not match the format (wrong level, missing fields) are skipped and counted in `"malformed"`.',
    'Also read `*.log.gz`. Add `"top_errors"`: up to 3 `[message, count]` pairs for ERROR lines, where the message has its `latency_ms=` token removed and whitespace collapsed; order by count descending, then message ascending.',
  ].slice(0, d).map((s, i) => `${i + 1}. ${s}`);
  return {
    title: 'Log statistics CLI', tags: ['shell', 'file-io', 'spec-following', 'statistics'],
    instruction: `Create \`run.sh\` in the working directory. It is invoked as \`bash run.sh IN_DIR OUT_DIR\`. \`python3\` is available (standard library only).\n\n${rules.join('\n')}\n\nCreate \`OUT_DIR\` if it does not exist. Exit code is ignored; the file is what counts.\n\n{{EXAMPLES}}`,
    stub: { 'run.sh': '#!/usr/bin/env bash\necho "not implemented" >&2\nexit 1\n' },
    oracle: { 'run.sh': ora('logstats.sh', d) }, main: 'run.sh',
    mutants: [
      M('counts-blank-lines-as-levels', "            if not line.strip():\n                continue\n", ''),
      ...(d >= 2 ? [M('service-counts-flat', 'services[svc][lvl] = services[svc].get(lvl, 0) + 1', "services[svc][lvl] = levels[lvl]")] : []),
      ...(d >= 3 ? [M('p95-off-by-one', 'lats[math.ceil(0.95 * len(lats)) - 1]', 'lats[int(0.95 * len(lats))] if int(0.95 * len(lats)) < len(lats) else lats[-1]'), M('avg-truncated', "round(sum(lats) / len(lats), 2)", 'sum(lats) // len(lats)'), M('latency-substring', "LAT = re.compile(r'\\blatency_ms=(\\d+)\\b')", "LAT = re.compile(r'latency_ms=(\\d+)')")] : []),
      ...(d >= 4 ? [M('malformed-not-counted', 'bad += 1', 'bad += 0'), M('case-insensitive-levels', "(DEBUG|INFO|WARN|ERROR)", "(?i:DEBUG|INFO|WARN|ERROR)")] : []),
      ...(d >= 5 ? [M('ignores-gz', " + glob.glob(os.path.join(ind, '*.log.gz'))", ''), M('ties-unordered', 'key=lambda kv: (-kv[1], kv[0])', 'key=lambda kv: -kv[1]'), M('keeps-latency-in-message', "text = ' '.join(LAT.sub('', msg).split())", "text = ' '.join(msg.split())")] : []),
    ],
    checks: [{ type: 'script_cases', name: 'logstats', script: 'run.sh', cases: split(cases, 3, 7), timeout: 20 }],
    fuzz: (n) => Array.from({ length: n }, (_, i) => mkcase('fz-' + i, { 'a.log': file(r.int(1, 24)), ...(r.chance(0.5) ? { 'b.log': file(r.int(1, 12)) } : {}) })),
  };
}

// ---------------------------------------------------------------- sql repair (stateful task)
function sqlfix(r, d) {
  const N = r.int(9, 14), base = ['ann@x.io', 'bob@y.org', 'cy@z.net', 'dee@x.io', 'eve@q.com', 'fay@y.org', 'gus@z.net'];
  const cust = [];
  for (let i = 1; i <= N; i++) {
    let e = r.pick(base);
    if (d >= 2 && r.chance(0.5)) e = r.pick([e.toUpperCase(), ' ' + e, e + ' ', e[0].toUpperCase() + e.slice(1)]);
    cust.push([i, e, 'name' + i]);
  }
  let seed = `CREATE TABLE customers(id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT);\n`;
  seed += cust.map((c) => `INSERT INTO customers VALUES(${c[0]},'${c[1]}','${c[2]}');`).join('\n') + '\n';
  if (d >= 2) {
    seed += `CREATE TABLE orders(id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, total REAL NOT NULL DEFAULT 0);\nCREATE TABLE order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, qty INTEGER NOT NULL, unit_price REAL NOT NULL);\n`;
    let oid = 1, iid = 1;
    for (const c of cust) for (let k = r.int(0, 3); k > 0; k--) {
      seed += `INSERT INTO orders VALUES(${oid},${c[0]},${d >= 4 ? r.int(0, 50) : 0});\n`;
      for (let j = r.int(1, 3); j > 0; j--) seed += `INSERT INTO order_items VALUES(${iid++},${oid},${r.int(1, 5)},${(r.int(100, 5000) / 100).toFixed(2)});\n`;
      oid++;
    }
    if (d >= 4) seed += `INSERT INTO orders VALUES(${oid++},${cust[0][0]},99);\n`;
    if (d >= 5) for (let k = 0; k < 3; k++) { seed += `INSERT INTO orders VALUES(${oid},${9000 + k},5);\nINSERT INTO order_items VALUES(${iid++},${oid},2,3.50);\n`; oid++; }
  }
  const norm = d >= 2 ? 'lower(trim(email))' : 'email';
  const sql = [
    '-- 1. keep the lowest id per customer',
    `CREATE TEMP TABLE keep AS SELECT ${norm} AS e, MIN(id) AS kid FROM customers GROUP BY ${norm};`,
    ...(d >= 2 ? ['-- 2. repoint orders of duplicates to the keeper', `UPDATE orders SET customer_id = (SELECT k.kid FROM keep k JOIN customers c ON k.e = ${norm.replaceAll('email', 'c.email')} WHERE c.id = orders.customer_id) WHERE customer_id IN (SELECT id FROM customers);`] : []),
    'DELETE FROM customers WHERE id NOT IN (SELECT kid FROM keep);',
    ...(d >= 3 ? ['UPDATE customers SET email = lower(trim(email));', 'CREATE UNIQUE INDEX ux_customers_email ON customers(email);'] : []),
    ...(d >= 4 ? ['UPDATE orders SET total = COALESCE((SELECT SUM(qty * unit_price) FROM order_items WHERE order_id = orders.id), 0);'] : []),
    ...(d >= 5 ? ['CREATE TABLE orders_archive AS SELECT * FROM orders WHERE customer_id NOT IN (SELECT id FROM customers);', 'DELETE FROM orders WHERE customer_id NOT IN (SELECT id FROM customers);'] : []),
  ].join('\n') + '\n';
  const inv = [
    { name: 'customer-count', sql: 'SELECT count(*) FROM customers', lvl: 0 },
    { name: 'customer-ids', sql: "SELECT group_concat(id, ',') FROM (SELECT id FROM customers ORDER BY id)", lvl: 1 },
    ...(d >= 2 ? [{ name: 'orders-per-customer', sql: 'SELECT customer_id, count(*) FROM orders GROUP BY customer_id ORDER BY 1', lvl: 2 }, { name: 'no-dangling-orders', sql: 'SELECT count(*) FROM orders WHERE customer_id NOT IN (SELECT id FROM customers)', lvl: 2 }, { name: 'items-untouched', sql: 'SELECT count(*), sum(qty) FROM order_items', lvl: 2 }] : []),
    ...(d >= 3 ? [{ name: 'emails-normalised', sql: 'SELECT count(*) FROM customers WHERE email != lower(trim(email))', lvl: 1 }, { name: 'unique-index', sql: "SELECT count(*) FROM sqlite_master WHERE type='index' AND tbl_name='customers' AND sql LIKE 'CREATE UNIQUE INDEX%'", lvl: 2 }] : []),
    ...(d >= 4 ? [{ name: 'totals', sql: 'SELECT id, round(total, 2) FROM orders ORDER BY id', lvl: 2 }] : []),
    ...(d >= 5 ? [{ name: 'archive', sql: 'SELECT id, customer_id FROM orders_archive ORDER BY id', lvl: 2 }, { name: 'archive-keeps-items', sql: 'SELECT count(*) FROM order_items WHERE order_id IN (SELECT id FROM orders_archive)', lvl: 2 }] : []),
  ];
  const rules = [
    'Two customer rows with the same `email` are duplicates. Keep the **lowest id**, delete the others.',
    'Emails match case-insensitively after trimming whitespace. There is now an `orders` table: orders of deleted duplicates must be **re-pointed** to the kept customer, none may be lost.',
    'Store every remaining email as `lower(trim(email))` and enforce it with a **unique index** on `customers(email)`.',
    '`orders.total` is stale. Recompute it as the sum of `qty * unit_price` over the order\'s items (0 if it has none).',
    'Some orders reference customers that never existed. Move those rows into a new table `orders_archive` (same columns, via `CREATE TABLE ... AS SELECT`) and remove them from `orders`. Their items stay.',
  ].slice(0, d).map((s, i) => `${i + 1}. ${s}`);
  const cmt = (s) => M('x', s, '-- ' + s);
  return {
    title: 'Repair a database with SQL', tags: ['sql', 'stateful', 'data-integrity'],
    instruction: `\`seed.sql\` builds a SQLite database (\`shop.db\` is already built from it in your working directory). Write \`fix.sql\`, a script that repairs the data. It will be applied with \`executescript\` to a **fresh database built from the original seed**, then checked with queries.\n\n${rules.join('\n')}\n\nDo not edit \`seed.sql\`.`,
    stub: { 'seed.sql': seed, 'fix.sql': '-- write your repair here\n' },
    setup: ['python3 -c "import sqlite3; c=sqlite3.connect(\'shop.db\'); c.executescript(open(\'seed.sql\').read()); c.commit()"'],
    oracle: { 'fix.sql': sql }, main: 'fix.sql',
    mutants: [
      M('keeps-highest-id', 'MIN(id)', 'MAX(id)'),
      ...(d >= 2 ? [M('no-trim', 'lower(trim(email))', 'lower(email)', { all: true }), { ...cmt('UPDATE orders SET customer_id'), name: 'orders-not-repointed' }] : []),
      ...(d >= 3 ? [{ ...cmt('CREATE UNIQUE INDEX'), name: 'no-unique-index' }, { ...cmt('UPDATE customers SET email'), name: 'emails-not-normalised' }] : []),
      ...(d >= 4 ? [M('ignores-qty', 'SUM(qty * unit_price)', 'SUM(unit_price)'), M('empty-orders-null', 'COALESCE((SELECT SUM(qty * unit_price) FROM order_items WHERE order_id = orders.id), 0)', '(SELECT SUM(qty * unit_price) FROM order_items WHERE order_id = orders.id)')] : []),
      ...(d >= 5 ? [{ ...cmt('CREATE TABLE orders_archive'), name: 'orphans-deleted-not-archived' }, { ...cmt('DELETE FROM orders WHERE'), name: 'orphans-left-in-orders' }] : []),
    ],
    checks: [{ type: 'sql_invariants', name: 'repair', script: 'fix.sql', seed_sql: seed, invariants: inv }, { type: 'files_unchanged', lvl: 1, files: { 'seed.sql': '__HASH_seed.sql__' } }],
    fuzz: null,
  };
}

export const FAMILIES = {
  intervals: { build: intervals, kind: 'py', blurb: 'merge intervals' },
  semver: { build: semver, kind: 'py', blurb: 'sort semantic versions' },
  duration: { build: duration, kind: 'py', blurb: 'parse durations' },
  wrapping: { build: wrapping, kind: 'py', blurb: 'word wrap' },
  config: { build: config, kind: 'py', blurb: 'config parser' },
  logstats: { build: logstats, kind: 'script', blurb: 'log statistics CLI' },
  sqlfix: { build: sqlfix, kind: 'sql', blurb: 'SQL data repair' },
};
export const FAMILY_IDS = Object.keys(FAMILIES);
