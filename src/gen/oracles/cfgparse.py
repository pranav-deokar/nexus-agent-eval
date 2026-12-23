import re


def _coerce(v):
    if re.fullmatch(r'-?\d+', v):
        return int(v)
    if re.fullmatch(r'-?\d+\.\d+', v):
        return float(v)
    if v.lower() in ('true', 'false'):
        return v.lower() == 'true'
    return v


def _interp(v, env):
    def sub(m):
        name, default = m.group(1), m.group(2)
        if name in env:
            return env[name]
        if default is not None:
            return default
        raise ValueError('undefined ' + name)
    return re.sub(r'\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}', sub, v)


def _strip_comment(line):
    out, q = [], None
    for ch in line:
        if q:
            if ch == q:
                q = None
        elif ch in '"\'':
            q = ch
        elif ch == '#':
            break
        out.append(ch)
    return ''.join(out).strip()


def parse(text, env=None):
    env = env or {}
    root = {}
    cur = root
    seen = set()
    for raw in text.splitlines():
        line = _strip_comment(raw)
        if not line:
            continue
        if line.startswith('['):
            if not line.endswith(']'):
                raise ValueError('section')
            name = line[1:-1].strip()
            if not isinstance(root.get(name, {}), dict):
                raise ValueError('section clash')
            cur = root.setdefault(name, {})
            continue
        if '=' not in line:
            raise ValueError('no =')
        k, v = line.split('=', 1)
        k, v = k.strip(), v.strip()
        if not k:
            raise ValueError('key')
        quoted = len(v) >= 2 and v[0] == v[-1] and v[0] in '"\''
        if quoted:
            v = v[1:-1]
        v = _interp(v, env)
        if not quoted:
            v = _coerce(v)
        key = (id(cur), k)
        if key in seen:
            raise ValueError('dup')
        seen.add(key)
        cur[k] = v
    return root
