import re
from fractions import Fraction

_UNITS = {'s': 1, 'm': 60, 'h': 3600, 'd': 86400, 'w': 604800}
_TOKEN = re.compile(r'\s*(\d+(?:\.\d+)?)\s*([a-z]+)\s*')


def parse_duration(text):
    s = text.strip().lower()
    if not s:
        raise ValueError('empty')
    pos, total = 0, Fraction(0)
    while pos < len(s):
        m = _TOKEN.match(s, pos)
        if not m or m.group(2) not in _UNITS:
            raise ValueError('bad token')
        total += Fraction(m.group(1)) * _UNITS[m.group(2)]
        pos = m.end()
    return int((total * 2 + 1) // 2)
