import { isGold, type Card, type Character, type Data, type StatValues } from '../types.ts';
import type { Settings } from '../settings.ts';
import { cardFocusMultipliers, focusedCardStats, hasLinkedCard, raceBonusSp, runContribution, unlinkedShare, type Contribution } from './stats.ts';
import { BORROWED_SLOTS, DECK_SIZE, SCENARIO_NAME } from './rules.ts';
import type { GoalDeckEntry } from './goal-deck.ts';
import { sourceOwner, sourcePlaceText } from './source-names.ts';
import type { RaceWins } from './races.ts';
import type { PreparedRunSources } from './run-sources.ts';
import { bestOption, hasWhiteSpark, isDebuff, cardSourcesForTarget, combineSources, purchasedOwnership, eventSources, type EventRef, type EventSource, isChoiceSource, lineageSources, lineageCount, pruneConflicts, scenarioCompletionSources, scenarioOptions, scenarioSources, sparkChance, type Blocker, type ChainRef, isEventSource, traineeEventSources, traineeSources, type Conflict, type Lineage, type Ownership, type ScenarioOption, type SkillSource, type Target } from './sparks.ts';

/** Everything a run evaluation needs besides the cards. */
export interface Ctx {
  data: Data;
  settings: Settings;
  races: number;                 // total completed races, including scenario finales
  totalTurns: number;
  trainee: Character | null;
  raceWins: RaceWins;            // win chance per agenda race, for the trainee's secret events
  lineage: Map<number, Lineage>; // by target id
  priority: number[] | null;     // listed skill ids in order, including every family form. Null: no list calculated yet; []: no listed skills.
  fansBefore?: (slot: number) => number; // for fan-scaled unique effects
  sources?: PreparedRunSources; // shared only by candidates of the same plan
}
/** A Ctx with no agenda, lineage or priority unless given; for tests and scripts. */
export function makeCtx(base: Pick<Ctx, 'data' | 'settings' | 'races' | 'totalTurns' | 'trainee'> & Partial<Ctx>): Ctx {
  return { raceWins: new Map(), lineage: new Map(), priority: null, ...base };
}
/** Everything already in play for the run: non-scenario sources per target, which characters are present, and the cards. */
export interface Existing { sources: Map<number, SkillSource[]>; chars: Set<number>; cards: { card: Card; lb: number }[] }
const cloneExisting = (e: Existing): Existing => ({ sources: new Map([...e.sources].map(([k, v]) => [k, v.slice()])), chars: new Set(e.chars), cards: e.cards.slice() });
/** Mutates `e`, which must own its source arrays. */
function addInPlace(e: Existing, add: Map<number, SkillSource[]>, card: Card, lb: number): Existing {
  for (const [t, ss] of add) e.sources.set(t, [...(e.sources.get(t) ?? []), ...ss]);
  e.chars.add(card.charId);
  e.cards.push({ card, lb });
  return e;
}
const addTo = (e: Existing, add: Map<number, SkillSource[]>, card: Card, lb: number): Existing => addInPlace(cloneExisting(e), add, card, lb);
/** Non-target choice-gated options that could outrank a target in the prioritized list. */
function blockersOf(e: Existing, targets: Target[], ctx: Ctx, options: ScenarioOption[]): Blocker[] {
  const { families, traineeBlockers } = memoOf(ctx, targets);
  const out: Blocker[] = [];
  for (const o of options) if (!families.has(o.skillId)) out.push({ skillId: o.skillId, event: o.event });
  for (const { card } of e.cards) for (const s of eventSources(card, ctx.settings, ctx.data)) if (isChoiceSource(s) && !families.has(s.skillId)) out.push({ skillId: s.skillId, event: s.event });
  out.push(...traineeBlockers);
  return out;
}

/** Adds the scenario's options and completion reward, and enforces one option per event by prioritized order. */
export function evaluate(e: Existing, targets: Target[], ctx: Ctx): { full: Map<number, SkillSource[]>; map: Map<number, SkillSource[]>; sparks: Map<number, number>; conflicts: Conflict[] } {
  const { full, map, conflicts } = resolveCoverage(e, targets, ctx);
  const sparks = new Map(targets.map((t) => [t.id, hasWhiteSpark(t) ? sparkChance(purchasedOwnership(t, combineSources(map.get(t.id) ?? [])), ctx.settings, lineageCount(ctx.lineage.get(t.id) ?? [])) : 0]));
  return { full, map, sparks, conflicts };
}
function resolveCoverage(e: Existing, targets: Target[], ctx: Ctx) {
  const full = new Map<number, SkillSource[]>();
  const options = scenarioOptions(ctx.data, ctx.settings, e.chars);
  for (const t of targets) full.set(t.id, [...(e.sources.get(t.id) ?? []), ...scenarioSources(t, options, ctx.data, ctx.settings), ...(ctx.sources?.completion(t) ?? scenarioCompletionSources(t, ctx.data, ctx.settings))]);
  const { map, conflicts } = pruneConflicts(full, ctx.priority, blockersOf(e, targets, ctx, options), ctx.settings, targets);
  return { full, map, conflicts };
}
const total = (m: Map<number, number>) => [...m.values()].reduce((a, b) => a + b, 0);

export interface Coverage { target: Target; sources: SkillSource[]; own: Ownership; spark: number; marginal: number }
export interface CardScore {
  card: Card;
  lb: number;
  stats: StatValues;    // contribution at the chosen race count
  sp: number;           // the card's own SP and the Events skill points its Race Bonus adds
  statPower: number;    // the sum of focusedCardStats: what the card adds to the final stats
  source: Contribution['source'];
  runs?: number;
  coverage: Coverage[];
  sparkValue: number;   // Σ spark chance over targets (card alone)
  marginalValue: number; // Σ spark gain over what is already covered
  score: number;
  borrowed?: boolean;    // the friend's card
  mine: Map<number, SkillSource[]>; // the card's own non-scenario sources per target
}

export function traineeCoverage(targets: Target[], ctx: Ctx): Existing {
  const sources = new Map<number, SkillSource[]>();
  for (const t of targets) sources.set(t.id, ctx.sources?.trainee(t).slice() ?? [
    ...(ctx.trainee ? traineeSources(ctx.trainee, t, ctx.data, ctx.settings, ctx.raceWins) : []),
    ...lineageSources(t, ctx.lineage.get(t.id), ctx.settings),
  ]);
  return { sources, chars: new Set(ctx.trainee ? [ctx.trainee.charId] : []), cards: [] };
}

/** Per-context memo of what does not change within one plan: each card's sources per target, and the trainee's blockers. */
interface CtxMemo { targets: Target[]; mines: Map<string, Map<number, SkillSource[]>>; families: Set<number>; traineeBlockers: Blocker[] }
const ctxMemos = new WeakMap<Ctx, CtxMemo>();
function memoOf(ctx: Ctx, targets: Target[]): CtxMemo {
  let m = ctxMemos.get(ctx);
  if (!m || m.targets !== targets) {
    const families = new Set(targets.flatMap((t) => [...t.familyIds]));
    const traineeBlockers: Blocker[] = [];
    if (ctx.trainee) for (const s of traineeEventSources(ctx.trainee, ctx.raceWins, ctx.settings, ctx.data)) if (isChoiceSource(s) && !families.has(s.skillId)) traineeBlockers.push({ skillId: s.skillId, event: s.event });
    m = { targets, mines: new Map(), families, traineeBlockers };
    ctxMemos.set(ctx, m);
  }
  return m;
}
/** The arrays are shared through each deck entry's `mine`, so readers spread them rather than mutate. */
function minesOf(card: Card, lb: number, targets: Target[], ctx: Ctx): Map<number, SkillSource[]> {
  const memo = memoOf(ctx, targets);
  const key = `${card.id}:${lb}`;
  let mine = memo.mines.get(key);
  if (mine) return mine;
  mine = new Map<number, SkillSource[]>();
  for (const t of targets) {
    const sources = ctx.sources?.card(card, lb, t) ?? cardSourcesForTarget(card, lb, t, ctx.races, ctx.totalTurns, ctx.data, ctx.settings);
    if (sources.length) mine.set(t.id, sources);
  }
  memo.mines.set(key, mine);
  return mine;
}
/**
 * Unique effects that depend on the deck or the agenda are evaluated against `others` and `ctx.fansBefore`. A deck
 * with open slots is scored as if the scenario's linked card joins it, unless `asIs`. SP includes the Events skill
 * points the card's Race Bonus adds.
 */
function statsOf(card: Card, lb: number, ctx: Ctx, others: { card: Card; lb: number }[], asIs = false): { contrib: Contribution; stats: StatValues; statPower: number; sp: number } {
  const deck = [...others, { card, lb }];
  const linked = (!asIs && deck.length < DECK_SIZE) || hasLinkedCard(deck, ctx.settings);
  const { reference: contrib, stats, sp } = runContribution(card, lb, deck, ctx.races, ctx.data.model, ctx.settings, ctx.fansBefore, linked);
  const statPower = focusedCardStats(stats, ctx.settings.focus, ctx.data.model, ctx.settings.scenarioId).reduce((a, b) => a + b, 0);
  return { contrib, stats, statPower, sp: sp + raceBonusSp(card, lb, ctx.races, ctx.data.model, ctx.settings.scenarioId) };
}

export function scoreCard(card: Card, lb: number, targets: Target[], existing: Existing, ctx: Ctx): CardScore {
  const { contrib, stats, statPower, sp } = statsOf(card, lb, ctx, existing.cards);
  const mine = minesOf(card, lb, targets, ctx);
  const alone = evaluate({ sources: mine, chars: new Set([card.charId]), cards: [{ card, lb }] }, targets, ctx);
  const before = evaluate(existing, targets, ctx);
  const after = evaluate(addTo(existing, mine, card, lb), targets, ctx);
  const coverage: Coverage[] = [];
  let sparkValue = 0, marginalValue = 0;
  for (const t of targets) {
    const sources = alone.map.get(t.id) ?? [];
    if (!sources.length) continue;
    const spark = alone.sparks.get(t.id) ?? 0;
    const marginal = Math.max(0, (after.sparks.get(t.id) ?? 0) - (before.sparks.get(t.id) ?? 0));
    coverage.push({ target: t, sources, own: combineSources(sources), spark, marginal });
    sparkValue += spark;
    marginalValue += marginal;
  }
  return { card, lb, stats, sp, statPower, source: contrib.source, runs: contrib.runs, coverage, sparkValue, marginalValue, score: marginalValue, mine };
}

const cmp = (a: CardScore, b: CardScore) => (b.marginalValue - a.marginalValue) || (b.statPower - a.statPower) || (b.sp - a.sp);

export function rankCards(pool: { card: Card; lb: number }[], targets: Target[], existing: Existing, ctx: Ctx): CardScore[] {
  return pool.map((p) => scoreCard(p.card, p.lb, targets, existing, ctx)).sort(cmp);
}

export interface DeckResult { deck: CardScore[]; steps: string[]; coverage: Map<number, SkillSource[]>; sparks: Map<number, number>; conflicts: Conflict[] }

type Entry = Pick<CardScore, 'card' | 'lb' | 'mine'>;
/** Resolve purchase sources once, without computing a card ranking for every available skill. */
export function purchaseCoverage(entries: { card: Card; lb: number }[], targets: Target[], ctx: Ctx): Map<number, SkillSource[]> {
  const sources = entries.map((e) => ({ ...e, mine: minesOf(e.card, e.lb, targets, ctx) }));
  return resolveCoverage(stateOf(sources, targets, ctx), targets, ctx).map;
}
/** `asIs` scores an incomplete deck without the linked card it lacks, as the prediction does. */
export function deckStatPower(entries: { card: Card; lb: number }[], ctx: Ctx, asIs = false): number {
  return entries.reduce((sum, e, i) => sum + statsOf(e.card, e.lb, ctx, entries.filter((_, j) => i !== j), asIs).statPower, 0);
}
export function describeDeck(entries: { card: Card; lb: number; borrowed?: boolean }[], targets: Target[], ctx: Ctx): DeckResult {
  const sourceEntries = entries.map((e) => ({ ...e, mine: minesOf(e.card, e.lb, targets, ctx) }));
  const deck = sourceEntries.map((e, i) => ({ ...scoreCard(e.card, e.lb, targets, stateOf(sourceEntries.filter((_, j) => i !== j), targets, ctx), ctx), borrowed: e.borrowed }));
  const { map: coverage, sparks, conflicts } = evaluate(stateOf(deck, targets, ctx), targets, ctx);
  return { deck, coverage, sparks, conflicts, steps: [] };
}
function stateOf(entries: Entry[], targets: Target[], ctx: Ctx): Existing {
  const e = traineeCoverage(targets, ctx);
  for (const x of entries) addInPlace(e, x.mine, x.card, x.lb);
  return e;
}
function deckValue(entries: Entry[], targets: Target[], ctx: Ctx): { sparks: number; stats: number } {
  const stats = deckStatPower(entries, ctx);
  return { sparks: total(evaluate(stateOf(entries, targets, ctx), targets, ctx).sparks), stats };
}
/** Refresh contributions after the deck changes, including effects on cards that stayed in it. */
function refreshStats(deck: CardScore[], ctx: Ctx): void {
  deck.forEach((d, i) => {
    const { contrib, ...stats } = statsOf(d.card, d.lb, ctx, deck.filter((_, j) => j !== i));
    Object.assign(d, stats, { source: contrib.source, runs: contrib.runs });
  });
}
const betterValue = (a: { sparks: number; stats: number }, b: { sparks: number; stats: number }) => a.sparks > b.sparks + 1e-9 || (Math.abs(a.sparks - b.sparks) <= 1e-9 && a.stats > b.stats + 1e-6);
/** What the deck notes call `statPower`. */
const statPowerName = (ctx: Ctx) => cardFocusMultipliers(ctx.settings.focus, ctx.data.model, ctx.settings.scenarioId) ? 'focus-weighted stats' : 'stats';
/** A finished deck's value as the prediction sees it: more cards first, then expected sparks, then stat power. */
interface Outcome { cards: number; sparks: number; stats: number }
function outcomeOf(entries: GoalDeckEntry[], targets: Target[], ctx: Ctx): Outcome {
  const withMine = entries.map((e) => ({ ...e, mine: minesOf(e.card, e.lb, targets, ctx) }));
  return { cards: entries.length, sparks: total(evaluate(stateOf(withMine, targets, ctx), targets, ctx).sparks), stats: deckStatPower(entries, ctx, true) };
}
const betterOutcome = (a: Outcome, b: Outcome) => a.cards > b.cards || (a.cards === b.cards && betterValue(a, b));
const isLinkedCard = (card: Card, ctx: Ctx) => hasLinkedCard([{ card }], ctx.settings);
/** A deck the builder considered. `linked` is the scenario's linked card as placed: its step index (−1 when its note goes at the end) and how it got its slot. */
export interface DeckOption { result: DeckResult; linked: { entry: GoalDeckEntry; step: number; placement: string } | null }
/** The note for the linked card of `option`, chosen or not, for the given reason. */
export function linkedNote(option: DeckOption, chosen: boolean, reason: string, ctx: Ctx): string {
  const { entry, placement } = option.linked!;
  const name = `${entry.card.name} (LB${entry.lb})${entry.borrowed ? ', borrowed' : ''}`;
  if (!chosen) return `${name}: not chosen, since ${reason}`;
  const share = unlinkedShare(ctx.data.model, ctx.settings.scenarioId)!;
  return `${name}: ${placement ? `${placement}; ` : ''}with this ${SCENARIO_NAME[ctx.settings.scenarioId]} linked card no card is estimated at ×${share.stats.toFixed(2)} of its stats and ×${share.sp.toFixed(2)} of its SP (${reason})`;
}
function builderReason(withIt: Outcome, without: Outcome, chosen: boolean, ctx: Ctx): string {
  const sparks = (withIt.sparks - without.sparks) * 100, stats = withIt.stats - without.stats;
  const sign = (x: number) => (x < 0 ? '−' : '+');
  const sparkText = Math.abs(sparks) > 1e-7 ? `${sign(sparks)}${Math.abs(sparks) < 0.05 ? '<0.1' : Math.abs(sparks).toFixed(1)}% expected sparks, ` : '';
  const change = `${sparkText}${sign(stats)}${Math.abs(stats).toFixed(0)} ${statPowerName(ctx)}`;
  if (chosen) return `${change} over the deck without it`;
  return withIt.cards < without.cards ? 'the deck with it would leave a slot empty' : `the deck with it would change this one by ${change}`;
}
/**
 * The option the builder's own order prefers: more cards, then expected sparks, then stat power, each deck
 * scored in `deckCtx(deck)`. The first option is the deck without a linked card; `note` explains the best linked one.
 */
export function builderChoice(options: DeckOption[], targets: Target[], deckCtx: (entries: GoalDeckEntry[]) => Ctx): { index: number; note: string | null } {
  if (options.length < 2) return { index: 0, note: null };
  const outcomes = options.map((o) => outcomeOf(o.result.deck, targets, deckCtx(o.result.deck)));
  let best = 1;
  for (let i = 2; i < options.length; i++) if (betterOutcome(outcomes[i]!, outcomes[best]!)) best = i;
  const chosen = betterOutcome(outcomes[best]!, outcomes[0]!);
  const ctx = deckCtx(options[best]!.result.deck);
  return { index: chosen ? best : 0, note: linkedNote(options[best]!, chosen, builderReason(outcomes[best]!, outcomes[0]!, chosen, ctx), ctx) };
}
/** The option's deck with `note` in its linked card's step, or at the end. */
export function withNote(option: DeckOption, note: string | null): DeckResult {
  if (!note) return option.result;
  const step = option.linked?.step ?? -1;
  return { ...option.result, steps: step < 0 ? [...option.result.steps, note] : option.result.steps.map((s, i) => (i === step ? note : s)) };
}
const why = (cs: CardScore, ctx: Ctx) => (cs.marginalValue > 0
  ? `+${(cs.marginalValue * 100).toFixed(1)}% expected sparks (${cs.coverage.filter((c) => c.marginal > 0).map((c) => c.target.name).join(', ')})`
  : `no uncovered targets left; best stat stick (+${cs.statPower.toFixed(0)} ${statPowerName(ctx)})`);

export interface BuildOptions {
  pinnedIds: number[];
  borrowPool?: { card: Card; lb: number }[]; // empty means no friend's slot
  borrowFromAll?: boolean;
}
type Slot = 'owned' | 'borrow';
type PinReason = 'same character' | 'outscored' | 'trainee';

/**
 * Greedy deck builder for the owned slots and the friend's slot. When its deck has no linked card for the scenario, it
 * builds again around each usable one and keeps the best finished deck by the builder's own order.
 */
export function buildDeck(pool: { card: Card; lb: number }[], targets: Target[], ctx: Ctx, options: BuildOptions): DeckResult {
  const decks = deckOptions(pool, targets, ctx, options);
  const { index, note } = builderChoice(decks, targets, () => ctx);
  return withNote(decks[index]!, note);
}

/** The greedy deck, then, when it has no linked card and the scenario has an unlinked share, a build around each usable linked card. */
export function deckOptions(pool: { card: Card; lb: number }[], targets: Target[], ctx: Ctx, options: BuildOptions): DeckOption[] {
  const plain: DeckOption = { result: buildGreedy(pool, targets, ctx, options, null)!.result, linked: null };
  if (!unlinkedShare(ctx.data.model, ctx.settings.scenarioId) || hasLinkedCard(plain.result.deck, ctx.settings)) return [plain];
  const linkedIds = new Set([...pool, ...(options.borrowPool ?? [])].filter((p) => isLinkedCard(p.card, ctx)).map((p) => p.card.id));
  return [plain, ...[...linkedIds].flatMap((id) => {
    const built = buildGreedy(pool, targets, ctx, options, id);
    return built?.linked ? [{ result: built.result, linked: built.linked }] : [];
  })];
}

/**
 * `linkedId` takes a slot the pins leave: an owned slot if it is owned and one is open, else the friend's slot. Null
 * when it cannot; otherwise `linked` is the entry as placed and `step` its index in the steps.
 */
function buildGreedy(pool: { card: Card; lb: number }[], targets: Target[], ctx: Ctx, options: BuildOptions, linkedId: number | null): { result: DeckResult; linked?: NonNullable<DeckOption['linked']> } | null {
  const { pinnedIds, borrowPool = [], borrowFromAll = false } = options;
  const ownedSlots = borrowPool.length ? DECK_SIZE - BORROWED_SLOTS : DECK_SIZE;
  let existing = traineeCoverage(targets, ctx);
  const deck: CardScore[] = [];
  const steps: string[] = [];
  const usedChars = new Set<number>();
  if (ctx.trainee) usedChars.add(ctx.trainee.charId);
  const ownedOpen = () => deck.filter((d) => !d.borrowed).length < ownedSlots;
  const borrowOpen = () => borrowPool.length > 0 && !deck.some((d) => d.borrowed);
  const add = (cs: CardScore, note: string) => {
    deck.push(cs); usedChars.add(cs.card.charId);
    existing = addTo(existing, cs.mine, cs.card, cs.lb);
    steps.push(`${cs.card.name} (LB${cs.lb})${cs.borrowed ? ', borrowed' : ''}: ${note}`);
  };
  const free = (p: { card: Card }) => !usedChars.has(p.card.charId);
  const score = (p: { card: Card; lb: number }, borrowed: boolean): CardScore => ({ ...scoreCard(p.card, p.lb, targets, existing, ctx), borrowed });

  // 1. Pins, best marginal gain first. An unowned pin can only be the friend's card; once the owned slots are full,
  // leftover owned pins compete for it too unless `borrowFromAll`.
  const owned = new Map(pool.map((p) => [p.card.id, p]));
  const borrowable = new Map(borrowPool.map((p) => [p.card.id, p]));
  const pins = pinnedIds.map((id) => owned.get(id) ?? borrowable.get(id)).filter((x): x is { card: Card; lb: number } => !!x);
  const isOwnedPin = (p: { card: Card }) => owned.has(p.card.id);
  const chosen = new Set<number>();
  let pinnedBorrow = false;
  let linked: NonNullable<DeckOption['linked']> | undefined;
  const placeLinked = () => {
    if (linkedId === null || chosen.has(linkedId)) return;
    const borrowed = !owned.has(linkedId) || !ownedOpen();
    const entry = borrowed ? borrowable.get(linkedId) : owned.get(linkedId);
    if (!entry || !free(entry) || !(borrowed ? borrowOpen() : ownedOpen())) return;
    chosen.add(linkedId);
    pinnedBorrow ||= borrowed;
    const cs = score(entry, borrowed);
    const ownCopy = owned.get(linkedId);
    linked = { entry: { card: cs.card, lb: cs.lb, borrowed }, step: steps.length,
      placement: borrowed && ownCopy ? `your own copy at LB${ownCopy.lb} has no owned slot left, so this copy is borrowed` : '' };
    add(cs, why(cs, ctx));
  };
  for (;;) {
    const cands: CardScore[] = [];
    for (const p of pins) {
      if (chosen.has(p.card.id) || !free(p)) continue;
      const slot: Slot | null = isOwnedPin(p) ? (ownedOpen() ? 'owned' : borrowOpen() && !borrowFromAll ? 'borrow' : null) : borrowOpen() ? 'borrow' : null;
      if (!slot) continue;
      cands.push(slot === 'owned' ? score(p, false) : score(borrowable.get(p.card.id) ?? p, true));
    }
    const pick = cands.sort(cmp)[0];
    if (!pick) break;
    chosen.add(pick.card.id);
    if (pick.borrowed) pinnedBorrow = true;
    add(pick, `pinned, ${why(pick, ctx)}`);
  }
  const unchosen = pins.filter((p) => !chosen.has(p.card.id)).map((p) => {
    const reason: PinReason = ctx.trainee && p.card.charId === ctx.trainee.charId ? 'trainee' : deck.some((d) => d.card.charId === p.card.charId) ? 'same character' : 'outscored';
    const detail = reason === 'trainee' ? "the trainee's own card" : reason === 'same character' ? `same character as ${deck.find((d) => d.card.charId === p.card.charId)!.card.name}`
      : isOwnedPin(p) ? `lower added spark chance than the ${ownedSlots} chosen` : `the friend's slot went to ${deck.find((d) => d.borrowed)?.card.name ?? 'another card'}`;
    return { id: p.card.id, step: `${p.card.name} (LB${p.lb})${isOwnedPin(p) ? '' : ', not owned'}: pinned but not chosen, ${detail}` };
  });
  placeLinked();
  if (linkedId !== null && !linked) return null;
  const skipSteps = new Map(unchosen.filter(({ id }) => !chosen.has(id)).map(({ id, step }) => [step, id]));
  steps.push(...skipSteps.keys());

  // 2. The friend's card, if no pin took the slot.
  if (borrowPool.length) {
    const current = deck.find((d) => d.borrowed);
    if (!current) {
      // A borrow sharing a character with the last owned cards able to fill the owned slots would leave one empty.
      const ownedChars = new Set(pool.filter((p) => free(p) && !chosen.has(p.card.id)).map((p) => p.card.charId));
      const open = ownedSlots - deck.filter((d) => !d.borrowed).length;
      const leavesOwned = (p: { card: Card }) => ownedChars.size - Number(ownedChars.has(p.card.charId)) >= open;
      const candidates = borrowPool.filter(free);
      const best = (candidates.some(leavesOwned) ? candidates.filter(leavesOwned) : candidates).map((p) => score(p, true)).sort(cmp)[0];
      if (best) add(best, why(best, ctx));
    }
  }

  // 3. The owned slots left.
  while (ownedOpen()) {
    const pick = pool.filter((p) => free(p) && !chosen.has(p.card.id)).map((p) => score(p, false)).sort(cmp)[0];
    if (!pick) break;
    add(pick, why(pick, ctx));
  }
  refreshStats(deck, ctx);

  // 4. Borrow a deck card's higher-LB version instead and refill its slot. A pinned borrow is never evicted.
  if (borrowPool.length && !pinnedBorrow) {
    const base = deckValue(deck, targets, ctx);
    let bestSwap: { entries: CardScore[]; value: { sparks: number; stats: number }; from: CardScore; to: CardScore; refill: CardScore | undefined } | null = null;
    for (const d of deck) {
      if (d.borrowed) continue;
      const up = borrowPool.find((b) => b.card.id === d.card.id && b.lb > d.lb);
      if (!up) continue;
      const without = deck.filter((x) => x !== d && !x.borrowed);
      const used = new Set(without.map((x) => x.card.charId).concat(ctx.trainee ? [ctx.trainee.charId] : []));
      const stateNow = stateOf(without, targets, ctx);
      const upScore = { ...scoreCard(up.card, up.lb, targets, stateNow, ctx), borrowed: true };
      const after = addTo(stateNow, upScore.mine, up.card, up.lb);
      used.add(up.card.charId);
      const refill = pool.filter((p) => !used.has(p.card.charId)).map((p) => scoreCard(p.card, p.lb, targets, after, ctx)).sort(cmp)[0];
      const entries = [...without, upScore, ...(refill ? [refill] : [])];
      const value = deckValue(entries, targets, ctx);
      if (betterValue(value, base) && (!bestSwap || betterValue(value, bestSwap.value))) {
        bestSwap = { entries, value, from: d, to: upScore, refill };
      }
    }
    if (bestSwap) {
      steps.push(`Borrow ${bestSwap.to.card.name} (LB${bestSwap.to.lb}) instead of your own copy at LB${bestSwap.from.lb}, which frees a slot${bestSwap.refill ? ` for ${bestSwap.refill.card.name}` : ''}: +${((bestSwap.value.sparks - base.sparks) * 100).toFixed(1)}% expected sparks`);
      deck.splice(0, deck.length, ...bestSwap.entries);
      refreshStats(deck, ctx);
    }
  }

  const { map: coverage, sparks, conflicts } = evaluate(stateOf(deck, targets, ctx), targets, ctx);
  const shown = steps.filter((step) => !deck.some((d) => d.card.id === skipSteps.get(step)));
  return { result: { deck, steps: shown, coverage, sparks, conflicts }, linked };
}

export type EntryRole = 'required' | 'preferred' | 'extra';
/**
 * An event option that gives an entry's skill, with the card's chain stage when the event is one. A targeted skill's
 * `reached` event names the form it gives in `skillId`, which may be another form than the entry's.
 */
export interface WishlistEvent extends EventRef { chain?: ChainRef; skillId?: number }
/**
 * `events` are the choice events that offer the skill (one per event, whichever options), and for an extra also the events
 * that give it on every option but more often on one, empty for a skill given without a choice. `reached` are a targeted skill's chain events that give it on every option, which it gets whenever
 * the chain reaches them. `others` names a targeted skill's other sources besides hints, which no option takes away.
 * `targetId` is the family's target for a target entry, and `hints` marks one that a card or the lineage can hint.
 * `owner` names the first card, trainee or scenario event that offers an extra.
 */
export interface WishlistEntry { key: number; skillId: number; name: string; form: string | null; gated: boolean; isTarget: boolean; role: EntryRole; targetId: number | null; reason: string; weight: number; events: WishlistEvent[]; reached?: WishlistEvent[]; others?: string[]; hints?: true; owner: string }
const wishlistEvent = (s: EventSource): WishlistEvent => s.chain ? { ...s.event, chain: s.chain } : s.event;
/** The first offer of each event, as the estimate steers an extra: a blocker takes the first of its options it meets. */
function uniqueEvents(events: WishlistEvent[]): WishlistEvent[] {
  const first = new Map<string, WishlistEvent>();
  for (const e of events) if (!first.has(e.key)) first.set(e.key, e);
  return [...first.values()];
}
/** For a targeted skill, the option of each event that the estimate would steer to, so the panel's claims match it. */
export function steeredEvents(srcs: EventSource[], target: Target, settings: Settings): WishlistEvent[] {
  const byEvent = new Map<string, EventSource[]>();
  for (const s of srcs) byEvent.set(s.event.key, [...(byEvent.get(s.event.key) ?? []), s]);
  return [...byEvent.values()].map((ss) => wishlistEvent(bestOption(ss, settings, target)));
}
function sourceReasons(sources: SkillSource[], ctx: Ctx): string {
  return [...new Set(sources.map((s) => {
    const owner = sourceOwner(s, SCENARIO_NAME[ctx.settings.scenarioId] ?? '', ctx.trainee?.name);
    return `${owner ? owner + ': ' : ''}${sourcePlaceText(isEventSource(s) ? s : { detail: s.detail }, owner)}`;
  }))].join('; ');
}

/** Candidates for the prioritized-skills list, by weight. Targets not in `required` are preferred. */
export function wishlistCandidates(deck: { card: Card; lb: number }[], targets: Target[], ctx: Ctx, required: ReadonlySet<number> = new Set()): WishlistEntry[] {
  const entries: WishlistEntry[] = [];
  const roleOf = (t: Target): EntryRole => required.has(t.id) ? 'required' : 'preferred';
  const seen = new Set<number>();
  const targetFamilies = new Set(targets.flatMap((t) => [...t.familyIds]));
  const sourceEntries = deck.map((e) => ({ ...e, mine: minesOf(e.card, e.lb, targets, ctx) }));
  const state = stateOf(sourceEntries, targets, ctx);
  const ev = evaluate(state, targets, ctx);
  for (const t of targets) {
    // every option the run could pick, including ones currently losing a conflict, so the order can be changed
    const all = (ev.full.get(t.id) ?? []).filter((s) => s.kind !== 'lineage' && s.kind !== 'innate' && s.kind !== 'awakening');
    if (!all.length) continue;
    const choice = all.filter(isChoiceSource);
    const spark = ev.sparks.get(t.id) ?? 0;
    const isReached = (s: SkillSource): s is EventSource => isEventSource(s) && !s.isChoice && !!s.chain?.exits?.length;
    const reached = uniqueEvents(all.filter(isReached).map((s) => ({ ...wishlistEvent(s), skillId: s.skillId })));
    const owned = (ev.full.get(t.id) ?? []).filter((s) => s.kind === 'innate' || s.kind === 'awakening');
    const others = [...new Set([...owned, ...all.filter((s) => !s.isChoice && !isReached(s) && s.kind !== 'hint')].map((s) => sourceReasons([s], ctx)))];
    const hinted = (ev.full.get(t.id) ?? []).some((s) => s.kind === 'hint' || s.kind === 'lineage');
    const withReached = { ...(reached.length ? { reached } : {}), ...(others.length ? { others } : {}), ...(hinted ? { hints: true as const } : {}) };
    if (choice.length) {
      // one entry per distinct skill the run can choose: the gold form and the white form are different picks
      const bySkill = new Map<number, EventSource[]>();
      for (const s of choice) bySkill.set(s.skillId, [...(bySkill.get(s.skillId) ?? []), s]);
      for (const [skillId, srcs] of [...bySkill].sort((a, b) => Number(!!b[1][0]?.gold) - Number(!!a[1][0]?.gold))) {
        const sk = ctx.data.skillById.get(skillId);
        const gold = !!srcs[0]?.gold;
        entries.push({ key: skillId, skillId, name: sk?.name ?? t.name, form: sk && sk.id !== (t.white?.id ?? t.id) ? t.name : null, gated: true, isTarget: true, role: roleOf(t), targetId: t.id,
          weight: 2 + spark + (gold ? 0.5 : 0), reason: sourceReasons(srcs, ctx), events: steeredEvents(srcs, t, ctx.settings), ...withReached, owner: '' });
        seen.add(skillId);
      }
    } else {
      const src = all.find((s) => s.gold) ?? all[0]!;
      const sk = ctx.data.skillById.get(src.skillId);
      entries.push({ key: src.skillId, skillId: src.skillId, name: sk?.name ?? t.name, form: sk && sk.id !== (t.white?.id ?? t.id) ? t.name : null, gated: false, isTarget: true, role: roleOf(t), targetId: t.id, weight: spark, reason: sourceReasons(all.filter((s) => s.skillId === src.skillId), ctx), events: [], ...withReached, owner: '' });
      seen.add(src.skillId);
    }
  }
  // The scenario's own options happen every run whoever is in the deck: list the ones that are not targets too.
  const options = scenarioOptions(ctx.data, ctx.settings, state.chars);
  for (const o of options) {
    if (seen.has(o.skillId) || targetFamilies.has(o.skillId)) continue;
    const sk = ctx.data.skillById.get(o.skillId);
    if (!sk || sk.unreleasedEn || isDebuff(sk)) continue;
    seen.add(o.skillId);
    entries.push({ key: o.skillId, skillId: o.skillId, name: sk.name, form: null, gated: true, isTarget: false, role: 'extra', targetId: null, weight: 1 + 0.5 * ctx.settings.scenarioPickRate * (isGold(sk) ? 1.2 : 1), reason: o.detail, events: [o.event], owner: o.event.label });
  }
  // Other choice-gated skills from the deck's and the trainee's events (not targets): listing them steers the AI to that option.
  const offered = [...deck.map((d) => ({ owner: d.card.name, sources: eventSources(d.card, ctx.settings, ctx.data) })), ...(ctx.trainee ? [{ owner: ctx.trainee.name, sources: traineeEventSources(ctx.trainee, ctx.raceWins, ctx.settings, ctx.data) }] : [])];
  // A skill offered by several cards' events is one entry with every event, so the list can tell which of them it steers.
  const bySkill = new Map<number, { owner: string; src: EventSource }[]>();
  for (const { owner, sources } of offered) for (const src of sources) if (src.isChoice && !seen.has(src.skillId) && !targetFamilies.has(src.skillId)) bySkill.set(src.skillId, [...(bySkill.get(src.skillId) ?? []), { owner, src }]);
  for (const [skillId, offers] of bySkill) {
    const sk = ctx.data.skillById.get(skillId);
    if (!sk || sk.unreleasedEn || isDebuff(sk)) continue;
    const pObtain = Math.max(...offers.map((o) => o.src.pObtain));
    entries.push({ key: skillId, skillId, name: sk.name, form: null, gated: true, isTarget: false, role: 'extra', targetId: null, weight: 1 + 0.5 * pObtain * (isGold(sk) ? 1.2 : 1),
      reason: offers.map((o) => `${o.owner}: ${o.src.detail}`).join('; '), events: uniqueEvents(offers.map((o) => wishlistEvent(o.src))), owner: offers[0]!.owner });
  }
  // A listed extra steers every event that offers its skill, the scenario's and the cards' alike.
  const choiceEvents = new Map<number, WishlistEvent[]>();
  const offer = (skillId: number, event: WishlistEvent) => choiceEvents.set(skillId, [...(choiceEvents.get(skillId) ?? []), event]);
  for (const o of options) offer(o.skillId, o.event);
  // An event that gives the skill on every option is steered too when one option gives it more often than another.
  const steered = (src: EventSource, sources: EventSource[]) => {
    const chances = sources.filter((o) => o.event.key === src.event.key && o.skillId === src.skillId).map((o) => o.pObtain);
    return src.isChoice || src.pObtain === Math.max(...chances) && Math.min(...chances) < src.pObtain;
  };
  for (const { sources } of offered) for (const src of sources) if (steered(src, sources)) offer(src.skillId, wishlistEvent(src));
  for (const e of entries) if (!e.isTarget) e.events = uniqueEvents([...e.events, ...(choiceEvents.get(e.skillId) ?? [])]);
  return entries.sort((a, b) => b.weight - a.weight);
}
