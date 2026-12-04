import type { Settings } from '../settings.ts';
import { isPlainObject, perStat, STATS, type Stat, type StatIndex, type StatValues } from '../types.ts';
import { BLUE_SPARK_INSPIRATION_PROC_BY_STARS, BLUE_SPARK_INSPIRATION_RANGE_BY_STARS, BLUE_SPARK_ROLL_LEVELS, BLUE_SPARK_START_GAIN_BY_STARS, BLUE_SPARK_START_UNCAP_BY_STARS, INSPIRATION_EVENTS, isSparkStars, MAX_BLUE_STARS, STARS_PER_SPARK_MAX, UMAS_PER_PARENT_SIDE } from './rules.ts';

/** Stars packed into 3-star sparks with one remainder spark (how the old slider state was read). */
export function sparksFromStars(stars: number): number[] {
  const out: number[] = [];
  let n = Math.max(0, Math.min(MAX_BLUE_STARS, Math.round(stars)));
  while (n >= STARS_PER_SPARK_MAX) { out.push(STARS_PER_SPARK_MAX); n -= STARS_PER_SPARK_MAX; }
  if (n > 0) out.push(n);
  return out;
}

/**
 * Every start gain one parent side can show for a stat on the legacy screen, with the sparks behind it: the parent
 * and her two grandparents each carry one blue spark of 0 (another stat) to 3 stars. The 20 sums never collide,
 * so the "+XX" the game shows pins down the star combination, and with it the inspiration-event odds.
 */
export const START_GAINS: { gain: number; stars: number[] }[] = (() => {
  const out = new Map<number, number[]>();
  const walk = (stars: number[], from: number) => {
    if (stars.length === UMAS_PER_PARENT_SIDE) {
      const kept = stars.filter((k) => k > 0);
      const gain = kept.reduce((a, k) => a + BLUE_SPARK_START_GAIN_BY_STARS[k]!, 0);
      if (!out.has(gain)) out.set(gain, kept);
      return;
    }
    for (let k = from; k <= STARS_PER_SPARK_MAX; k++) walk([...stars, k], k);
  };
  walk([], 0);
  return [...out].sort((a, b) => a[0] - b[0]).map(([gain, stars]) => ({ gain, stars }));
})();
export const MAX_START_GAIN = START_GAINS[START_GAINS.length - 1]!.gain;
/** The sparks behind a start gain, or none for a value the screen cannot show. */
export const sparksFromGain = (gain: number): number[] => START_GAINS.find((g) => g.gain === gain)?.stars ?? [];
export const gainOfSparks = (sparks: number[]) => sparks.reduce((a, k) => a + (BLUE_SPARK_START_GAIN_BY_STARS[k] ?? 0), 0);

export interface BlueSpark { stat: Stat; stars: number }
/**
 * One parent side's umas, the parent and her two grandparents, each with her blue spark. Every trained uma carries
 * one, so a null slot only means "not entered": the start gain dropdown set that stat to +0.
 */
export type ParentSparks = (BlueSpark | null)[];
export const UMA_LABELS = ['Parent', 'Grandparent', 'Grandparent'];
export const defaultParentSparks = (): ParentSparks => Array(UMAS_PER_PARENT_SIDE).fill(null);
export const isValidSpark = (v: unknown): v is BlueSpark => isPlainObject(v) && STATS.includes(v.stat as Stat) && isSparkStars(v.stars);
export function sanitizeParentSparks(raw: unknown): ParentSparks {
  if (!Array.isArray(raw) || raw.length !== UMAS_PER_PARENT_SIDE || !raw.every((v) => v === null || isValidSpark(v))) return defaultParentSparks();
  return raw.map((v: BlueSpark | null) => (v ? { stat: v.stat, stars: v.stars } : null));
}
/** The "+XX" one side shows above each stat on the legacy screen. */
export const gainsOfParentSparks = (sparks: ParentSparks): StatValues => perStat((st) => gainOfSparks(sparks.filter((s) => s?.stat === st).map((s) => s!.stars)));
/** Sparks from the legacy screen's five gains, in stat order, strongest first; null when they need more than three umas. */
export function parentSparksFromGains(gains: StatValues): ParentSparks | null {
  if (gains.some((g) => !START_GAINS.some((v) => v.gain === g))) return null;
  const out: ParentSparks = perStat((stat, i) => [...sparksFromGain(gains[i])].sort((a, b) => b - a).map((stars) => ({ stat, stars }))).flat();
  if (out.length > UMAS_PER_PARENT_SIDE) return null;
  while (out.length < UMAS_PER_PARENT_SIDE) out.push(null);
  return out;
}
/**
 * Set one stat's start gain. Keep matching sparks on their umas, then replace the stat's remaining sparks in place.
 * Extra sparks use empty slots before taking other stats' umas, fewest stars first and grandparents before the parent.
 * Remaining stars are assigned strongest first. An unsupported gain or stat index leaves the side unchanged.
 */
export function withParentGain(sparks: ParentSparks, statIndex: number, gain: number): ParentSparks {
  const stat = STATS[statIndex];
  const decoded = START_GAINS.find((g) => g.gain === gain);
  if (!Number.isInteger(statIndex) || !stat || !decoded) return sparks;
  const wanted = [...decoded.stars].sort((a, b) => b - a);
  const replace: number[] = [];
  const out = sparks.map((s, i) => {
    if (s?.stat !== stat) return s;
    const match = wanted.indexOf(s.stars);
    if (match >= 0) { wanted.splice(match, 1); return s; }
    replace.push(i);
    return null;
  });
  const slots = [...replace, ...sparks.flatMap((s, i) => s === null ? [i] : [])];
  const evict = out.map((s, i) => ({ s, i })).filter((x) => x.s && x.s.stat !== stat).sort((a, b) => a.s!.stars - b.s!.stars || b.i - a.i);
  for (const x of evict) {
    if (slots.length >= wanted.length) break;
    out[x.i] = null;
    slots.push(x.i);
  }
  wanted.forEach((stars, i) => { out[slots[i]!] = { stat, stars }; });
  return out;
}

/**
 * Proc multiplier of a spark at an inspiration event: (1 + individual affinity/100) of the uma carrying it. The tool
 * assumes one score for every uma in the lineage (settings.affinity); the game shows only the sum as ◎/○/△.
 */
export const affinityMultiplier = (settings: Pick<Settings, 'affinity'>) => 1 + Math.max(0, settings.affinity) / 100;

/**
 * Expected cap increase of one inspiration proc of a blue spark whose rolls average `meanRoll`. Levels that share a cap
 * increase are assumed to be rolled evenly, so the estimate runs linearly between those groups' average rolls.
 */
export function inspirationUncapPerProc(stars: number, meanRoll: number): number {
  const [, high] = BLUE_SPARK_INSPIRATION_RANGE_BY_STARS[stars] ?? [0, 0];
  const levels = BLUE_SPARK_ROLL_LEVELS.filter((level) => level.stat <= high);
  const groups = [...new Set(levels.map((level) => level.uncap))].map((uncap) => {
    const rolls = levels.filter((level) => level.uncap === uncap).map((level) => level.stat);
    return { roll: rolls.reduce((a, b) => a + b, 0) / rolls.length, uncap };
  });
  const first = groups[0], last = groups[groups.length - 1];
  if (!first || !last) return 0;
  if (meanRoll <= first.roll) return first.uncap;
  if (meanRoll >= last.roll) return last.uncap;
  const upper = groups.findIndex((group) => group.roll >= meanRoll);
  const lo = groups[upper - 1]!, hi = groups[upper]!;
  return lo.uncap + (hi.uncap - lo.uncap) * (meanRoll - lo.roll) / (hi.roll - lo.roll);
}

export interface Inheritance {
  start: number;         // fixed gain at career start
  inspiration: number;   // expected gain over the two inspiration events (proc odds times the assumed mean roll)
  inspirationMax: number; // the most the two events could give if every spark procs at the top of its range
  total: number;
  variance: number;      // independent inspiration procs and bounded gain rolls
  startUncap: number;    // stat cap raised at career start by these sparks
  inspirationUncap: number; // expected stat cap raised by their procs at the two inspiration events
  uncap: number;
}

/**
 * Stat and stat cap gained from a set of blue sparks in one stat: fixed at career start, and a random roll each time
 * one procs at an inspiration event.
 */
export function inheritedFromSparks(sparks: number[], settings: Settings): Inheritance {
  const mult = affinityMultiplier(settings);
  let start = 0, insp = 0, max = 0, startUncap = 0, inspirationUncap = 0, variance = 0;
  for (const s of sparks) {
    start += BLUE_SPARK_START_GAIN_BY_STARS[s] ?? 0;
    startUncap += BLUE_SPARK_START_UNCAP_BY_STARS[s] ?? 0;
    const pProc = Math.min(1, (BLUE_SPARK_INSPIRATION_PROC_BY_STARS[s] ?? 0) * mult);
    const mean = settings.blueInspirationGainMean[s - 1] ?? 0;
    insp += INSPIRATION_EVENTS * pProc * mean;
    inspirationUncap += INSPIRATION_EVENTS * pProc * inspirationUncapPerProc(s, mean);
    const [low, high] = BLUE_SPARK_INSPIRATION_RANGE_BY_STARS[s] ?? [0, 0];
    // A uniform integer roll is an estimate. Scale its variance down near a user-set endpoint.
    const rollVariance = high > low ? ((high - low + 1) ** 2 - 1) / 12
      * Math.max(0, 4 * (mean - low) * (high - mean) / (high - low) ** 2) : 0;
    variance += INSPIRATION_EVENTS * (pProc * rollVariance + pProc * (1 - pProc) * mean ** 2);
    max += INSPIRATION_EVENTS * high;
  }
  return { start, inspiration: insp, inspirationMax: max, total: start + insp, variance, startUncap, inspirationUncap, uncap: startUncap + inspirationUncap };
}
export const inheritedFromGain = (gain: number, settings: Settings) => inheritedFromSparks(sparksFromGain(gain), settings);

export function inheritedFromParents(parentGains: readonly StatValues[], statIndex: StatIndex, settings: Settings): Inheritance {
  const parts = parentGains.map((p) => inheritedFromGain(p[statIndex], settings));
  const sum = (k: keyof Inheritance) => parts.reduce((a, x) => a + x[k], 0);
  return { start: sum('start'), inspiration: sum('inspiration'), inspirationMax: sum('inspirationMax'), total: sum('total'), variance: sum('variance'),
    startUncap: sum('startUncap'), inspirationUncap: sum('inspirationUncap'), uncap: sum('uncap') };
}
