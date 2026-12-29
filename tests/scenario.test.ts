import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { must, otherScenarioWording } from './helpers.ts';
import { loadData } from '../src/data.ts';
import scenariosJson from '../data/scenarios.json' with { type: 'json' };
import { ALL_ADVANCED_SETTINGS, advancedSettingGroups, DEFAULT_SETTINGS, SCENARIO_ONLY_SETTINGS, settingHelp, type Settings } from '../src/settings.ts';
import { planRun, type RunInput } from '../src/model/run.ts';
import { DECK_SIZE, GRANDMASTERS, GRANDMASTERS_GODDESS_EVENT, GRANDMASTERS_REWARD_SKILLS, OUR_GRAND_CONCERT, SCENARIO_FINALE_FANS, SCENARIO_LINK_CHAR, SCENARIO_NAME, SCENARIO_STAT_CAPS, SUPPORTED_SCENARIOS } from '../src/model/rules.ts';
import { FOCUSES, perStat, type Focus } from '../src/types.ts';
import { cardContribution, deckRaceBonus, eventSp, hasLinkedCard, predictDeck, raceScale, referenceObservation, runContribution, scenarioModel } from '../src/model/stats.ts';
import { defaultOption, isEventSource, resolveEventSources, resolveTarget, scenarioCompletionSources, scenarioOptions, scenarioSources } from '../src/model/sparks.ts';
import { DEFAULT_RUN, defaultPins, defaultState, scenarioLinkCardIds } from '../src/state.ts';
import { decodeRewards } from '../scripts/event-import.ts';

const data = loadData();
const scenarios = scenariosJson as { id: number; linkedChars: { charId: number }[] }[];
const concert = { ...DEFAULT_SETTINGS, scenarioId: OUR_GRAND_CONCERT };
const masters = { ...DEFAULT_SETTINGS, scenarioId: GRANDMASTERS };

test('every supported scenario has a name, stat caps, its own races and a linked card in the data', () => {
  for (const id of SUPPORTED_SCENARIOS) {
    assert.ok(SCENARIO_NAME[id], `name of scenario ${id}`);
    assert.equal(SCENARIO_STAT_CAPS[id]?.length, 5);
    assert.ok(SCENARIO_FINALE_FANS[id]);
    assert.ok(must(scenarios.find((s) => s.id === id)).linkedChars.some((c) => c.charId === SCENARIO_LINK_CHAR[id]), `linked character of scenario ${id}`);
    assert.ok(scenarioLinkCardIds(data, id).length > 0, `a linked card for scenario ${id}`);
  }
  assert.deepEqual(defaultPins(data), [scenarioLinkCardIds(data, DEFAULT_SETTINGS.scenarioId)[0]]);
  assert.equal(must(data.cardById.get(scenarioLinkCardIds(data, GRANDMASTERS)[0]!)).type, 'group');
});

const close = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} vs ${expected}`);
const linkCard = must(data.cardById.get(scenarioLinkCardIds(data, GRANDMASTERS)[0]!));
const others = data.cards.filter((c) => c.rarity === 'SSR' && c.charId !== SCENARIO_LINK_CHAR[GRANDMASTERS] && c.charId !== SCENARIO_LINK_CHAR[OUR_GRAND_CONCERT]).slice(0, DECK_SIZE).map((card) => ({ card, lb: 4 }));
const linkedDeck = [{ card: linkCard, lb: 0 }, ...others.slice(1)];
const lightHello = must(data.cardById.get(scenarioLinkCardIds(data, OUR_GRAND_CONCERT)[0]!));
const concertDeck = [{ card: lightHello, lb: 4 }, ...others.slice(1)];

test('only the fitted scenario has no scenario model, and Grandmasters measures every part it replaces', () => {
  assert.equal(scenarioModel(data.model, OUR_GRAND_CONCERT), undefined);
  const gm = must(scenarioModel(data.model, GRANDMASTERS));
  assert.ok(gm.cardStats > 0.9 && gm.cardStats < 1);
  const races = Object.keys(gm.eventSp);
  assert.ok(races.every((n) => n in gm.eventSpRaceBonus.reference));
  assert.ok(races.includes(String(data.model.races.reference)) && Object.keys(gm.cardSp).includes(String(data.model.races.reference)));
  assert.ok(must(gm.unlinked).stats > 0.6 && must(gm.unlinked).stats < 0.75 && must(gm.unlinked).sp > 0.6 && must(gm.unlinked).sp < 0.75);
  assert.deepEqual([...new Set(gm.linkedCardRows.map((row) => row.cardId))], [linkCard.id]);
  assert.ok(gm.linkedCardRows.some((row) => row.lb === 0) && gm.linkedCardRows.some((row) => row.lb === 4));
});

test('Grandmasters scales a referenced card by its own factors and leaves Our Grand Concert unchanged', () => {
  const gm = must(scenarioModel(data.model, GRANDMASTERS)), reference = data.model.races.reference;
  const { card, lb } = must(others.find((d) => referenceObservation(d.card, d.lb, data.model)?.lb === d.lb), 'a card with a reference at LB4');
  const row = cardContribution(card, lb, data.model);
  for (const races of [9, 18, reference]) {
    const scale = raceScale(races, data.model, concert);
    const mastersScale = (gm.cardTurns - races) / (gm.cardTurns - reference);
    const inConcert = runContribution(card, lb, concertDeck, races, data.model, concert);
    const inMasters = runContribution(card, lb, linkedDeck, races, data.model, masters);
    row.stats.forEach((v, i) => { close(inConcert.stats[i]!, v * scale, 'concert stat'); close(inMasters.stats[i]!, v * mastersScale * gm.cardStats, 'masters stat'); });
    close(inConcert.sp, row.sp * scale, 'concert SP');
    close(inMasters.sp, row.sp * gm.cardSp[races]!, 'masters SP');
  }
  const between = runContribution(card, lb, linkedDeck, 23, data.model, masters).sp / row.sp;
  close(between, (gm.cardSp[18]! + gm.cardSp[reference]!) / 2, 'card SP midway between two measured race counts');
});

test('measured training rates use the exact limit break and preserve the turn override and unlinked share', () => {
  const gm = must(scenarioModel(data.model, GRANDMASTERS));
  const card = must(data.cardById.get(20005));
  const rates = must(gm.cardStatRates['20005:4']);
  const row = (races: number, deck = linkedDeck, settings = masters) => runContribution(card, 4, deck, races, data.model, settings);
  assert.deepEqual(row(23).stats, [26, 60, 135, 26, 26]);
  assert.deepEqual(row(gm.cardTurns).stats, [0, 0, 0, 0, 0]);
  assert.equal(gm.cardStatRates['20005:3'], undefined);
  const adjusted = row(23, linkedDeck, { ...masters, totalTurnsOverride: 78 });
  for (const [i, rate] of rates.entries()) {
    assert.equal(adjusted.stats[i], Math.floor(rate * (gm.cardTurns - data.model.races.reference) * 55 / 50));
    close(row(23, others).stats[i]!, row(23).stats[i]! * gm.unlinked!.stats, 'linked rate adjusted once');
  }
  assert.equal(adjusted.sp, row(23).sp);
});

test('the Grandmasters linked card uses its own rows at every limit break, in Grandmasters only', () => {
  const gm = must(scenarioModel(data.model, GRANDMASTERS)), reference = data.model.races.reference;
  for (const row of gm.linkedCardRows) {
    assert.deepEqual(cardContribution(linkCard, row.lb, data.model, {}, GRANDMASTERS), { stats: row.stats, sp: row.sp, source: 'observed', runs: row.runs });
    const run = runContribution(linkCard, row.lb, [{ card: linkCard, lb: row.lb }, ...others.slice(1)], 18, data.model, masters);
    const rates = gm.cardStatRates[`${row.cardId}:${row.lb}`];
    row.stats.forEach((v, i) => close(run.stats[i]!, rates ? Math.floor(rates[i]! * (gm.cardTurns - 18)) : v * raceScale(18, data.model, masters), 'linked card stat'));
    close(run.sp, row.sp * gm.cardSp[18]! / gm.cardSp[reference]!, 'linked card SP');
  }
  assert.equal(cardContribution(linkCard, 1, data.model, {}, GRANDMASTERS).source, 'observed+model');
  assert.equal(cardContribution(linkCard, 0, data.model).source, 'model', 'no reference outside Grandmasters');
});

test('a Grandmasters deck without the linked card keeps the measured share of every card, and career rewards change only with the Race Bonus', () => {
  const gm = must(scenarioModel(data.model, GRANDMASTERS)), unlinked = must(gm.unlinked);
  assert.ok(hasLinkedCard(linkedDeck, masters) && !hasLinkedCard(others, masters));
  const { card, lb } = others[1]!;
  const withLink = runContribution(card, lb, linkedDeck, 28, data.model, masters), without = runContribution(card, lb, others, 28, data.model, masters);
  withLink.stats.forEach((v, i) => close(without.stats[i]!, v * unlinked.stats, 'unlinked stat'));
  close(without.sp, withLink.sp * unlinked.sp, 'unlinked SP');
  const a = predictDeck(linkedDeck, null, 28, 'balanced', 0, data.model, masters), b = predictDeck(others, null, 28, 'balanced', 0, data.model, masters);
  assert.deepEqual(b.eventStats, a.eventStats);
  for (const [deck, p] of [[linkedDeck, a], [others, b]] as const) close(p.sp - p.cardSp, eventSp(deckRaceBonus(deck), 28, data.model, GRANDMASTERS), 'career SP follows the Race Bonus only');
});

const withoutShare = { ...data, model: { ...data.model, unlinked: undefined } };
function concertPlan(deck: typeof others, planData = data) {
  const selection = deck.map((d, i) => ({ id: d.card.id, lb: d.lb, borrowed: i === deck.length - 1 }));
  const own = deck.slice(0, -1);
  const input: RunInput = { ...structuredClone(DEFAULT_RUN), pinnedIds: own.map((d) => d.card.id) };
  const plan = planRun(input, concert, Object.fromEntries(own.map((d) => [d.card.id, d.lb])), planData, { selection, search: false });
  assert.deepEqual(plan.issues, []);
  return plan;
}

test('an Our Grand Concert deck without Light Hello keeps the measured share of every card at every race count, and a deck with her is unchanged', () => {
  const share = must(data.model.unlinked);
  assert.ok(hasLinkedCard(concertDeck, concert) && !hasLinkedCard(others, concert));
  const { card, lb } = others[1]!;
  const row = cardContribution(card, lb, data.model);
  for (const races of [9, 18, data.model.races.reference]) {
    const scale = raceScale(races, data.model, concert);
    const withLink = runContribution(card, lb, concertDeck, races, data.model, concert), without = runContribution(card, lb, others, races, data.model, concert);
    row.stats.forEach((v, i) => { close(withLink.stats[i]!, v * scale, 'linked stat'); close(without.stats[i]!, v * scale * share.stats, 'unlinked stat'); });
    close(withLink.sp, row.sp * scale, 'linked SP');
    close(without.sp, row.sp * scale * share.sp, 'unlinked SP');
  }
  const a = predictDeck(concertDeck, null, 28, 'balanced', 0, data.model, concert), b = predictDeck(others, null, 28, 'balanced', 0, data.model, concert);
  assert.deepEqual(b.eventStats, a.eventStats);
  for (const [deck, p] of [[concertDeck, a], [others, b]] as const) close(p.sp - p.cardSp, eventSp(deckRaceBonus(deck), 28, data.model, OUR_GRAND_CONCERT), 'career SP follows the Race Bonus only');
});

test('an Our Grand Concert plan without Light Hello is lower by the share and says so, and a plan with her is unchanged', () => {
  const share = must(data.model.unlinked);
  const without = concertPlan(others), unpenalized = concertPlan(others, withoutShare);
  assert.ok(without.pred.cardSp < unpenalized.pred.cardSp);
  without.pred.cardStats.forEach((v, i) => close(v, unpenalized.pred.cardStats[i]! * share.stats, 'plan card stat'));
  close(without.pred.cardSp, unpenalized.pred.cardSp * share.sp, 'plan card SP');
  assert.deepEqual(without.pred.eventStats, unpenalized.pred.eventStats);
  const step = `No ${SCENARIO_NAME[OUR_GRAND_CONCERT]} linked card is in the deck, so every card is estimated at ×${share.stats.toFixed(2)} of its stats and ×${share.sp.toFixed(2)} of its SP.`;
  assert.ok(without.deckResult.steps.includes(step), without.deckResult.steps.join('\n'));
  assert.ok(!unpenalized.deckResult.steps.includes(step));
  const linked = concertPlan(concertDeck), linkedBefore = concertPlan(concertDeck, withoutShare);
  assert.deepEqual(linked.pred, linkedBefore.pred);
  assert.deepEqual(linked.deckResult.steps, linkedBefore.deckResult.steps);
  assert.ok(!linked.deckResult.steps.some((s) => s.includes('linked card')));
});

test('the Our Grand Concert share is the published runs without a pal card against the tool\'s estimate for the same cards at their race count', () => {
  const share = must(data.model.unlinked);
  type Logged = Record<'speed' | 'stamina' | 'power' | 'guts' | 'wit' | 'sp' | 'races', number>;
  const published = JSON.parse(readFileSync(new URL('../docs/umamusume/fujikiseki-scenarios-2026-12-03/cards.json', import.meta.url), 'utf8')) as
    { views: Record<string, { rows: { cardId: number; lb: string; runs: number; mean: Logged }[] }> };
  const rows = published.views['our-grand-concert-no-pal']!.rows.filter((r) => /^\d$/.test(r.lb)).flatMap((r) => {
    const card = must(data.cardById.get(r.cardId)), estimate = cardContribution(card, Number(r.lb), data.model, {}, OUR_GRAND_CONCERT);
    return estimate.source === 'observed' ? [{ logged: r.mean, runs: r.runs, estimate, scale: raceScale(r.mean.races, data.model, concert) }] : [];
  });
  assert.equal(rows.length, 5, 'five of the six cards in those runs have a reference at the limit break they ran');
  const sum = (f: (row: typeof rows[number]) => number) => rows.reduce((n, row) => n + f(row), 0);
  close(share.stats, sum((r) => r.logged.speed + r.logged.stamina + r.logged.power + r.logged.guts + r.logged.wit) / sum((r) => r.estimate.stats.reduce((a, b) => a + b, 0) * r.scale), 'stat share');
  close(share.sp, sum((r) => r.logged.sp) / sum((r) => r.estimate.sp * r.scale), 'SP share');
  assert.deepEqual([share.runs, share.races], [3, 43]);
  assert.ok(rows.every((r) => r.runs === share.runs && r.logged.races === share.races));
});

test('Grandmasters career rewards come from its own measurements: stats on the fitted line, held outside the logged race counts', () => {
  const gm = must(scenarioModel(data.model, GRANDMASTERS)), fit = gm.eventStats, [low, high] = fit.races;
  const row = (races: number, focus: Focus) => predictDeck([], null, races, focus, 0, data.model, { ...masters, focus }).eventStats;
  for (const focus of FOCUSES) {
    for (let races = low; races <= high; races++) {
      const offset = fit.focus[focus], balanced = perStat((_, i) => fit.intercept[i]! + fit.perRace[i]! * races);
      row(races, focus).forEach((v, i) => close(v, Math.max(0, (offset ? balanced[i]! + offset[i]! : balanced[i]! * data.model.focus[focus][i]!) + fit.trainee.withoutTrainee[i]!), `${focus} stat ${i} at ${races} races`));
    }
    assert.deepEqual(row(low - 5, focus), row(low, focus), `${focus} below ${low} races`);
    assert.deepEqual(row(high + 10, focus), row(high, focus), `${focus} above ${high} races`);
  }
  assert.deepEqual(Object.keys(fit.focus).sort(), Object.keys(fit.runs).sort(), 'a focus has an offset exactly when runs used it');
  for (const races of Object.keys(gm.eventSp).map(Number)) close(eventSp(gm.eventSpRaceBonus.reference[races]!, races, data.model, GRANDMASTERS), gm.eventSp[races]!, `career SP at ${races} races with the measured decks' Race Bonus`);
  assert.notDeepEqual(predictDeck([], null, 28, 'balanced', 0, data.model, masters).eventStats, predictDeck([], null, 28, 'balanced', 0, data.model, concert).eventStats);
});

test('the goddess choice hints each goddess\'s gold skill with its white form and takes the top option unless another is listed', () => {
  const options = scenarioOptions(data, masters, new Set());
  assert.deepEqual(options.map((o) => o.skillId), GRANDMASTERS_GODDESS_EVENT.options.flatMap((o) => [o.gold, o.white]));
  assert.deepEqual(options.map((o) => o.event.optionIndex), [0, 0, 1, 1, 2, 2]);
  assert.ok(options.every((o) => o.event.key === options[0]!.event.key && defaultOption(o.event) === 0));
  for (const o of GRANDMASTERS_GODDESS_EVENT.options) {
    const gold = must(data.skillById.get(o.gold)), white = must(data.skillById.get(o.white));
    assert.ok(gold.versions.includes(o.white) && white.versions.includes(o.gold), `${gold.name} and ${white.name} are one family`);
  }
  const sunOption = GRANDMASTERS_GODDESS_EVENT.options[0]!;
  const sun = must(resolveTarget(sunOption.white, data));
  const sources = scenarioSources(sun, options, data, { ...masters, scenarioPickRate: 0.75 });
  assert.deepEqual(sources.map((s) => [s.skillId, s.gold, s.pObtain]), [[sunOption.gold, true, 0.75], [sunOption.white, false, 0.75]]);
  const [resolved] = resolveEventSources(sources.filter(isEventSource));
  assert.equal(resolveEventSources(sources.filter(isEventSource)).length, 1, 'one roll, not two independent chances');
  assert.deepEqual(must(resolved).roll.outcomes.map((outcome) => outcome.flat().map((reward) => reward.skillId)), [[sunOption.gold, sunOption.white]]);
  assert.equal(scenarioSources(sun, scenarioOptions(data, concert, new Set()), data, concert).length, 0, 'not offered in Our Grand Concert');
});

test('the hard-coded Grandmasters events match the cached game data', () => {
  const read = (file: string) => JSON.parse(readFileSync(new URL(`../data/raw/${file}.json`, import.meta.url), 'utf8'));
  const dictionary: unknown[] = read('dict__evrew');
  type RawEvent = [number, [number, number[]][], ...unknown[]];
  const entry = must((read('training_events__scenario') as [number, ...RawEvent[][]][]).find((scenario) => scenario[0] === GRANDMASTERS));
  const events = (entry.slice(1) as RawEvent[][]).flat().map((event) => event[1].map((choice) => choice[1].flatMap((id) => decodeRewards(dictionary, id))));
  const skillsOf = (rewards: ReturnType<typeof decodeRewards>) => [...new Set(rewards.filter((r) => r.t === 'sk').map((r) => r.d))];
  const only = (skillId: number) => {
    const found = events.flat().filter((rewards) => skillsOf(rewards).includes(skillId));
    assert.equal(found.length, 1, `one event option hints skill ${skillId}`);
    return found[0]!;
  };

  const goddessEvents = events.filter((choices) => choices.some((rewards) => skillsOf(rewards).includes(GRANDMASTERS_GODDESS_EVENT.options[0]!.gold)));
  assert.equal(goddessEvents.length, 1, 'one event offers the goddess choice');
  const goddess = goddessEvents[0]!;
  assert.deepEqual(goddess.map((rewards) => [must(rewards.find((r) => r.t === 'char')).d, skillsOf(rewards)]), GRANDMASTERS_GODDESS_EVENT.options.map((o) => [o.charId, [o.gold, o.white]]));
  assert.deepEqual(must(only(GRANDMASTERS_REWARD_SKILLS.allRacesWon).find((r) => r.t === 'sc')).d, ['win_all', ['gur', 'wbc', 'swbc']]);
  const allWisdom = only(GRANDMASTERS_REWARD_SKILLS.allWisdom);
  assert.deepEqual(allWisdom.filter((r) => r.t === 'wl_mn').map((r) => [r.v, r.d]), GRANDMASTERS_GODDESS_EVENT.options.map((o) => [3, o.charId]));
  assert.equal(SCENARIO_FINALE_FANS[GRANDMASTERS]!.length, 3, 'one fan entry per scenario race');
});

test('Grandmasters hints its two conditional rewards at the reward rate, and Our Grand Concert does not', () => {
  for (const skillId of Object.values(GRANDMASTERS_REWARD_SKILLS)) {
    const target = must(resolveTarget(skillId, data));
    const sources = scenarioCompletionSources(target, data, { ...masters, grandmastersRewardRate: 0.6 });
    assert.deepEqual(sources.map((s) => [s.skillId, s.pObtain, s.isChoice]), [[skillId, 0.6, false]]);
    assert.equal(scenarioCompletionSources(target, data, concert).length, 0);
  }
});

test('each scenario\'s advanced settings, labels and notes say nothing about the other scenario', () => {
  for (const id of SUPPORTED_SCENARIOS) {
    const shown = advancedSettingGroups(id);
    for (const f of shown.flatMap((g) => g.fields)) assert.ok(settingHelp(f.key, id), `${f.key} has no help text in ${SCENARIO_NAME[id]}`);
    const text = shown.flatMap((g) => [g.title, ...g.fields.flatMap((f) => [f.label, settingHelp(f.key, id)])]).join('\n');
    assert.deepEqual(otherScenarioWording(text, id), [], `${SCENARIO_NAME[id]} settings`);
  }
  assert.deepEqual(new Set(SUPPORTED_SCENARIOS.flatMap((id) => advancedSettingGroups(id).flatMap((g) => g.fields))), new Set(ALL_ADVANCED_SETTINGS), 'every advanced setting is shown in some scenario');
});

test('a setting only one scenario shows changes that scenario\'s plan and no other', () => {
  const plans = (settings: Settings) => {
    const saved = defaultState(data, settings.scenarioId);
    saved.run.traineeCardId = 100101;
    saved.run.targets = [210071, GRANDMASTERS_REWARD_SKILLS.allRacesWon, GRANDMASTERS_REWARD_SKILLS.allWisdom].map((id, priority) => ({ id, role: 'preferred' as const, stars: 1, priority }));
    const inventory = Object.fromEntries(data.cards.map((c) => [c.id, 4]));
    const p = planRun(saved.run, settings, inventory, data, { search: false });
    return JSON.stringify([p.goalEstimate, p.fans, p.finalMean, p.rank.score, p.pred.sp]);
  };
  const scenarioOnly = Object.entries(SCENARIO_ONLY_SETTINGS) as [keyof Settings, number][];
  assert.ok(scenarioOnly.length > 0);
  for (const [key, owner] of scenarioOnly) {
    for (const id of SUPPORTED_SCENARIOS) {
      const low = plans({ ...DEFAULT_SETTINGS, scenarioId: id, [key]: 0 }), high = plans({ ...DEFAULT_SETTINGS, scenarioId: id, [key]: 1 });
      if (id === owner) assert.notEqual(low, high, `${key} changes nothing in ${SCENARIO_NAME[id]}, the scenario that shows it`);
      else assert.equal(low, high, `${key} changes the ${SCENARIO_NAME[id]} plan, which hides it`);
    }
  }
});
