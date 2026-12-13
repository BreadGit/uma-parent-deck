import { phi } from '../src/model/stats.ts';

function expectedAbsolute(delta: number, sd: number): number {
  if (sd === 0) return Math.abs(delta);
  const z = delta / sd;
  return delta * (2 * phi(z) - 1) + sd * Math.sqrt(2 / Math.PI) * Math.exp(-0.5 * z * z);
}

/** CRPS = E|X - observed| - E|X - X'| / 2 for two independent draws from the forecast. */
export function ratingCrps(scores: readonly number[], shift: number, sd: number, observed: number, weights?: readonly number[]): number {
  const n = scores.length;
  if (!n || !scores.every(Number.isFinite) || ![shift, sd, observed].every(Number.isFinite) || sd < 0) {
    throw new Error('Expected finite scores and a nonnegative spread');
  }
  const mass = weights?.reduce((a, b) => a + b, 0) ?? n;
  if (weights && (weights.length !== n || !weights.every((w) => w >= 0) || !Number.isFinite(mass) || mass <= 0)) {
    throw new Error('Expected nonnegative weights with positive total mass');
  }
  const range = Math.max(...scores) - Math.min(...scores);
  const pairSd = Math.SQRT2 * sd;
  const differences = range <= 100000 && scores.every(Number.isSafeInteger)
    ? Float64Array.from({ length: range + 1 }, (_, i) => expectedAbsolute(i, pairSd)) : null;
  let error = 0, pairs = 0;
  for (const [i, x] of scores.entries()) {
    const w = weights?.[i] ?? 1;
    error += w * expectedAbsolute(x + shift - observed, sd);
    pairs += w * w * expectedAbsolute(0, pairSd) / 2;
    for (let j = 0; j < i; j++) {
      const delta = Math.abs(x - scores[j]!);
      pairs += w * (weights?.[j] ?? 1) * (differences ? differences[delta]! : expectedAbsolute(delta, pairSd));
    }
  }
  return error / mass - pairs / (mass * mass);
}

export interface RatingResult {
  setup: string;
  focus: string;
  error: number;
  crps: number;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function ratingMetrics(rows: RatingResult[]) {
  if (!rows.length) throw new Error('No rating results');
  const groups = new Map<string, RatingResult[]>();
  for (const row of rows) {
    const key = `${row.setup}/${row.focus}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const plans = [...groups].map(([key, group]) => ({
    key, setup: group[0]!.setup, crps: mean(group.map((r) => r.crps)), bias: mean(group.map((r) => r.error)),
  }));
  return {
    plans,
    crps: mean(plans.map((p) => p.crps)),
    bias: mean(plans.map((p) => p.bias)),
    meanError: mean(plans.map((p) => Math.abs(p.bias))),
    rmse: Math.sqrt(mean(rows.map((r) => r.error ** 2))),
  };
}

export function compareRatings(plans: ReturnType<typeof ratingMetrics>['plans'], baseline: Record<string, number>) {
  const keys = Object.keys(baseline);
  if (keys.length !== plans.length || plans.some(({ key }) => !(key in baseline))) throw new Error('Rating benchmark covers different plans');
  const reference = mean(Object.values(baseline));
  const gains = plans.map(({ key, setup, crps }) => ({ setup, gain: baseline[key]! - crps }));
  const setups = new Set(gains.map((p) => p.setup));
  if (setups.size < 2 || !(reference > 0)) throw new Error('Need two setups and a positive benchmark');
  const omissions = [...setups].map((setup) => ({
    setup, remainingGain: mean(gains.filter((p) => p.setup !== setup).map((p) => p.gain)),
  }));
  const worst = omissions.reduce((a, b) => a.remainingGain <= b.remainingGain ? a : b);
  return {
    reference,
    skill: mean(gains.map((p) => p.gain)) / reference,
    omitted: worst.setup,
    remainingGain: worst.remainingGain,
  };
}
