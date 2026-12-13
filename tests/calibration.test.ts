import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { offerDistribution } from './purchase-offers.ts';
import { purchasePolicy } from './purchase-policy.ts';
import { fitPurchaseResidual } from './purchase-fit.ts';
import { axes, matchedDecisions } from './matched-decisions.ts';
import { compareRatings, ratingCrps, ratingMetrics } from './rating-metrics.ts';
import original from './fixtures/grandmasters-rating.json' with { type: 'json' };
import benchmark from './fixtures/grandmasters-rating-expanded.json' with { type: 'json' };
import { runPython } from './python.ts';
import { must, realSetup } from './helpers.ts';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS, GRANDMASTERS_SKILL_RATING_BY_RACES, SKILL_RATING_SHARE_RECORD, skillRatingShareForRun } from '../src/settings.ts';
import { DEFAULT_RUN } from '../src/state.ts';
import { slotOf } from '../src/model/races.ts';
import { planRun, type RunInput } from '../src/model/run.ts';
import { GRANDMASTERS, GRANDMASTERS_GODDESS_EVENT, GRANDMASTERS_REWARD_SKILLS, HINT_DISCOUNT_PERCENT, HINT_LEVEL_MAX, OUR_GRAND_CONCERT } from '../src/model/rules.ts';
import { creditedSources, creditedTargets, estimateSkillRating, hintPrice } from '../src/model/skill-purchases.ts';
import { FINAL_GOAL_SAMPLES, goalRankBands, rankSamples } from '../src/model/goal.ts';
import { goalFamily } from '../src/model/goal-input.ts';
import { resolveTarget } from '../src/model/sparks.ts';
import type { Aptitudes } from '../src/model/races.ts';
import { perStat, type ScenarioModel } from '../src/types.ts';
import { displayedStat, rawStat } from '../src/model/stat-outcomes.ts';
import { deckRaceBonus, eventSp, predictDeck, runContribution, scenarioModel, traineeEventStats } from '../src/model/stats.ts';
import { skillPointsOf, skillScore, statScore, uniqueSkillScore } from '../src/model/rank.ts';
import { EFFECT } from '../src/model/support-effects.ts';
import type { ParentSparks } from '../src/model/inherit.ts';
import recorded from '../docs/umamusume/grandmasters-calibration-runs.json' with { type: 'json' };
import fanRuns from '../docs/umamusume/grandmasters-independent-training-runs.json' with { type: 'json' };
import realRuns from '../docs/umamusume/grandmasters-real-runs.json' with { type: 'json' };

const data = loadData();
const shared = recorded.shared;
type Recorded = (typeof recorded.runs)[number];
/** The blue sparks of the two parents and their legacy origins, recorded in grandmasters-independent-training-runs.json. */
const parentSparks: ParentSparks[] = [
  [{ stat: 'stamina', stars: 2 }, { stat: 'speed', stars: 2 }, { stat: 'speed', stars: 2 }],
  [{ stat: 'guts', stars: 3 }, { stat: 'speed', stars: 2 }, { stat: 'speed', stars: 3 }],
];
const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
const within = (actual: number, expected: number, share: number, what: string) =>
  assert.ok(Math.abs(actual / expected - 1) <= share, `${what}: predicted ${Math.round(actual)} against ${expected} logged (allowed ${share * 100}%)`);
const close = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} against ${expected}`);

/** The plan for a recorded run: its deck, its agenda and its scenario, with the Balanced focus the runs used. */
function replay(run: Recorded) {
  const agenda = must(shared.agendas[run.agenda as keyof typeof shared.agendas], `agenda ${run.agenda}`);
  const raceOverrides = Object.fromEntries(data.races.filter((r) => !r.unreleasedEn)
    .map((r) => [r.calendarId, agenda.some((a) => a.slot === slotOf(r) && a.raceId === r.raceId)]));
  const own = [...shared.fixedDeck, run.fifthCard];
  const selection = [...own.map((c) => ({ id: c.id, lb: c.lb, borrowed: false })), { id: shared.borrowed.id, lb: shared.borrowed.lb, borrowed: true }];
  const input: RunInput = { ...structuredClone(DEFAULT_RUN), traineeCardId: shared.traineeCardId, pinnedIds: own.map((c) => c.id), raceOverrides, parentSparks };
  const settings = { ...DEFAULT_SETTINGS, scenarioId: run.scenarioId, focus: 'balanced' as const };
  const plan = planRun(input, settings, Object.fromEntries(own.map((c) => [c.id, c.lb])), data, { selection, search: false });
  assert.deepEqual(plan.issues, [], run.id);
  assert.equal(plan.ctx.races, run.races, `${run.id}: the agenda logs the recorded race count`);
  const deck = plan.deckResult.deck.map((d) => ({ card: d.card, lb: d.lb }));
  const cards = run.cards.map((logged) => {
    const entry = must(deck.find((d) => d.card.id === logged.id), `${run.id}: card ${logged.id} in the deck`);
    return { logged, predicted: runContribution(entry.card, entry.lb, deck, plan.ctx.races, data.model, settings, plan.ctx.fansBefore) };
  });
  return { plan, cards, run: input, settings, inventory: Object.fromEntries(own.map((c) => [c.id, c.lb])), selection };
}

const eventFit = must(scenarioModel(data.model, GRANDMASTERS)).eventStats, calibrationLevel = eventFit.calibrationLevel;
/** A calibration run as it would have logged at the real runs' level, which the planner predicts: its Events row and final stats less the fitted calibration level. */
const atRealLevel = <R extends { events: { stats: number[] }; stats: number[] }>(run: R): R => ({ ...run,
  events: { ...run.events, stats: run.events.stats.map((v, i) => v - calibrationLevel[i]!) },
  stats: run.stats.map((v, i) => displayedStat(rawStat(v) - calibrationLevel[i]!)) });

function checkCardStats(run: { id: string; races: number; conditions: readonly string[] }, cards: ReturnType<typeof replay>['cards'], tolerance: number) {
  const lostTurn = run.conditions.some((c) => c === 'Migraine (removed)' || c === 'Skin Outbreak (removed)');
  const turns = must(scenarioModel(data.model, GRANDMASTERS)).cardTurns - run.races;
  const logged = sum(cards.flatMap((c) => c.logged.stats));
  const predicted = sum(cards.flatMap((c) => c.predicted.stats));
  within(predicted * (lostTurn ? (turns - 1) / turns : 1), logged, tolerance, `${run.id} card stats at the logged training turns`);
  if (lostTurn) assert.ok(predicted > logged && predicted - logged < predicted * 1.25 / turns, `${run.id} forecast within one turn plus rounding`);
}

const grandmasters = recorded.runs.filter((r) => r.scenarioId === GRANDMASTERS);
const concert = recorded.runs.filter((r) => r.scenarioId === OUR_GRAND_CONCERT);

test('the recorded runs cover both scenarios, a deck without the linked card and three race counts', () => {
  assert.ok(concert.length >= 1);
  assert.deepEqual([...new Set(grandmasters.map((r) => r.races))].sort((a, b) => a - b), [9, 18, 28]);
  assert.ok(grandmasters.some((r) => r.fifthCard.id === 30052), 'a Grandmasters run with Light Hello in place of the scenario card');
  for (const run of recorded.runs) assert.equal(run.skillsBought, false, `${run.id}: skill points are the whole run's`);
});

test('every Grandmasters run is reproduced card by card, in skill points, career rewards, final stats and fans', () => {
  for (const logged of grandmasters) {
    const { plan, cards } = replay(logged), run = atRealLevel(logged);
    for (const { logged, predicted } of cards) {
      predicted.stats.forEach((v, i) => assert.ok(Math.abs(v - logged.stats[i]!) <= 3, `${run.id} card ${logged.id} stat ${i}: ${v.toFixed(1)} against ${logged.stats[i]}`));
      within(predicted.sp, logged.sp, 0.04, `${run.id} card ${logged.id} SP`);
    }
    checkCardStats(run, cards, 0.01);
    within(plan.pred.cardSp, sum(cards.map((c) => c.logged.sp)), 0.005, `${run.id} card SP`);
    plan.pred.eventStats.forEach((v, i) => assert.ok(Math.abs(v - run.events.stats[i]!) <= 105, `${run.id} career stat ${i}`));
    within(sum(plan.pred.eventStats), sum(run.events.stats), 0.05, `${run.id} career stats`);
    within(plan.pred.sp - plan.pred.cardSp, run.events.sp, 0.01, `${run.id} career SP`);
    within(plan.pred.sp, run.skillPoints, 0.01, `${run.id} SP`);
    plan.finalMean.forEach((v, i) => assert.ok(Math.abs(v - run.stats[i]!) <= 2.1 * plan.finalSd[i]!, `${run.id} final stat ${i}: ${v.toFixed(0)} ±${plan.finalSd[i]!.toFixed(0)} against ${run.stats[i]}`));
    within(sum(plan.finalMean), sum(run.stats), 0.025, `${run.id} final stat total`);
    within(plan.fans.total, run.fans, 0.02, `${run.id} fans`);
  }
});

test('the Our Grand Concert run matches the fitted card stats exactly, its career SP once scaled to its Race Bonus, and its card SP within the known gap', () => {
  for (const run of concert) {
    const { plan, cards } = replay(run);
    for (const { logged, predicted } of cards) assert.deepEqual(predicted.stats.map(Math.round), logged.stats, `${run.id} card ${logged.id}`);
    within(plan.pred.cardSp, sum(cards.map((c) => c.logged.sp)), 0.11, `${run.id} card SP`);
    within(sum(plan.pred.eventStats), sum(run.events.stats), 0.05, `${run.id} career stats`);
    within(plan.pred.sp - plan.pred.cardSp, run.events.sp, 0.03, `${run.id} career SP`);
    within(plan.pred.sp, run.skillPoints, 0.03, `${run.id} SP`);
    within(sum(plan.finalMean), sum(run.stats), 0.025, `${run.id} final stat total`);
    within(plan.fans.total, run.fans, 0.02, `${run.id} fans`);
  }
});

test('every logged Grandmasters run shows the scenario hints the model gives, and the group card every outing hint', () => {
  const name = (id: number) => must(data.skillById.get(id), `skill ${id}`).name;
  const goddesses = GRANDMASTERS_GODDESS_EVENT.options.map((option) => ({ gold: name(option.gold), white: name(option.white) }));
  const rewardHints = Object.values(GRANDMASTERS_REWARD_SKILLS).map(name);
  const prioritized = new Map(realRuns.runs.map((run) => [run.id, realSetup(run.setupId).prioritizedSkills]));
  const logs = [...grandmasters, ...fanRuns.runs, ...realRuns.runs].map((run) => ({ id: run.id, cardIds: run.cards.map((c) => c.id), hints: new Map(run.hints.event.map(([skill, level]) => [skill, level])) }));
  assert.equal(logs.length, 29);
  const chosen = logs.map((run) => {
    const goddess = goddesses.find((g) => prioritized.get(run.id)?.includes(g.gold)) ?? goddesses[0]!;
    assert.deepEqual([run.hints.get(goddess.gold), run.hints.get(goddess.white)], [3, 1], `${run.id}: ${goddess.gold} and ${goddess.white}`);
    for (const other of goddesses) if (other !== goddess) assert.deepEqual([run.hints.has(other.gold), run.hints.has(other.white)], [false, false], `${run.id}: no hint from ${other.gold}'s goddess`);
    for (const hint of rewardHints) assert.ok(run.hints.has(hint), `${run.id}: ${hint}`);
    return goddess.gold;
  });
  assert.deepEqual([...new Set(chosen)], ['Wisdom of the Sun', 'Wisdom of the Sea']);

  const withGroupCard = logs.flatMap((run) => run.cardIds.map((id) => must(data.cardById.get(id))).filter((card) => card.type === 'group').map((card) => ({ run, card })));
  assert.equal(withGroupCard.length, 26);
  for (const { run, card } of withGroupCard) {
    const outingHints = card.recreationEvents.flatMap((event) => event.choices.flatMap((choice) => choice.outcomes.flat())).flatMap((reward) => reward.t === 'sk' && typeof reward.d === 'number' ? [name(reward.d)] : []);
    assert.ok(outingHints.length >= 7, `${card.name} has outing hints`);
    for (const hint of outingHints) assert.ok(run.hints.has(hint), `${run.id}: ${hint} from ${card.name}`);
  }
});

test('a deck without the scenario\'s linked card says so in the deck notes', () => {
  const note = /No Grandmasters linked card is in the deck/;
  const withLightHello = must(grandmasters.find((r) => r.fifthCard.id === 30052)), withScenarioCard = must(grandmasters.find((r) => r.fifthCard.id !== 30052));
  assert.ok(replay(withLightHello).plan.deckResult.steps.some((step) => note.test(step)));
  assert.ok(!replay(withScenarioCard).plan.deckResult.steps.some((step) => note.test(step)));
  assert.ok(!replay(must(concert[0])).plan.deckResult.steps.some((step) => /linked card/.test(step)));
});

const sharedSetup = realSetup('seiun-sky-front');
const releasedSkill = (name: string) => data.skills.find((s) => s.name === name && !s.unreleasedEn);
type Factor = { name_en_gl?: string; name_en?: string; effects: { type: number; value_1: number[] }[] };
const factors: Record<string, Factor[]> = JSON.parse(readFileSync(new URL('../data/raw/factors.json', import.meta.url), 'utf8'));
const factorName = (factor: Factor) => factor.name_en_gl ?? factor.name_en ?? '';
/** The skill each skill spark hints, from its effect 41. Race sparks are not lineage input. */
const hintedBySpark = new Map(must(factors.skill).flatMap((factor) => factor.effects.filter((e) => e.type === 41).map((e) => [factorName(factor), e.value_1[0]!] as const)));
const whiteSparks = () => sharedSetup.parents.flatMap((parent, side) => [parent, ...parent.legacyOrigins].flatMap((member, origin) =>
  member.sparks.filter((s) => s.kind === 'white').map((spark) => ({ ...spark, slot: side * 3 + origin }))));
/**
 * The parents' skill sparks as the planner takes them: the family of the skill each hints, with its stars by lineage
 * slot, parent 1 and her two legacy origins in slots 0 to 2 and parent 2 and hers in 3 to 5.
 */
function realLineage(): Record<string, number[]> {
  const lineage: Record<string, number[]> = {};
  for (const spark of whiteSparks()) {
    const skill = hintedBySpark.get(spark.name), family = skill != null ? goalFamily(skill, data) : null;
    if (family == null) continue;
    const stars = lineage[family] ??= [0, 0, 0, 0, 0, 0];
    stars[spark.slot] = Math.max(stars[spark.slot]!, spark.stars);
  }
  return lineage;
}
const recordedPriority = (setup: ReturnType<typeof realSetup>) => setup.prioritizedSkills.map((name) => must(releasedSkill(name), name).id);

/** The plan for a real run: its setup's trainee, deck, agenda, parents' sparks and prioritized skills, and its own focus. */
function replayReal(run: (typeof realRuns.runs)[number], withLineage = true, model = data.model) {
  const setup = realSetup(run.setupId);
  const raceOverrides = Object.fromEntries(data.races.filter((r) => !r.unreleasedEn)
    .map((r) => [r.calendarId, setup.agenda.some(([slot, name]) => slot === slotOf(r) && name === r.name)]));
  const selection = setup.deck.map((c) => ({ id: c.id, lb: c.lb, borrowed: 'borrowed' in c && c.borrowed === true }));
  const own = selection.filter((c) => !c.borrowed);
  const parentSparks = setup.parentBlueSparks.map((side) => side.map(([stat, stars]) => ({ stat, stars }))) as ParentSparks[];
  const targetLineage = withLineage ? realLineage() : {};
  const targets = Object.keys(targetLineage).map((id) => ({ id: Number(id), role: 'preferred' as const, stars: 1, priority: 0 }));
  const input: RunInput = { ...structuredClone(DEFAULT_RUN), traineeCardId: setup.traineeCardId, traineeStars: setup.traineeStars, pinnedIds: own.map((c) => c.id), raceOverrides, parentSparks,
    targets, targetLineage, addedExtras: recordedPriority(setup) };
  const settings = { ...DEFAULT_SETTINGS, scenarioId: run.scenarioId, focus: run.focus.toLowerCase() as typeof DEFAULT_SETTINGS.focus };
  const plan = planRun(input, settings, Object.fromEntries(own.map((c) => [c.id, c.lb])), { ...data, model }, { selection, search: false });
  assert.deepEqual(plan.issues, [], run.id);
  assert.equal(plan.ctx.races, run.races, `${run.id}: the agenda logs the recorded race count`);
  const deck = plan.deckResult.deck.map((d) => ({ card: d.card, lb: d.lb }));
  const cards = run.cards.map((logged) => {
    const entry = must(deck.find((d) => d.card.id === logged.id), `${run.id}: card ${logged.id} in the deck`);
    return { logged, predicted: runContribution(entry.card, entry.lb, deck, plan.ctx.races, model, settings, plan.ctx.fansBefore) };
  });
  /** Ranked with the runs' own prioritized list, not the lineage targets the planner adds to it. */
  const bestBought = estimateSkillRating(deck, { ...plan.ctx, priority: recordedPriority(setup) }, plan.pred.sp, plan.apt).score;
  const skillPart = skillPointsOf(bestBought, plan.trainee, setup.traineeStars, plan.rank.uniqueLevel, settings.skillRatingShare);
  assert.ok(Math.abs(skillPart - bestBought * settings.skillRatingShare - plan.rank.uniquePts) < 1e-6, `${run.id}: the unique skill as the plan rates it`);
  return { plan, cards, skillPart, bestBought };
}

test('real runs limit the typical and largest errors in stats, fans and skill points', () => {
  const results = realRuns.runs.map((run) => {
    const { plan, cards } = replayReal(run);
    for (const { logged, predicted } of cards) predicted.stats.forEach((v, i) => assert.ok(Math.abs(v - logged.stats[i]!) <= 7, `${run.id} card ${logged.id} stat ${i}: ${v.toFixed(1)} against ${logged.stats[i]}`));
    checkCardStats(run, cards, 0.015);
    return { run, plan, cardSp: sum(cards.map((c) => c.logged.sp)) };
  });
  const check = (name: string, error: (row: typeof results[number]) => number, typical: number, maximum: number, sample = results) => {
    const errors = sample.map((row) => {
      const value = Math.abs(error(row));
      assert.ok(value <= maximum, `${row.run.id} ${name} error ${value} exceeds ${maximum}`);
      return value;
    });
    const rms = Math.sqrt(mean(errors.map((v) => v ** 2)));
    assert.ok(rms <= typical, `${name} RMSE ${rms} exceeds ${typical}`);
  };
  const fitted = results.filter(({ run }) => !eventFit.leftOut.includes(run.id));
  check('largest Events stat', ({ run, plan }) => Math.max(...plan.pred.eventStats.map((v, i) => Math.abs(v - run.events.stats[i]!))), 40, 75, fitted);
  check('relative Events total', ({ run, plan }) => sum(plan.pred.eventStats) / sum(run.events.stats) - 1, 0.03, 0.09, fitted);
  check('largest final stat in standard deviations', ({ run, plan }) => Math.max(...plan.finalMean.map((v, i) => Math.abs(v - run.stats[i]!) / plan.finalSd[i]!)), 1.35, 2.5, fitted);
  check('relative final stat total', ({ run, plan }) => sum(plan.finalMean) / sum(run.stats) - 1, 0.013, 0.035, fitted);
  check('relative fans', ({ run, plan }) => plan.fans.total / run.fans - 1, 0.015, 0.03);
  check('card SP', ({ plan, cardSp }) => plan.pred.cardSp - cardSp, 70, 165);
  check('Events SP', ({ run, plan }) => plan.pred.sp - plan.pred.cardSp - run.events.sp, 50, 100);
  check('total SP', ({ run, plan }) => plan.pred.sp - run.skillPoints, 90, 260);
  const sameSetup = results.filter(({ run }) => run.setupId === 'seiun-sky-front' && run.focus === 'Sprint');
  assert.equal(sameSetup.length, 3);
  const { plan } = must(sameSetup[0]);
  within(plan.pred.cardSp, mean(sameSetup.map(({ cardSp }) => cardSp)), 0.03, 'card SP against the mean of the runs sharing a setup and focus');
  within(plan.pred.sp, mean(sameSetup.map(({ run }) => run.skillPoints)), 0.02, 'SP against the mean of the runs sharing a setup and focus');
});

test('the career stats under Sprint follow the mean of the real runs at 12 and at 21 races in every stat', () => {
  for (const races of [12, 21]) {
    const runs = realRuns.runs.filter((run) => run.focus === 'Sprint' && run.races === races);
    assert.ok(runs.length >= 2, `${runs.length} Sprint runs at ${races} races`);
    const logged = perStat((_, i) => sum(runs.map((run) => run.events.stats[i]!)) / runs.length);
    replayReal(must(runs[0])).plan.pred.eventStats.forEach((v, i) => assert.ok(Math.abs(v - logged[i]!) <= 25, `stat ${i} at ${races} races: ${v.toFixed(0)} against a logged mean of ${logged[i]!.toFixed(0)}`));
  }
});

test('Sprint and Balanced career stats differ by stat as the real runs with one trainee at 21 races do', () => {
  const runs = realRuns.runs.filter((run) => run.races === 21 && realSetup(run.setupId).traineeCardId === sharedSetup.traineeCardId);
  const mean = (focus: string) => {
    const of = runs.filter((run) => run.focus === focus);
    assert.ok(of.length >= 2, `${of.length} ${focus} runs`);
    return perStat((_, i) => sum(of.map((run) => run.events.stats[i]!)) / of.length);
  };
  const logged = perStat((_, i) => mean('Sprint')[i]! - mean('Balanced')[i]!);
  const settings = { ...DEFAULT_SETTINGS, scenarioId: GRANDMASTERS };
  const row = (focus: 'sprint' | 'balanced') => predictDeck([], null, 21, focus, 0, data.model, { ...settings, focus }).eventStats;
  const sprint = row('sprint'), balanced = row('balanced');
  sprint.forEach((v, i) => assert.ok(Math.abs(v - balanced[i]! - logged[i]!) <= 15, `stat ${i}: Sprint ${(v - balanced[i]!).toFixed(0)} from Balanced against ${logged[i]!.toFixed(0)} logged`));
});

const traineeOf = (run: RealRun) => must(data.charByCardId.get(realSetup(run.setupId).traineeCardId));

test('the trainee\'s growth rates do not move the Grandmasters career stats, as Kitasan Black\'s run beside Seiun Sky\'s shows', () => {
  const kitasan = must(realRuns.runs.find((run) => traineeOf(run).name === 'Kitasan Black'));
  const seiunSprint = realRuns.runs.filter((run) => realSetup(run.setupId).traineeCardId === sharedSetup.traineeCardId && run.focus === kitasan.focus && Math.abs(run.races - kitasan.races) <= 1);
  const seiun = must(data.charByCardId.get(sharedSetup.traineeCardId));
  assert.notDeepEqual(traineeOf(kitasan).growth, seiun.growth);
  kitasan.events.stats.forEach((v, i) => assert.ok(Math.min(...seiunSprint.map((run) => run.events.stats[i]!)) <= v && v <= Math.max(...seiunSprint.map((run) => run.events.stats[i]!)), `logged stat ${i} inside the Seiun Sky runs' range`));
  const settings = { ...DEFAULT_SETTINGS, scenarioId: GRANDMASTERS, focus: 'sprint' as const };
  const row = (trainee: typeof seiun) => predictDeck([], trainee, kitasan.races, 'sprint', 0, data.model, settings).eventStats;
  assert.deepEqual(row({ ...seiun, growth: traineeOf(kitasan).growth }), row(seiun));
});

test('Grandmasters adds the selected trainee event gains to the fitted baseline', () => {
  const settings = { ...DEFAULT_SETTINGS, scenarioId: GRANDMASTERS, focus: 'sprint' as const };
  const seiun = must(data.charByCardId.get(sharedSetup.traineeCardId));
  const row = (trainee: typeof seiun | null) => predictDeck([], trainee, 21, 'sprint', 0, data.model, settings).eventStats;
  const others = [...new Map(realRuns.runs.map((run) => [traineeOf(run).cardId, traineeOf(run)])).values()].filter((t) => t !== seiun);
  assert.deepEqual(others.map((t) => t.name), ['Kitasan Black', 'El Condor Pasa', 'Kitasan Black']);
  for (const trainee of [...others, must(data.charByCardId.get(shared.traineeCardId))]) {
    row(trainee).forEach((v, i) => close(v - row(seiun)[i]!, traineeEventStats(trainee)[i]! - traineeEventStats(seiun)[i]!, `${trainee.name} stat ${i} against Seiun Sky`));
  }
  close(row(null)[2], row(seiun)[2] + eventFit.trainee.withoutTrainee[2] - traineeEventStats(seiun)[2], 'no trainee takes the real runs\' mean');
  assert.ok(Math.abs(calibrationLevel[2]!) < 10, `Oguri Cap's calibration runs, at their trainee's own power, sit ${calibrationLevel[2]!.toFixed(1)} from the real runs in power`);
});

test('the planned Triple Crown bonus follows all three projected wins and only affects Grandmasters stats', () => {
  const crane = must(data.charByCardId.get(106802));
  const wins = new Map([['1005|2', 1], ['1010|2', 0.5], ['1015|2', 0.8]]);
  const row = (scenarioId: number, agenda?: Map<string, number>) =>
    predictDeck([], crane, 23, 'sprint', 0, data.model, { ...DEFAULT_SETTINGS, scenarioId }, undefined, agenda).eventStats;
  const baseline = row(GRANDMASTERS);
  row(GRANDMASTERS, wins).forEach((value, i) => close(value - baseline[i]!, 4, `40% of 10 in stat ${i}`));
  assert.deepEqual(row(GRANDMASTERS, new Map([...wins].slice(1))), baseline);
  assert.deepEqual(row(OUR_GRAND_CONCERT, wins), row(OUR_GRAND_CONCERT));
  const { plan } = replayReal(must(realRuns.runs.find((r) => r.id === 'real-run-13')), false);
  plan.pred.eventStats.forEach((value, i) => close(value - baseline[i]!, 10, `planned bonus in stat ${i}`));
});

test('a real deck with more Race Bonus logged more career SP on the same agenda, by about what the model adds', () => {
  const careerSp = (plan: ReturnType<typeof replayReal>['plan']) => plan.pred.sp - plan.pred.cardSp;
  const lower = realRuns.runs.filter((run) => run.setupId === 'seiun-sky-front'), higher = realRuns.runs.filter((run) => run.setupId === 'seiun-sky-front-race-bonus');
  assert.deepEqual([lower.length, higher.length], [5, 1]);
  const raceBonus = (run: (typeof realRuns.runs)[number]) => deckRaceBonus(replayReal(run).plan.deckResult.deck);
  assert.deepEqual([raceBonus(lower[0]!), raceBonus(higher[0]!)], [25, 63]);
  assert.deepEqual(realSetup(higher[0]!.setupId).agenda, realSetup(lower[0]!.setupId).agenda);
  const logged = higher[0]!.events.sp - sum(lower.map((run) => run.events.sp)) / lower.length;
  const predicted = careerSp(replayReal(higher[0]!).plan) - careerSp(replayReal(lower[0]!).plan);
  assert.ok(logged > 250, `${logged} more career SP logged`);
  within(predicted, logged, 0.25, 'career SP added by 38 points of Race Bonus');
});

/** The unique skill's level as the Skills tab shows it. */
const loggedUniqueLevel = (run: (typeof realRuns.runs)[number]) => Number(must(/\(Lvl (\d)\)$/.exec(run.skills[0]!), run.id)[1]);

test('the predicted unique skill level is the one each logged rating shows', () => {
  assert.deepEqual([...new Set(realRuns.runs.map((run) => `${realSetup(run.setupId).traineeStars}★ Lvl ${loggedUniqueLevel(run)}`))], ['4★ Lvl 5', '3★ Lvl 4']);
  for (const run of realRuns.runs) assert.equal(replayReal(run).plan.rank.uniqueLevel, loggedUniqueLevel(run), run.id);
  for (const run of recorded.runs) {
    const { plan } = replay(run);
    const unrated = run.rating - sum(run.stats.map(statScore));
    assert.equal(uniqueSkillScore(DEFAULT_RUN.traineeStars, plan.rank.uniqueLevel), unrated, `${run.id}: a run that bought no skills rates its stats and its unique skill`);
  }
});

type RealRun = (typeof realRuns.runs)[number];
type LoggedLevel = number | 'max' | null;
const skillNamed = (name: string) => must(data.skills.find((s) => s.name === name && !s.unreleasedEn), name);
const levelOf = (level: LoggedLevel) => (level === 'max' ? HINT_LEVEL_MAX : level ?? 0);
/** The level the Learn screen shows for each hinted skill: every source's levels added up, capped. */
function learnLevels(run: RealRun): Map<string, number> {
  const levels = new Map<string, number>();
  const sources = [...run.hints.inspiration, ...Object.values(run.hints.cards).flat(), ...run.hints.event] as [string, LoggedLevel][];
  for (const [name, level] of sources) levels.set(name, Math.min(HINT_LEVEL_MAX, (levels.get(name) ?? 0) + levelOf(level)));
  return levels;
}
const run1 = must(realRuns.runs.find((r) => r.id === 'real-run-1'));

/** A bought skill's form and the lower forms the game requires first. */
function withPrerequisites(name: string) {
  const skill = skillNamed(name), target = must(resolveTarget(skill.id, data));
  const forms = skill.id === target.gold?.id ? [target.white, target.circle, skill] : skill.id === target.circle?.id ? [target.white, skill] : [skill];
  return { skill, target, forms: forms.filter((form): form is NonNullable<typeof form> => !!form && !form.unreleasedEn) };
}
/** The ◎ form has no hints of its own on the Skill Hints pages; it shows the white form's level. */
const levelFor = (levels: Map<string, number>, form: { name: string; id: number }, target: { circle: { id: number } | null; white: { name: string } | null }) =>
  levels.get(form.id === target.circle?.id ? target.white!.name : form.name) ?? 0;

test('the Learn screen prices a skill and any lower form not yet bought at full price less each one\'s hint discount, at the summed level', () => {
  const levels = learnLevels(run1);
  const owned = new Set(run1.skills.slice(1).flatMap((name) => withPrerequisites(name).forms.map((form) => form.id)));
  const offered = run1.notBought as [string, LoggedLevel, number][];
  assert.equal(offered.length, 29);
  const unpriced: string[] = [];
  for (const [name, shown, price] of offered) {
    const { skill, target, forms } = withPrerequisites(name);
    assert.equal(levelOf(shown), levelFor(levels, skill, target), `${name}: the shown level is the sum of its sources`);
    const needed = forms.filter((form) => !owned.has(form.id));
    if (needed.some((form) => form.cost == null)) { unpriced.push(name); continue; }
    assert.equal(sum(needed.map((form) => hintPrice(form.cost!, levelFor(levels, form, target)))), price, name);
  }
  assert.deepEqual(unpriced, ['Barcarole of Blessings', 'Lights of Vaudeville'], 'only the inherited unique skills, which the data does not price');
});

test('the skills run 1 bought, with their prerequisites at their hint levels, cost the skill points it spent', () => {
  const levels = learnLevels(run1);
  const spent = sum(run1.skills.slice(1).flatMap((name) => {
    const { target, forms } = withPrerequisites(name);
    return forms.map((form) => hintPrice(must(form.cost), levelFor(levels, form, target)));
  }));
  assert.equal(spent, run1.skillPoints - must(run1.skillPointsLeft));
});

const evolvedFrom: Record<string, string> = { 'Breakaway Scheme': 'Escape Artist', 'Get the Festival Going!': 'Taking the Lead', 'Leap Ahead to the Future': 'Escape Artist', 'Introducing the Victor!': 'Taking the Lead' };
const bought = (run: RealRun) => run.skills.slice(1).map((name) => evolvedFrom[name] ?? name);

test('a run without Fast Learner could afford the skills it bought at their hint levels', () => {
  const spent = (run: RealRun) => {
    const levels = learnLevels(run);
    return sum(bought(run).flatMap((name) => {
      const { target, forms } = withPrerequisites(name);
      return forms.map((form) => hintPrice(must(form.cost), levelFor(levels, form, target)));
    }));
  };
  const priced = realRuns.runs.filter((run) => run.skillsBought !== false && !run.conditions.includes('Fast Learner')).map((run) => [run.id, spent(run), run.skillPoints] as const);
  assert.deepEqual(priced, [['real-run-1', 2774, 2803], ['real-run-2', 2846, 2874], ['real-run-4', 2756, 2843], ['real-run-5', 2920, 2964], ['real-run-6', 2924, 2966], ['real-run-7', 2957, 2971], ['real-run-8', 2849, 2898], ['real-run-10', 2867, 2890], ['real-run-11', 2747, 2748], ['real-run-12', 3049, 3080], ['real-run-14', 3173, 3191], ['real-run-15', 2930, 2937], ['real-run-16', 2866, 2874], ['real-run-17', 2873, 2884],
    ['real-run-18', 2994, 3013], ['real-run-20', 2996, 3030], ['real-run-21', 3020, 3026], ['real-run-22', 2883, 2899], ['real-run-23', 3113, 3122]]);
  const withLearnScreen = realRuns.runs.filter((run) => run.skillPointsLeft !== undefined && !run.conditions.includes('Fast Learner'));
  assert.deepEqual(withLearnScreen.map((run) => run.id), ['real-run-1', 'real-run-5', 'real-run-6', 'real-run-7', 'real-run-10', 'real-run-11', 'real-run-12', 'real-run-14', 'real-run-16', 'real-run-17',
    'real-run-18', 'real-run-20', 'real-run-21', 'real-run-22', 'real-run-23']);
  for (const run of withLearnScreen) {
    assert.equal(spent(run), run.skillPoints - must(run.skillPointsLeft), `${run.id}: the hint prices add up to the skill points spent`);
    const levels = learnLevels(run), offers = new Map<number, number>();
    const targets = bought(run).map((name) => {
      const { target, forms } = withPrerequisites(name);
      for (const skill of forms) offers.set(skill.id, levelFor(levels, skill, target));
      return { ...target, circle: forms.includes(target.circle!) ? target.circle : null };
    });
    const replay = purchasePolicy(targets, { required: [], preferred: [] }, null)(offers, run.skillPoints);
    assert.equal(replay.left, run.skillPointsLeft, run.id);
    assert.deepEqual([...replay.bought.values()].map((o) => o.skill.name).sort(), bought(run).sort());
  }
});

test('Fast Learner in run 19 discounts each prerequisite before rounding', () => {
  const run = must(realRuns.runs.find((r) => r.id === 'real-run-19'));
  assert.ok(run.conditions.includes('Fast Learner'));
  const levels = learnLevels(run);
  const spent = (discount: number) => sum(bought(run).flatMap((name) => {
    const { target, forms } = withPrerequisites(name);
    return forms.map((form) => {
      const hint = must(HINT_DISCOUNT_PERCENT[levelFor(levels, form, target)]);
      return Math.floor(must(form.cost) * (100 - hint - discount) / 100);
    });
  }));
  assert.equal(spent(0), 3345);
  assert.equal(spent(10), run.skillPoints - must(run.skillPointsLeft));
});

/** What the logged rating leaves after the stat score, the unique skill and the bought skills' ratings. */
function unexplainedRating(run: RealRun) {
  const bought = run.skills.slice(1).map(skillNamed);
  const unique = uniqueSkillScore(realSetup(run.setupId).traineeStars, loggedUniqueLevel(run));
  return { rest: run.rating - sum(run.stats.map(statScore)) - unique - sum(bought.map((s) => skillScore(s, run.aptitudes as Aptitudes))),
    unrated: bought.filter((s) => s.rating === undefined).map((s) => s.name) };
}

test('every logged rating is exactly the stat score, the unique skill and the bought skills\' ratings, the evolved Breakaway Scheme of runs 3, 4 and 11 included', () => {
  for (const run of realRuns.runs) assert.deepEqual(unexplainedRating(run), { rest: 0, unrated: [] }, run.id);
});

test('the default share of the best-case skill rating is the mean the real runs that bought skills got, over the count and range its help states', () => {
  const bought = realRuns.runs.filter((run) => run.skillsBought !== false);
  const shares = bought.map((run) => {
    const logged = run.rating - sum(run.stats.map(statScore)) - uniqueSkillScore(realSetup(run.setupId).traineeStars, loggedUniqueLevel(run));
    return logged / replayReal(run).bestBought;
  });
  const roundsTo = (actual: number, recorded: number, what: string) => assert.ok(Math.abs(actual - recorded) <= 0.005, `${what}: ${actual.toFixed(4)} against ${recorded} recorded`);
  assert.equal(bought.length, SKILL_RATING_SHARE_RECORD.runs);
  roundsTo(sum(shares) / shares.length, SKILL_RATING_SHARE_RECORD.mean, 'mean share');
  roundsTo(Math.min(...shares), SKILL_RATING_SHARE_RECORD.low, 'lowest share');
  roundsTo(Math.max(...shares), SKILL_RATING_SHARE_RECORD.high, 'highest share');
  assert.equal(DEFAULT_SETTINGS.skillRatingShare, SKILL_RATING_SHARE_RECORD.mean);
});

function purchasedRows() {
  return realRuns.runs.filter((r) => r.skillsBought !== false).map((run) => {
    const { plan } = replayReal(run, false);
    const predicted = plan.skillRating.score * DEFAULT_SETTINGS.skillRatingShare;
    const logged = run.rating - sum(run.stats.map(statScore)) - plan.rank.uniquePts;
    return { run, id: run.id, setup: run.setupId, races: run.races, predicted, logged, ratio: logged / predicted };
  });
}
type PurchasedRow = ReturnType<typeof purchasedRows>[number];
const mean = (values: number[]) => sum(values) / values.length;
function raceFit(sample: PurchasedRow[]) {
  const averageRaces = mean(sample.map((row) => row.races));
  const averageRatio = mean(sample.map((row) => row.ratio));
  const multiplierPerRace = sum(sample.map((row) => (row.races - averageRaces) * (row.ratio - averageRatio)))
    / sum(sample.map((row) => (row.races - averageRaces) ** 2));
  const min = Math.min(...sample.map((row) => row.races)), max = Math.max(...sample.map((row) => row.races));
  return { min, max, multiplierAtMin: averageRatio + multiplierPerRace * (min - averageRaces), multiplierPerRace };
}
/** Purchased rating with the race-count correction fitted only on the training rows. */
function heldOutPurchased(row: PurchasedRow, training: PurchasedRow[]): number {
  const heldOut = raceFit(training);
  const races = Math.max(heldOut.min, Math.min(heldOut.max, row.races));
  return row.predicted * (heldOut.multiplierAtMin + heldOut.multiplierPerRace * (races - heldOut.min));
}

test('the bounded Grandmasters skill rating fit improves predictions with each setup held out', () => {
  const rows = purchasedRows();
  const fitted = raceFit(rows);
  const rounded = (x: number) => Number(x.toFixed(5));
  assert.deepEqual({ ...fitted, multiplierAtMin: rounded(fitted.multiplierAtMin), multiplierPerRace: rounded(fitted.multiplierPerRace) }, GRANDMASTERS_SKILL_RATING_BY_RACES);
  const before = sum(rows.map((row) => (row.predicted - row.logged) ** 2));
  const after = sum(rows.map((row) => (heldOutPurchased(row, rows.filter((other) => other.setup !== row.setup)) - row.logged) ** 2));
  assert.ok(after < before, `held-out rating RMSE ${Math.sqrt(after / rows.length)} against ${Math.sqrt(before / rows.length)}`);
});

function purchaseReplay(row: PurchasedRow) {
  const { run, id, logged: rating, races } = row, { plan } = replayReal(run, false);
  const deck = plan.deckResult.deck;
  const targets = creditedTargets(deck, plan.ctx);
  const coverage = creditedSources(deck, plan.ctx);
  const goal = { required: [], preferred: [] };
  const buy = purchasePolicy(targets, goal, plan.apt);
  const logged = bought(run).map(withPrerequisites);
  const ids = new Set(logged.map(({ target }) => target.id));
  const observed = { families: ids.size, gold: logged.filter(({ skill, target }) => target.gold?.id === skill.id).length,
    circles: logged.filter(({ skill, target }) => target.circle?.id === skill.id).length };
  const scores: number[] = [], weights: number[] = [];
  let predicted = 0, actualBudget = 0, left = 0, gold = 0, families = 0, circles = 0, overlap = 0, unknown = 0;
  const dist = offerDistribution(coverage);
  assert.ok(!dist.exact);
  dist.each(FINAL_GOAL_SAMPLES, (offers, w) => {
    const p = buy(offers, plan.pred.sp);
    scores.push(p.rating);
    weights.push(w);
    predicted += w * p.rating;
    actualBudget += w * buy(offers, run.skillPoints).rating;
    left += w * p.left;
    gold += w * p.goldCount;
    circles += w * p.circles;
    families += w * p.bought.size;
    unknown += w * Number(p.unknown.size > 0);
    for (const id of ids) if (p.bought.has(id)) overlap += w;
    assert.ok(p.left >= 0 && sum([...p.bought.values()].map((o) => o.cost)) + p.left === Math.floor(plan.pred.sp));
  });
  const hints = new Map<number, number>();
  for (const source of [...coverage.values()].flat()) {
    if (source.kind === 'innate' || source.kind === 'awakening') hints.set(source.skillId, 0);
  }
  const hinted = [...learnLevels(run)].flatMap(([name, level]) => {
    const skill = releasedSkill(name);
    if (!skill) return [];
    hints.set(skill.id, level);
    return resolveTarget(skill.id, data) ?? [];
  });
  const actualHints = purchasePolicy([...targets, ...hinted], goal, plan.apt)(hints, plan.pred.sp);
  const variance = sum(scores.map((v, i) => weights[i]! * (v - predicted) ** 2));
  return { scores, weights, predicted, variance, actualBudget, actualHints: actualHints.rating, hintedGold: actualHints.goldCount, observed, gold, circles, families,
    overlap, left, unknown, sp: plan.pred.sp, id, logged: rating, races, run };
}

function reportPurchases(t: import('node:test').TestContext, sample: ReturnType<typeof purchaseReplay>[]) {
  const regular = sample.filter((r) => !r.run.conditions.includes('Fast Learner'));
  const known = regular.filter((r) => r.run.skillPointsLeft !== undefined);
  const avg = <T>(rows: T[], fn: (row: T) => number) => mean(rows.map(fn)).toFixed(1);
  for (const k of ['families', 'gold', 'circles'] as const) {
    t.diagnostic(`${k} forecast ${avg(regular, (r) => r[k])} · observed ${avg(regular, (r) => r.observed[k])}`);
  }
  t.diagnostic(`${regular.length} runs without Fast Learner · overlap ${avg(regular, (r) => r.overlap)} families · unknown prices ${avg(regular, (r) => 100 * r.unknown)}% of draws`);
  t.diagnostic(`${known.length} known balances · SP left ${avg(known, (r) => r.left)} vs ${avg(known, (r) => r.run.skillPointsLeft!)} · spent ${avg(known, (r) => Math.floor(r.sp) - r.left)} vs ${avg(known, (r) => r.run.skillPoints - r.run.skillPointsLeft!)}`);
  t.diagnostic(`Gold with recorded hints and predicted SP ${avg(regular, (r) => r.hintedGold)}`);
  for (const k of ['predicted', 'actualBudget', 'actualHints'] as const) {
    t.diagnostic(`Raw purchase rating MAE (${k}) ${avg(regular, (r) => Math.abs(r[k] - r.logged))}`);
  }
  for (const r of sample.filter((r) => !regular.includes(r))) t.diagnostic(`${r.id} Fast Learner · raw purchase error ${(r.predicted - r.logged).toFixed(1)}`);
}

type RatingBenchmark = typeof original | typeof benchmark;
type RatingFold = { group: string; held: string[]; fit: Pick<ScenarioModel, 'cardTurns' | 'cardStatRates' | 'eventStats'> };

test('Grandmasters rating accuracy on the original and expanded samples', (t) => {
  const samples = [];
  for (const sample of [original, benchmark]) {
    const output = runPython(t, ['analysis/held_out_runs.py', ...sample.purchasingRuns, 'real-run-9']);
    if (output === undefined) return;
    samples.push({ sample, folds: JSON.parse(output) as RatingFold[] });
  }
  const rows = purchasedRows();
  assert.deepEqual(rows.map((row) => row.id), benchmark.purchasingRuns);
  const simulations = rows.map(purchaseReplay);
  reportPurchases(t, simulations);
  for (const { sample, folds } of samples) {
    t.diagnostic(`${sample.purchasingRuns.length} purchasing runs against ${sample.commit}`);
    const included = ({ id }: { id: string }) => sample.purchasingRuns.includes(id);
    checkRatings(t, sample, simulations.filter(included), rows.filter(included), folds);
  }
});

function checkRatings(t: import('node:test').TestContext, benchmark: RatingBenchmark,
  simulations: ReturnType<typeof purchaseReplay>[], rows: PurchasedRow[], folds: RatingFold[]) {
  assert.deepEqual(rows.map((row) => row.id), benchmark.purchasingRuns);
  const scenario = must(scenarioModel(data.model, GRANDMASTERS));
  const previousRmse = 'rmse' in benchmark ? benchmark.rmse : { setup: { stats: 344, total: 495 }, character: { stats: 382, total: 537 }, deck: { stats: 397, total: 585 } };
  const results = [];
  for (const group of ['setup', 'character', 'deck'] as const) {
    const previous = previousRmse[group];
    const errors = folds.filter((fold) => fold.group === group).flatMap(({ held, fit }) => {
      const model = { ...data.model, scenarios: { ...data.model.scenarios, [GRANDMASTERS]: { ...scenario, ...fit } } };
      const training = rows.filter((row) => !held.includes(row.id));
      const residual = fitPurchaseResidual(simulations.filter((r) => !held.includes(r.id)));
      return rows.filter((row) => held.includes(row.id)).map((row) => {
        const { plan } = replayReal(row.run, false, model);
        const stats = plan.rank.statPts - sum(row.run.stats.map(statScore));
        const skillMean = plan.rank.uniquePts + heldOutPurchased(row, training);
        const skillSd = plan.ctx.settings.skillScoreSd;
        const statsInput = { rawMean: plan.rawFinalMean, sd: plan.rawFinalSd, caps: plan.statCaps?.cap, rawUnits: true, skillSd };
        const { scores } = rankSamples({ ...statsInput, skillPoints: 0 });
        const { pSS } = goalRankBands({ ...statsInput, skillPoints: skillMean }, DEFAULT_RUN.goal, plan.rank.ssMin);
        const brier = (pSS - Number(row.run.rating >= plan.rank.ssMin)) ** 2;
        const sim = must(simulations.find((s) => s.id === row.id));
        close(sim.sp, plan.pred.sp, 'pre-run SP independent of stat fit');
        const shift = plan.rank.uniquePts + residual.correction(row.races);
        const joint = scores.map((v, i) => v + sim.scores[i]!);
        const candidate = { error: plan.rank.statPts + shift + sim.predicted - row.run.rating,
          crps: ratingCrps(joint, shift, residual.sd, row.run.rating, sim.weights) };
        return { id: row.id, setup: row.setup, candidate, brier, focus: row.run.focus, stats, error: plan.rank.statPts + skillMean - row.run.rating,
          crps: ratingCrps(scores, skillMean, skillSd, row.run.rating) };
      });
    });
    assert.deepEqual(errors.map((r) => r.id).sort(), rows.map((r) => r.id).sort());
    if (group === 'character') {
      const observations = errors.map(({ id, error }) => {
        const { run } = must(rows.find((row) => row.id === id));
        const s = realSetup(run.setupId);
        return { id: id.replace('real-run-', ''), actual: run.rating, forecast: run.rating + error,
          fixed: [run.scenarioId, s.traineeCardId, s.traineeStars, s.potentialLevel, s.runningStyle, s.parents, s.parentBlueSparks, s.eventBoost],
          deck: s.deck, agenda: s.agenda, priorities: s.prioritizedSkills, focus: run.focus };
      });
      for (const axis of axes) {
        const result = must(matchedDecisions(observations, axis), axis);
        t.diagnostic(`${axis} · matched groups ${result.comparisons.length} · mean absolute gap error ${result.gapError.toFixed(1)} · rating regret ${result.regret.toFixed(1)}`);
        for (const { pairs } of result.comparisons) for (const p of pairs) {
          t.diagnostic(`runs ${p.left.join(',')} vs ${p.right.join(',')} · predicted gap ${p.forecast.toFixed(1)} · observed ${p.actual.toFixed(1)} · ${p.direction}`);
        }
      }
    }
    const metrics = ratingMetrics(errors);
    const candidate = ratingMetrics(errors.map((r) => ({ ...r, ...r.candidate })));
    const delta = compareRatings(candidate.plans, Object.fromEntries(metrics.plans.map((p) => [p.key, p.crps])));
    t.diagnostic(`${group} simulated purchases · CRPS ${candidate.crps.toFixed(2)} · mean MAE ${candidate.meanError.toFixed(1)} · bias ${candidate.bias.toFixed(1)} · RMSE ${candidate.rmse.toFixed(1)} · worst omission gain ${delta.remainingGain.toFixed(2)}`);
    if (group === 'setup') for (const r of errors) t.diagnostic(`${r.id} rating errors · current ${Math.round(r.error)} · simulated ${Math.round(r.candidate.error)}`);
    const statRmse = Math.sqrt(mean(errors.map((r) => r.stats ** 2)));
    const comparison = group === 'setup' ? compareRatings(metrics.plans, benchmark.setup) : null;
    const reference = group === 'setup' ? must(comparison).reference : benchmark[group];
    t.diagnostic(`${group} held out · CRPS ${metrics.crps.toFixed(2)} (benchmark ${reference.toFixed(2)}) · rating RMSE ${metrics.rmse.toFixed(1)} · stat RMSE ${statRmse.toFixed(1)} · SS Brier score ${mean(errors.map((r) => r.brier)).toFixed(4)}`);
    if (comparison) {
      const signed = (v: number) => Math.abs(v) < 0.05 ? '0.0' : (v > 0 ? '+' : '') + v.toFixed(1);
      const percent = Math.round(comparison.skill * 10_000) / 100;
      t.diagnostic(`${errors.length} runs, ${metrics.plans.length} plans · CRPS improvement vs ${benchmark.commit} ${percent.toFixed(2)}% · target <225 ${metrics.crps < 225 ? 'met' : 'not met'}`);
      t.diagnostic(`MAE of plan means ${metrics.meanError.toFixed(1)} · bias (forecast − actual) ${signed(metrics.bias)}`);
      t.diagnostic(`Smallest CRPS gain after dropping one setup ${signed(comparison.remainingGain)} (omitted ${comparison.omitted})`);
    }
    results.push({ group, previous, reference, statRmse, metrics, comparison });
  }
  for (const { group, previous, reference, statRmse, metrics, comparison } of results) {
    assert.ok(statRmse < previous.stats, `${group} held out, stat RMSE ${statRmse} against ${previous.stats}`);
    assert.ok(metrics.rmse < previous.total, `${group} held out, total RMSE ${metrics.rmse} against ${previous.total}`);
    assert.ok(Math.round(metrics.crps) <= Math.round(reference), `${group} held out, CRPS ${metrics.crps} against ${reference}`);
    if (comparison) {
      assert.ok(Math.round(metrics.meanError) <= Math.round(benchmark.meanError), `MAE of plan means ${metrics.meanError} against ${benchmark.meanError}`);
      assert.ok(Math.round(comparison.remainingGain) >= 0, `CRPS regressed outside ${comparison.omitted}`);
    }
  }
}

test('Grandmasters total races adjust both the displayed rating and the SS odds', () => {
  const share = (races: number) => skillRatingShareForRun(DEFAULT_SETTINGS, races);
  assert.equal(share(9), share(12));
  assert.ok(share(12) > share(18) && share(18) > share(28));
  assert.equal(share(28), share(40));
  assert.equal(skillRatingShareForRun({ ...DEFAULT_SETTINGS, skillRatingShare: 0 }, 9), 0);
  assert.equal(skillRatingShareForRun({ ...DEFAULT_SETTINGS, scenarioId: OUR_GRAND_CONCERT }, 18), DEFAULT_SETTINGS.skillRatingShare);

  for (const id of ['real-run-11', 'real-run-1', 'real-run-12']) {
    const { plan } = replayReal(must(realRuns.runs.find((run) => run.id === id)));
    const expectedShare = share(plan.ctx.races);
    assert.equal(plan.rank.purchasedShare, expectedShare);
    const skillPoints = plan.rank.uniquePts + plan.skillRating.score * expectedShare;
    close(plan.rank.skillPts, skillPoints, id);
    const stats = { rawMean: plan.rawFinalMean, sd: plan.rawFinalSd, caps: plan.statCaps?.cap, rawUnits: true, skillPoints, skillSd: DEFAULT_SETTINGS.skillScoreSd };
    const expected = goalRankBands(stats, DEFAULT_RUN.goal, plan.rank.ssMin).pSS;
    close(plan.rank.pSS, expected, id);
    close(plan.goalEstimate.pSS, expected, id);
  }
});

test('the predicted skill part of the rating is within the repeated runs\' own spread of it, each run and their mean, and within 12% for the other setups', () => {
  const raceOrScenario = new Set([...must(factors.race), ...must(factors.scenario)].map(factorName));
  const withoutHint = whiteSparks().filter((spark) => !hintedBySpark.has(spark.name));
  assert.deepEqual(withoutHint.filter((spark) => !raceOrScenario.has(spark.name)), [], 'every white spark that is not a skill spark is a race or scenario spark');
  assert.deepEqual(whiteSparks().filter((spark) => hintedBySpark.has(spark.name) && goalFamily(hintedBySpark.get(spark.name)!, data) == null), [], 'every skill spark hints a released family');
  const skillPartOf = (run: RealRun) => run.rating - sum(run.stats.map(statScore));
  const repeated = realRuns.runs.filter((run) => run.setupId === 'seiun-sky-front');
  assert.equal(repeated.length, 5);
  const logged = repeated.map(skillPartOf);
  const mean = sum(logged) / logged.length;
  const spread = Math.sqrt(sum(logged.map((v) => (v - mean) ** 2)) / (logged.length - 1));
  const predicted = repeated.map((run) => replayReal(run).skillPart);
  repeated.forEach((run, i) => {
    const miss = predicted[i]! - logged[i]!;
    assert.ok(Math.abs(miss) <= 2 * spread, `${run.id}: skill part ${Math.round(predicted[i]!)} against ${logged[i]} logged, ${Math.round(miss)} off (allowed ${Math.round(2 * spread)})`);
  });
  const meanMiss = sum(predicted) / predicted.length - mean;
  const meanMark = 2 * spread / Math.sqrt(logged.length);
  assert.ok(Math.abs(meanMiss) <= meanMark, `mean of the runs: ${Math.round(meanMiss)} off (allowed ${Math.round(meanMark)})`);
  for (const run of realRuns.runs.filter((r) => !repeated.includes(r) && r.skillsBought !== false)) {
    within(replayReal(run).skillPart, skillPartOf(run), 0.12, `${run.id}, skill part`);
  }
});

test('a real run with three more races logged fewer card stats, more career SP and more fans, by about what the model changes', () => {
  const shorter = realRuns.runs.filter((run) => run.setupId === 'seiun-sky-front'), longer = realRuns.runs.filter((run) => run.setupId === 'seiun-sky-front-more-races');
  assert.deepEqual([shorter.length, longer.length], [5, 1]);
  const [short, long] = [replayReal(shorter[0]!), replayReal(longer[0]!)];
  assert.deepEqual([short.plan.ctx.races, long.plan.ctx.races], [21, 24]);
  assert.deepEqual(realSetup(longer[0]!.setupId).deck, realSetup(shorter[0]!.setupId).deck);
  const mean = (of: (run: (typeof realRuns.runs)[number]) => number) => sum(shorter.map(of)) / shorter.length;
  const cardStats = (run: (typeof realRuns.runs)[number]) => sum(run.cards.flatMap((c) => c.stats));
  const careerSp = (plan: ReturnType<typeof replayReal>['plan']) => plan.pred.sp - plan.pred.cardSp;
  const changes: [string, number, number][] = [
    ['card stats', sum(long.plan.pred.cardStats) - sum(short.plan.pred.cardStats), cardStats(longer[0]!) - mean(cardStats)],
    ['career SP', careerSp(long.plan) - careerSp(short.plan), longer[0]!.events.sp - mean((run) => run.events.sp)],
    ['fans', long.plan.fans.total - short.plan.fans.total, longer[0]!.fans - mean((run) => run.fans)],
  ];
  assert.deepEqual(changes.map(([, , logged]) => Math.sign(logged)), [-1, 1, 1]);
  for (const [what, predicted, logged] of changes) within(predicted, logged, 0.25, `${what} changed by three more races`);
});

/** The deck pictured on the Loopacord workbook's Race Schedule sheet, which every Our Grand Concert career SP row was measured with. */
const workbookSample = [30078, 30074, 20031, 20027, 30084, 30052].map((id) => ({ card: must(data.cardById.get(id)), lb: 4 }));
const deckOf = (cards: { id: number; lb: number }[]) => cards.map((c) => ({ card: must(data.cardById.get(c.id)), lb: c.lb }));

test('the Race Bonus behind each career SP row and the amount a race earns come from the recorded runs and the workbook\'s sample deck', () => {
  const perRace = (sp: Record<string, number>, reference: Record<string, number>) => {
    const [low, high] = Object.keys(sp).map(Number).sort((a, b) => a - b).slice(-2) as [number, number];
    const weight = (races: number) => races * (1 + reference[races]! / 100);
    return (sp[high]! - sp[low]!) / (weight(high) - weight(low));
  };

  const gm = must(scenarioModel(data.model, GRANDMASTERS));
  assert.equal(fanRuns.shared.lowerGradeRaces, true);
  assert.ok(!(String(fanRuns.runs[0]!.races) in gm.eventSp), 'agendas with G2 and G3 races give no career SP row');
  assert.deepEqual(Object.keys(gm.eventSp), [...new Set(grandmasters.map((r) => String(r.races)))].sort((a, b) => Number(a) - Number(b)));
  for (const [races, sp] of Object.entries(gm.eventSp)) {
    const runs = grandmasters.filter((r) => String(r.races) === races);
    close(sp, sum(runs.map((r) => r.events.sp)) / runs.length, `career SP at ${races} races`);
    close(must(gm.eventSpRaceBonus.reference[races]), sum(runs.map((r) => deckRaceBonus(deckOf([...shared.fixedDeck, r.fifthCard, shared.borrowed])))) / runs.length, `Race Bonus at ${races} races`);
  }
  close(gm.eventSpRaceBonus.perRace, perRace(gm.eventSp, gm.eventSpRaceBonus.reference), 'Grandmasters SP a race');

  const fitted = data.model;
  assert.deepEqual(Object.keys(fitted.eventSpRaceBonus.reference).sort(), Object.keys(fitted.eventSp).sort());
  for (const bonus of Object.values(fitted.eventSpRaceBonus.reference)) assert.equal(bonus, deckRaceBonus(workbookSample));
  assert.equal(deckRaceBonus(workbookSample), 60);
  close(fitted.eventSpRaceBonus.perRace, perRace(fitted.eventSp, fitted.eventSpRaceBonus.reference), 'Our Grand Concert SP a race');
  assert.ok(Math.abs(fitted.eventSpRaceBonus.perRace - 44.0) < 0.05 && Math.abs(gm.eventSpRaceBonus.perRace - 45.3) < 0.05, 'the amounts the docs state');
});

test('career SP moves with the deck\'s Race Bonus by the measured amount a race in each scenario, and a deck at the measured Race Bonus keeps the measured value', () => {
  const run1 = must(grandmasters.find((r) => r.id === 'run-1'));
  const calibrationDeck = deckOf([...shared.fixedDeck, run1.fifthCard, shared.borrowed]);
  const careerSp = (deck: typeof calibrationDeck, races: number, scenarioId: number) => {
    const p = predictDeck(deck, null, races, 'balanced', 0, data.model, { ...DEFAULT_SETTINGS, scenarioId });
    return { career: p.sp - p.cardSp, cardSp: p.cardSp };
  };
  for (const [scenarioId, deck, measured] of [[OUR_GRAND_CONCERT, workbookSample, [23, 28]], [GRANDMASTERS, calibrationDeck, [9, 18]]] as const) {
    const events = scenarioModel(data.model, scenarioId) ?? data.model;
    for (const races of measured) {
      assert.equal(deckRaceBonus(deck), events.eventSpRaceBonus.reference[races]);
      close(careerSp(deck, races, scenarioId).career, events.eventSp[races]!, `scenario ${scenarioId} at ${races} races`);
    }
    const [first, ...rest] = deck;
    const boosted = structuredClone(first!.card);
    const raceBonus = String(EFFECT.raceBonus);
    boosted.effectsByLb[first!.lb]![raceBonus] = (boosted.effectsByLb[first!.lb]![raceBonus] ?? 0) + 10;
    const more = [{ card: boosted, lb: first!.lb }, ...rest];
    assert.equal(deckRaceBonus(more), deckRaceBonus(deck) + 10);
    for (const races of [9, 18, 21, 23, 28]) {
      const a = careerSp(deck, races, scenarioId), b = careerSp(more, races, scenarioId);
      assert.equal(b.cardSp, a.cardSp, 'the card rows do not change');
      close(b.career - a.career, races * events.eventSpRaceBonus.perRace * 10 / 100, `scenario ${scenarioId}: 10 points of Race Bonus at ${races} races`);
    }
  }
});

test('career SP between rows measured at different Race Bonus blends the moved rows, and an agenda over 40 races is read at 40', () => {
  const gm = must(scenarioModel(data.model, GRANDMASTERS));
  const moved = (events: typeof gm | typeof data.model, races: number, raceBonus: number) =>
    must(events.eventSp[races]) + races * events.eventSpRaceBonus.perRace * (raceBonus - must(events.eventSpRaceBonus.reference[races])) / 100;
  assert.notEqual(gm.eventSpRaceBonus.reference[18], gm.eventSpRaceBonus.reference[28]);
  const at21 = moved(gm, 18, 25) + (moved(gm, 28, 25) - moved(gm, 18, 25)) * (21 - 18) / (28 - 18);
  close(eventSp(25, 21, data.model, GRANDMASTERS), at21, 'Grandmasters at 21 races and 25%');
  assert.equal(Math.round(at21), 1558);

  const at40 = moved(data.model, 23, 60) + (moved(data.model, 28, 60) - moved(data.model, 23, 60)) * (40 - 23) / (28 - 23);
  close(eventSp(60, 43, data.model, OUR_GRAND_CONCERT), at40, 'Our Grand Concert at 43 races and 60%');
  assert.equal(Math.round(at40), 3421);
});

if (process.env.npm_lifecycle_event === 'evaluate:purchases') test('Purchase search experiments', async () => {
  const { benchmarkSearch } = await import('./purchase-search.ts');
  const sample = purchasedRows().map(purchaseReplay);
  const calibration = fitPurchaseResidual(sample);
  const spError = Math.sqrt(mean(sample.map((s) => (s.run.skillPoints - s.sp) ** 2)));
  const plans = [9, 18, 28].map((races) => replay(must(grandmasters.find((r) => r.races === races))));
  await benchmarkSearch(data, plans, calibration, spError, (line) => console.log(line));
});

if (process.env.npm_lifecycle_event === 'evaluate:cards') test('Card transfer experiments', async (t) => {
  const output = runPython(t, ['analysis/card_transfer.py']);
  assert.ok(output);
  const experiment: import('./card-transfer.ts').Experiment = JSON.parse(output);
  const { adjustments, forecast } = await import('./card-transfer.ts');
  for (const [key, result] of Object.entries(experiment.report)) t.diagnostic(`${key} · ${JSON.stringify(result)}`);
  t.diagnostic(`Real deck profiles with deck-dependent uniques · ${experiment.conditionalDecks}`);
  const rows = purchasedRows();
  const scenario = must(scenarioModel(data.model, GRANDMASTERS));
  const variants = ['current', 'deck', 'bounded', 'transfer', 'spread', 'masked', 'neighbors', 'maskedSpread'] as const;
  const updates = rows.map((row) => {
    const { plan, cards } = replayReal(row.run, false);
    const delta = adjustments(experiment, row.id, plan, cards);
    const budget = (change: number) => {
      const skill = estimateSkillRating(plan.deckResult.deck, plan.ctx, plan.pred.sp + change, plan.apt);
      const predicted = skill.score * DEFAULT_SETTINGS.skillRatingShare;
      return { ...row, predicted, ratio: row.logged / predicted };
    };
    const spError = plan.pred.sp - row.run.skillPoints;
    return { row, transfer: budget(delta.sp), masked: budget(delta.maskedSp), spError, adjustedError: spError + delta.sp };
  });
  for (const metric of ['spError', 'adjustedError'] as const) {
    t.diagnostic(`${metric} · total SP RMSE ${Math.sqrt(mean(updates.map((r) => r[metric] ** 2))).toFixed(2)}`);
  }
  const decks = experiment.folds.filter((f) => f.group === 'deck');
  for (const group of ['setup', 'character', 'deck']) {
    const results = experiment.folds.filter((f) => f.group === group).flatMap(({ held, fit, offsets, bounded }) => {
      const model = { ...data.model, scenarios: { ...data.model.scenarios, [GRANDMASTERS]: { ...scenario, ...fit } } };
      const training = updates.filter(({ row }) => !held.includes(row.id));
      return updates.filter(({ row }) => held.includes(row.id)).map((item) => {
        const { row } = item;
        const { plan, cards } = replayReal(row.run, false, model);
        const delta = adjustments(experiment, row.id, plan, cards);
        const skills = (k: 'row' | 'transfer' | 'masked') => heldOutPurchased(item[k], training.map((v) => v[k]));
        return { row, values: variants.map((variant) => {
          const masked = variant === 'masked' || variant === 'neighbors' || variant === 'maskedSpread';
          const shift = variant === 'deck' ? must(offsets[row.id]) : variant === 'bounded' ? must(bounded[row.id])
            : masked ? variant === 'neighbors' ? delta.retained : delta.formula : undefined;
          const variance = variant === 'spread' ? delta.variance : variant === 'maskedSpread' ? delta.maskedVariance : undefined;
          const score = skills(masked ? 'masked' : variant === 'transfer' ? 'transfer' : 'row');
          return { setup: row.setup, focus: row.run.focus, ...forecast(plan, row.run.rating, score, shift, variance) };
        }) };
      });
    });
    assert.deepEqual(results.map(({ row }) => row.id).sort(), benchmark.purchasingRuns.slice().sort());
    const metrics = variants.map((_, i) => ratingMetrics(results.map((r) => r.values[i]!)));
    for (const [i, m] of metrics.entries()) {
      const baseIndex = variants[i] === 'neighbors' || variants[i] === 'maskedSpread' ? variants.indexOf('masked') : 0;
      const base = metrics[baseIndex]!;
      const worstDeck = Math.min(...decks.map((deck) => {
        const others = results.filter((r) => !deck.held.includes(r.row.id));
        return ratingMetrics(others.map((r) => r.values[baseIndex]!)).crps - ratingMetrics(others.map((r) => r.values[i]!)).crps;
      }));
      const delta = compareRatings(m.plans, Object.fromEntries(base.plans.map((p) => [p.key, p.crps])));
      assert.ok([m.crps, m.meanError, m.bias, m.rmse, delta.remainingGain].every(Number.isFinite));
      t.diagnostic(`${group} ${variants[i]} · CRPS ${m.crps.toFixed(3)} · plan MAE ${m.meanError.toFixed(2)} · bias ${m.bias.toFixed(2)} · RMSE ${m.rmse.toFixed(2)} · worst gain omitting a setup ${delta.remainingGain.toFixed(3)} or a deck ${worstDeck.toFixed(3)}`);
    }
  }
});
