D = __D__


def merge(intervals, gap=0):
    items = []
    for a, b in intervals:
        if a > b:
            a, b = b, a
        items.append((a, b))
    items.sort()
    lim = gap if D >= 5 else (0 if D >= 2 else -1)
    out = []
    for a, b in items:
        if out and a - out[-1][1] <= lim:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out
