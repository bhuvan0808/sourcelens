// Bounded-error substring search (Sellers' dynamic programme, Levenshtein distance). The decision
// record names `approx-string-match` for this (5.4), but it is not installed and this build adds no
// dependency, so the same search is written here: the best match of `pattern` anywhere in `text`
// with at most `maxErr` edits.

export interface ApproxMatch {
  start: number;
  end: number;
  errors: number;
}

/**
 * The match with the fewest errors (ties: the earliest end), or null when every alignment needs
 * more than `maxErr` edits. Offsets are into `text`. O(text \x pattern) time, O(pattern) memory.
 */
export function approxSearch(text: string, pattern: string, maxErr: number): ApproxMatch | null {
  const m = pattern.length;
  const n = text.length;
  if (m === 0 || n === 0) return null;
  // cost[j]: edits to align pattern[0, j) ending at the current text position; from[j]: where
  // that alignment starts in text.
  let cost = new Int32Array(m + 1);
  let from = new Int32Array(m + 1);
  let nextCost = new Int32Array(m + 1);
  let nextFrom = new Int32Array(m + 1);
  for (let j = 0; j <= m; j++) {
    cost[j] = j;
    from[j] = 0;
  }
  let best: ApproxMatch | null = null;
  for (let i = 1; i <= n; i++) {
    const t = text.charCodeAt(i - 1);
    nextCost[0] = 0;
    nextFrom[0] = i;
    for (let j = 1; j <= m; j++) {
      const diag = (cost[j - 1] as number) + (pattern.charCodeAt(j - 1) === t ? 0 : 1);
      const up = (nextCost[j - 1] as number) + 1; // pattern character skipped
      const left = (cost[j] as number) + 1; // text character skipped
      if (diag <= up && diag <= left) {
        nextCost[j] = diag;
        nextFrom[j] = from[j - 1] as number;
      } else if (up <= left) {
        nextCost[j] = up;
        nextFrom[j] = nextFrom[j - 1] as number;
      } else {
        nextCost[j] = left;
        nextFrom[j] = from[j] as number;
      }
    }
    const errors = nextCost[m] as number;
    if (errors <= maxErr && (best === null || errors < best.errors)) {
      best = { start: nextFrom[m] as number, end: i, errors };
    }
    [cost, nextCost] = [nextCost, cost];
    [from, nextFrom] = [nextFrom, from];
  }
  return best;
}
