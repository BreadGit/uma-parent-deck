import { STATS, STAT_INDEXES, APTITUDE_KEYS, APT_GRADES, perStat, type AptKey, type Grade, type StatValues } from '../types.ts';
import type { Ctx, DeckResult } from './deck.ts';
import { DEFAULT_SETTINGS, whiteGenerationBands, type Settings } from '../settings.ts';
import { affinityMultiplier } from './inherit.ts';
import { APTITUDE_LABELS, type ParentGoal, type PinkGoal, type ResolvedGoal, type PinkSpark } from './goal-input.ts';
import { BLUE_GENERATION_BANDS, PINK_ACTIVATION_POINTS, PINK_GENERATION_RATES, PINK_SPARK_START_STARS, INSPIRATION_EVENTS, LINEAGE_SLOTS } from './rules.ts';
import type { Aptitudes } from './races.ts';
import { hasWhiteSpark, lineageCount, resolveTarget, type Target } from './sparks.ts';
import { jointSkillForms, projectForms, whiteGenerationMoments, type FormDistribution } from './goal-skills.ts';
import { phi } from './stats.ts';
import { statMasses, type StatMass } from './stat-outcomes.ts';
import { ssThreshold, statScore } from './rank.ts';

export const atLeastStarsChance = (rates: readonly number[], stars: number) => rates.slice(stars - 1).reduce((a, p) => a + p, 0);
export function attemptsFor(p: number, confidence: number): number {
  if (p <= 0) return Infinity;
  if (p >= 1) return 1;
  return Math.ceil(Math.log1p(-confidence) / Math.log1p(-p));
}

/** A chance with the range unpublished game odds leave it in. All three are equal when nothing is uncertain. */
export interface ChanceBounds { lowerProbability: number; probability: number; upperProbability: number }
export interface PinkEstimate extends ChanceBounds { warnings: string[]; eligibility: ({ aptitude: AptKey } & ChanceBounds)[]; alternatives?: (PinkGoal & ChanceBounds)[] }
export function pinkEstimate(apt: Aptitudes, target: PinkGoal['aptitude'], stars: number, lineage: (PinkSpark | null)[], affinity: number, rates = DEFAULT_SETTINGS.pinkInspirationRates): PinkEstimate {
  return pinkGoalsEstimate(apt, [{ aptitude: target, stars }], lineage, affinity, rates);
}

const certain = (p: number): ChanceBounds => ({ lowerProbability: p, probability: p, upperProbability: p });

/** Chance of `steps` or more grade increases over the inspiration events from sparks that each activate at one of `procs` per event and add one of `points`, equally likely. */
function gradeRiseChance(procs: number[], steps: number, points: readonly number[]): number {
  let totals = [1];
  for (const p of procs) {
    const next = Array<number>(totals.length + Math.max(...points)).fill(0);
    totals.forEach((mass, total) => {
      next[total]! += mass * (1 - p);
      for (const n of points) next[total + n]! += mass * p / points.length;
    });
    totals = next;
  }
  const rises = PINK_SPARK_START_STARS.map(() => 0);
  totals.forEach((mass, total) => { rises[PINK_SPARK_START_STARS.filter((minimum) => total >= minimum).length - 1]! += mass; });
  let reached = Array.from({ length: steps + 1 }, (_, left) => Number(left === 0));
  for (let event = 0; event < INSPIRATION_EVENTS; event++) {
    const before = reached;
    reached = before.map((_, left) => rises.reduce((sum, mass, rise) => sum + mass * before[Math.max(0, left - rise)]!, 0));
  }
  return reached[steps]!;
}

/** Chance that an aptitude finishes at A or S. Below B it depends on the unpublished points per activation: the bounds take every activation at the fewest and at the most points. */
function eligibilityChance(grade: Grade, sparks: PinkSpark[], affinity: number, rates: readonly number[]): ChanceBounds {
  const steps = APT_GRADES.indexOf('A') - APT_GRADES.indexOf(grade);
  if (steps <= 0) return certain(1);
  if (!sparks.length) return certain(0);
  const procs = sparks.map((spark) => Math.min(1, rates[spark.stars - 1]! * affinityMultiplier({ affinity })));
  const chance = (points: readonly number[]) => gradeRiseChance(procs, steps, points);
  if (steps === 1) return certain(chance(PINK_ACTIVATION_POINTS.slice(0, 1)));
  return { lowerProbability: chance(PINK_ACTIVATION_POINTS.slice(0, 1)), probability: chance(PINK_ACTIVATION_POINTS), upperProbability: chance(PINK_ACTIVATION_POINTS.slice(-1)) };
}

/** Each goal's chance of being the pink spark at its stars, given each aptitude's chance of being eligible. */
function pinkShares(goals: PinkGoal[], eligible: { aptitude: AptKey; chance: number }[]): number[] {
  const shares = goals.map(() => 0);
  const visit = (i: number, mass: number, selected: AptKey[]) => {
    if (mass === 0) return;
    const next = eligible[i];
    if (next) {
      visit(i + 1, mass * (1 - next.chance), selected);
      visit(i + 1, mass * next.chance, [...selected, next.aptitude]);
      return;
    }
    if (!selected.length) return;
    goals.forEach((g, j) => {
      const share = g.aptitude === 'any' ? 1 : Number(selected.includes(g.aptitude)) / selected.length;
      shares[j]! += mass * share * atLeastStarsChance(PINK_GENERATION_RATES, g.stars);
    });
  };
  visit(0, 1, []);
  return shares;
}

/** The estimate, and its range over every combination of low and high eligibility, shared by all goals: a rival aptitude's rise lowers a goal's chance. */
export function pinkGoalsEstimate(apt: Aptitudes, goals: PinkGoal[], lineage: (PinkSpark | null)[], affinity: number, rates = DEFAULT_SETTINGS.pinkInspirationRates): PinkEstimate {
  const eligibility = APTITUDE_KEYS.map((aptitude) => ({ aptitude, ...eligibilityChance(apt[aptitude], lineage.filter((p): p is PinkSpark => p?.aptitude === aptitude), affinity, rates) }));
  const uncertain = eligibility.filter((e) => e.lowerProbability !== e.upperProbability);
  const sum = (shares: number[]) => shares.reduce((total, p) => total + p, 0);
  const estimate = pinkShares(goals, eligibility.map((e) => ({ aptitude: e.aptitude, chance: e.probability })));
  const total = certain(sum(estimate)), alternatives = goals.map((g, i) => ({ ...g, ...certain(estimate[i]!) }));
  // Roundoff between scenarios is not a range.
  const widen = (c: ChanceBounds, p: number) => {
    if (Math.abs(p - c.probability) <= c.probability * 1e-12) return;
    c.lowerProbability = Math.min(c.lowerProbability, p); c.upperProbability = Math.max(c.upperProbability, p);
  };
  if (uncertain.length) for (let scenario = 0; scenario < 2 ** uncertain.length; scenario++) {
    const shares = pinkShares(goals, eligibility.map((e) => ({ aptitude: e.aptitude, chance: scenario & (1 << uncertain.indexOf(e)) ? e.upperProbability : e.lowerProbability })));
    widen(total, sum(shares));
    alternatives.forEach((g, i) => widen(g, shares[i]!));
  }
  const warnings = uncertain.map((e) => `${APTITUDE_LABELS[e.aptitude]} starts below B with matching pink sparks. How many grades a spark adds during the run is not published, so its chance of finishing at A/S is an estimate with a range.`);
  return { ...total, warnings: total.lowerProbability === total.upperProbability ? [] : warnings, eligibility, alternatives };
}

/** Rank samples for a full-fidelity goal estimate: the deck shown and the search's finalists. */
export const FINAL_GOAL_SAMPLES = 2048;

export interface GoalStats { rawMean: StatValues; sd: StatValues; caps?: StatValues; skillPoints: number; skillSd: number; rawUnits?: boolean }
export interface StatGoalMoments { blue: number; whiteStars: number[]; blueAllWhiteStars: number; pSS: number; approximateRank: number }
export interface GoalRankBands { blue: number; rank: number[]; blueRank: number[]; pSS: number; approximateRank: number }
function halton(index: number, base: number): number {
  let value = 0, fraction = 1 / base;
  while (index > 0) { value += fraction * (index % base); index = Math.floor(index / base); fraction /= base; }
  return value;
}
const haltonDraws = new Map<number, number[][]>();
function statSamples(count: number): number[][] {
  if (!haltonDraws.has(count)) haltonDraws.set(count, Array.from({ length: count }, (_, i) => [2, 3, 5, 7, 11].map((base) => halton(i + 1, base))));
  return haltonDraws.get(count)!;
}

/** Scratch space for one distribution's running totals, reused because deck search samples thousands of them. */
let cumulative = new Float64Array(0);
const sampledRatings = new WeakMap<readonly StatMass[], Map<string, { mass: number; ratings: number[] }>>();
/** Neighboring decks often share stat distributions. Reuse their deterministic draws across skill budgets. */
export function ratingSamples(outcomes: readonly StatMass[], dimension: number, count: number, band = -1) {
  let cached = sampledRatings.get(outcomes);
  if (!cached) { cached = new Map(); sampledRatings.set(outcomes, cached); }
  const key = `${dimension}:${count}:${band}`;
  const hit = cached.get(key);
  if (hit) return hit;
  // Outcomes ascend by value, so a blue band is one contiguous run of them.
  const min = band < 0 ? -Infinity : BLUE_GENERATION_BANDS[band]!.min, limit = band < 0 ? Infinity : BLUE_GENERATION_BANDS[band + 1]?.min ?? Infinity;
  if (cumulative.length < outcomes.length) cumulative = new Float64Array(outcomes.length);
  let start = 0, n = 0, mass = 0;
  while (start < outcomes.length && outcomes[start]!.value < min) start++;
  for (let i = start; i < outcomes.length && outcomes[i]!.value < limit; i++) cumulative[n++] = mass += outcomes[i]!.probability;
  const sample = (quantile: number) => {
    const q = quantile * mass;
    let low = 0, high = n - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (cumulative[mid]! < q) low = mid + 1; else high = mid;
    }
    return outcomes[start + low]!.value;
  };
  const draws = count === 0 ? [[.5, .5, .5, .5, .5]] : statSamples(count);
  const result = { mass, ratings: mass === 0 ? [] : draws.map((draw) => statScore(sample(draw[dimension]!))) };
  cached.set(key, result);
  return result;
}

/** Integrate blue bands analytically; sample rank conditional on each selected stat and blue band. */
export function statGoalMoments(input: GoalStats, goal: ResolvedGoal, ssThreshold: number, settings: Settings = DEFAULT_SETTINGS, basis = goalRankBands(input, goal, ssThreshold, settings)): StatGoalMoments {
  const bands = whiteGenerationBands(settings);
  const quality = (stars: number[]) => bands.map((band) => stars.reduce((p, n) => p * atLeastStarsChance(band.rates, n), 1));
  const mean = (weights: number[], rates: number[]) => weights.reduce((p, w, i) => p + w * rates[i]!, 0);
  return { blue: basis.blue, whiteStars: goal.required.map((r) => mean(basis.rank, quality([r.stars]))),
    blueAllWhiteStars: goal.required.every((r) => r.stars === 1) ? basis.blue : mean(basis.blueRank, quality(goal.required.map((r) => r.stars))),
    pSS: basis.pSS, approximateRank: basis.approximateRank };
}

/** The rank distribution is an equal mixture of these scores with the skill spread on each. */
export function rankSamples(input: GoalStats, sampleCount = FINAL_GOAL_SAMPLES) {
  const masses = perStat((_, i) => statMasses(input.rawMean[i], input.sd[i], input.caps?.[i], input.rawUnits));
  const count = input.sd.every((sd) => sd === 0) ? 0 : sampleCount;
  const draws = count === 0 ? 1 : count;
  const statRatings = perStat((stat, i) => {
    const { ratings } = ratingSamples(masses[i], i, count);
    if (ratings.length !== draws) throw new Error(`${stat} has no stat outcomes (mean ${input.rawMean[i]}, sd ${input.sd[i]})`);
    return ratings;
  });
  const scores = Array.from({ length: draws }, (_, n) => statRatings.reduce((sum, ratings) => sum + ratings[n]!, input.skillPoints));
  return { masses, count, statRatings, scores };
}

/** Shared rank weights let every required subset and preferred intersection reuse the same outcomes. */
export function goalRankBands(input: GoalStats, goal: ParentGoal, ssThreshold: number, settings: Settings = DEFAULT_SETTINGS, sampleCount = FINAL_GOAL_SAMPLES): GoalRankBands {
  const bands = whiteGenerationBands(settings);
  const result: GoalRankBands = { blue: 0, rank: bands.map(() => 0), blueRank: bands.map(() => 0), pSS: 0, approximateRank: 0 };
  const { masses, count, statRatings, scores } = rankSamples(input, sampleCount);
  const draws = scores.length;
  for (const score of scores) {
    const below = (limit: number) => input.skillSd > 0 ? phi((limit - score) / input.skillSd) : Number(score < limit);
    result.pSS += (1 - below(ssThreshold)) / draws;
    bands.forEach((band, i) => {
      const upper = bands[i + 1]?.min;
      const weight = ((upper === undefined ? 1 : below(upper)) - (i === 0 ? 0 : below(band.min))) / draws;
      result.rank[i]! += weight;
      if (band.approximate) result.approximateRank += weight;
    });
  }
  for (const i of STAT_INDEXES) {
    if (!goal.blueStats.includes(STATS[i])) continue;
    BLUE_GENERATION_BANDS.forEach((band, b) => {
      const chance = atLeastStarsChance(band.rates, goal.blueStars) / STATS.length;
      if (chance === 0) return;
      const samples = ratingSamples(masses[i], i, count, b);
      const blue = samples.mass * chance;
      result.blue += blue;
      if (blue === 0) return;
      for (let n = 0; n < draws; n++) {
        const score = scores[n]! - statRatings[i][n]! + samples.ratings[n]!;
        let abovePrevious = 1;
        for (let j = 0; j < bands.length; j++) {
          const next = bands[j + 1]?.min;
          const above = next === undefined ? 0 : input.skillSd > 0 ? phi((score - next) / input.skillSd) : Number(score >= next);
          result.blueRank[j]! += blue * (abovePrevious - above) / draws;
          abovePrevious = above;
        }
      }
    });
  }
  return result;
}

export interface GoalWhiteEstimate { target: Target; available: number; probability: number }
export interface GoalEstimate {
  /** The three chances are null while the goal inputs are incomplete. */
  lowerProbability: number | null;
  probability: number | null;
  upperProbability: number | null;
  issues: string[];
  notes: string[];
  blue: number;
  pink: PinkEstimate;
  required: GoalWhiteEstimate[];
  preferred: GoalWhiteEstimate[];
  allAvailable: number;
  pSS: number;
}
export function evaluateParentGoal(goal: ResolvedGoal, pinkLineage: (PinkSpark | null)[], apt: Aptitudes, deck: Pick<DeckResult, 'coverage' | 'conflicts'>, ctx: Ctx, stats: GoalStats, runIssues: string[], basis?: GoalRankBands, forms?: FormDistribution): GoalEstimate {
  const issues = [...runIssues];
  if (!ctx.trainee) issues.push('Choose the trainee to estimate the parent goal.');
  if (!goal.blueStats.length) issues.push('Choose at least one acceptable blue stat.');
  const required = goal.required.map((r) => resolveTarget(r.id, ctx.data)).filter((t): t is Target => !!t);
  if (required.length !== goal.required.length || new Set(required.map((t) => t.id)).size !== required.length) issues.push('Each required white spark must be a different valid skill family.');
  const preferred = goal.preferred.map(({ id }) => resolveTarget(id, ctx.data)).filter((t): t is Target => !!t && !required.some((r) => r.id === t.id));
  const coverage = deck.coverage;
  const joint = forms ? projectForms(forms, required.map((_, i) => i)) : jointSkillForms(required, coverage, ctx.data);
  const copies = (t: Target) => lineageCount(ctx.lineage.get(t.id) ?? []);
  const skills = whiteGenerationMoments(joint, required.map(copies), ctx.settings);
  const moments = statGoalMoments(stats, goal, ssThreshold(ctx.data.ranks), ctx.settings, basis);
  const pink = pinkGoalsEstimate(apt, goal.pink, pinkLineage, ctx.settings.affinity, ctx.settings.pinkInspirationRates);
  const notes = ['Known pink lineage determines starting aptitude grades. Grades outside the starting-inheritance range remain planning overrides. Inspiration estimates additional mid-run increases.', 'Goal spark chances assume every obtainable target form is bought. The full-price target and prioritized skill cost is checked against estimated SP separately. Rank estimates useful skill purchases and values remaining SP at a reference rate derived from released white skills, so the entire SP budget contributes. Skill ownership is approximated independently of stat and rank outcomes.'];
  for (const target of [...required, ...preferred]) if (!hasWhiteSpark(target)) notes.push(`${target.name} has no released white form and cannot generate a white spark. Its saved target and lineage are retained for review.`);
  if (pinkLineage.length < LINEAGE_SLOTS || pinkLineage.some((spark) => spark === null)) notes.push('Empty pink slots count as zero sparks for this estimate. Only entered or estimated sparks contribute additional aptitude increases.');
  if (goal.pink[0]?.aptitude === 'any') notes.push('Any pink aptitude counts toward the goal. With an A/S aptitude already eligible, only the minimum stars affect its chance.');
  if (pinkLineage.some((spark) => spark?.inferred)) notes.push('Some pink sparks are minimum-star estimates inferred from starting aptitude increases. Other lineages can produce the same grades. Refine them in Legacy > Pink sparks.');
  if (skills.approximate) notes.push('A large group of linked skill sources uses a fixed sample approximation. Very rare joint outcomes may be missed.');
  if (deck.conflicts.length) notes.push('Some goal skills compete for event choices. This estimate follows the current prioritized-skill order.');
  if (moments.approximateRank > 0.001) notes.push(`${(100 * moments.approximateRank).toFixed(1)}% of predicted ranks use Crazyfellow's additional below-B or UE star-rate estimates.`);
  const complete = (pinkChance: number) => issues.length ? null : skills.all * moments.blueAllWhiteStars * pinkChance;
  return {
    lowerProbability: complete(pink.lowerProbability), probability: complete(pink.probability), upperProbability: complete(pink.upperProbability),
    issues, notes, blue: moments.blue, pink, allAvailable: skills.allAvailable, pSS: moments.pSS,
    required: required.map((target, i) => ({ target, available: skills.available[i]!, probability: skills.each[i]! * moments.whiteStars[goal.required.findIndex((r) => r.id === target.id)]! })),
    preferred: preferred.map((target) => {
      const single = forms ? projectForms(forms, [required.length + goal.preferred.findIndex((p) => p.id === target.id)]) : jointSkillForms([target], coverage, ctx.data);
      const m = whiteGenerationMoments(single, [copies(target)], ctx.settings);
      return { target, available: m.available[0]!, probability: m.each[0]! };
    }),
  };
}
