import { STATS, perStat, type Card, type Character, type Data, type Inventory, type PerStat, type StatValues } from '../types.ts';
import type { InventoryOverrides, Settings } from '../settings.ts';
import { goalFamily, goalWithTargets, type ParentGoal, type PinkSpark, type ResolvedGoal, type WhiteTarget } from './goal-input.ts';
import { startingAptitudes } from './pink-inherit.ts';
import { evaluateParentGoal, FINAL_GOAL_SAMPLES, goalRankBands, pinkGoalsEstimate, type GoalEstimate, type GoalStats } from './goal.ts';
import { builderChoice, deckOptions, deckStatPower, describeDeck, evaluate as evaluateSources, linkedNote, rankCards, withNote, type DeckOption, traineeCoverage, wishlistCandidates, type CardScore, type Ctx, type DeckResult, type Existing, type WishlistEntry, type WishlistEvent } from './deck.ts';
import { GOAL_CHANCE_TIE, GOAL_CHANCE_TIE_SHARE, chooseDeck, chooseGoal, goalChanceTied, goalSources, scoreGoal, type GoalScore } from './goal-objective.ts';
import { EXPLORE_SAMPLES, SCREENED_DECKS, SCREEN_SAMPLES } from './goal-population.ts';
import { goalDeckConstraints, goalDeckKey, searchGoalDeck, type GoalDeckEntry, type GoalSearchResult } from './goal-deck.ts';
import { chooseOption, defaultOption, lineageCount, resolveTarget, type ChainExit, type Lineage, type Offer, type Target } from './sparks.ts';
import { BLUE_STAR_BANDS, hasLinkedCard, predictDeck, totalTurns, unlinkedShare, type Prediction } from './stats.ts';
import { buildSchedule, goalRaces, racePopularity, raceWinChances, scheduleSummary, traineeAptitudes, type Aptitudes, type ScheduledRace } from './races.ts';
import { estimateFans, fansBeforeSlot, type FanEstimate } from './fans.ts';
import { rankMoments, skillPointsOf, ssThreshold, uniqueSkillLevel, type RankEstimate } from './rank.ts';
import { displayedStat, statMasses, statMoments } from './stat-outcomes.ts';
import { estimatePurchases, estimateSkillRating, type Purchases, type SkillRating, type SpCost } from './skill-purchases.ts';
import { projectForms } from './goal-skills.ts';
import { gainsOfParentSparks, inheritedFromParents, type Inheritance, type ParentSparks } from './inherit.ts';
import { clampStars, traineeAt } from './trainee.ts';
import { BORROWED_LB, BORROWED_SLOTS, DECK_SIZE, PRIORITIZED_SKILLS_MAX, SCENARIO_NAME, SCENARIO_STAT_CAPS, SCENARIO_FINALE_FANS } from './rules.ts';
import { prepareRunSources } from './run-sources.ts';

/** Everything the user chose about the run. The app persists exactly this (plus UI-only fields). */
export interface RunInput {
  goal: ParentGoal;
  pinkLineage: (PinkSpark | null)[];
  targets: WhiteTarget[];                  // one entry per family
  targetLineage: Record<string, Lineage>;  // by target id
  addedExtras: number[];                   // extras the user added to the prioritized list, in the order added
  traineeCardId: number | null;
  traineeStars: number;
  aptOverrides: Partial<Aptitudes>;
  raceOverrides: Record<string, boolean>;  // calendar id -> forced in (true) or out (false)
  pinnedIds: number[];                     // pinned support cards: owned ones shortlist the owned slots, unowned ones ask for the friend's slot
  borrowFromAll: boolean;                  // with six or more owned pins, borrow the best card overall rather than the best leftover pin
  ignoredIds: number[];                    // never suggested for an owned slot, nor for the friend's slot unless borrowIgnored
  borrowIgnored: boolean;
  parentSparks: ParentSparks[];            // [parent 1, parent 2]
}

/** Scenario stat caps raised by the blue sparks at career start and their expected rolls at the inspiration events, to the nearest whole stat, and whether the prediction hit them. */
export interface StatCaps { cap: StatValues; uncap: StatValues; capped: PerStat<boolean> }

export interface RunPlan {
  search: GoalSearchSummary | null;
  goalEstimate: GoalEstimate;
  issues: string[];                        // correct these before using run predictions
  trainee: Character | null;
  apt: Aptitudes;
  schedule: ScheduledRace[];
  sum: ReturnType<typeof scheduleSummary>;
  fans: FanEstimate;
  ctx: Ctx;
  targets: Target[];
  pool: { card: Card; lb: number }[];      // every card in the ranking, at its effective LB
  unowned: Set<number>;
  pinnedIds: number[];                     // pins that exist in the data
  ownedPinIds: number[];
  ignoredIds: number[];                    // ignored cards that exist in the data
  existing: Existing;                      // what the trainee and lineage already cover
  ranking: CardScore[];
  deckResult: DeckResult;
  pred: Prediction;
  parentGains: StatValues[];               // [parent 1, parent 2]: the "+XX" the legacy screen shows
  inherited: PerStat<Inheritance>;
  rawFinalMean: StatValues;                // full raw totals including inheritance, before above-1200 conversion and caps
  rawFinalSd: StatValues;
  finalSd: StatValues;
  statChances: PerStat<{ mid: number; high: number }>;
  purchases: Purchases;
  skillRating: SkillRating;
  finalMean: StatValues;                   // expected displayed stats after conversion and caps
  statCaps: StatCaps | null;
  rank: RankEstimate;
  spCost: SpCost;
  priorities: PriorityList;
}

export interface GoalSearchSummary {
  score: GoalScore;
  evaluated: number;
  screened: number;
  exhaustive: boolean;
  unavailableWhiteIds: number[];
}
export type DeckSelection = { id: number; lb: number; borrowed?: boolean }[];
export interface RunOptions {
  search?: boolean;
  selection?: DeckSelection;
  previous?: DeckSelection;              // retain a legal displayed deck only when search is disabled
  summary?: GoalSearchSummary;
  budget?: number;
}

const popularityCache = new WeakMap<Data, Map<number, number>>();
/** How many Global umas can comfortably run each race. */
export function racePopularityMap(data: Data): Map<number, number> {
  let m = popularityCache.get(data);
  if (!m) { m = new Map(data.races.map((r) => [r.raceId, racePopularity(r, data.characters)])); popularityCache.set(data, m); }
  return m;
}

/** Rarity overrides take precedence over stored ownership. Without an override, absent cards are not owned. */
export function effectiveLb(inv: Inventory, card: Pick<Card, 'id' | 'rarity'>, overrides: InventoryOverrides): number | null {
  return overrides[card.rarity] ?? inv[String(card.id)] ?? null;
}

function cardPool(data: Data, inventory: Inventory, settings: Settings) {
  const pool: { card: Card; lb: number }[] = [];
  const unowned = new Set<number>();
  for (const card of data.cards) {
    const lb = effectiveLb(inventory, card, settings.inventoryOverrides);
    if (lb != null) pool.push({ card, lb });
    else { unowned.add(card.id); pool.push({ card, lb: BORROWED_LB }); }
  }
  return { pool, unowned };
}

/** The deck search evaluates this order, not the user's arrangement. */
export function deriveOrder(cands: WishlistEntry[], goal: ResolvedGoal): WishlistEntry[] {
  const requiredAt = new Map(goal.required.map((r, i) => [r.id, i]));
  const preferredAt = new Map(goal.preferred.map((p, i) => [p.id, i]));
  const preferredPriority = new Map(goal.preferred.map((p) => [p.id, p.priority]));
  const key = (w: WishlistEntry): [number, number, number] => w.role === 'required' ? [0, requiredAt.get(w.targetId!) ?? 0, 0]
    : w.role === 'preferred' ? [1, preferredPriority.get(w.targetId!) ?? 0, preferredAt.get(w.targetId!) ?? 0] : [2, -w.weight, 0];
  return cands.map((w, i) => ({ w, i, k: key(w) })).sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2] || (a.w.role === 'extra' ? a.w.key - b.w.key : a.i - b.i)).map((x) => x.w);
}

/**
 * Required targets that share a choice event with another required target, or whose option ends a card's chain before
 * another's event, so that only one keeps it: the joint chance decides their relative order.
 */
export function contestedRequired(ordered: WishlistEntry[]): number[] {
  const required = ordered.filter((w) => w.role === 'required');
  const byEvent = new Map<string, Set<number>>();
  for (const w of required) for (const e of w.events) byEvent.set(e.key, new Set([...(byEvent.get(e.key) ?? []), w.targetId!]));
  const out = new Set<number>();
  for (const ids of byEvent.values()) if (ids.size > 1) for (const id of ids) out.add(id);
  for (const a of required) for (const b of required) if (a.targetId !== b.targetId && endsChainBefore(a, b)) { out.add(a.targetId!); out.add(b.targetId!); }
  return [...out];
}
/** Up to this many contested required targets, every order of them is tried; beyond it the goal's order stands. */
export const CONTESTED_REQUIRED_MAX = 3;
export function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [x, ...rest]));
}
/** The named required targets swap among their own places; every other entry stays where the goal put it. */
export function withRequiredOrder(ordered: WishlistEntry[], first: number[]): WishlistEntry[] {
  const named = (w: WishlistEntry) => w.role === 'required' && first.includes(w.targetId!);
  const groups = new Map<number, WishlistEntry[]>();
  for (const w of ordered) if (named(w)) groups.set(w.targetId!, [...(groups.get(w.targetId!) ?? []), w]);
  const queue = first.filter((id) => groups.has(id));
  const out: WishlistEntry[] = [];
  const placed = new Set<number>();
  for (const w of ordered) {
    if (!named(w)) { out.push(w); continue; }
    if (placed.has(w.targetId!)) continue;
    placed.add(w.targetId!);
    out.push(...groups.get(queue.shift()!)!);
  }
  return out;
}

function selectablePools(input: RunInput, settings: Settings, inventory: Inventory, data: Data) {
  const { pool, unowned } = cardPool(data, inventory, settings);
  const ignoredIds = input.ignoredIds.filter((id) => data.cardById.has(id));
  const ignored = new Set(ignoredIds);
  const deckPool = pool.filter((p) => !unowned.has(p.card.id) && !ignored.has(p.card.id));
  // Any Global card can be borrowed from a friend, assumed at the borrowed limit break.
  const borrowPool = data.cards.filter((card) => input.borrowIgnored || !ignored.has(card.id)).map((card) => ({ card, lb: BORROWED_LB }));
  const pinnedIds = input.pinnedIds.filter((id) => data.cardById.has(id) && !ignored.has(id));
  return { pool, unowned, ignoredIds, deckPool, borrowPool, pinnedIds };
}

/** Validate restored results with the same ownership, borrow, pin and ignore rules used by search. */
export function isLegalRunSelection(selection: DeckSelection, input: RunInput, settings: Settings, inventory: Inventory, data: Data): boolean {
  if (!input.traineeCardId || !input.goal.blueStats.length) return false;
  const trainee = data.charByCardId.get(input.traineeCardId);
  if (!trainee || selection.some((e) => !data.cardById.has(e.id))) return false;
  const { deckPool, borrowPool, pinnedIds } = selectablePools(input, settings, inventory, data);
  const constraints = goalDeckConstraints({ owned: deckPool, borrows: borrowPool, pinnedIds, borrowFromAll: input.borrowFromAll, traineeId: trainee.charId });
  return !!constraints?.legal(selection.map((e) => ({ ...e, card: data.cardById.get(e.id)! })));
}

/** Why a target is not in the list: no event choice, its events' default options, an option a higher target takes, or none left. */
export type UnlistedReason = 'hints' | 'first' | 'along' | 'lost';
/**
 * How a skill loses to `by` through a card's chain of events: `by`'s option ends the chain before the event that gives the
 * skill (`ended`), or the skill's own option would end it before the event that gives `by` (`ends`).
 */
export type ChainLoss = 'ended' | 'ends';
/**
 * What listing an unlisted extra would do. `add` steers an event no listed skill takes, and also lists the targeted skills
 * in `lists` so they keep their events; `full` would too but the list has no room, `swap` competes with listed extra `with` on another option, `blocked` with target `by`, and `anyway`
 * is a skill the run gets without a listing, beside entry `with` or from an event's default option when `with` is null.
 * `chain` marks a `swap` or `blocked` decided by an option that ends a chain rather than by a shared event.
 */
export type ExtraStatus = { kind: 'add' | 'full'; lists: number[] } | { kind: 'swap'; with: number; chain?: ChainLoss } | { kind: 'blocked'; by: number; chain?: ChainLoss } | { kind: 'anyway'; with: number | null };
export interface PriorityList {
  entries: Map<number, WishlistEntry>;
  /** What to enter in the game, in order: targets in the goal's order, then the extras the user added. */
  listed: WishlistEntry[];
  /** Targets that need a listing past the game's limit. */
  overflow: WishlistEntry[];
  /**
   * Targets the run does not need listed; `by` is the skill holding their event for `along` and `lost`, or for a `lost`
   * one marked `ends`, the higher skill whose event its option would end the chain before.
   */
  unlisted: { entry: WishlistEntry; reason: UnlistedReason; by: number | null; chain?: ChainLoss }[];
  /** Every extra not listed, in candidate order. */
  extras: { entry: WishlistEntry; status: ExtraStatus }[];
  /** For each event a targeted skill or listed extra holds, the entry holding it. */
  holders: Map<string, number>;
}

const optionAt = (w: WishlistEntry, key: string) => w.events.find((e) => e.key === key)!.optionIndex;
const endsAt = (exit: ChainExit, option: number) => exit.continues[option] === 0;
/** Whether `a`'s option at one of its events ends a card's chain before an event that gives `b`. */
const endsChainBefore = (a: WishlistEntry, b: WishlistEntry): boolean => [...b.events, ...(b.reached ?? [])].some((e) =>
  !!e.chain?.exits?.some((exit) => a.events.some((o) => o.key === exit.eventKey && endsAt(exit, o.optionIndex))));

/**
 * Proposes the list and checks it with the game's own rule, `chooseOption`, so what the panel says each skill gets is
 * what the estimate credits. A chain event is reached only while every earlier event of its chain takes an option that
 * goes on. Each event is claimed by the first targeted skill in `ordered`'s order that offers it, unless an earlier claim
 * ends the chain before it, or its option would end the chain before an event an earlier targeted skill claims or reaches.
 * The list holds the targeted skills whose claim needs a listing: those claiming an option other than the default, then any
 * whose claim a listed skill would take away, until none is left. A targeted skill whose listing would still take away
 * a higher one's claim, as an option that ends a chain does, is left out. The extras the user `added` follow in that order
 * while they gain an event, take nothing from a listed skill or a claim, and fit in `max`, each listing the targeted skills
 * it would otherwise take an event from. Every status comes from what the run takes with the final list, of which the game
 * reads the first `max` entries. Without `withExtras`, the unlisted extras' statuses are left out, since only the panel
 * shows them.
 */
export function arrangePriorities(ordered: WishlistEntry[], added: readonly number[], max = PRIORITIZED_SKILLS_MAX, withExtras = true): PriorityList {
  const entries = new Map(ordered.map((w) => [w.key, w]));
  const targets = ordered.filter((w) => w.isTarget);
  const events = new Map<string, { defaultIndex: number; offers: (Offer & { entry: WishlistEntry })[] }>();
  for (const w of ordered) for (const e of w.events) {
    const ev = events.get(e.key) ?? { defaultIndex: defaultOption(e), offers: [] };
    ev.offers.push({ skillId: w.skillId, optionIndex: e.optionIndex, entry: w });
    events.set(e.key, ev);
  }
  /** For each chain event an entry is offered at, the earlier events of its chain with an option that ends it, in order. */
  const exitsOf = new Map<string, ChainExit[]>();
  for (const w of ordered) for (const e of [...w.events, ...(w.reached ?? [])]) {
    if (e.chain?.exits?.length && !exitsOf.has(e.key)) exitsOf.set(e.key, [...e.chain.exits].sort((a, b) => a.stage - b.stage));
  }
  /** The chain events that `option` of event `key` ends the chain before. */
  const endedBy = (key: string, option: number) => [...exitsOf].filter(([, exits]) => exits.some((x) => x.eventKey === key && endsAt(x, option))).map(([k]) => k);
  /** What the run takes at each event when `list` is entered and the game reads its first `limit` skills. */
  const run = (list: WishlistEntry[], limit = max) => {
    const rank = new Map(list.slice(0, limit).map((w, i) => [w.skillId, i] as const));
    const out = new Map<string, { option: number; by: WishlistEntry | null }>();
    for (const [key, ev] of events) {
      const { option, steeredBy } = chooseOption(ev.offers, (id) => rank.get(id) ?? Infinity, ev.defaultIndex);
      out.set(key, { option, by: steeredBy[0]?.entry ?? null });
    }
    return out;
  };
  type Outcome = ReturnType<typeof run>;
  /** The earlier event whose taken option ends the chain before `key`; an event no entry offers takes its first option. */
  const endedAt = (outcome: Outcome, key: string) => exitsOf.get(key)?.find((x) => endsAt(x, outcome.get(x.eventKey)?.option ?? 0))?.eventKey ?? null;
  const gets = (w: WishlistEntry, outcome: Outcome) => w.events.filter((e) => outcome.get(e.key)!.option === e.optionIndex && !endedAt(outcome, e.key));
  const reaches = (w: WishlistEntry, outcome: Outcome) => (w.reached ?? []).filter((e) => !endedAt(outcome, e.key));
  const inGoalOrder = (set: ReadonlySet<WishlistEntry>) => targets.filter((t) => set.has(t));

  const claimer = new Map<string, WishlistEntry>();
  const claims = new Map<WishlistEntry, WishlistEvent[]>();
  const reliers = new Map<string, WishlistEntry>();
  const relies = new Map<WishlistEntry, WishlistEvent[]>();
  /** Targets left unlisted, each with the higher targeted skill whose claim its listing would take away. */
  const banned = new Map<WishlistEntry, { by: WishlistEntry; chain: boolean }>();
  /** Targets that gave up a claim because its option would end the chain before higher targeted skills' events, with those skills. */
  const yields = new Map<WishlistEntry, WishlistEntry[]>();
  /** Claims in goal order; a banned target claims only default options, which need no listing. */
  const allocate = () => {
    claimer.clear(); claims.clear(); reliers.clear(); relies.clear(); yields.clear();
    /** Whether the claims so far end the chain before `key`, with `own` (the target's events being claimed) in place of others' at theirs. */
    const ended = (key: string, own: readonly WishlistEvent[]) => exitsOf.get(key)?.some((x) => {
      const c = claimer.get(x.eventKey), mine = own.find((e) => e.key === x.eventKey);
      return mine ? endsAt(x, mine.optionIndex) : !!c && endsAt(x, optionAt(c, x.eventKey));
    });
    for (const t of targets) {
      const free: WishlistEvent[] = [];
      for (const e of t.events) {
        if (claimer.has(e.key) || ended(e.key, free) || (banned.has(t) && e.optionIndex !== defaultOption(e))) continue;
        const later = endedBy(e.key, e.optionIndex).map((k) => claimer.get(k) ?? reliers.get(k)).filter((h): h is WishlistEntry => !!h && h !== t);
        if (later.length) { yields.set(t, [...(yields.get(t) ?? []), ...later]); continue; }
        free.push(e);
      }
      const own = free.filter((e) => !ended(e.key, free.filter((o) => o !== e)));
      for (const e of own) claimer.set(e.key, t);
      claims.set(t, own);
      const reach = (t.reached ?? []).filter((e) => !ended(e.key, own));
      for (const e of reach) if (!reliers.has(e.key)) reliers.set(e.key, t);
      relies.set(t, reach);
    }
  };
  /** The skill whose option an event takes: the listed one that steered it, or the targeted skill claiming its default. */
  const holderAt = (outcome: Outcome, key: string) => {
    const taken = outcome.get(key);
    if (!taken || endedAt(outcome, key)) return null;
    const { option, by } = taken;
    if (by) return by;
    const c = claimer.get(key);
    return c && optionAt(c, key) === option ? c : null;
  };
  /**
   * `set` with every targeted skill whose claim the list would take away, until the list keeps every claim it can. Only the
   * first `limit` targeted skills steer; the extras count in full, so a hypothetical extra past the limit is seen too.
   */
  const close = (set: ReadonlySet<WishlistEntry>, extras: WishlistEntry[], limit = max) => {
    const out = new Set(set);
    for (;;) {
      const outcome = run([...inGoalOrder(out).slice(0, limit), ...extras], Infinity);
      const missing = targets.filter((t) => !out.has(t) && !banned.has(t) && claims.get(t)!.some((e) => outcome.get(e.key)!.option !== e.optionIndex));
      if (!missing.length) return out;
      for (const t of missing) out.add(t);
    }
  };
  /** Each claim a target loses in `outcome`, with the entry that takes it and whether an option ending the chain does. */
  const takenFrom = (t: WishlistEntry, outcome: Outcome) => [...claims.get(t)!.map((e) => ({ e, option: true })), ...relies.get(t)!.map((e) => ({ e, option: false }))].flatMap(({ e, option }) => {
    const end = endedAt(outcome, e.key);
    if (end) return [{ key: e.key, by: outcome.get(end)?.by ?? null, chain: true }];
    return option && outcome.get(e.key)!.option !== e.optionIndex ? [{ key: e.key, by: outcome.get(e.key)!.by, chain: false }] : [];
  });
  const initial = () => new Set(targets.filter((t) => claims.get(t)!.some((e) => e.optionIndex !== defaultOption(e))));
  let listedTargets: Set<WishlistEntry>;
  for (;;) {
    allocate();
    listedTargets = close(initial(), []);
    const outcome = run(inGoalOrder(listedTargets).slice(0, max), Infinity);
    const spoiled = targets.flatMap((t) => takenFrom(t, outcome).map((taken) => ({ t, ...taken }))).find(({ t, by }) => by && by !== t && by.isTarget && !banned.has(by));
    if (!spoiled) break;
    banned.set(spoiled.by!, { by: spoiled.t, chain: spoiled.chain });
  }
  /** The listed targeted skills and the added extras that join them. */
  interface Arrangement { listedTargets: Set<WishlistEntry>; extras: WishlistEntry[] }
  /**
   * What the run takes now and with `x` listed after the arrangement's extras, whether `x` gains an event and fits, and
   * the first entry that listing it would take an event from: a targeted skill's claim or a listed extra's event.
   */
  const assess = (x: WishlistEntry, { listedTargets, extras }: Arrangement) => {
    const now = run([...inGoalOrder(listedTargets), ...extras]);
    const kept = close(listedTargets, [...extras, x]);
    // Only the targeted skills that fit steer anything; x is checked as if there were room for it, and the count decides.
    const withX = run([...inGoalOrder(kept).slice(0, max), ...extras, x], Infinity);
    const had = new Set(gets(x, now).map((e) => e.key));
    const gains = gets(x, withX).some((e) => !had.has(e.key));
    const lists = inGoalOrder(kept).filter((t) => !listedTargets.has(t)).map((t) => t.key);
    // Harm is judged as if the list had room for every targeted skill; the count decides `fits` on its own.
    const roomy = close(listedTargets, [...extras, x], Infinity);
    const before = run([...inGoalOrder(close(listedTargets, extras, Infinity)), ...extras], Infinity), after = run([...inGoalOrder(roomy), ...extras, x], Infinity);
    /** A target x would take an event from by forcing it onto the list: the first of them sharing an event with x. */
    const displaced = () => inGoalOrder(roomy).find((t) => !listedTargets.has(t) && t.events.some((e) => x.events.some((o) => o.key === e.key)));
    /** The entry x takes an event from, or the targeted skill x takes one from whose listing would take it, and whether its own option ending a chain does. */
    const harmed = [
      ...targets.map((t) => {
        const was = new Set(takenFrom(t, before).map((l) => l.key)), lost = takenFrom(t, after).find((l) => !was.has(l.key));
        if (!lost) return null;
        return lost.by && lost.by !== x && lost.by.isTarget ? { entry: displaced() ?? lost.by, chain: false } : { entry: t, chain: lost.chain && lost.by === x };
      }),
      ...extras.map((w) => { const is = new Set(gets(w, after).map((e) => e.key)); return gets(w, before).some((e) => !is.has(e.key)) ? { entry: w, chain: endsChainBefore(x, w) } : null; }),
    ].find((h) => h) ?? null;
    return { now, withX, gains, lists, harmed, fits: kept.size + extras.length + 1 <= max };
  };
  /**
   * The added extras in order, each joining while it gains an event, takes none from a listed skill or a claim, and fits;
   * `rejected` holds what each one left out would have done at its place.
   */
  const admit = (keys: readonly number[]) => {
    const out: Arrangement & { rejected: Map<WishlistEntry, ReturnType<typeof assess>> } = { listedTargets, extras: [], rejected: new Map() };
    for (const key of keys) {
      const x = entries.get(key);
      if (!x || x.isTarget || out.extras.includes(x)) continue;
      const a = assess(x, out);
      if (!a.gains || a.harmed || !a.fits) { out.rejected.set(x, a); continue; }
      out.listedTargets = close(out.listedTargets, [...out.extras, x]);
      out.extras.push(x);
    }
    return out;
  };
  const arranged = admit(added);
  const chainOf = (chain: boolean, cause: ChainLoss) => chain ? { chain: cause } : {};
  /** What listing `x` after the current list would do. */
  const statusOf = (x: WishlistEntry): ExtraStatus => {
    const a = assess(x, arranged);
    if (a.gains && !a.harmed) return { kind: a.fits ? 'add' : 'full', lists: a.lists };
    const held = gets(x, a.now)[0];
    if (held) return { kind: 'anyway', with: holderAt(a.now, held.key)?.key ?? null };
    if (a.harmed?.entry.isTarget) return { kind: 'blocked', by: a.harmed.entry.key, ...chainOf(a.harmed.chain, 'ends') };
    if (a.harmed) return swapWith(x, a.harmed.entry, chainOf(a.harmed.chain, 'ends'));
    const e = x.events[0]!, end = endedAt(a.withX, e.key);
    // A targeted skill claiming the event on another option keeps it even if the listed extra holding it is swapped out.
    const claim = claimer.get(e.key);
    if (!end && claim && optionAt(claim, e.key) !== e.optionIndex) return { kind: 'blocked', by: claim.key };
    const by = holderAt(a.withX, end ?? e.key)!;
    const chain = chainOf(!!end, 'ended');
    if (by.isTarget) return { kind: 'blocked', by: by.key, ...chain };
    return swapWith(x, by, chain);
  };
  /**
   * Swapping `x` in for the listed extra `by` must list x once the added extras are arranged as swapAdded leaves them, and
   * leave room for the other listed extras.
   */
  const swapWith = (x: WishlistEntry, by: WishlistEntry, chain: { chain?: ChainLoss }): ExtraStatus => {
    const keys = swapAdded({ entries }, added, x.key, by.key), swapped = admit(keys);
    if (swapped.extras.includes(x)) {
      const pushed = arranged.extras.some((w) => { const r = swapped.rejected.get(w); return !!r && r.gains && !r.harmed && !r.fits; });
      return pushed ? { kind: 'full', lists: inGoalOrder(swapped.listedTargets).filter((t) => !arranged.listedTargets.has(t)).map((t) => t.key) } : { kind: 'swap', with: by.key, ...chain };
    }
    const b = swapped.rejected.get(x)!, e = x.events[0]!;
    if (b.gains && !b.harmed) return { kind: 'full', lists: b.lists };
    if (b.gains && b.harmed?.entry.isTarget) return { kind: 'blocked', by: b.harmed.entry.key, ...chainOf(b.harmed.chain, 'ends') };
    const stillEnd = endedAt(b.withX, e.key), still = holderAt(b.withX, stillEnd ?? e.key);
    return still?.isTarget ? { kind: 'blocked', by: still.key, ...chainOf(!!stillEnd, 'ended') } : { kind: 'swap', with: by.key, ...chain };
  };
  const { extras } = arranged;

  const needed = inGoalOrder(arranged.listedTargets);
  const listed = [...needed.slice(0, max), ...extras];
  const final = run(listed);
  const getsAny = (w: WishlistEntry) => gets(w, final).length > 0 || reaches(w, final).length > 0;
  /**
   * The skill a target loses its events to: a higher targeted skill holding or claiming the option one of them takes, else
   * a higher one whose claim kept it unlisted and that gets its event, else whichever skill holds one.
   */
  const lostTo = (t: WishlistEntry): { by: WishlistEntry; chain?: ChainLoss } | null => {
    const holders = [...t.events, ...(t.reached ?? []).filter((e) => endedAt(final, e.key))].flatMap((e) => {
      const end = endedAt(final, e.key), key = end ?? e.key, holder = holderAt(final, key), claim = claimer.get(key);
      const atTaken = claim && !endedAt(final, key) && optionAt(claim, key) === final.get(key)!.option ? claim : null;
      return [holder, atTaken].filter((h) => h && h !== t).map((h) => ({ by: h!, ...chainOf(!!end, 'ended') }));
    });
    const ban = banned.get(t), yielded = yields.get(t) ?? [];
    const kept = [...(ban ? [{ by: ban.by, ...chainOf(ban.chain, 'ends') }] : []), ...inGoalOrder(new Set(yielded)).map((by) => ({ by, chain: 'ends' as const }))];
    const higher = holders.find((h) => h.by.isTarget && targets.indexOf(h.by) < targets.indexOf(t)) ?? kept.find((k) => getsAny(k.by));
    // A target kept off for skills that do not fit themselves needs room of its own.
    return higher ?? (kept.length ? null : holders[0] ?? null);
  };
  const unlisted: PriorityList['unlisted'] = [], firsts: PriorityList['unlisted'] = [], overflow = needed.slice(max);
  for (const t of targets) {
    if (arranged.listedTargets.has(t)) continue;
    if (!t.events.length) {
      const lost = t.reached?.length && !reaches(t, final).length ? lostTo(t) : null;
      unlisted.push(lost ? { entry: t, reason: 'lost', by: lost.by.key, ...(lost.chain ? { chain: lost.chain } : {}) } : { entry: t, reason: 'hints', by: null });
      continue;
    }
    const got = gets(t, final)[0];
    if (!got) {
      // Its event was claimed by a targeted skill that does not fit, so nothing listed holds it: it needs room too.
      const lost = lostTo(t);
      if (lost) unlisted.push({ entry: t, reason: 'lost', by: lost.by.key, ...(lost.chain ? { chain: lost.chain } : {}) }); else overflow.push(t);
      continue;
    }
    const holder = holderAt(final, got.key);
    if (holder && holder !== t) unlisted.push({ entry: t, reason: 'along', by: holder.key });
    else firsts.push({ entry: t, reason: 'first', by: null });
  }
  const pool = withExtras ? ordered.filter((w) => !w.isTarget && !extras.includes(w)).map((entry) => ({ entry, status: statusOf(entry) })) : [];
  const holders = new Map<string, number>();
  for (const key of events.keys()) { const h = holderAt(final, key); if (h) holders.set(key, h.key); }
  return { entries, listed, overflow, unlisted: [...unlisted, ...firsts], extras: pool, holders };
}

/** Whether added extra `other` would take an event back from `alternative` once it replaces listed extra `listed`. */
function competesWith(listed: WishlistEntry, alternative: WishlistEntry, other: WishlistEntry): boolean {
  const shared = new Set(listed.events.map((e) => e.key)), freed = endsChainBefore(listed, alternative) ? alternative.events : [];
  const rival = other.events.some((e) => shared.has(e.key) || freed.some((o) => o.key === e.key && o.optionIndex !== e.optionIndex));
  return other !== listed && other !== alternative && (rival || endsChainBefore(other, alternative) || endsChainBefore(alternative, other));
}
/**
 * The added extras after swapping `alternative` in for the listed extra `listed`: it takes `listed`'s place, and the other
 * added extras that would take an event back from it leave too: those on the events `listed` is offered at, those on
 * another option of the events `listed` ends the chain before, and those whose option ends a chain before its event or
 * whose event its option ends the chain before.
 */
export function swapAdded(list: Pick<PriorityList, 'entries'>, added: readonly number[], alternative: number, listed: number): number[] {
  const swapped = list.entries.get(listed)!, incoming = list.entries.get(alternative)!;
  const competes = (key: number) => { const other = list.entries.get(key); return !!other && competesWith(swapped, incoming, other); };
  const rest = added.filter((k) => k !== alternative && !competes(k));
  const i = rest.indexOf(listed);
  return i < 0 ? [...rest, alternative] : [...rest.slice(0, i), alternative, ...rest.slice(i + 1)];
}
/** Added extras a swap of `listed` would also remove. */
export const swappedOut = (list: PriorityList, added: readonly number[], alternative: number, listed: number) => {
  const after = new Set(swapAdded(list, added, alternative, listed));
  return added.filter((k) => k !== listed && !after.has(k));
};

/** Unlisted extras on another option of a listed extra's events, which a swap would list instead. */
export const alternativesTo = (list: PriorityList, key: number) =>
  list.extras.filter((x) => x.status.kind === 'swap' && x.status.with === key).map((x) => x.entry);

/** The listed skills the game takes, in order. A listed skill steers only the options that give it, so its family's other forms are not ranked. */
export function derivePriority(ordered: WishlistEntry[]): number[] {
  return [...new Set(ordered.slice(0, PRIORITIZED_SKILLS_MAX).map((w) => w.skillId))];
}

export type DeckPrediction = Pick<RunPlan, 'pred' | 'parentGains' | 'inherited' | 'rawFinalMean' | 'rawFinalSd' | 'finalMean' | 'finalSd' | 'statChances' | 'purchases' | 'skillRating' | 'statCaps' | 'rank'>;

function preparePrediction(input: RunInput, ctx: Ctx) {
  const parentGains = input.parentSparks.map(gainsOfParentSparks);
  const inherited = perStat((_, i) => inheritedFromParents(parentGains, i, ctx.settings));
  const goal = goalWithTargets(input.goal, input.targets.filter((t) => goalFamily(t.id, ctx.data) === t.id));
  return { parentGains, inherited, goalTargets: [...goal.required, ...goal.preferred].map((t) => resolveTarget(t.id, ctx.data)).filter((t): t is Target => !!t) };
}

const canonicalDeck = <T extends { card: Card; lb: number }>(deck: T[]): T[] => deck.slice().sort((a, b) => a.card.id - b.card.id || a.lb - b.lb);

/** Independent of the prioritized list, so one prediction serves every list order tried. */
function predictCandidateStats(deck: { card: Card; lb: number }[], ctx: Ctx, expectedLosses: number) {
  return predictDeck(deck, ctx.trainee, ctx.races, ctx.settings.focus, expectedLosses, ctx.data.model, ctx.settings, ctx.fansBefore ?? (() => 0));
}

function predictCandidate(deck: { card: Card; lb: number }[], input: RunInput, ctx: Ctx, apt: Aptitudes, pred: Prediction, prepared: ReturnType<typeof preparePrediction>) {
  const { settings, trainee } = ctx;
  const fansBefore = ctx.fansBefore ?? (() => 0);
  const stars = clampStars(trainee, input.traineeStars);
  const { parentGains, inherited, goalTargets } = prepared;
  const rawFinalMean = perStat((_, i) => pred.finalMean[i] + inherited[i].total + settings.raceScenarioSparkStats[i]!);
  const caps = SCENARIO_STAT_CAPS[settings.scenarioId];
  const cap = caps && perStat((_, i) => Math.round(caps[i] + inherited[i].uncap));
  const statCaps: StatCaps | null = caps && cap ? { cap, uncap: perStat((_, i) => cap[i] - caps[i]),
    capped: perStat((_, i) => displayedStat(rawFinalMean[i]) > cap[i]) } : null;
  const rawFinalSd = perStat((_, i) => Math.sqrt(pred.sd[i] ** 2 + inherited[i].variance));
  const purchases = estimatePurchases(deck, goalTargets, ctx);
  const skillRating = estimateSkillRating(deck, ctx, pred.sp, apt);
  // Fan thresholds follow the character's own aptitude table, not the aptitudes after inheritance.
  const uniqueLevel = trainee ? uniqueSkillLevel(stars, trainee.aptitudes, fansBefore, settings) : 0;
  const skillPoints = skillPointsOf(skillRating.score, trainee, stars, uniqueLevel);
  return { pred, parentGains, inherited, rawFinalMean, rawFinalSd, purchases, skillRating, statCaps, uniqueLevel, skillPoints };
}

function goalStatsOf(prediction: ReturnType<typeof predictCandidate>, settings: Settings): GoalStats {
  return { rawMean: prediction.rawFinalMean, sd: prediction.rawFinalSd, caps: prediction.statCaps?.cap, rawUnits: true,
    skillPoints: prediction.skillPoints, skillSd: settings.skillScoreSd };
}

/** Display summaries are only needed after selecting a deck. */
function finishPrediction(prediction: ReturnType<typeof predictCandidate>, input: RunInput, ctx: Ctx, pSS: number): DeckPrediction {
  const { uniqueLevel, skillPoints: _skillPoints, ...base } = prediction;
  const { rawFinalMean, rawFinalSd, statCaps, skillRating } = base;
  const { data, settings, trainee } = ctx;
  const masses = perStat((_, i) => statMasses(rawFinalMean[i], rawFinalSd[i], statCaps?.cap[i], true));
  const moments = perStat((_, i) => statMoments(masses[i]));
  const finalMean = perStat((_, i) => moments[i].mean), finalSd = perStat((_, i) => moments[i].sd);
  const statChances = perStat((_, i) => ({ mid: Math.min(1, moments[i].above(BLUE_STAR_BANDS.mid)), high: Math.min(1, moments[i].above(BLUE_STAR_BANDS.high)) }));
  const rank = { ...rankMoments(masses, skillRating.score, trainee, clampStars(trainee, input.traineeStars), uniqueLevel, data, settings), pSS };
  return { ...base, finalMean, finalSd, statChances, rank };
}

export function predictRunDeck(deck: { card: Card; lb: number }[], input: RunInput, ctx: Ctx, apt: Aptitudes, expectedLosses: number, prepared = preparePrediction(input, ctx)): DeckPrediction {
  const canonical = canonicalDeck(deck);
  const prediction = predictCandidate(canonical, input, ctx, apt, predictCandidateStats(canonical, ctx, expectedLosses), prepared);
  const basis = goalRankBands(goalStatsOf(prediction, ctx.settings), input.goal, ssThreshold(ctx.data.ranks), ctx.settings);
  return finishPrediction(prediction, input, ctx, basis.pSS);
}

const CHANCE_TIE_TEXT = `chances within ${GOAL_CHANCE_TIE * 100} points and ${GOAL_CHANCE_TIE_SHARE * 100}% of each other count as equal`;
function goalReason(withIt: GoalScore, without: GoalScore, chosen: boolean, byStats: boolean, settings: Settings): string {
  if (withIt.count !== without.count) {
    return `${chosen ? 'it' : 'the deck with it'} can meet ${withIt.count} of ${withIt.total} parent goal parts against ${without.count} ${chosen ? 'without it' : 'for this one'}`;
  }
  const percent = (p: number, extra: number) => p === 0 ? '0%' : p < 0.00001 ? '<0.001%' : `${(p * 100).toFixed((p < 0.001 ? 3 : p < 0.01 ? 2 : 1) + extra)}%`;
  const chance = (s: GoalScore, extra: number) => {
    const low = percent(s.probability, extra), high = percent(s.upperProbability, extra);
    return low === high ? low : `${low} to ${high}`;
  };
  let digits = 0;
  while (digits < 3 && chance(withIt, digits) === chance(without, digits)) digits++;
  const what = withIt.count === withIt.total ? 'parent goal chance' : `chance of meeting ${withIt.count} of ${withIt.total} parent goal parts`;
  const winner = chosen ? withIt : without, loser = chosen ? without : withIt;
  const decidedBy = byStats ? `; ${CHANCE_TIE_TEXT}, so stats decide`
    : winner.comparison <= loser.comparison ? `; preferred sparks decide within ${(settings.goalTieTolerance * 100).toLocaleString()}% of the best required chance` : '';
  return chosen ? `${what} ${chance(withIt, digits)} against ${chance(without, digits)} without it${decidedBy}`
    : `the ${what} with it is ${chance(withIt, digits)} against ${chance(without, digits)} for this deck${decidedBy}`;
}

/**
 * The deck option with the best parent goal chance, by the deck search's own measure, among those with as many cards
 * as the builder's pick; stats decide between chances that tie. The builder's pick stands, with its own note, when
 * every option has the same goal score and none has more stats.
 */
function goalChoice(options: DeckOption[], builderPick: { index: number; note: string | null }, evaluate: (entries: GoalDeckEntry[]) => { score: GoalScore; statPower: number }, settings: Settings, ctx: Ctx): { index: number; note: string | null } {
  if (options.length < 2) return builderPick;
  const cards = options[builderPick.index]!.result.deck.length;
  const scored = options.flatMap((o, i) => o.result.deck.length === cards ? [{ i, key: i === builderPick.index ? '0' : String(i + 1), ...evaluate(o.result.deck) }] : []);
  const same = (a: GoalScore, b: GoalScore) => a.count === b.count && a.comparison === b.comparison && a.preferred === b.preferred;
  const winner = chooseDeck(scored, settings.goalTieTolerance);
  if (winner.i === builderPick.index && scored.every((c) => same(c.score, scored[0]!.score))) return builderPick;
  const linkedWins = !!options[winner.i]!.linked;
  const rivals = scored.filter((c) => !!options[c.i]!.linked !== linkedWins);
  if (!rivals.length) return { index: winner.i, note: linkedWins ? linkedNote(options[winner.i]!, true, 'the deck without it would leave a slot empty', ctx) : builderPick.note };
  const rival = chooseDeck(rivals, settings.goalTieTolerance);
  const [withIt, without] = linkedWins ? [winner, rival] : [rival, winner];
  const statsBeat = (other: typeof winner) => goalChanceTied(winner.score, other.score) && winner.statPower > other.statPower && winner.score.comparison <= other.score.comparison;
  const byChance = chooseGoal(scored, settings.goalTieTolerance), passedOver = options[byChance.i]!.linked;
  const overLinked = linkedWins && passedOver && byChance.i !== winner.i && statsBeat(byChance)
    ? `; picked over ${passedOver.entry.card.name} for its stats, since their chances count as equal` : '';
  return { index: winner.i, note: linkedNote(options[withIt.i]!, linkedWins, goalReason(withIt.score, without.score, linkedWins, statsBeat(rival), settings) + overLinked, ctx) };
}

/** Plan the whole run: schedule, deck, prediction, rank estimate and prioritized skills. Pure; the app memoizes it. */
export function planRun(input: RunInput, settings: Settings, inventory: Inventory, data: Data, options: RunOptions = {}): RunPlan {
  const traineeCard = input.traineeCardId != null ? data.charByCardId.get(input.traineeCardId) ?? null : null;
  const stars = clampStars(traineeCard, input.traineeStars);
  const trainee = traineeCard ? traineeAt(traineeCard, stars) : null;
  const apt = trainee ? startingAptitudes(trainee.aptitudes, input.aptOverrides, input.pinkLineage) : traineeAptitudes(trainee, input.aptOverrides);
  const schedule = buildSchedule(data.races, apt, settings.winThreshold, new Map(Object.entries(input.raceOverrides)), racePopularityMap(data), goalRaces(traineeCard));
  const sum = scheduleSummary(schedule);
  const turns = totalTurns(data.model, settings);
  const activeTargets = input.targets.filter((t) => goalFamily(t.id, data) === t.id);
  const targets = activeTargets.map(({ id }) => resolveTarget(id, data)).filter((t): t is Target => !!t);
  const lineage = new Map<number, Lineage>();
  for (const t of targets) { const l = input.targetLineage[String(t.id)]; if (l && lineageCount(l) > 0) lineage.set(t.id, l); }
  const baseFans = estimateFans(schedule, [], settings);
  const fansBefore = (slot: number) => fansBeforeSlot(baseFans, slot);
  const runFields = { data, settings, races: sum.count + (SCENARIO_FINALE_FANS[settings.scenarioId]?.length ?? 0), totalTurns: turns, trainee, raceWins: raceWinChances(schedule), lineage };
  const baseCtx: Ctx = { ...runFields, priority: null, fansBefore, sources: prepareRunSources(runFields) };
  const preparedPrediction = preparePrediction(input, baseCtx);
  const { pool, unowned, ignoredIds, deckPool, borrowPool, pinnedIds } = selectablePools(input, settings, inventory, data);
  const ownedPinIds = pinnedIds.filter((id) => deckPool.some((p) => p.card.id === id));
  const build = { pinnedIds, borrowPool, borrowFromAll: input.borrowFromAll };
  const goal = goalWithTargets(input.goal, activeTargets);
  const required = new Set(goal.required.map((r) => r.id));
  /**
   * The search lists targets only; the deck shown is evaluated with the user's extras too (`display`), so the estimate
   * matches what they will type. Required targets that share events, or of which one ends a chain before another's event,
   * are tried in every order.
   */
  const listsFor = (entries: GoalDeckEntry[], ctx: Ctx, display: boolean) => {
    const candidates = wishlistCandidates(entries, targets, ctx, required);
    const derived = deriveOrder(candidates, goal);
    const contested = contestedRequired(derived);
    const orders = contested.length >= 2 && contested.length <= CONTESTED_REQUIRED_MAX ? permutations(contested).map((p) => withRequiredOrder(derived, p)) : [derived];
    return orders.map((base) => {
      const list = arrangePriorities(base, display ? input.addedExtras : [], PRIORITIZED_SKILLS_MAX, display);
      return { candidates, list, priority: derivePriority(list.listed) };
    });
  };
  const pink = pinkGoalsEstimate(apt, goal.pink, input.pinkLineage, settings.affinity, settings.pinkInspirationRates);
  const previous = options.previous?.flatMap((e) => {
    const card = data.cardById.get(e.id);
    if (!card) return [];
    const lb = e.borrowed ? BORROWED_LB : effectiveLb(inventory, card, settings.inventoryOverrides);
    return lb === null ? [] : [{ card, lb, borrowed: e.borrowed }];
  });
  const deckRules = () => goalDeckConstraints({ owned: deckPool, borrows: borrowPool, pinnedIds, borrowFromAll: input.borrowFromAll,
    traineeId: trainee?.charId ?? null });
  const retained = options.search === false && trainee && goal.blueStats.length > 0 && previous && deckRules()?.legal(previous) ? previous : undefined;
  const complete = (deck: { borrowed?: boolean }[]) => deck.filter((d) => !d.borrowed).length === DECK_SIZE - BORROWED_SLOTS && deck.filter((d) => d.borrowed).length === BORROWED_SLOTS;
  const deckCtx = (entries: GoalDeckEntry[]): Ctx => {
    const fans = estimateFans(schedule, canonicalDeck(entries), settings);
    return { ...baseCtx, fansBefore: (slot) => fansBeforeSlot(fans, slot) };
  };
  const isLinked = (e: GoalDeckEntry) => hasLinkedCard([e], settings);
  const pinsIn = (deck: GoalDeckEntry[]) => deck.filter((e) => pinnedIds.includes(e.card.id)).map((e) => e.card.id).sort().join();
  /** Legal decks with a linked card that keep the pins of `seed`: one per linked borrow, and one with an owned linked card. */
  const linkedSeeds = (rules: NonNullable<ReturnType<typeof deckRules>>, seed: GoalDeckEntry[]) => {
    const order = [...rules.owned.filter(isLinked), ...rules.owned.filter((e) => !isLinked(e))];
    const firstLegal = (borrows: (GoalDeckEntry | undefined)[]) => {
      for (const b of borrows) {
        const deck = rules.fill(order, b);
        if (rules.legal(deck) && hasLinkedCard(deck, settings) && pinsIn(deck) === pinsIn(seed)) return [deck];
      }
      return [];
    };
    const borrows = rules.borrows.length ? rules.borrows : [undefined];
    return [...borrows.filter((b) => b && isLinked(b)).flatMap((b) => firstLegal([b])), ...firstLegal(borrows.filter((b) => !b || !isLinked(b)))];
  };
  /** Decks to choose from when the page suggests one: the deck without a linked card first. */
  let deckChoices: DeckOption[] = [];
  let builderPick = { index: 0, note: null as string | null };
  let fallback = false;
  let initial = options.selection ? describeDeck(options.selection.map((e) => ({ card: data.cardById.get(e.id)!, lb: e.lb, borrowed: e.borrowed })), targets, baseCtx)
    : retained ? describeDeck(retained, targets, baseCtx) : null;
  if (!initial) {
    deckChoices = deckOptions(deckPool, targets, baseCtx, build);
    builderPick = builderChoice(deckChoices, targets, deckCtx);
    if (!complete(deckChoices[builderPick.index]!.result.deck)) {
      // The greedy build can miss a legal deck in a small inventory. The search's own rules find one whenever one exists.
      const rules = deckRules();
      const seed = rules?.legalSeeds.find(rules.legal);
      if (rules && seed) {
        fallback = true;
        const offerLinked = !!unlinkedShare(data.model, settings.scenarioId) && !hasLinkedCard(seed, settings);
        deckChoices = [{ result: describeDeck(seed, targets, baseCtx), linked: null }, ...(offerLinked ? linkedSeeds(rules, seed) : []).map((deck) =>
          ({ result: describeDeck(deck, targets, baseCtx), linked: { entry: deck.find(isLinked)!, step: -1, placement: '' } }))];
        builderPick = builderChoice(deckChoices, targets, deckCtx);
      }
    }
  }
  const issues: string[] = [];
  const suggested = (initial ?? deckChoices[builderPick.index]!.result).deck;
  const ownedCount = suggested.filter((d) => !d.borrowed).length;
  const borrowedCount = suggested.filter((d) => d.borrowed).length;
  if (!complete(suggested)) {
    issues.push(`Incomplete deck. Choose ${DECK_SIZE - BORROWED_SLOTS} owned cards from different characters and ${BORROWED_SLOTS} borrowed card. The current deck has ${ownedCount} owned and ${borrowedCount} borrowed.`);
  }
  const fullEvaluations = new Map<string, ReturnType<typeof evaluateDeck>>();
  const evaluateCandidate = (entries: GoalDeckEntry[], sampleCount = FINAL_GOAL_SAMPLES, display = false) => {
    if (sampleCount !== FINAL_GOAL_SAMPLES || display) return evaluateDeck(entries, sampleCount, display);
    const key = goalDeckKey(entries);
    const cached = fullEvaluations.get(key);
    if (cached) return cached;
    const evaluated = evaluateDeck(entries, sampleCount, display);
    fullEvaluations.set(key, evaluated);
    return evaluated;
  };
  function evaluateDeck(entries: GoalDeckEntry[], sampleCount: number, display: boolean) {
    const scoringEntries = canonicalDeck(entries);
    const fans = estimateFans(schedule, scoringEntries, settings);
    const candidateCtx: Ctx = { ...baseCtx, fansBefore: (slot) => fansBeforeSlot(fans, slot) };
    const pred = predictCandidateStats(scoringEntries, candidateCtx, sum.expectedLosses);
    const statPower = deckStatPower(scoringEntries, candidateCtx);
    const evaluated = listsFor(scoringEntries, candidateCtx, display).map(({ candidates, list, priority }, i) => {
      const ctx: Ctx = { ...candidateCtx, priority };
      const prediction = predictCandidate(scoringEntries, input, ctx, apt, pred, preparedPrediction);
      const goalStats = goalStatsOf(prediction, settings);
      const basis = goalRankBands(goalStats, goal, ssThreshold(data.ranks), settings, sampleCount);
      const forms = projectForms(prediction.purchases.forms, [...goal.required, ...goal.preferred].map((t) => prediction.purchases.targets.findIndex((p) => p.id === t.id)));
      const sources = goalSources(goal, forms, ctx);
      const score = scoreGoal(goal, sources, basis, pink, settings);
      return { key: String(i), score, statPower, value: { entries, ctx, fans, prediction, goalStats, basis, sources, candidates, list } };
    });
    // Shared outcomes, required star thresholds and fallback subsets use the same scorer as the deck search.
    const { key: _order, ...chosen } = chooseGoal(evaluated, 0);
    return chosen;
  }
  if (!initial) {
    const goalEstimated = !!trainee && goal.blueStats.length > 0 && !issues.length;
    const { index, note } = goalEstimated ? goalChoice(deckChoices, builderPick, (entries) => evaluateCandidate(entries, FINAL_GOAL_SAMPLES, true), settings, baseCtx) : builderPick;
    const picked = withNote(deckChoices[index]!, note);
    const keptPins = pinsIn(deckChoices[0]!.result.deck) ? ' with a linked card, keeping the pins of the first legal combination' : ' with a linked card';
    initial = fallback ? { ...picked, steps: [`The greedy build left a slot empty, so this deck is ${index === 0 ? 'the first legal combination of your cards' : `a legal combination of your cards${keptPins}`}.`, ...picked.steps] } : picked;
  }
  let chosen = evaluateCandidate(initial.deck, FINAL_GOAL_SAMPLES, true);
  let search: GoalSearchSummary | null = options.summary ?? null;
  if (options.search !== false && !options.selection && trainee && goal.blueStats.length && !issues.length) {
    const baseRanking = rankCards(deckPool, targets, traineeCoverage(targets, baseCtx), baseCtx);
    const borrowRanking = rankCards(borrowPool, targets, traineeCoverage(targets, baseCtx), baseCtx);
    const orders = (ranking: CardScore[]) => [ranking,
      ranking.slice().sort((a, b) => b.statPower + b.sp - a.statPower - a.sp),
      ...goal.blueStats.map((stat) => ranking.slice().sort((a, b) => b.stats[STATS.indexOf(stat)]! - a.stats[STATS.indexOf(stat)]!)),
      ...goal.required.map((r) => ranking.slice().sort((a, b) => (b.coverage.find((c) => c.target.id === r.id)?.spark ?? 0) - (a.coverage.find((c) => c.target.id === r.id)?.spark ?? 0)))];
    // An optimistic union can prove that no source exists, without mistaking a failed bounded search for proof.
    const optimistic = traineeCoverage(targets, baseCtx);
    for (const card of [...baseRanking, ...borrowRanking]) {
      optimistic.chars.add(card.card.charId);
      for (const [id, sources] of card.mine) optimistic.sources.set(id, [...(optimistic.sources.get(id) ?? []), ...sources]);
    }
    const allSources = evaluateSources(optimistic, targets, baseCtx).full;
    const unavailableWhiteIds = goal.required.filter((r) => !(allSources.get(r.id) ?? []).some((s) => s.pObtain > 0)).map((r) => r.id);
    const summarize = (found: GoalSearchResult<typeof chosen.value>): GoalSearchSummary =>
      ({ score: found.best.score, evaluated: found.evaluated, screened: found.screened, exhaustive: found.exhaustive, unavailableWhiteIds });
    const found = searchGoalDeck({ owned: deckPool, borrows: borrowPool, ownedOrders: orders(baseRanking), borrowOrders: orders(borrowRanking),
      seeds: [deckChoices[0]!.result.deck], candidates: deckChoices.map((o) => o.result.deck), pinnedIds, borrowFromAll: input.borrowFromAll, traineeId: trainee.charId,
      tolerance: settings.goalTieTolerance, budget: options.budget, evaluate: evaluateCandidate,
      explore: (entries) => { const { score, statPower } = evaluateCandidate(entries, EXPLORE_SAMPLES); return { score, statPower }; },
      screen: (entries) => { const { score, statPower } = evaluateCandidate(entries, SCREEN_SAMPLES); return { score, statPower }; },
      screenBudget: options.budget === undefined ? SCREENED_DECKS : options.budget * 8,
    });
    // Re-evaluate with the user's extras (display).
    if (found) { chosen = evaluateCandidate(found.best.value.entries, FINAL_GOAL_SAMPLES, true); search = summarize(found); }
  }
  const { entries, ctx, fans, goalStats, basis, sources, list } = chosen.value;
  const prediction = finishPrediction(chosen.value.prediction, input, ctx, basis.pSS);
  const deckResult = describeDeck(entries, targets, ctx);
  const existing = traineeCoverage(targets, ctx), ranking = rankCards(pool, targets, existing, ctx);
  const goalEstimate = evaluateParentGoal(goal, input.pinkLineage, apt, deckResult, ctx, goalStats, issues, basis, sources.forms);
  if (search) {
    deckResult.steps = [`Best deck found after fully evaluating ${search.evaluated} legal decks${search.screened ? ` and screening ${search.screened} decks with a cheaper estimate` : ''}${search.exhaustive ? '; every legal deck in this small pool was checked' : '; bounded search does not guarantee the global best'}.`,
      `Required goals come first. Preferred sparks on successful parents can decide within ${(settings.goalTieTolerance * 100).toLocaleString()}% of the best required chance found. ${CHANCE_TIE_TEXT[0]!.toUpperCase()}${CHANCE_TIE_TEXT.slice(1)}, and the deck with more stats is shown.`,
      ...pinnedIds.filter((id) => !deckResult.deck.some((e) => e.card.id === id)).map((id) => `${data.cardById.get(id)!.name} was not selected. Pins compete when slots or character restrictions prevent including them together.`)];
  } else deckResult.steps = retained ? ['Kept the displayed cards and updated their estimates for your current inputs.'] : initial.steps;
  const unlinked = unlinkedShare(data.model, settings.scenarioId);
  if (unlinked && !hasLinkedCard(deckResult.deck, settings)) deckResult.steps = [...deckResult.steps, `No ${SCENARIO_NAME[settings.scenarioId]} linked card is in the deck, so every card is estimated at ×${unlinked.stats.toFixed(2)} of its stats and ×${unlinked.sp.toFixed(2)} of its SP.`];
  return {
    search, goalEstimate, issues, trainee, apt, schedule, sum: { ...sum, expectedFans: fans.total }, fans, ctx, targets, pool, unowned, pinnedIds, ownedPinIds, ignoredIds, existing, ranking, deckResult,
    ...prediction, spCost: prediction.purchases.goalCost,
    priorities: list,
  };
}

/** Saved choices can outlive the data that describes them. Report them without removing their IDs. */
export function unavailableRunChoices(input: RunInput, data: Data) {
  return {
    trainee: input.traineeCardId !== null && !data.charByCardId.has(input.traineeCardId) ? input.traineeCardId : null,
    cards: input.pinnedIds.filter((id) => !data.cardById.has(id)),
    skills: [...new Set([
      ...input.targets.filter((t) => goalFamily(t.id, data) !== t.id).map((t) => t.id),
      ...Object.keys(input.targetLineage).map(Number).filter((id) => goalFamily(id, data) !== id),
      ...input.addedExtras.filter((id) => !data.skillById.has(id)),
    ])],
  };
}
