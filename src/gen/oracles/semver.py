import re

_RE = re.compile(r'^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$')


def _ident(i):
    return (0, int(i), '') if i.isdigit() else (1, 0, i)


def _key(v):
    m = _RE.match(v)
    if not m:
        raise ValueError(v)
    pre = m.group(4)
    ids = tuple(_ident(i) for i in pre.split('.')) if pre else ()
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)), 0 if pre else 1, ids)


def sort_versions(versions):
    return sorted(versions, key=_key)
