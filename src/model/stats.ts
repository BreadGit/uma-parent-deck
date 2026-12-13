import { STATS, perStat, type Card, type EventStatFit, type Character, type Focus, type ScenarioModel, type StatIndex, type StatModel, type StatValues, type TraineeEvent, type UnlinkedShare } from '../types.ts';
import type { Settings } from '../settings.ts';
import { raceWinKey, winAllChance, type RaceWins } from './races.ts';
import { BLUE_GENERATION_BANDS, SCENARIO_LINK_CHAR } from './rules.ts';
import { EFFECT, passives, uniqueExtras, spModelFor } from './support-effects.ts';

export function totalTurns(model: StatModel, settings: Settings): number {
  return settings.totalTurnsOverride ?? model.races.totalTurns;
}
export function cardTurns(model: StatModel, scenarioId: number): number {
  return scenarioModel(model, scenarioId)?.cardTurns ?? model.races.totalTurns;
}
export function raceScale(races: number, model: StatModel, settings: Settings): number {
  const T = settings.totalTurnsOverride ?? cardTurns(model, settings.scenarioId);
  const scale = Math.max(0, T - races) / (T - model.races.reference);
  if (!Number.isFinite(scale)) throw new Error(`race scale is not finite (total turns ${T}, reference ${model.races.reference})`);
  return scale;
}

/** The scenario's own measurements. The scenario the card model is fitted on has none. */
export function scenarioModel(model: StatModel, scenarioId: number): ScenarioModel | undefined {
  return model.scenarios?.[scenarioId];
}

/** Model-only card contribution at the reference race count, balanced focus. `extra` adds deck-dependent passives. */
export function modelContribution(card: Card, lb: number, model: StatModel, extra: Record<number, number> = {}): { stats: StatValues; sp: number } {
  const p = passives(card, lb, extra);
  const fittedEffects = (slopes: Record<number, number> = {}) => Object.entries(slopes)
    .reduce((sum, [effect, coefficient]) => sum + coefficient * (p[Number(effect)] ?? 0), 0);
  const statEffects = fittedEffects(model.effectSlopes);
  const stats = perStat((s, i) => {
    let v = model.floor + (p[EFFECT.initialStat + i] ?? 0);
    const role = card.type === s ? 'primary' : (model.secondary[card.type] ?? []).includes(s) ? 'secondary' : null;
    if (role) {
      const k = model.roleConstants[`${card.type}.${role}`] ?? 0;
      const gain = k + model.slopes.fr * (p[EFFECT.friendship] ?? 0) + model.slopes.mo * (p[EFFECT.mood] ?? 0)
        + model.slopes.te * (p[EFFECT.trainingEff] ?? 0) + model.slopes.sb * (p[EFFECT.statBonus + i] ?? 0) + statEffects;
      v += Math.max(0, gain);
    }
    return v;
  });
  const spModel = spModelFor(card, model);
  const sp = spModel.base + (card.type === 'wit' ? spModel.wit : 0) + (card.type === 'pal' || card.type === 'group' ? spModel.friend : 0)
    + spModel.skillPointBonus * (p[EFFECT.skillPointBonus] ?? 0) + fittedEffects(spModel.effectSlopes);
  return { stats, sp: Math.max(0, sp) };
}

export interface Contribution { stats: StatValues; sp: number; source: 'observed' | 'observed+model' | 'model'; runs?: number }

export type Reference = Pick<StatModel['observed'][number], 'lb' | 'stats' | 'sp' | 'runs' | 'source'>;

/**
 * The recorded reference used by both the prediction and its source explanation. A scenario's linked card is logged
 * in that scenario, so its rows there take the place of the fitted scenario's.
 */
export function referenceObservation(card: Card, lb: number, model: StatModel, scenarioId?: number): Reference | undefined {
  const own = scenarioId === undefined ? [] : (scenarioModel(model, scenarioId)?.linkedCardRows ?? []).filter((o) => o.cardId === card.id);
  const observations: Reference[] = own.length ? own : model.observed.filter((o) => o.cardId === card.id && o.wellTested);
  return observations.find((o) => o.lb === lb) ?? observations.reduce<Reference | undefined>((nearest, o) =>
    !nearest || Math.abs(o.lb - lb) < Math.abs(nearest.lb - lb) ? o : nearest, undefined);
}

/**
 * `extra` (compound unique passives) only reaches the model: an observed row already contains the effect at the deck it
 * was logged with. LB shifts use the ordinary inputs only, so a guessed deck bonus cannot move a recorded reference
 * through a formula clamp.
 */
export function cardContribution(card: Card, lb: number, model: StatModel, extra: Record<number, number> = {}, scenarioId?: number): Contribution {
  const near = referenceObservation(card, lb, model, scenarioId);
  if (near?.lb === lb) return { stats: [...near.stats], sp: near.sp, source: 'observed', runs: near.runs };
  const m = modelContribution(card, lb, model, near ? {} : extra);
  if (near) {
    const mNear = modelContribution(card, near.lb, model);
    return {
      stats: perStat((_, i) => Math.max(0, near.stats[i] + (m.stats[i] - mNear.stats[i]))),
      sp: Math.max(0, near.sp + (m.sp - mNear.sp)),
      source: 'observed+model',
      runs: near.runs,
    };
  }
  const offset = model.neighborOffsets?.[`${card.id}:${lb}`];
  if (offset) m.stats = perStat((_, i) => Math.max(0, m.stats[i] + offset[i]));
  return { ...m, source: 'model' };
}

export interface DeckInput { card: Card; lb: number }
export interface Prediction {
  mean: StatValues;        // expected final stat gain per stat (excludes the trainee's base stats and inheritance)
  sd: StatValues;
  cardStats: StatValues;   // before cardFocusMultipliers
  eventStats: StatValues;  // the Events row as the Training Log shows it, focus included
  sp: number;
  cardSp: number;
  finalMean: StatValues;   // + trainee base stats (no inheritance)
}

/** The two measured race counts nearest `races` (the outermost pair beyond them) and how far `races` lies from the lower. */
function raceSegment(measured: Record<string, unknown>, races: number) {
  const counts = Object.keys(measured).map(Number).sort((a, b) => a - b);
  let i = 1;
  while (i < counts.length - 1 && counts[i]! < races) i++;
  const low = counts[Math.max(i - 1, 0)]!, high = counts[Math.min(i, counts.length - 1)]!;
  return { low, high, weight: high === low ? 0 : (races - low) / (high - low) };
}
function atRaces(measured: Record<string, number>, races: number): number {
  const { low, high, weight } = raceSegment(measured, races);
  return Math.max(0, measured[low]! + (measured[high]! - measured[low]!) * weight);
}

/** Measured Events rows (the fitted scenario's stats, every scenario's skill points) are read at a race count held to this range, on the line through the nearest measured counts. */
const eventRaces = (races: number) => Math.max(8, Math.min(40, races));

const STAT_REWARDS: Record<string, StatIndex> = { sp: 0, st: 1, po: 2, gu: 3, in: 4 };
const EVERY_STAT_REWARD = '5s';
const traineeEventMemo = new WeakMap<Character, { wins?: RaceWins; stats: StatValues }>();

function statEventChance(event: TraineeEvent, wins?: RaceWins): number {
  if (event.kind === 'story' || event.kind === 'choice') return 1;
  if (event.kind !== 'secret' || !wins || !event.conditions?.length) return 0;
  if (!event.conditions.every((c) => c.type === 'win' || c.type === 'win_all')) return 0;
  if (event.choices[0]?.outcomes.some((outcome) => outcome.some((r) => r.t === 'sc' || r.t === 'pl'))) return 0;
  const races = event.conditions.flatMap((c) => c.races);
  const required = new Map(races.map((r) => [raceWinKey(r.raceId, r.year), r]));
  return required.size >= 2 ? winAllChance([...required.values()], wins) : 0;
}

export function traineeEventStats(trainee: Character, wins?: RaceWins): StatValues {
  const memo = traineeEventMemo.get(trainee);
  if (memo && memo.wins === wins) return memo.stats;
  const total: StatValues = [0, 0, 0, 0, 0];
  for (const event of trainee.events) {
    const chance = statEventChance(event, wins);
    if (!chance) continue;
    const outcomes = event.choices[0]?.outcomes ?? [];
    for (const reward of outcomes.flat()) {
      const stats: StatIndex[] = reward.t === EVERY_STAT_REWARD ? [0, 1, 2, 3, 4] : reward.t in STAT_REWARDS ? [STAT_REWARDS[reward.t]!] : [];
      if (!stats.length) continue;
      const amounts = String(reward.v).split('/').map(Number);
      const gain = chance * amounts.reduce((a, b) => a + b, 0) / amounts.length / outcomes.length;
      for (const i of stats) if (event.kind !== 'choice' || i === 2) total[i] += gain;
    }
  }
  traineeEventMemo.set(trainee, { wins, stats: total });
  return total;
}

/** What a scenario's Events fit adds for the trainee's own events: her event stats on the fitted stats, or the real runs' mean without a trainee. */
export function fittedTraineeEvents(fit: EventStatFit, trainee: Character | null, wins?: RaceWins): StatValues {
  if (!trainee) return fit.trainee.withoutTrainee;
  const own = traineeEventStats(trainee, wins);
  return perStat((s, i) => (fit.trainee.stats.includes(s) ? own[i] : 0));
}

/** A scenario's fitted Events row at a race count, under a focus its runs used or, for another, Balanced times that focus's multipliers, with the trainee's own events. */
function fittedEventStats(fit: EventStatFit, trainee: Character | null, races: number, focus: Focus, model: StatModel, wins?: RaceWins): StatValues {
  const held = Math.max(fit.races[0], Math.min(fit.races[1], races));
  const offset = fit.focus[focus];
  const own = fittedTraineeEvents(fit, trainee, wins);
  return perStat((_, i) => {
    const balanced = fit.intercept[i] + fit.perRace[i] * held;
    return Math.max(0, (offset ? balanced + offset[i] : balanced * model.focus[focus][i]) + own[i]);
  });
}

/**
 * The Events row as the Training Log shows it. A scenario with logged runs uses its fit, which has no growth term and
 * adds the trainee's own events on the stats it fits them on; the fitted scenario scales its measured rows by the
 * trainee's growth and the focus multipliers.
 */
export function eventStats(trainee: Character | null, races: number, focus: Focus, model: StatModel, settings: Settings, wins?: RaceWins): StatValues {
  const fit = scenarioModel(model, settings.scenarioId)?.eventStats;
  if (fit) return fittedEventStats(fit, trainee, races, focus, model, wins);
  const growth: StatValues = trainee?.growth ?? [0, 0, 0, 0, 0];
  const { low, high, weight } = raceSegment(model.eventBase, eventRaces(races));
  return perStat((_, i) => (model.eventBase[low]![i] + (model.eventBase[high]![i] - model.eventBase[low]![i]) * weight)
    * (1 + model.growthEffect * growth[i] / 100) * model.focus[focus][i]);
}

/** The deck's Race Bonus in percent. */
export function deckRaceBonus(deck: DeckInput[]): number {
  return deck.reduce((sum, d) => sum + (passives(d.card, d.lb)[EFFECT.raceBonus] ?? 0), 0);
}

/** Events skill points with this Race Bonus: each measured row moved from its decks' Race Bonus by `perRace` per race, then interpolated. */
export function eventSp(raceBonus: number, races: number, model: StatModel, scenarioId: number): number {
  const events = scenarioModel(model, scenarioId) ?? model;
  const { perRace, reference } = events.eventSpRaceBonus;
  const rows = Object.fromEntries(Object.entries(events.eventSp).map(([count, sp]) => {
    const from = reference[count];
    if (from === undefined) throw new Error(`no Race Bonus recorded for the Events skill points at ${count} races`);
    return [count, sp + Number(count) * perRace * (raceBonus - from) / 100];
  }));
  return atRaces(rows, eventRaces(races));
}

/** The Events skill points a card's Race Bonus adds to a deck. */
export function raceBonusSp(card: Card, lb: number, races: number, model: StatModel, scenarioId: number): number {
  const bonus = deckRaceBonus([{ card, lb }]);
  return bonus ? eventSp(bonus, races, model, scenarioId) - eventSp(0, races, model, scenarioId) : 0;
}

/** Whether the deck carries the scenario's linked card, which every other card's contribution depends on. */
export function hasLinkedCard(deck: { card: Card }[], settings: Settings): boolean {
  return deck.some((d) => d.card.charId === SCENARIO_LINK_CHAR[settings.scenarioId]);
}

/** The share of every card's contribution a complete deck keeps without the scenario's linked card. */
export function unlinkedShare(model: StatModel, scenarioId: number): UnlinkedShare | undefined {
  return (scenarioModel(model, scenarioId) ?? model).unlinked;
}

/**
 * The training focus's multipliers on a card's row, or none: a scenario with its own Events fit carries the focus in
 * that row alone.
 */
export function cardFocusMultipliers(focus: Focus, model: StatModel, scenarioId: number): StatValues | undefined {
  return scenarioModel(model, scenarioId)?.eventStats ? undefined : model.focus[focus];
}
/** A card's run contribution with the focus applied, as it adds to the final stats. */
export function focusedCardStats(stats: StatValues, focus: Focus, model: StatModel, scenarioId: number): StatValues {
  const mul = cardFocusMultipliers(focus, model, scenarioId);
  return perStat((_, i) => stats[i] * (mul?.[i] ?? 1));
}

export function cardStatRates(card: Card, lb: number, scenario?: ScenarioModel): StatValues | undefined {
  return scenario?.cardStatRates[`${card.id}:${lb}`];
}

export function runContribution(card: Card, lb: number, deck: DeckInput[], races: number, model: StatModel, settings: Settings, fansBefore?: (slot: number) => number, linked = hasLinkedCard(deck, settings)): { reference: Contribution; stats: StatValues; sp: number } {
  const reference = cardContribution(card, lb, model, uniqueExtras(card, lb, model, { deck, fansBefore }), settings.scenarioId);
  const scenario = scenarioModel(model, settings.scenarioId);
  const missing = linked ? undefined : unlinkedShare(model, settings.scenarioId);
  const scale = raceScale(races, model, settings);
  const rates = cardStatRates(card, lb, scenario);
  const ownRow = scenario?.linkedCardRows.some((o) => o.cardId === card.id);
  const turns = scenario ? (scenario.cardTurns - model.races.reference) * scale : 0;
  const statScale = scale * (scenario && !ownRow ? scenario.cardStats : 1);
  const stats = perStat((_, i) => (rates ? Math.floor(rates[i] * turns) : reference.stats[i] * statScale) * (missing?.stats ?? 1));
  const spScale = scenario ? atRaces(scenario.cardSp, races) / (ownRow ? atRaces(scenario.cardSp, model.races.reference) : 1) : scale;
  return { reference, stats, sp: reference.sp * spScale * (missing?.sp ?? 1) };
}

export function predictDeck(deck: DeckInput[], trainee: Character | null, races: number, focus: Focus, expectedLosses: number, model: StatModel, settings: Settings, fansBefore?: (slot: number) => number, wins?: RaceWins): Prediction {
  let cardStats: StatValues = perStat(() => 0);
  let cardSp = 0;
  for (const d of deck) {
    const c = runContribution(d.card, d.lb, deck, races, model, settings, fansBefore);
    cardStats = perStat((_, i) => cardStats[i] + c.stats[i]);
    cardSp += c.sp;
  }
  const events = eventStats(trainee, races, focus, model, settings, wins);
  const focused = focusedCardStats(cardStats, focus, model, settings.scenarioId);
  const penalty = settings.lossPenalty * expectedLosses;
  const mean = perStat((_, i) => Math.max(0, focused[i] + events[i] - penalty / STATS.length));
  const sd: StatValues = [...model.sigma];
  const sp = cardSp + eventSp(deckRaceBonus(deck), races, model, settings.scenarioId);
  const base: StatValues = trainee?.baseStats ?? [0, 0, 0, 0, 0];
  const out = { mean, sd, cardStats, eventStats: events, sp, cardSp, finalMean: perStat((_, i) => mean[i] + base[i]) };
  for (const v of [...out.mean, ...out.sd, ...out.finalMean, out.sp]) if (!Number.isFinite(v)) throw new Error('prediction produced a non-finite number');
  return out;
}

/** Standard normal CDF. */
export function phi(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-z * z / 2);
  const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/** Blue spark star bands: a stat at or above these values at run end raises the odds of 2★ and 3★ blue sparks. */
export const BLUE_STAR_BANDS = { mid: BLUE_GENERATION_BANDS[1].min, high: BLUE_GENERATION_BANDS[2].min } as const;
