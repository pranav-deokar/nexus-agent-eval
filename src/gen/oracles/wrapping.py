def wrap(text, width):
    if width < 1:
        raise ValueError('width')
    paras = [p.split() for p in text.split('\n\n')]
    paras = [p for p in paras if p]
    out = []
    for i, words in enumerate(paras):
        if i:
            out.append('')
        cur = ''
        for w in words:
            while len(w) > width:
                if cur:
                    out.append(cur)
                    cur = ''
                out.append(w[:width])
                w = w[width:]
            if not cur:
                cur = w
            elif len(cur) + 1 + len(w) <= width:
                cur += ' ' + w
            else:
                out.append(cur)
                cur = w
        if cur:
            out.append(cur)
    return out
