import type { Card, Skill } from '../types.ts';
import { purchaseCoverage, type Ctx } from './deck.ts';
import { jointSkillForms, type FormDistribution } from './goal-skills.ts';
import { chainPaths, combineSources, isDebuff, isEventSource, isWhite, NO_HINT, purchasedOwnership, resolveEventSources, resolveTarget, sourceHintLevels, type EventRoll, type SkillSource, type Target } from './sparks.ts';
import { skillScore } from './rank.ts';
import type { Aptitudes } from './races.ts';
import { GRANDMASTERS, GRANDMASTERS_GODDESS_EVENT, GRANDMASTERS_REWARD_SKILLS, HINT_DISCOUNT_PERCENT, HINT_LEVEL_MAX, SCENARIO_COMPLETION_SKILLS } from './rules.ts';

export interface SkillRating {
  score: number;
  pointsPerSp: number;
  referenceRate: number;
  referenceSp: number;     // SP valued at the deck-independent reference rate
  fallback: boolean;       // no obtainable priced forms
  unverified: number[];    // forms using the rarity-based rating fallback
}

export interface SpCost { total: number; incomplete: boolean; items: { target: Target; skill: Skill | null; cost: number | null; purchases: Skill[] }[] }

export interface Purchases {
  targets: Target[];        // goal and listed families; unavailable goals retain zero forms for goal evaluation
  forms: FormDistribution;  // the forms the run ends up owning, from its sources. Rank spends SP separately (SkillRating).
  goalCost: SpCost;         // worst-case SP for the goal's targets the run can obtain: best form with prerequisites, at full price
  extrasCost: SpCost;       // the same for the listed extras the run can obtain
}

export const isPurchasable = (s: Skill | null | undefined): s is Skill => !!s && !s.unreleasedEn && !isDebuff(s);
/** A family's forms in purchase order; form n of a state string is the nth of these. */
const formsOf = (t: Target) => [t.white, t.circle, t.gold] as const;

/** A skill's price at a hint level, rounded down as the game does. */
export const hintPrice = (cost: number, level: number): number => Math.floor(cost * (100 - HINT_DISCOUNT_PERCENT[Math.min(HINT_LEVEL_MAX, level)]!) / 100);

export interface HintLevels { given: number[]; overall: number[] }
/** Sources that yield as one: an event option's, or a chain's; every other source alone. */
function sourceGroups(sources: SkillSource[]): SkillSource[][] {
  const groups = new Map<string, SkillSource[]>();
  sources.forEach((s, i) => {
    const key = isEventSource(s) ? (s.chain ? `chain:${s.chain.key}` : `${s.event.key}#${s.event.optionIndex}`) : `plain:${i}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  });
  return [...groups.values()];
}
const mixedLevels = (group: SkillSource[]): number[] => {
  const weight = group.reduce((a, s) => a + s.pObtain, 0);
  return weight > 0 ? NO_HINT.map((_, l) => group.reduce((a, s) => a + s.pObtain * sourceHintLevels(s)[l]!, 0) / weight) : [...NO_HINT];
};

/**
 * The hint level of sources that share one level: `given` assumes at least one yields the skill, `overall` puts the runs
 * where none does at level 0. Levels add up to the cap. An event's sources, or a chain's, are one source whose level
 * mixes its members'; separate sources are independent.
 */
export function hintLevelsOf(sources: SkillSource[]): HintLevels {
  if (!sources.length) return { given: [...NO_HINT], overall: [...NO_HINT] };
  const groups = sourceGroups(sources);
  let none = 1;
  let yielded = NO_HINT.map(() => 0);
  for (const group of groups) {
    const p = group.length === 1 ? group[0]!.pObtain : combineSources(group).pAny;
    if (p <= 0) continue;
    const levels = mixedLevels(group);
    const next = yielded.map((q) => q * (1 - p));
    levels.forEach((q, l) => {
      next[l]! += none * p * q;
      yielded.forEach((y, m) => { next[Math.min(HINT_LEVEL_MAX, m + l)]! += y * p * q; });
    });
    yielded = next;
    none *= 1 - p;
  }
  const pAny = 1 - none;
  return { given: pAny > 0 ? yielded.map((q) => q / pAny) : [...NO_HINT], overall: yielded.map((q, l) => q + (l === 0 ? none : 0)) };
}

/** Chances that one group of sources yields the gold form only, the white or ◎ form only, or both. */
interface GroupYield { gold: number; white: number; both: number }
const NO_YIELD: GroupYield = { gold: 0, white: 0, both: 0 };
const scaleYield = (y: GroupYield, p: number): GroupYield => ({ gold: y.gold * p, white: y.white * p, both: y.both * p });
/** Either of two independent yields. */
function eitherYield(a: GroupYield, b: GroupYield): GroupYield {
  const noGold = (y: GroupYield) => 1 - y.gold - y.both, noWhite = (y: GroupYield) => 1 - y.white - y.both;
  const neither = (y: GroupYield) => 1 - y.gold - y.white - y.both;
  const n = neither(a) * neither(b), ng = noGold(a) * noGold(b), nw = noWhite(a) * noWhite(b);
  return { gold: Math.max(0, nw - n), white: Math.max(0, ng - n), both: Math.max(0, 1 - ng - nw + n) };
}
/** An event's yield once it fires: outcomes equally likely, draws independent, rewards within a draw exclusive. */
function rollYield(roll: EventRoll): GroupYield {
  const total = roll.outcomes.reduce((acc, outcome) => {
    const y = outcome.reduce((acc, draw) => {
      const g = Math.min(1, draw.reduce((a, r) => a + (r.gold ? r.share : 0), 0));
      const w = Math.min(1 - g, draw.reduce((a, r) => a + (r.gold ? 0 : r.share), 0));
      return eitherYield(acc, { gold: g, white: w, both: 0 });
    }, NO_YIELD);
    return { gold: acc.gold + y.gold, white: acc.white + y.white, both: acc.both + y.both };
  }, NO_YIELD);
  return scaleYield(total, 1 / Math.max(1, roll.outcomes.length));
}
function groupYield(group: SkillSource[]): GroupYield {
  if (!group.every(isEventSource)) {
    const s = group[0]!;
    return s.gold ? { ...NO_YIELD, gold: s.pObtain } : { ...NO_YIELD, white: s.pObtain };
  }
  const events = resolveEventSources(group);
  const chained = events.filter((e) => e.chain);
  if (!chained.length) return events.reduce((acc, { roll }) => eitherYield(acc, scaleYield(rollYield(roll), roll.pFire)), NO_YIELD);
  let total = NO_YIELD;
  for (const { p, rolls } of chainPaths(chained.map(({ chain, roll }) => ({ chain: chain!, roll })))) {
    const reached = scaleYield(rolls.reduce((acc, roll) => eitherYield(acc, rollYield(roll)), NO_YIELD), p);
    total = { gold: total.gold + reached.gold, white: total.white + reached.white, both: total.both + reached.both };
  }
  return total;
}

/**
 * The white form's hint level (which the ◎ form shares) in the two outcomes that price it: the best form is white or ◎
 * (`alone`), or gold, bought after its prerequisites (`withGold`, level 0 when no white hint came). Sources from one
 * shared outcome yield together or exclusively, as their event does; separate groups are independent.
 */
export function whiteHintLevels(sources: SkillSource[]): { alone: number[]; withGold: number[] } {
  type State = { gold: 0 | 1; white: 0 | 1; levels: number[] };
  let states: State[] = [{ gold: 0, white: 0, levels: [...NO_HINT] }];
  for (const group of sourceGroups(sources)) {
    const y = groupYield(group);
    const levels = mixedLevels(group.filter((s) => !s.gold));
    const next = new Map<string, State>();
    const add = (gold: 0 | 1, white: 0 | 1, from: number[], p: number, added: number[] | null) => {
      if (p <= 0) return;
      const key = `${gold}${white}`;
      const state = next.get(key) ?? { gold, white, levels: NO_HINT.map(() => 0) };
      from.forEach((q, m) => {
        if (!added) state.levels[m]! += q * p;
        else added.forEach((a, l) => { state.levels[Math.min(HINT_LEVEL_MAX, m + l)]! += q * p * a; });
      });
      next.set(key, state);
    };
    for (const s of states) {
      add(s.gold, s.white, s.levels, 1 - y.gold - y.white - y.both, null);
      add(1, s.white, s.levels, y.gold, null);
      add(s.gold, 1, s.levels, y.white, levels);
      add(1, 1, s.levels, y.both, levels);
    }
    states = [...next.values()];
  }
  const sumOf = (pick: (s: State) => boolean) => states.filter(pick).reduce((acc, s) => acc.map((v, l) => v + s.levels[l]!), NO_HINT.map(() => 0));
  const normal = (levels: number[]) => { const total = levels.reduce((a, b) => a + b, 0); return total > 0 ? levels.map((q) => q / total) : [...NO_HINT]; };
  return { alone: normal(sumOf((s) => s.gold === 0 && s.white === 1)), withGold: normal(sumOf((s) => s.gold === 1)) };
}

const expectedPrice = (skill: Skill, levels: readonly number[]) => levels.reduce((a, q, l) => a + q * hintPrice(skill.cost!, l), 0);

/**
 * Expected price of a form with its prerequisites at the run's hint levels, or null when a price is unknown. The ◎ form
 * shares the white form's hint level; a gold form has its own, and its white prerequisites keep theirs, level 0 when unhinted.
 */
function hintedCostAt(t: Target, form: number, white: readonly number[], gold: readonly number[]): number | null {
  const needed = formsOf(t).slice(0, form).filter(isPurchasable);
  if (!needed.length || needed.some((s) => s.cost == null)) return null;
  return needed.reduce((a, s) => a + expectedPrice(s, s === t.gold ? gold : white), 0);
}

/**
 * Worst-case SP for the best purchasable form of each target, including every prerequisite. Each family is bought
 * once, with no hint discounts or probability weighting. Gold needs a hint; a released ◎ upgrade does not.
 */
export function targetSpCost(targets: Target[], coverage: Map<number, SkillSource[]>): SpCost {
  const items: SpCost['items'] = [];
  let total = 0, incomplete = false;
  for (const t of new Map(targets.map((t) => [t.id, t])).values()) {
    const own = purchasedOwnership(t, combineSources(coverage.get(t.id) ?? []));
    const circle = isPurchasable(t.circle) ? t.circle : null;
    const skill = own.pGold > 1e-9 && isPurchasable(t.gold) ? t.gold : circle ?? t.white ?? t.gold;
    const purchases = [...new Map([t.white, circle, skill].filter(isPurchasable).map((s) => [s.id, s])).values()];
    if (!purchases.length) continue; // nothing of this family can be bought (a debuff, or only unreleased forms)
    const cost = purchases.some((s) => s.cost == null) ? null : purchases.reduce((a, s) => a + s.cost!, 0);
    if (cost == null) incomplete = true; else total += cost;
    items.push({ target: t, skill, cost, purchases });
  }
  return { total, incomplete, items };
}

/** The target family skill `id` belongs to, from the context's prepared sources when it has them. */
export const targetOf = (ctx: Ctx, id: number): Target | null => ctx.sources ? ctx.sources.target(id) : resolveTarget(id, ctx.data);
/**
 * A skill can only be bought once the run has a hint or event for it, so the forms come from the sources under the
 * context's list. The cost reads the resolved sources directly, so rare outcomes the joint form sampling misses count.
 */
export function estimatePurchases(deck: { card: Card; lb: number }[], goalTargets: Target[], ctx: Ctx): Purchases {
  const families = new Map(goalTargets.map((t) => [t.id, t]));
  for (const id of ctx.priority ?? []) {
    const t = targetOf(ctx, id);
    if (t && !families.has(t.id)) families.set(t.id, t);
  }
  const all = [...families.values()];
  const coverage = purchaseCoverage(deck, all, ctx);
  const goalIds = new Set(goalTargets.map((t) => t.id));
  const obtainable = (t: Target) => (coverage.get(t.id) ?? []).some((s) => s.pObtain > 0);
  const targets = all.filter((t) => goalIds.has(t.id) || obtainable(t));
  const forms = jointSkillForms(targets, coverage, ctx.data);
  const goalCost = targetSpCost(targets.filter((t) => goalIds.has(t.id) && obtainable(t)), coverage);
  const extrasCost = targetSpCost(targets.filter((t) => !goalIds.has(t.id)), coverage);
  return { targets, forms, goalCost, extrasCost };
}

interface SpendingPoint { cost: number; points: number; unverified: number[] }
interface SpendingSegment { cost: number; rate: number; unverified: number[] }

/** Upper concave envelope of the optional forms, including buying nothing. Slopes decrease along the hull. */
function spendingSegments(options: SpendingPoint[], probability: number): SpendingSegment[] {
  const hull: SpendingPoint[] = [{ cost: 0, points: 0, unverified: [] }];
  for (const next of options.slice().sort((a, b) => a.cost - b.cost || b.points - a.points)) {
    const last = hull.at(-1)!;
    if (next.cost === last.cost || next.points <= last.points) continue;
    while (hull.length >= 2) {
      const a = hull.at(-2)!, b = hull.at(-1)!;
      if ((b.points - a.points) * (next.cost - b.cost) > (next.points - b.points) * (b.cost - a.cost)) break;
      hull.pop();
    }
    hull.push(next);
  }
  return hull.slice(1).map((end, i) => {
    const start = hull[i]!;
    return { cost: probability * (end.cost - start.cost), rate: (end.points - start.points) / (end.cost - start.cost),
      unverified: [...start.unverified, ...end.unverified] };
  });
}

interface Reference { rate: number; unverified: number[] }
const referenceCache = new WeakMap<Skill[], Map<string, Reference>>();
/** Rating per SP over every purchasable white skill at full price. Cached because the deck search evaluates thousands of candidates against it. */
function referenceRate(skills: Skill[], apt: Aptitudes): Reference {
  const key = JSON.stringify(apt);
  const byApt = referenceCache.get(skills) ?? new Map<string, Reference>();
  referenceCache.set(skills, byApt);
  const cached = byApt.get(key);
  if (cached) return cached;
  let points = 0, cost = 0;
  const unverified: number[] = [];
  for (const skill of skills) {
    if (!isPurchasable(skill) || !isWhite(skill) || skill.cost == null || skill.cost <= 0) continue;
    points += skillScore(skill, apt); cost += skill.cost;
    if (skill.rating === undefined) unverified.push(skill.id);
  }
  const reference = { rate: cost > 0 ? points / cost : 0, unverified };
  byApt.set(key, reference);
  return reference;
}

/**
 * Spend on optional forms above a deck-independent reference rate, then value the remaining SP at that rate.
 * Each availability outcome supplies a fractional, probability-weighted spending envelope. This is an expected
 * capacity approximation, not a literal shopping list: shared availability and realized budgets are not simulated.
 * Forms are priced at the hint levels their sources give; the reference rate at full price.
 */
export function ratingFromCoverage(targets: Target[], coverage: Map<number, SkillSource[]>, sp: number, apt: Aptitudes, skills: Skill[]): SkillRating {
  const reference = referenceRate(skills, apt);
  const segments: SpendingSegment[] = [];
  for (const t of [...new Map(targets.map((t) => [t.id, t])).values()].sort((a, b) => a.id - b.id)) {
    const sources = coverage.get(t.id) ?? [];
    const own = purchasedOwnership(t, combineSources(sources));
    const white = whiteHintLevels(sources), gold = hintLevelsOf(sources.filter((s) => s.gold));
    [own.pWhite, own.pCircle, own.pGold].forEach((probability, best) => {
      if (probability <= 0) return;
      const whiteLevels = best === 2 ? white.withGold : white.alone;
      const options: SpendingPoint[] = [];
      formsOf(t).slice(0, best + 1).forEach((skill, i) => {
        const cost = hintedCostAt(t, i + 1, whiteLevels, gold.given);
        if (isPurchasable(skill) && cost !== null && cost > 0) {
          options.push({ cost, points: skillScore(skill, apt), unverified: skill.rating === undefined ? [skill.id] : [] });
        }
      });
      segments.push(...spendingSegments(options, probability));
    });
  }
  const budget = Math.max(0, sp);
  let remaining = budget, score = budget * reference.rate;
  const unverified = new Set<number>();
  for (const segment of segments.sort((a, b) => b.rate - a.rate)) {
    if (remaining <= 0 || segment.rate <= reference.rate) break;
    const spent = Math.min(remaining, segment.cost);
    score += spent * (segment.rate - reference.rate);
    remaining -= spent;
    segment.unverified.forEach((id) => unverified.add(id));
  }
  if (remaining > 0) reference.unverified.forEach((id) => unverified.add(id));
  return { score, pointsPerSp: budget > 0 ? score / budget : reference.rate, referenceRate: reference.rate, referenceSp: remaining,
    fallback: segments.length === 0, unverified: [...unverified].sort((a, b) => a - b) };
}

/** Every skill the rank estimate can spend on: listed skills, lineage, the deck's hints and events, the trainee's own skills and the scenario's rewards. */
export function creditedTargets(deck: { card: Card; lb: number }[], ctx: Ctx): Target[] {
  const completion = SCENARIO_COMPLETION_SKILLS[ctx.settings.scenarioId];
  const ids = [...(ctx.priority ?? []), ...ctx.lineage.keys(), ...deck.flatMap(({ card }) => [...card.hintSkills, ...card.eventSkills]),
    ...(ctx.trainee ? [...ctx.trainee.innateSkills, ...ctx.trainee.awakeningSkills, ...ctx.trainee.eventSkills] : []),
    ...ctx.data.scenarioEvents.filter((e) => e.scenarioId === ctx.settings.scenarioId).flatMap((e) => e.choices.flatMap((c) => [c.skill, c.whiteSkill, c.goldSkill])),
    ...(completion ? [completion.white, completion.gold] : []),
    ...(ctx.settings.scenarioId === GRANDMASTERS ? [...GRANDMASTERS_GODDESS_EVENT.options.flatMap((o) => [o.gold, o.white]), ...Object.values(GRANDMASTERS_REWARD_SKILLS)] : [])];
  return [...new Map(ids.flatMap((id) => {
    const t = id === undefined ? null : targetOf(ctx, id);
    return t ? [[t.id, t] as const] : [];
  })).values()];
}

/**
 * Every source the estimate credits, by target family: hints, innate skills, lineage, automatic rewards and the event
 * options the run takes, each with its chance. `targets` adds families to those of `creditedTargets`.
 */
export function creditedSources(deck: { card: Card; lb: number }[], ctx: Ctx, targets: readonly Target[] = []): Map<number, SkillSource[]> {
  const all = [...new Map([...creditedTargets(deck, ctx), ...targets].map((t) => [t.id, t])).values()];
  return purchaseCoverage(deck, all, ctx);
}

/** All modeled sources can inform rank spending, including unlisted hints, innate skills and automatic rewards. */
export function estimateSkillRating(deck: { card: Card; lb: number }[], ctx: Ctx, sp: number, apt: Aptitudes): SkillRating {
  const targets = creditedTargets(deck, ctx);
  return ratingFromCoverage(targets, purchaseCoverage(deck, targets, ctx), sp, apt, ctx.data.skills);
}
