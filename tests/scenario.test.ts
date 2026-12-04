import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { must, otherScenarioWording } from './helpers.ts';
import { loadData } from '../src/data.ts';
import scenariosJson from '../data/scenarios.json' with { type: 'json' };
import { ALL_ADVANCED_SETTINGS, advancedSettingGroups, DEFAULT_SETTINGS, SCENARIO_ONLY_SETTINGS, settingHelp, type Settings } from '../src/settings.ts';
import { planRun } from '../src/model/run.ts';
import { DECK_SIZE, GRANDMASTERS, GRANDMASTERS_GODDESS_EVENT, GRANDMASTERS_REWARD_SKILLS, OUR_GRAND_CONCERT, SCENARIO_FINALE_FANS, SCENARIO_LINK_CHAR, SCENARIO_NAME, SCENARIO_STAT_CAPS, SUPPORTED_SCENARIOS } from '../src/model/rules.ts';
import { cardContribution, hasLinkedCard, predictDeck, raceScale, referenceObservation, runContribution, scenarioModel } from '../src/model/stats.ts';
import { defaultOption, isEventSource, resolveEventSources, resolveTarget, scenarioCompletionSources, scenarioOptions, scenarioSources } from '../src/model/sparks.ts';
import { defaultPins, defaultState, scenarioLinkCardIds } from '../src/state.ts';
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

test('only the fitted scenario has no scenario model, and Grandmasters measures every part it replaces', () => {
  assert.equal(scenarioModel(data.model, OUR_GRAND_CONCERT), undefined);
  const gm = must(scenarioModel(data.model, GRANDMASTERS));
  assert.ok(gm.cardStats > 0.9 && gm.cardStats < 1);
  const races = Object.keys(gm.eventSp);
  assert.deepEqual(Object.keys(gm.eventBase), races);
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
    const scale = raceScale(races, data.model, masters);
    const inConcert = runContribution(card, lb, linkedDeck, races, data.model, concert);
    const inMasters = runContribution(card, lb, linkedDeck, races, data.model, masters);
    row.stats.forEach((v, i) => { close(inConcert.stats[i]!, v * scale, 'concert stat'); close(inMasters.stats[i]!, v * scale * gm.cardStats, 'masters stat'); });
    close(inConcert.sp, row.sp * scale, 'concert SP');
    close(inMasters.sp, row.sp * gm.cardSp[races]!, 'masters SP');
  }
  const between = runContribution(card, lb, linkedDeck, 23, data.model, masters).sp / row.sp;
  close(between, (gm.cardSp[18]! + gm.cardSp[reference]!) / 2, 'card SP midway between two measured race counts');
});

test('the Grandmasters linked card uses its own rows at every limit break, in Grandmasters only', () => {
  const gm = must(scenarioModel(data.model, GRANDMASTERS)), reference = data.model.races.reference;
  for (const row of gm.linkedCardRows) {
    assert.deepEqual(cardContribution(linkCard, row.lb, data.model, {}, GRANDMASTERS), { stats: row.stats, sp: row.sp, source: 'observed', runs: row.runs });
    const run = runContribution(linkCard, row.lb, [{ card: linkCard, lb: row.lb }, ...others.slice(1)], 18, data.model, masters);
    row.stats.forEach((v, i) => close(run.stats[i]!, v * raceScale(18, data.model, masters), 'linked card stat'));
    close(run.sp, row.sp * gm.cardSp[18]! / gm.cardSp[reference]!, 'linked card SP');
  }
  assert.equal(cardContribution(linkCard, 1, data.model, {}, GRANDMASTERS).source, 'observed+model');
  assert.equal(cardContribution(linkCard, 0, data.model).source, 'model', 'no reference outside Grandmasters');
});

test('a Grandmasters deck without the linked card keeps the measured share of every card, and career rewards do not change', () => {
  const gm = must(scenarioModel(data.model, GRANDMASTERS)), unlinked = must(gm.unlinked);
  assert.ok(hasLinkedCard(linkedDeck, masters) && !hasLinkedCard(others, masters));
  const { card, lb } = others[1]!;
  const withLink = runContribution(card, lb, linkedDeck, 28, data.model, masters), without = runContribution(card, lb, others, 28, data.model, masters);
  withLink.stats.forEach((v, i) => close(without.stats[i]!, v * unlinked.stats, 'unlinked stat'));
  close(without.sp, withLink.sp * unlinked.sp, 'unlinked SP');
  const a = predictDeck(linkedDeck, null, 28, 'balanced', 0, data.model, masters), b = predictDeck(others, null, 28, 'balanced', 0, data.model, masters);
  assert.deepEqual(b.eventStats, a.eventStats);
  close(b.sp - b.cardSp, a.sp - a.cardSp, 'career SP');
  const noLightHello = predictDeck(others, null, 28, 'balanced', 0, data.model, concert);
  close(noLightHello.cardSp, others.reduce((n, d) => n + cardContribution(d.card, d.lb, data.model).sp, 0), 'Our Grand Concert applies no share');
});

test('Grandmasters career rewards come from its own measurements at each measured race count', () => {
  const gm = must(scenarioModel(data.model, GRANDMASTERS));
  for (const races of Object.keys(gm.eventSp).map(Number).filter((n) => n <= 40)) {
    const p = predictDeck([], null, races, 'balanced', 0, data.model, masters);
    assert.deepEqual(p.eventStats, gm.eventBase[races]);
    close(p.sp, gm.eventSp[races]!, `career SP at ${races} races`);
  }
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
  const events = new Map((entry.slice(1) as RawEvent[][]).flat().map((event) => [event[0], event[1].map((choice) => choice[1].flatMap((id) => decodeRewards(dictionary, id)))] as const));
  const skillsOf = (rewards: ReturnType<typeof decodeRewards>) => [...new Set(rewards.filter((r) => r.t === 'sk').map((r) => r.d))];
  const only = (skillId: number) => {
    const found = [...events.values()].flat().filter((rewards) => skillsOf(rewards).includes(skillId));
    assert.equal(found.length, 1, `one event option hints skill ${skillId}`);
    return found[0]!;
  };

  const goddess = must(events.get(GRANDMASTERS_GODDESS_EVENT.eventId));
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
