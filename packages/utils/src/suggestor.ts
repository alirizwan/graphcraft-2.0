export const PRIMITIVES = [
  'string',
  'text',
  'tinyint',
  'smallint',
  'int',
  'bigint',
  'float',
  'double',
  'decimal',
  'boolean',
  'date',
  'time',
  'datetime',
  'uuid',
  'json',
  'bytes',
  'native',
] as const;

export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[a.length][b.length];
}

export function didYouMean(word: string, options: readonly string[]): string | undefined {
  let best: { word: string; d: number } | undefined;
  for (const opt of options) {
    const d = levenshtein(word.toLowerCase(), opt.toLowerCase());
    if (!best || d < best.d) best = { word: opt, d };
  }
  return best && best.d <= 2 ? best.word : undefined; // only if very close
}

export function isPrimitiveName(n: string): n is (typeof PRIMITIVES)[number] {
  return (PRIMITIVES as readonly string[]).includes(n);
}
