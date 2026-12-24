// Exact win-probability and next-over models, computed by dynamic programming
// over the same outcome distribution the simulator uses. No LLM involved.
import { outcomeProbs, P_WIDE, P_NOBALL } from './sim/engine.ts';
import { BUCKETS, type Bucket } from '../shared/cricket.ts';

const MAXR = 320;
const RUNS = [0, 1, 2, 3, 4, 6];
const EXTRA = P_WIDE + P_NOBALL; // one run, ball not used

// Average batter against average bowler, per phase.
const PROBS = Array.from({ length: 121 }, (_, left) => outcomeProbs(0.55, 0.65, Math.max(0, 120 - left)));

// chase[balls left][wickets left][runs needed] = P(win), ties count half.
const chase: Float64Array[][] = [];
for (let b = 0; b <= 120; b++) {
  chase[b] = [];
  for (let w = 0; w <= 10; w++) {
    const row = new Float64Array(MAXR);
    row[0] = 1;
    for (let r = 1; r < MAXR; r++) {
      if (b === 0 || w === 0) { row[r] = r === 1 ? 0.5 : 0; continue; }
      const p = PROBS[b];
      let v = p[6] * chase[b - 1][w - 1][r];
      for (let i = 0; i < RUNS.length; i++) v += p[i] * chase[b - 1][w][Math.max(0, r - RUNS[i])];
      row[r] = (1 - EXTRA) * v + EXTRA * row[r - 1];
    }
    chase[b][w] = row;
  }
}

// add[balls left][wickets left] = distribution of further runs in a first innings.
const add: Float64Array[][] = [];
for (let b = 0; b <= 120; b++) {
  add[b] = [];
  for (let w = 0; w <= 10; w++) {
    const d = new Float64Array(MAXR);
    if (b === 0 || w === 0) d[0] = 1;
    else {
      const p = PROBS[b];
      for (let x = 0; x < MAXR; x++) {
        let v = p[6] * add[b - 1][w - 1][x];
        for (let i = 0; i < RUNS.length; i++) if (x >= RUNS[i]) v += p[i] * add[b - 1][w][x - RUNS[i]];
        d[x] = (1 - EXTRA) * v + (x > 0 ? EXTRA * d[x - 1] : 0);
      }
    }
    add[b][w] = d;
  }
}

/** Probability that the batting side wins. */
export function winProbability(total: { runs: number; wickets: number; legalBalls: number }, target: number | null): number {
  const left = Math.max(0, 120 - total.legalBalls);
  const wk = Math.max(0, 10 - total.wickets);
  if (target !== null) return chase[left][wk][Math.min(MAXR - 1, Math.max(0, target - total.runs))];
  const d = add[left][wk];
  let p = 0;
  for (let x = 0; x < MAXR; x++) {
    if (d[x] < 1e-9) continue;
    const theirTarget = Math.min(MAXR - 1, total.runs + x + 1);
    p += d[x] * (1 - chase[120][10][theirTarget]);
  }
  return Math.min(1, Math.max(0, p));
}

export function projectedScore(runs: number, wickets: number, legalBalls: number): number {
  const d = add[Math.max(0, 120 - legalBalls)][Math.max(0, 10 - wickets)];
  let e = 0;
  for (let x = 0; x < MAXR; x++) e += x * d[x];
  return Math.round(runs + e);
}

/** Bucket probabilities for one over, given who is batting and bowling. */
export function forecastOver(batSkill: number, bowlSkill: number, over: number): Record<Bucket, number> {
  const start = (over - 1) * 6;
  // dist[r] = probability of r runs (capped at 11, which means "11+")
  let dist = new Array(12).fill(0);
  dist[0] = 1;
  for (let i = 0; i < 6; i++) {
    const p = outcomeProbs(batSkill, bowlSkill, start + i);
    const next = new Array(12).fill(0);
    // any number of wides/no-balls before the legal delivery
    let pre = dist.slice(), weight = 1 - EXTRA;
    for (let k = 0; k < 4; k++) {
      for (let r = 0; r < 12; r++) {
        if (!pre[r]) continue;
        next[r] += pre[r] * weight * p[6];
        for (let j = 0; j < RUNS.length; j++) next[Math.min(11, r + RUNS[j])] += pre[r] * weight * p[j];
      }
      const shifted = new Array(12).fill(0);
      for (let r = 0; r < 12; r++) shifted[Math.min(11, r + 1)] += pre[r];
      pre = shifted;
      weight *= EXTRA;
    }
    const s = next.reduce((a, b) => a + b, 0);
    dist = next.map(x => x / s);
  }
  const sum = (a: number, b: number) => dist.slice(a, b).reduce((x, y) => x + y, 0);
  return { '0-5': sum(0, 6), '6-10': sum(6, 11), '11+': sum(11, 12) };
}

export const bestBucket = (f: Record<Bucket, number>): Bucket => BUCKETS.reduce((a, b) => (f[b] > f[a] ? b : a));
