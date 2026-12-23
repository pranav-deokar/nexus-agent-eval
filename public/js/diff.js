// Line diff (LCS) for the UI and for trajectory records. Small inputs only.
export function lineDiff(a = '', b = '') {
  const A = a.split('\n'), B = b.split('\n');
  if (A.length * B.length > 4_000_000) return [{ t: '-', s: `[file too large to diff: ${A.length} → ${B.length} lines]` }];
  const n = A.length, m = B.length, dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push({ t: ' ', s: A[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ t: '-', s: A[i++] });
    else out.push({ t: '+', s: B[j++] });
  }
  while (i < n) out.push({ t: '-', s: A[i++] });
  while (j < m) out.push({ t: '+', s: B[j++] });
  return out;
}

export function diffFiles(before = {}, after = {}) {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const out = [];
  for (const n of names) {
    if (before[n] === after[n]) continue;
    const d = lineDiff(before[n] ?? '', after[n] ?? '');
    out.push({ path: n, status: before[n] === undefined ? 'added' : after[n] === undefined ? 'removed' : 'modified', added: d.filter((x) => x.t === '+').length, removed: d.filter((x) => x.t === '-').length, lines: d.length > 400 ? d.filter((x) => x.t !== ' ').slice(0, 400) : d });
  }
  return out;
}
