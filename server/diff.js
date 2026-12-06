function createUnifiedDiff(beforeText, afterText, options = {}) {
  const before = String(beforeText ?? '').split('\n');
  const after = String(afterText ?? '').split('\n');
  const maxCells = Math.max(10_000, Number(options.maxCells) || 250_000);
  if (before.length * after.length > maxCells) {
    return ['--- original', '+++ candidate', '@@ full-file replacement (diff size limit) @@', ...before.map((line) => `-${line}`),  ...after.map((line) => `+${line}`)].join('\n');
  }
  const rows = before.length + 1;
  const cols = after.length + 1;
  const dp = Array.from({ length: rows }, () => new Uint32Array(cols));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      dp[i][j] = before[i] === after[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const operations = [];
  let i = 0; let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) { operations.push([' ', before[i]]); i += 1; j += 1; }
    else if (j < after.length && (i >= before.length || dp[i][j + 1] >= dp[i + 1][j])) { operations.push(['+', after[j]]); j += 1; }
    else { operations.push(['-', before[i]]); i += 1; }
  }
  const changed = operations.some(([kind]) => kind !== ' ');
  if (!changed) return 'No textual differences.';
  const context = Math.max(0, Math.min(8, Number(options.context) || 3));
  const relevant = new Set();
  operations.forEach(([kind], index) => { if (kind !== ' ') for (let k = Math.max(0, index - context); k <= Math.min(operations.length - 1,  index + context); k += 1) relevant.add(k); });
  const lines = ['--- original', '+++ candidate', '@@ changes @@'];
  let previous = -2;
  for (const index of [...relevant].sort((a, b) => a - b)) {
    if (index > previous + 1) lines.push('...');
    lines.push(`${operations[index][0]}${operations[index][1]}`);
    previous = index;
  }
  return lines.join('\n');
}
module.exports = { createUnifiedDiff };
