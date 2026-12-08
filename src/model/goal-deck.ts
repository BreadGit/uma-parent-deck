import type { Card } from '../types.ts';
import { chooseDeck, chooseGoal, type GoalScore } from './goal-objective.ts';
import { DECK_SIZE } from './rules.ts';
import { screenGoalDecks, SCREENED_DECKS, SEARCH_FINALISTS } from './goal-population.ts';

export interface GoalDeckEntry { card: Card; lb: number; borrowed?: boolean }
export interface GoalCandidate<T> { entries: GoalDeckEntry[]; key: string; score: GoalScore; statPower: number; value: T }
/**
 * `evaluated` counts decks scored at full fidelity. `screened` counts distinct decks given a cheaper estimate by local
 * exploration or population screening; a finalist evaluated afterwards is in both counts.
 */
export interface GoalSearchResult<T> { best: GoalCandidate<T>; candidates: GoalCandidate<T>[]; exhaustive: boolean; evaluated: number; screened: number }
export interface GoalSearchOptions<T> {
  owned: GoalDeckEntry[];
  borrows: GoalDeckEntry[];
  ownedOrders: GoalDeckEntry[][];
  borrowOrders: GoalDeckEntry[][];
  seeds?: GoalDeckEntry[][];
  /** Decks evaluated after the search, past its budget, so they compete without changing where it explores. */
  candidates?: GoalDeckEntry[][];
  pinnedIds: number[];
  borrowFromAll: boolean;
  traineeId: number | null;
  tolerance: number;
  evaluate: (entries: GoalDeckEntry[]) => { score: GoalScore; statPower: number; value: T };
  screen?: (entries: GoalDeckEntry[]) => { score: GoalScore; statPower: number };
  /** Lower-cost local exploration. Only fully evaluated finalists enter the result. */
  explore?: (entries: GoalDeckEntry[]) => { score: GoalScore; statPower: number };
  onProgress?: (result: GoalSearchResult<T>) => void;
  screenBudget?: number;
  budget?: number;
  size?: number;
}
const DEFAULT_BUDGET = 384;
const EXHAUSTIVE_NODE_LIMIT = 10000;
export const goalDeckKey = (entries: GoalDeckEntry[]) => entries.map((e) => `${e.borrowed ? 'b' : 'o'}:${e.card.id}:${e.lb}`).sort().join('|');

/** Shared constraints for search and retaining a displayed deck after edits. */
export function goalDeckConstraints(options: Pick<GoalSearchOptions<unknown>, 'owned' | 'borrows' | 'pinnedIds' | 'borrowFromAll' | 'traineeId' | 'size'>) {
  const size = options.size ?? DECK_SIZE, ownedSlots = size - Number(options.borrows.length > 0);
  const owned = options.owned.filter((e) => e.card.charId !== options.traineeId);
  const borrows = options.borrows.filter((e) => e.card.charId !== options.traineeId);
  const ownById = new Map(owned.map((e) => [e.card.id, e])), borrowById = new Map(borrows.map((e) => [e.card.id, e]));
  const pins = new Set(options.pinnedIds);
  const basicLegal = (entries: GoalDeckEntry[]) => entries.length === size && entries.filter((e) => !e.borrowed).length === ownedSlots
    && new Set(entries.map((e) => e.card.charId)).size === size && entries.every((e) => e.card.charId !== options.traineeId && (e.borrowed ? borrowById : ownById).get(e.card.id)?.lb === e.lb);
  type PinProfile = [pinned: number, ownedPinned: number];
  const pinProfile = (entries: GoalDeckEntry[]): PinProfile => {
    const own = entries.filter((e) => !e.borrowed && pins.has(e.card.id)).length;
    const borrowed = entries.find((e) => e.borrowed);
    return [own + Number(!!borrowed && pins.has(borrowed.card.id) && (!ownById.has(borrowed.card.id) || !options.borrowFromAll)), own];
  };
  const profileOrder = (a: PinProfile, b: PinProfile) => a[0] - b[0] || a[1] - b[1];
  const fill = (order: GoalDeckEntry[], borrowed?: GoalDeckEntry) => {
    const entries: GoalDeckEntry[] = borrowed ? [{ ...borrowed, borrowed: true }] : [];
    for (const e of order.slice().sort((a, b) => Number(pins.has(b.card.id)) - Number(pins.has(a.card.id)))) {
      if (entries.length === size) break;
      if (e.card.charId === options.traineeId || entries.some((x) => x.card.charId === e.card.charId)) continue;
      entries.push({ ...e, borrowed: false });
    }
    return entries;
  };
  // A borrow can consume a pinned character. Check all borrow choices before fixing the pin constraint.
  const legalSeeds = (borrows.length ? borrows : [undefined]).map((b) => fill(owned, b)).filter(basicLegal);
  if (!legalSeeds.length) return null;
  const bestPins = legalSeeds.map(pinProfile).sort((a, b) => profileOrder(b, a))[0]!;
  const legal = (entries: GoalDeckEntry[]) => basicLegal(entries) && profileOrder(pinProfile(entries), bestPins) === 0;
  return { size, ownedSlots, owned, borrows, ownById, borrowById, pins, borrowFromAll: options.borrowFromAll, fill, legalSeeds, bestPins, legal };
}

/**
 * Calls `visit` with each legal deck under `rules` until it returns true or the choices tried pass `nodeLimit`.
 * Returns whether it visited every legal deck.
 */
export function eachLegalDeck(rules: NonNullable<ReturnType<typeof goalDeckConstraints>>, visit: (deck: GoalDeckEntry[]) => boolean, nodeLimit = EXHAUSTIVE_NODE_LIMIT): boolean {
  const { ownedSlots, owned, borrows, ownById, pins, borrowFromAll, bestPins, legal } = rules;
  let nodes = 0, stopped = false;
  const chooseOwned = (entries: GoalDeckEntry[], pool: GoalDeckEntry[], count: number, done: (entries: GoalDeckEntry[]) => void, from = 0) => {
    if (stopped || ++nodes > nodeLimit) return;
    if (!count) { done(entries); return; }
    for (let i = from; i <= pool.length - count; i++) {
      const e = pool[i]!;
      if (!entries.some((x) => x.card.charId === e.card.charId)) chooseOwned([...entries, { ...e, borrowed: false }], pool, count - 1, done, i + 1);
      if (stopped || nodes > nodeLimit) break;
    }
  };
  for (const b of borrows.length ? borrows : [undefined]) {
    const borrowedPin = Number(!!b && pins.has(b.card.id) && (!ownById.has(b.card.id) || !borrowFromAll));
    if (bestPins[1] + borrowedPin !== bestPins[0]) continue;
    const eligible = owned.filter((e) => e.card.charId !== b?.card.charId);
    chooseOwned(b ? [{ ...b, borrowed: true }] : [], eligible.filter((e) => pins.has(e.card.id)), bestPins[1], (entries) => {
      chooseOwned(entries, eligible.filter((e) => !pins.has(e.card.id)), ownedSlots - bestPins[1], (deck) => { if (legal(deck) && visit(deck)) stopped = true; });
    });
    if (stopped || nodes > nodeLimit) break;
  }
  return !stopped && nodes <= nodeLimit;
}

/** Deterministic complete-deck search, exhaustive for small pools and bounded for normal inventories. */
export function searchGoalDeck<T>(options: GoalSearchOptions<T>) {
  const constraints = goalDeckConstraints(options);
  if (!constraints) return null;
  const { size, owned, borrows, ownById, borrowById, pins, fill, legalSeeds, legal } = constraints;
  const budget = options.budget ?? DEFAULT_BUDGET;
  const evaluated = new Map<string, GoalCandidate<T>>();
  const evaluate = (entries: GoalDeckEntry[], limit = budget) => {
    if (!legal(entries)) return;
    const key = goalDeckKey(entries);
    if (evaluated.has(key)) return evaluated.get(key)!;
    if (evaluated.size >= limit) return;
    const value = { entries, key, ...options.evaluate(entries) };
    evaluated.set(key, value);
    return value;
  };
  type ExploredDeck = Pick<GoalCandidate<T>, 'entries' | 'key' | 'score' | 'statPower'>;
  const explored = new Map<string, ExploredDeck>();
  const screenedKeys = new Set<string>();
  const explore = (entries: GoalDeckEntry[]) => {
    if (!options.explore) return evaluate(entries);
    if (!legal(entries)) return;
    const key = goalDeckKey(entries);
    if (explored.has(key)) return explored.get(key)!;
    if (explored.size >= budget) return;
    const value = { entries, key, ...options.explore(entries) };
    explored.set(key, value);
    screenedKeys.add(key);
    return value;
  };
  const visited: ReadonlyMap<string, ExploredDeck> = options.explore ? explored : evaluated;
  let exhaustive = false;
  {
    const all: GoalDeckEntry[][] = [];
    if (eachLegalDeck(constraints, (deck) => { all.push(deck); return all.length > budget; })) { all.forEach((entries) => evaluate(entries)); exhaustive = true; }
  }
  if (!exhaustive) {
    for (const seed of options.seeds ?? []) { evaluate(seed); explore(seed); }
    for (const order of options.ownedOrders) {
      let added = 0;
      for (const b of options.borrowOrders.flat().concat(borrows).filter((e, i, a) => a.findIndex((x) => x.card.id === e.card.id) === i)) {
        const seed = fill(order, b);
        if (legal(seed)) { explore(seed); if (++added === 2) break; }
      }
      if (!borrows.length) explore(fill(order));
    }
    if (!visited.size) explore(legalSeeds.find(legal)!);
    const shortlist = (orders: GoalDeckEntry[][], pool: GoalDeckEntry[]) => pool.length <= 16 ? pool : [...new Map([...Array.from({ length: 5 }, (_, i) => orders.flatMap((o) => o[i] ? [o[i]!] : [])).flat(), ...pool.filter((e) => pins.has(e.card.id))].map((e) => [e.card.id, e])).values()];
    const replacements = { owned: shortlist(options.ownedOrders, owned), borrow: shortlist(options.borrowOrders, borrows) };
    const expanded = new Set<string>();
    for (let pass = 0; pass < 3 && visited.size < budget; pass++) {
      const remaining = [...visited.values()].filter((c) => !expanded.has(c.key));
      const beam: ExploredDeck[] = [];
      for (let i = 0; i < 2 && remaining.length; i++) {
        // Explore both required-goal strength and the user's preferred-skill tradeoff.
        const best = chooseGoal(remaining, i === 0 ? 0 : options.tolerance); beam.push(best); remaining.splice(remaining.indexOf(best), 1);
      }
      if (!beam.length) break;
      // Interleave slots and alternatives so a budget cannot spend every evaluation on the first slot.
      for (const current of beam) expanded.add(current.key);
      const width = Math.max(replacements.owned.length, replacements.borrow.length);
      const roundLimit = Math.floor(budget * (pass + 1) / 3);
      neighbors: for (let n = 0; n < width; n++) for (let slot = 0; slot < size; slot++) for (const current of beam) {
        if (visited.size >= roundLimit) break neighbors;
        const old = current.entries[slot]!, replacement = (old.borrowed ? replacements.borrow : replacements.owned)[n];
        if (replacement) explore(current.entries.map((e, i) => i === slot ? { ...replacement, borrowed: old.borrowed } : e));
      }
      // Swapping which card is borrowed can upgrade an owned LB without changing the six characters.
      for (const current of beam) {
        const b = current.entries.find((e) => e.borrowed);
        if (!b) continue;
        for (const e of current.entries.filter((e) => !e.borrowed)) {
          const up = borrowById.get(e.card.id), own = ownById.get(b.card.id);
          if (up && own) explore(current.entries.map((x) => x === e ? { ...up, borrowed: true } : x === b ? { ...own, borrowed: false } : x));
        }
      }
    }
    const remaining = [...explored.values()];
    for (let i = 0; i < SEARCH_FINALISTS && remaining.length; i++) {
      const best = chooseGoal(remaining, options.tolerance);
      evaluate(best.entries);
      remaining.splice(remaining.indexOf(best), 1);
    }
  }
  /** The search steers by the best chance; only the deck it returns takes stats into account between tied chances. */
  const result = (choose = chooseGoal): GoalSearchResult<T> => {
    const candidates = [...evaluated.values()];
    return { best: choose(candidates, options.tolerance), candidates, exhaustive, evaluated: candidates.length, screened: screenedKeys.size };
  };
  if (!exhaustive && options.screen) {
    const initial = result();
    options.onProgress?.(initial);
    const screened = new Map<string, ExploredDeck>();
    const screen = (entries: GoalDeckEntry[]) => {
      const key = goalDeckKey(entries);
      let candidate = screened.get(key);
      if (!candidate) {
        candidate = { entries, key, ...options.screen!(entries) };
        screened.set(key, candidate);
        screenedKeys.add(key);
      }
      return candidate;
    };
    const exploration = screenGoalDecks({ ...options, owned, borrows, legal, fill, key: goalDeckKey,
      screen,
      seeds: [...(options.seeds ?? []), initial.best.entries], budget: options.screenBudget ?? SCREENED_DECKS });
    for (const entries of exploration.finalists) evaluate(entries, budget + SEARCH_FINALISTS);
    // A late population winner may never have had its best single-card replacement sampled.
    // Screen its complete legal neighborhood, then check a bounded set at full fidelity.
    const current = result().best;
    const neighbors = new Map<string, ExploredDeck>();
    const consider = (entries: GoalDeckEntry[]) => {
      if (!legal(entries) || evaluated.has(goalDeckKey(entries))) return;
      const candidate = screen(entries);
      neighbors.set(candidate.key, candidate);
    };
    for (let slot = 0; slot < size; slot++) {
      const old = current.entries[slot]!;
      for (const replacement of old.borrowed ? borrows : owned) {
        consider(current.entries.map((e, i) => i === slot ? { ...replacement, borrowed: old.borrowed } : e));
      }
    }
    const borrowed = current.entries.find((e) => e.borrowed);
    if (borrowed) for (const entry of current.entries.filter((e) => !e.borrowed)) {
      const up = borrowById.get(entry.card.id), own = ownById.get(borrowed.card.id);
      if (up && own) consider(current.entries.map((e) => e === entry ? { ...up, borrowed: true } : e === borrowed ? { ...own, borrowed: false } : e));
    }
    const remaining = [...neighbors.values()];
    for (let i = 0; i < SEARCH_FINALISTS && remaining.length; i++) {
      const best = chooseGoal(remaining, options.tolerance);
      evaluate(best.entries, budget + 2 * SEARCH_FINALISTS);
      remaining.splice(remaining.indexOf(best), 1);
    }
  }
  for (const entries of options.candidates ?? []) evaluate(entries, Infinity);
  return { ...result(chooseDeck), legal };
}
