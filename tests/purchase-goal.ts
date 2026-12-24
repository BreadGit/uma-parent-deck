import { STATS, STAT_INDEXES } from '../src/types.ts';
import { whiteGenerationBands, type Settings } from '../src/settings.ts';
import { BLUE_GENERATION_BANDS } from '../src/model/rules.ts';
import { atLeastStarsChance, goalRankBands, rankSamples, ratingSamples, type GoalStats, type PinkEstimate } from '../src/model/goal.ts';
import type { ResolvedGoal } from '../src/model/goal-input.ts';
import { scoreIntersections } from '../src/model/goal-objective.ts';
import type { Aptitudes } from '../src/model/races.ts';
import { hasWhiteSpark, sparkChance, type SkillSource, type Target } from '../src/model/sparks.ts';
import { phi } from '../src/model/stats.ts';
import { offerDistribution } from './purchase-offers.ts';
import { purchasePolicy } from './purchase-policy.ts';

export interface PurchaseGoal {
  targets: Target[];
  coverage: Map<number, SkillSource[]>;
  apt: Aptitudes | null;
  goal: ResolvedGoal;
  copies: number[];
  pink: PinkEstimate;
  settings: Settings;
  stats: GoalStats;
  budget: number;
  available: number;
  approximateAvailability?: boolean;
  ssMin: number;
}

function pairedRanks({ stats, goal, settings }: PurchaseGoal, count: number) {
  const { scores, masses, statRatings, count: n } = rankSamples(stats, count);
  const bands = whiteGenerationBands(settings);
  const blues = STAT_INDEXES.flatMap((i) => goal.blueStats.includes(STATS[i]) ? BLUE_GENERATION_BANDS.flatMap((band, b) => {
    const { mass, ratings } = ratingSamples(masses[i], i, n, b);
    const weight = mass * atLeastStarsChance(band.rates, goal.blueStars) / STATS.length;
    return weight ? [{ i, weight, ratings }] : [];
  }) : []);
  const add = (rank: number[], score: number, weight: number) => {
    let previous = 1;
    for (let j = 0; j < bands.length; j++) {
      const next = bands[j + 1]?.min;
      const above = next === undefined ? 0 : stats.skillSd > 0 ? phi((score - next) / stats.skillSd) : Number(score >= next);
      rank[j]! += weight * (previous - above);
      previous = above;
    }
  };
  return (trial: number, rating: number, weight: number, rank: number[], blueRank: number[]) => {
    const index = trial % scores.length, score = scores[index]! + rating;
    add(rank, score, weight);
    for (const b of blues) add(blueRank, score - statRatings[b.i][index]! + b.ratings[index]!, weight * b.weight);
  };
}

interface State { eligible: boolean; generation: number[]; rank: number[]; blueRank: number[] }

export function purchaseGoal(input: PurchaseGoal, draws: number) {
  const { targets, goal, coverage, settings, stats, copies, pink, available, budget } = input;
  const family = new Map(targets.map((t) => [t.id, t]));
  const needed = [...goal.required, ...goal.preferred].map(({ id }) => family.get(id)!);
  const required = goal.required.map((r) => r.id);
  const buy = purchasePolicy(targets, goal, input.apt);
  const distribution = offerDistribution(coverage, required);
  const bands = whiteGenerationBands(settings);
  const paired = distribution.exact ? null : pairedRanks(input, draws);
  const states = new Map<string, State>();
  let offered = 0, purchased = 0, unknown = false, eligibleTrials = 0;
  distribution.each(draws, (hints, weight, trial) => {
    const result = buy(hints, budget);
    if (result.unknown.size) unknown = true;
    const eligible = required.every((id) => result.available.has(id));
    if (eligible) { offered += weight; eligibleTrials++; }
    if (required.every((id) => result.bought.has(id))) purchased += weight;
    const forms = needed.map((t) => {
      const skill = result.bought.get(t.id)?.skill;
      return !skill || !hasWhiteSpark(t) ? 0 : skill.id === t.gold?.id ? 3 : skill.id === t.circle?.id ? 2 : 1;
    });
    const key = Number(eligible) + forms.join('');
    let state = states.get(key);
    if (!state) {
      const generation = forms.map((form, i) => sparkChance({ pGold: Number(form === 3), pCircle: Number(form === 2), pWhite: Number(form === 1) }, settings, copies[i]));
      state = { eligible, generation, rank: bands.map(() => 0), blueRank: bands.map(() => 0) };
      states.set(key, state);
    }
    if (paired) paired(trial, result.rating, weight, state.rank, state.blueRank);
    else {
      const basis = goalRankBands({ ...stats, skillPoints: stats.skillPoints + result.rating }, goal, input.ssMin, settings, draws);
      for (let i = 0; i < bands.length; i++) {
        state.rank[i]! += weight * basis.rank[i]!;
        state.blueRank[i]! += weight * basis.blueRank[i]!;
      }
    }
  });
  const unresolved = unknown || input.approximateAvailability || (!distribution.exact && available > 0 && (!purchased || eligibleTrials < 2));
  if (unresolved) return { available, affordable: null, lowerProbability: null, probability: null, upperProbability: null, score: null };
  const scale = (eligible: boolean) => eligible ? (offered > 0 ? available / offered : 0)
    : (offered < 1 ? (1 - available) / (1 - offered) : 0);
  const values = [...states.values()];
  const quality = goal.required.map((r) => bands.map((b) => atLeastStarsChance(b.rates, r.stars)));
  const joint = (indices: number[], blue: boolean, preferred?: number) => {
    const rates = bands.map((_, j) => indices.reduce((p, i) => p * quality[i]![j]!, 1));
    let total = 0;
    for (const s of values) {
      let generated = indices.reduce((p, i) => p * s.generation[i]!, 1);
      if (preferred !== undefined) generated *= s.generation[required.length + preferred]!;
      if (generated) total += scale(s.eligible) * generated * (blue ? s.blueRank : s.rank).reduce((p, w, i) => p + w * rates[i]!, 0);
    }
    return total;
  };
  const score = scoreIntersections(goal, pink, !distribution.exact, joint([], true) > 0, joint);
  const complete = joint(required.map((_, i) => i), true);
  return { available, affordable: Math.min(available, purchased * scale(true)), lowerProbability: complete * pink.lowerProbability, probability: complete * pink.probability,
    upperProbability: complete * pink.upperProbability, score };
}
