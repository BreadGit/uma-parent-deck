import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { must, realSetup } from './helpers.ts';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS, isValidSetting, SETTING_SPEC, type Settings } from '../src/settings.ts';
import { cardContribution, modelContribution, predictDeck, raceBonusSp, raceScale, traineeEventStats } from '../src/model/stats.ts';
import { EFFECT, passives, uniqueExtras, uniqueUnlocked } from '../src/model/support-effects.ts';
import { isGold, isNormal, isNormalOrGold, STATS, type Card, type Character, type Race, type Skill, type StatModel, type StatValues } from '../src/types.ts';
import { resolveTarget, cardSourcesForTarget, chainPaths, chainReach, combineSources, endsChain, eventKeyOf, isEventSource, resolveEventSources, isCircle, isDebuff, isWhite, nestedReaches, eventSources, expectedHints, goldRollChance, lineageFromSides, lineageFromTotals, lineageSparks, pruneConflicts, sanitizeLineage, scenarioOptions, sparkChance, withLineageCopies, withLineageStars, type ChainRef, type EventSource, type SkillSource, type Target } from '../src/model/sparks.ts';
import { buildDeck, describeDeck, evaluate, makeCtx, purchaseCoverage, rankCards, traineeCoverage, wishlistCandidates, type Ctx } from '../src/model/deck.ts';
import { baseWinChance, buildSchedule, expectedFansBefore, goalRaces, rawWinScore, scheduleSummary, traineeAptitudes, winChance, type Aptitudes } from '../src/model/races.ts';
import { skillScore, statScore, uniqueSkillLevel, uniqueSkillScore } from '../src/model/rank.ts';
import { affinityMultiplier, defaultParentSparks, inheritedFromSparks, gainOfSparks, gainsOfParentSparks, inheritedFromGain, inheritedFromParents, inspirationUncapPerProc, MAX_START_GAIN, parentSparksFromGains, sparksFromGain, sparksFromStars, START_GAINS, withParentGain, type ParentSparks } from '../src/model/inherit.ts';
import { BLUE_SPARK_INSPIRATION_RANGE_BY_STARS, BLUE_SPARK_ROLL_LEVELS, GRANDMASTERS, INSPIRATION_EVENTS, OUR_GRAND_CONCERT, SCENARIO_LINK_CHAR, SLOT_COUNT } from '../src/model/rules.ts';
import calibrationRuns from '../docs/umamusume/grandmasters-calibration-runs.json' with { type: 'json' };
import lineageRuns from '../docs/umamusume/grandmasters-independent-training-runs.json' with { type: 'json' };
import realRuns from '../docs/umamusume/grandmasters-real-runs.json' with { type: 'json' };
import { statsAtStars } from '../src/model/trainee.ts';
import { displayedStat } from '../src/model/stat-outcomes.ts';
import { jointSkillForms } from '../src/model/goal-skills.ts';

const data = loadData();
const { cards, skills, characters } = data;
const settings = { ...DEFAULT_SETTINGS, scenarioId: OUR_GRAND_CONCERT };
const kitasan = must(data.cardById.get(30028));
const T = data.model.races.totalTurns;
const byName = (n: string) => must(skills.find((s) => s.name === n && !s.unreleasedEn), `released skill ${n}`);
const target = (n: string) => resolveTarget(byName(n).id, data)!;
const sw = must(characters.find((c) => c.name === 'Special Week'));
const ctxOf = (extra: Partial<Ctx> = {}): Ctx => makeCtx({ data, settings, races: 20, totalTurns: T, trainee: null, ...extra });
const all4 = cards.map((card) => ({ card, lb: 4 }));

test('skill families resolve gold and white forms', () => {
  const t = resolveTarget(200352, data)!; // Corner Recovery ○
  assert.equal(t.gold?.name, 'Swinging Maestro');
  assert.equal(t.white?.id, 200352);
  assert.equal(resolveTarget(200351, data)!.id, t.id, 'the gold id resolves to the same family');
});

test('stat model: reproduces observed Kitasan MLB, shifts other limit breaks from the observation, scales with races', () => {
  const obs = must(data.model.observed.find((o) => o.cardId === 30028 && o.lb === 4));
  modelContribution(kitasan, 4, data.model).stats.forEach((v, i) => assert.ok(Math.abs(v - obs.stats[i]!) < 15, `stat ${i}: model ${v} vs observed ${obs.stats[i]}`));
  assert.equal(cardContribution(kitasan, 4, data.model).source, 'observed');
  const c0 = cardContribution(kitasan, 0, data.model);
  assert.equal(c0.source, 'observed+model');
  assert.ok(c0.stats[0]! <= obs.stats[0]!, 'LB0 speed does not exceed the observed LB4');
  assert.ok(raceScale(23, data.model, settings) > 1.08 && raceScale(23, data.model, settings) < 1.14, 'fewer races, more card stats');
  assert.equal(raceScale(28, data.model, settings), 1);
});

test('compound unique effects are evaluated at run time: deck-dependent ones from the deck, ramping ones at the fitted share, the fan one from the agenda, only through the model', () => {
  const m = data.model, share = m.uniqueRampShare;
  assert.ok(share > 0 && share <= 1, `uniqueRampShare ${share} is a positive share`);
  const digital = must(data.cardById.get(30085)), rudolf = must(data.cardById.get(30090));
  // the n-th SSR of each type, so a type listed twice gives two different cards
  const pick = (types: string[]) => types.map((t, i) => ({ card: cards.filter((c) => c.type === t && c.rarity === 'SSR' && ![30085, 30090].includes(c.id))[types.slice(0, i).filter((x) => x === t).length]!, lb: 4 }));
  const fiveTypes = [{ card: digital, lb: 4 }, ...pick(['speed', 'stamina', 'guts', 'wit', 'pal'])]; // power, speed, stamina, guts, wit, pal
  const fourTypes = [{ card: digital, lb: 4 }, ...pick(['speed', 'speed', 'stamina', 'stamina', 'pal'])]; // power, speed, stamina, pal
  assert.deepEqual(uniqueExtras(digital, 4, m, { deck: fiveTypes }), { [EFFECT.trainingEff]: 15 });
  assert.deepEqual(uniqueExtras(digital, 4, m, { deck: fourTypes }), {});
  assert.deepEqual(uniqueExtras(digital, 4, m), {}, 'without a deck a deck-dependent effect adds nothing');
  assert.ok(modelContribution(digital, 4, m, uniqueExtras(digital, 4, m, { deck: fiveTypes })).stats[2]! > modelContribution(digital, 4, m).stats[2]!, 'more Power from her own facility');
  const withRudolf = [{ card: rudolf, lb: 4 }, ...pick(['speed', 'speed', 'stamina', 'guts', 'pal'])]; // Rudolf is a Stamina card
  const extras = uniqueExtras(rudolf, 4, m, { deck: withRudolf });
  assert.equal(extras[EFFECT.initialStat + 0], 20 + 2, 'two Speed cards at +10 each, plus 2 from the Pal card');
  assert.equal(extras[EFFECT.initialStat + 1], 20 + 2, 'her own Stamina card and the other Stamina card, plus 2 from the Pal card');
  assert.equal(extras[EFFECT.initialStat + 4], 2, 'the Pal card alone for Wit');
  assert.deepEqual(uniqueExtras(kitasan, 4, m, { deck: withRudolf }), {}, 'a basic unique effect adds nothing here');
  // ramping effects at the fitted share: Taiki Shuttle's bond-80 Speed Bonus 1 and Skill Point Bonus 1 (type 101)
  const taiki = must(data.cardById.get(30053));
  assert.deepEqual(uniqueExtras(taiki, 0, m), { [EFFECT.statBonus]: share, [EFFECT.skillPointBonus]: share }, 'an SSR at LB0 is level 30, the unlock level');
  assert.ok(uniqueUnlocked(taiki, 0) && !uniqueUnlocked(must(data.cardById.get(30081)), 1) && uniqueUnlocked(must(data.cardById.get(30081)), 2), 'Team Sirius unlocks at level 40, LB2 for an SSR');
  assert.deepEqual(uniqueExtras(must(data.cardById.get(30081)), 1, m), {});
  // Narita Top Road (type 104, +1 Training Effectiveness per 10,000 fans up to 20): the agenda's fans when given, the share otherwise
  const topRoad = must(data.cardById.get(30086));
  assert.ok(Math.abs(uniqueExtras(topRoad, 4, m)[EFFECT.trainingEff]! - 20 * share) < 1e-9);
  assert.equal(uniqueExtras(topRoad, 4, m, { fansBefore: () => 200000 })[EFFECT.trainingEff], 20, 'at the cap all run');
  assert.deepEqual(uniqueExtras(topRoad, 4, m, { fansBefore: () => 0 }), {}, 'no fans, no effect');
  const ramp = uniqueExtras(topRoad, 4, m, { fansBefore: (slot) => slot * 200000 / 72 })[EFFECT.trainingEff]!;
  assert.ok(ramp > 9 && ramp < 11, `fans rising linearly to the cap give about half of it on average, got ${ramp}`);
  const obs = must(data.model.observed.find((o) => o.wellTested && o.lb === 4));
  const card = must(data.cardById.get(obs.cardId));
  assert.deepEqual(cardContribution(card, 4, data.model, { [EFFECT.trainingEff]: 15 }).stats, obs.stats, 'an observed row already contains its deck effects');
});

test('prediction: in Our Grand Concert focus multiplies the split and growth raises event stats; in Grandmasters growth leaves them; race losses cost stat points', () => {
  const grown = must(characters.find((c) => c.growth.some((g) => g >= 20)));
  const gi = grown.growth.findIndex((g) => g >= 20);
  const deck = cards.filter((c) => c.rarity === 'SSR').slice(0, 6).map((card) => ({ card, lb: 4 }));
  const concert = { ...settings, scenarioId: OUR_GRAND_CONCERT }, masters = { ...settings, scenarioId: GRANDMASTERS };
  const balanced = predictDeck(deck, grown, 20, 'balanced', 0, data.model, concert);
  const sprint = predictDeck(deck, grown, 20, 'sprint', 0, data.model, concert);
  const f = data.model.focus;
  balanced.mean.forEach((v, i) => assert.ok(Math.abs(sprint.mean[i]! / v - f.sprint[i]! / f.balanced[i]!) < 1e-6, `focus ratio on stat ${i}`));
  const flat = { ...grown, growth: [0, 0, 0, 0, 0] as StatValues };
  const flatConcert = predictDeck(deck, flat, 20, 'balanced', 0, data.model, concert);
  assert.ok(Math.abs(balanced.eventStats[gi]! / flatConcert.eventStats[gi]! - (1 + data.model.growthEffect * grown.growth[gi]! / 100)) < 1e-9, 'growth scales the Our Grand Concert event stats');
  for (const focus of ['balanced', 'sprint'] as const) {
    assert.deepEqual(predictDeck(deck, grown, 20, focus, 0, data.model, masters).eventStats, predictDeck(deck, flat, 20, focus, 0, data.model, masters).eventStats, `growth leaves the Grandmasters event stats under ${focus}`);
  }
  const penalised = predictDeck(deck, grown, 20, 'balanced', 2, data.model, { ...settings, lossPenalty: 50 });
  balanced.mean.forEach((v, i) => assert.ok(Math.abs(v - penalised.mean[i]! - 100 / 5) < 1e-9, 'each expected loss removes lossPenalty points spread over five stats'));
});

test('story stats and choice power use the top option and average outcomes and reward amounts', () => {
  const r = (t: string, v: string) => ({ t, v });
  const events: Character['events'] = [
    { kind: 'story', index: 1, choices: [{ outcomes: [[r('po', '+10'), r('5s', '+5')], [r('po', '+30'), r('pt', '+20'), { t: 'rr', v: [1, 5] as unknown as string, d: 'goal_g1' as unknown as number }]] }] },
    { kind: 'choice', index: 1, choices: [{ outcomes: [[r('sp', '+5/+20'), r('en', '-10')]] }, { outcomes: [[r('in', '+50')]] }] },
    { kind: 'choice', index: 2, choices: [{ outcomes: [[]] }, { outcomes: [[r('st', '+50')]] }] },
    { kind: 'outing', index: 1, choices: [{ outcomes: [[r('gu', '+10')]] }] },
    { kind: 'secret', index: 1, choices: [{ outcomes: [[r('gu', '+20')]] }] },
    { kind: 'story', index: 2, choices: [] },
  ];
  assert.deepEqual(traineeEventStats({ ...characters[0]!, events }), [2.5, 2.5, 5 + 2.5 + 15, 2.5, 2.5], 'the case analysis/test_scenario_calibration.py gives the fit');
});

test('secret event stats count distinct required wins across conditions, including separate years', () => {
  const first = { raceId: 1, year: 2 }, second = { raceId: 1, year: 3 }, third = { raceId: 2 };
  const wins = new Map([['1|2', 0.5], ['1|3', 0.8], ['2', 1]]);
  const bonus = (conditions: Character['events'][number]['conditions'], marker?: string) => traineeEventStats({
    ...characters[0]!, events: [{ kind: 'secret', index: 1, conditions,
      choices: [{ outcomes: [[...(marker ? [{ t: marker }] : []), { t: 'po', v: '+10' }]] }] }],
  }, wins)[2];
  const separate = [first, second, third].map((race) => ({ type: 'win' as const, races: [race] }));
  assert.equal(bonus(separate), 4);
  assert.equal(bonus([...separate, { type: 'win_all', races: [first, second] }]), 4);
  assert.equal(bonus([...separate, { type: 'date' }]), 0);
  assert.equal(bonus(separate.slice(0, 1)), 0);
  for (const marker of ['sc', 'pl']) assert.equal(bonus(separate, marker), 0);
  wins.delete('1|3');
  assert.equal(bonus(separate), 0);
});

test('event interpolation uses its measured race counts rather than fixed 23/28 anchors', () => {
  const model: StatModel = { ...data.model, growthEffect: 0, sigma: [0, 0, 0, 0, 0],
    eventBase: { '10': [100, 200, 300, 400, 500], '20': [200, 400, 600, 800, 1000] },
    eventSp: { '10': 100, '20': 200 }, eventSpRaceBonus: { perRace: 50, reference: { '10': 0, '20': 0 } } };
  for (const [races, expected] of [[10, 100], [15, 150], [20, 200], [30, 300]] as const) {
    const result = predictDeck([], null, races, 'balanced', 0, model, settings);
    assert.deepEqual(result.eventStats, [expected, expected * 2, expected * 3, expected * 4, expected * 5]);
    assert.equal(result.sp, expected);
  }
  const one: StatModel = { ...model, eventBase: { '10': [100, 200, 300, 400, 500] }, eventSp: { '10': 100 }, eventSpRaceBonus: { perRace: 50, reference: { '10': 0 } } };
  assert.deepEqual(predictDeck([], null, 15, 'balanced', 0, one, settings).eventStats, [100, 200, 300, 400, 500]);
});

test('cached event rates follow scalar edits, nested array edits, replacements and restored values', () => {
  const current = structuredClone(settings);
  const fine = must(data.cardById.get(30010));
  const gold = () => must(eventSources(fine, current, data).find((s) => s.event.key.endsWith(':chain:3') && data.skillById.get(s.skillId)?.name === 'Speed Star')).pObtain;
  const initial = gold();
  assert.equal(gold(), initial);
  current.chainRatesSSR[2] = .8;
  assert.ok(Math.abs(gold() - .8 * goldRollChance(current.goldRollStat)) < 1e-9, `${gold()} != .8 * gold roll`);
  current.chainRatesSSR = [.5, .4, .2];
  assert.ok(Math.abs(gold() - .2 * goldRollChance(current.goldRollStat)) < 1e-9, `${gold()} != .2 * gold roll`);
  current.goldRollStat = 399;
  assert.ok(Math.abs(gold() - .2 * .3) < 1e-9, `${gold()} != .2 * .3`);
  Object.assign(current, structuredClone(settings));
  assert.equal(gold(), initial);
});

test('hints: a card is a hint source for its hint skills, with hints per run from turns off the track and Hint Frequency', () => {
  const corner = resolveTarget(200352, data)!; // Corner Recovery ○, on Kitasan's hint list
  const hint = must(cardSourcesForTarget(kitasan, 4, corner, 28, T, data, settings).find((s) => s.kind === 'hint' && s.skillId === 200352));
  const eh = expectedHints(kitasan, 4, 28, T, settings);
  assert.ok(hint.pObtain > 0 && hint.pObtain < 1, `hint chance ${hint.pObtain} is strictly between 0 and 1`);
  // Enumerate pickup counts and average the fixed-count draw probabilities independently of the closed form.
  let countProbability = Math.exp(-eh), expected = 0;
  for (let count = 1; count <= 40; count++) {
    countProbability *= eh / count;
    expected += countProbability * (1 - (1 - 1 / kitasan.hintSkills.length) ** count);
  }
  assert.ok(Math.abs(hint.pObtain - expected) < 1e-12, 'availability integrates zero and repeated hint pickups');
  const hf = (c: Card) => passives(c, 4)[EFFECT.hintFreq] ?? 0;
  const noHf = must(cards.find((c) => c.rarity === 'SSR' && hf(c) === 0));
  const withHf = must(cards.find((c) => hf(c) >= 30));
  const base = expectedHints(noHf, 4, 20, T, settings);
  assert.ok(Math.abs(base - (T - 20) * settings.hintTurnsShare * settings.hintBase * settings.hintScale) < 1e-9, `${base} expected hints from turns off the track`);
  assert.ok(expectedHints(noHf, 4, 28, T, settings) < base, 'more races, fewer training turns, fewer hints');
  assert.ok(Math.abs(expectedHints(withHf, 4, 20, T, settings) / base - (1 + hf(withHf) / 100)) < 1e-9);
});

test('hint availability retains zero-pickup outcomes in a one-skill pool and responds to pool size', () => {
  const corner = resolveTarget(200352, data)!;
  const card = { ...kitasan, hintSkills: [corner.id], effectsByLb: Array.from({ length: 5 }, () => ({})) };
  const config = { ...settings, hintBase: .1, hintScale: 1, hintTurnsShare: 1 };
  const chance = (hints: number[], races = 5, scale = 1) => cardSourcesForTarget({ ...card, hintSkills: hints }, 4, corner, races, 10,
    data, { ...config, hintScale: scale }).find((s) => s.kind === 'hint')!.pObtain;
  assert.equal(expectedHints(card, 4, 5, 10, config), .5);
  assert.ok(Math.abs(chance([corner.id]) - .3934693402873666) < 1e-12, 'a mean of half a pickup does not guarantee the only skill');
  assert.equal(chance([corner.id], 10), 0, 'no training turns means no hints');
  assert.equal(chance([corner.id], 5, 0), 0, 'a disabled hint model contributes no availability');
  assert.ok(chance([corner.id, 201601]) < chance([corner.id]), 'a larger pool dilutes each skill');
  assert.ok(chance([corner.id], 0) > chance([corner.id]), 'more training turns increase availability');
  assert.ok(chance([corner.id], 5, 2) > chance([corner.id]), 'the scale changes pickup counts');
  assert.ok(chance([corner.id], 5, 1e-20) > 0, 'rare positive hints survive numerical cancellation');
});

test('event outcomes: outcomes of one option are equally likely, a gold/white random pair is the stat-gated gold roll, a skill in every option is not gated, many random events scale', () => {
  const riko = must(data.cardById.get(10060)); // random 2, option 1: one outcome gives Ramp Up, the other Maverick ○
  const rikoEv = eventSources(riko, settings, data).filter((s) => s.kind === 'random' && s.event.key.endsWith(':random:2'));
  const rampUp = must(rikoEv.find((s) => data.skillById.get(s.skillId)?.name === 'Ramp Up'));
  const maverick = must(rikoEv.find((s) => data.skillById.get(s.skillId)?.name === 'Maverick ○'));
  const pFire = settings.randomEventRate * Math.min(1, 2 / riko.randomEvents.length);
  assert.ok(Math.abs(rampUp.pObtain - pFire / 2) < 1e-9 && rampUp.detail.includes('one of 2 outcomes'), `Ramp Up ${rampUp.pObtain} is half the event chance and says so`);
  assert.ok(Math.abs(maverick.pObtain - pFire / 2) < 1e-9 && rampUp.event.optionIndex === maverick.event.optionIndex, `Maverick ○ ${maverick.pObtain} shares the option`);
  assert.deepEqual([399, 400, 600, 700, 800, 1000, 1200].map(goldRollChance), [0.3, 0.6, 0.65, 0.75, 0.8, 0.9, 0.9]);
  const fine = must(data.cardById.get(30010)); // chain 3: Speed Star (gold) or Prepared to Pass (its white form), by the Wit stat
  const shared = eventSources(fine, settings, data).filter((s) => s.event.key.endsWith(':chain:3'));
  const g = goldRollChance(settings.goldRollStat);
  assert.equal(shared.length, 2);
  assert.ok(Math.abs(must(shared.find((s) => data.skillById.get(s.skillId)?.name === 'Speed Star')).pObtain - settings.chainRatesSSR[2]! * g) < 1e-9, 'gold at the documented rate for the assumed stat');
  assert.ok(Math.abs(must(shared.find((s) => data.skillById.get(s.skillId)?.name === 'Prepared to Pass')).pObtain - settings.chainRatesSSR[2]! * (1 - g)) < 1e-9, 'white otherwise');
  const professor = must(cardSourcesForTarget(kitasan, 4, resolveTarget(200331, data)!, 28, T, data, settings).find((s) => s.kind === 'chain')); // Kitasan chain 3: Professor of Curvature in both options
  assert.ok(professor.gold && !professor.isChoice && Math.abs(professor.pObtain - settings.chainRatesSSR[2]!) < 1e-9, 'Professor of Curvature is a certain gold from every option');
  const sirius = must(data.cardById.get(30081)); // 14 random events: scaled so two fire on average
  assert.ok(must(eventSources(sirius, settings, data).find((s) => s.kind === 'random')).pObtain <= settings.randomEventRate * 2 / sirius.randomEvents.length + 1e-9);
});

test('an event source counts the outcomes of its option that give the skill, and names none when every outcome does', () => {
  const note = (cardId: number, key: string, skill: string, option = 0) => must(eventSources(must(data.cardById.get(cardId)), settings, data)
    .find((s) => s.event.key.endsWith(key) && s.event.optionIndex === option && data.skillById.get(s.skillId)?.name === skill), `${skill} at ${key}`).note;
  // Matikanefukukitaru chain 3: Super Lucky Seven on two of three outcomes, Lucky Seven on the third.
  assert.equal(note(30078, ':chain:3', 'Super Lucky Seven'), 'two of 3 outcomes, an earlier stage can end the chain');
  assert.equal(note(30078, ':chain:3', 'Lucky Seven'), 'one of 3 outcomes, an earlier stage can end the chain');
  // R Sasami Anshinzawa date 3: Risky Business on one of two outcomes of option 1 and on both of option 2.
  assert.equal(note(10074, ':recreation:3', 'Risky Business'), 'one of 2 outcomes');
  assert.equal(note(10074, ':recreation:3', 'Risky Business', 1), undefined);
});

test('ownership odds combine sources the way the game runs them: duplicates in one outcome count once, outcomes of one option are exclusive, chain stages are nested, options of one event are alternatives', () => {
  const r3 = settings.chainRatesSSR[2]!, g = goldRollChance(settings.goldRollStat);
  // El Condor Pasa chain 3 writes Speed Star into two conditional branches of one outcome; Matikanetannhauser chain 3 writes It's On! into three
  const condor = cardSourcesForTarget(must(data.cardById.get(30102)), 4, target('Speed Star'), 20, T, data, settings).filter((s) => eventKeyOf(s)?.endsWith(':chain:3'));
  assert.equal(condor.length, 1);
  assert.ok(Math.abs(condor[0]!.pObtain - r3) < 1e-9 && Math.abs(combineSources(condor).pGold - r3) < 1e-9, 'one 12% source, not 24%');
  const machitan = cardSourcesForTarget(must(data.cardById.get(30103)), 4, target("It's On!"), 20, T, data, settings).filter((s) => eventKeyOf(s)?.endsWith(':chain:3'));
  assert.equal(machitan.length, 1);
  assert.ok(Math.abs(machitan[0]!.pObtain - r3) < 1e-9, `${machitan[0]!.pObtain} != ${r3}`);
  // Fine Motion chain 3: gold or white, never both, so P(any) is the event chance
  const fine = cardSourcesForTarget(must(data.cardById.get(30010)), 4, target('Speed Star'), 20, T, data, settings).filter((s) => eventKeyOf(s)?.endsWith(':chain:3'));
  const own = combineSources(fine);
  assert.ok(Math.abs(own.pAny - r3) < 1e-9 && Math.abs(own.pGold - r3 * g) < 1e-9 && Math.abs(own.pWhite - r3 * (1 - g)) < 1e-9, `Fine Motion chain 3: any ${own.pAny}, gold ${own.pGold}, white ${own.pWhite}`);
  // Matikanetannhauser [Machitan☆Adventure]: Ramp Up from chain 1 (one of two outcomes) and It's On! from chain 3 (every
  // outcome); no outcome ends the chain, so reaching 3 implies 1
  const machitanFamily = cardSourcesForTarget(must(data.cardById.get(30103)), 4, target('Ramp Up'), 20, T, data, settings).filter((s): s is EventSource & { chain: NonNullable<EventSource['chain']> } => s.kind === 'chain');
  const [r1] = settings.chainRatesSSR as [number];
  const q1 = must(machitanFamily.find((s) => s.chain.stage === 1)).pObtain / r1, q3 = must(machitanFamily.find((s) => s.chain.stage === 3)).pObtain / r3;
  assert.ok(Math.abs(q1 - 0.5) < 1e-9 && Math.abs(q3 - 1) < 1e-9, `chain 1 in one of two outcomes, chain 3 in every one: ${q1}, ${q3}`);
  const nested = (r1 - r3) * q1 + r3 * (1 - (1 - q1) * (1 - q3));
  assert.ok(Math.abs(combineSources(machitanFamily).pAny - nested) < 1e-9, `nested ${nested}, got ${combineSources(machitanFamily).pAny}`);
  assert.ok(combineSources(machitanFamily).pAny < 1 - (1 - r1 * q1) * (1 - r3 * q3), 'less than independent stages');
  // a target offered by two options of one event counts one option
  const twoOptions: SkillSource[] = [0, 1].map((optionIndex) => ({ kind: 'chain', skillId: 1, gold: false, circle: false, pObtain: 0.5, isChoice: false, detail: '', event: { key: 'x:chain:1', label: '', option: `option ${optionIndex + 1}`, optionIndex } }));
  const pruned = pruneConflicts(new Map([[1, twoOptions]]), [1], [], settings, []).map.get(1)!;
  assert.equal(pruned.length, 1);
  assert.ok(Math.abs(combineSources(pruned).pAny - 0.5) < 1e-9, `${combineSources(pruned).pAny} != 0.5`);
  // left unpruned, a second option on the same chain stage adds to the stage rather than replacing it
  const unequal = twoOptions.map((s, i) => ({ ...s, pObtain: i ? 0.2 : 0.5, chain: { key: 'x:chain', stage: 1, pReach: 1 } }));
  assert.ok(Math.abs(combineSources(unequal).pAny - (1 - 0.5 * 0.8)) < 1e-9, 'both options count');
  assert.ok(Math.abs(combineSources([...unequal].reverse()).pAny - (1 - 0.5 * 0.8)) < 1e-9, 'in either order');
  // and the option kept is the one worth the most to the target as a whole, not the one with the single best source:
  // Sasami Anshinzawa's Date 3 offers Nothing Ventured (gold) in both options and Risky Business (white) in the second only
  const sasami = must(data.cardById.get(30080));
  const risky = target('Risky Business');
  const date3 = cardSourcesForTarget(sasami, 4, risky, 20, T, data, settings).filter((s) => eventKeyOf(s) === `${sasami.id}:recreation:3`);
  assert.equal(date3.length, 3);
  assert.ok(date3.some((s) => s.gold && (s as EventSource).event.optionIndex === 0) && date3.some((s) => s.gold && (s as EventSource).event.optionIndex === 1), 'both options offer the gold');
  const kept = pruneConflicts(new Map([[risky.id, date3]]), null, [], settings, []);
  assert.deepEqual(kept.map.get(risky.id)!.map((s) => (s as EventSource).event.optionIndex), [1, 1], 'the second option gives the gold at the same chance plus the white form');
  assert.equal(kept.conflicts.length, 0, 'one target on the event: nothing was contested');
  assert.ok(Math.abs(combineSources(kept.map.get(risky.id)!).pAny - 2 * date3[0]!.pObtain) < 1e-9, 'the kept option is worth twice the single option chance');
  assert.ok(Math.abs(sparkChance({ pGold: 1, pWhite: 0 }, settings, 0) - settings.goldSparkRate) < 1e-9);
  assert.ok(Math.abs(sparkChance({ pGold: 0, pCircle: 1, pWhite: 0 }, settings, 0) - settings.circleSparkRate) < 1e-9);
  assert.ok(Math.abs(sparkChance({ pGold: 0, pWhite: 1 }, settings, 2) - settings.whiteSparkRate * 1.21) < 1e-9, 'each lineage copy multiplies by 1.1');
});

const close = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-12, `${what}: ${actual} against ${expected}`);
const chainSources = (card: Card, t: Target, priority: number[] | null) =>
  (purchaseCoverage([{ card, lb: 4 }], [t], ctxOf({ priority })).get(t.id) ?? []).filter((s): s is EventSource & { chain: ChainRef } => s.kind === 'chain' && 'chain' in s && !!s.chain);

test('a chain stage after an outcome that ends the chain is reached only through the outcomes that continue it', () => {
  const [, r2, r3] = settings.chainRatesSSR as [number, number, number];
  const [s1, s2] = settings.chainRatesSR as [number, number];
  // Sweep Tosho [Lamplit Training of a Witch-to-Be]: chain 1's second option gives Maverick ○ and ends the chain; chain 2's first gives Levelheaded
  const tosho = must(data.cardById.get(20023)), levelheaded = target('Levelheaded'), maverick = target('Maverick ○');
  for (const priority of [null, [levelheaded.id]]) close(combineSources(chainSources(tosho, levelheaded, priority)).pAny, s2, `chain 1's top option (${priority}) keeps the measured reach`);
  const cut = chainSources(tosho, levelheaded, [maverick.id, levelheaded.id]);
  assert.equal(combineSources(cut).pAny, 0, 'Maverick ○ listed first takes the ending option, so chain 2 never comes');
  assert.equal(must(cut[0]).pObtain, 0, 'the source shows the same chance');
  assert.match(cut[0]!.detail, /an earlier stage can end the chain/);
  close(combineSources(chainSources(tosho, maverick, [maverick.id])).pAny, s1, 'the ending option still gives its own skill');
  // Twin Turbo [Turbo Booooost!]: the top options of chains 1 and 2 end the chain in one of their two outcomes; chain 2's other outcome gives Leader's Pride
  const booster = must(data.cardById.get(30026));
  close(combineSources(chainSources(booster, target("Leader's Pride"), null)).pAny, r2 / 2 * 0.5, 'chain 2 reached half the time, Leader\'s Pride in its continuing outcome');
  const lead = combineSources(chainSources(booster, target('Early Lead'), null));
  close(lead.pAny, r3 / 4, 'chain 3 reached a quarter of the time, its top option giving Early Lead or its gold Taking the Lead');
  close(lead.pGold, r3 / 8, 'the gold in one of the two outcomes');
  // Twin Turbo [TT Ignition!]: Givin' It 1000% comes at chain 2 only in the outcome that ends the chain, and at chain 3 in every outcome
  const turbo = chainSources(must(data.cardById.get(30112)), target("Givin' It 1000%"), null), madDash = target("Givin' It 1000%");
  const own = combineSources(turbo);
  close(own.pAny, r2 / 4 + r3 / 4, 'chain 2 at half its reach gives it in one outcome; the other reaches chain 3 at half the onward rate');
  close(own.pAny, turbo.reduce((p, s) => p + s.pObtain, 0), 'the two stages never both give it');
  close(1 - (jointSkillForms([madDash], new Map([[madDash.id, turbo]]), data).components[0]!.distribution.states.get('0') ?? 0), own.pAny, 'the joint forms agree');
});

test('outcomes that end a chain only lower the chances of its later stages, and a chain without one keeps its measured reach', () => {
  const kingHalo = must(data.cardById.get(30056)), [r1, , r3] = settings.chainRatesSSR as [number, number, number];
  close(combineSources(chainSources(kingHalo, target('Uma Stan'), [target('Uma Stan').id])).pAny, r1, 'King Halo [Tonight, We Waltz]: Uma Stan at the first stage\'s measured rate');
  const gapCloser = combineSources(chainSources(kingHalo, target('Gap Closer'), null));
  close(gapCloser.pAny, r3, 'Gap Closer or its gold Blinding Flash at chain 3\'s measured rate');
  close(gapCloser.pGold, r3 / 2, 'the gold in one of the two outcomes');
  const strip = (s: SkillSource): SkillSource => isEventSource(s) && s.chain
    ? { ...s, chain: { key: s.chain.key, stage: s.chain.stage, pReach: s.chain.pReach }, ...(s.roll ? { roll: { pFire: s.roll.pFire, outcomes: s.roll.outcomes } } : {}) } : s;
  let compared = 0;
  const lowered: string[] = [];
  for (const card of cards) {
    const endsAt = card.chainEvents.filter((ev) => ev.choices.some((c) => c.outcomes.some(endsChain))).map((ev) => ev.index);
    const chain = eventSources(card, settings, data).filter((s) => s.kind === 'chain');
    for (const s of chain) {
      const earlier = endsAt.filter((stage) => stage < s.chain!.stage);
      assert.deepEqual((s.chain!.exits ?? []).map((exit) => exit.stage), earlier, `${card.name} chain ${s.chain!.stage}: its exits are the earlier stages that can end it`);
      if (!earlier.length) assert.equal(chainReach(s.chain!), s.chain!.pReach, `${card.name} chain ${s.chain!.stage}`);
    }
    for (const t of new Map(chain.map((s) => resolveTarget(s.skillId, data)).filter((t): t is Target => !!t).map((t) => [t.id, t])).values()) {
      const sources = cardSourcesForTarget(card, 4, t, 20, T, data, settings).filter((s) => s.kind === 'chain');
      const pruned = (list: SkillSource[]) => pruneConflicts(new Map([[t.id, list]]), null, [], settings, [t]).map.get(t.id)!;
      const real = combineSources(pruned(sources)), without = combineSources(pruned(sources.map(strip)));
      const events = resolveEventSources(pruned(sources).filter(isEventSource)).flatMap(({ chain, roll }) => chain ? [{ chain, roll }] : []);
      close(chainPaths(events).reduce((p, path) => p + path.p, 0), 1, `${card.name}, ${t.name}: the ways the chain plays out`);
      const deepest = Math.max(...sources.map((s) => (s as EventSource).chain!.stage));
      if (endsAt.some((stage) => stage < deepest)) {
        assert.ok(real.pAny <= without.pAny + 1e-12 && real.pGold <= without.pGold + 1e-12, `${card.name}, ${t.name}: ${real.pAny} against ${without.pAny} without ending outcomes`);
        if (real.pAny < without.pAny - 1e-12) lowered.push(`${card.id} ${t.name}`);
      } else {
        close(real.pAny, without.pAny, `${card.name}, ${t.name}`); close(real.pGold, without.pGold, `${card.name}, ${t.name} gold`);
      }
      compared++;
    }
  }
  assert.ok(compared > 300, `${compared} chain families compared`);
  // With no prioritized list each event takes its top option, unless a target is on another; these top options end the chain in one outcome.
  assert.deepEqual(lowered.sort(), ["30026 Early Lead", "30026 Leader's Pride", '30026 Watchful Eye', '30053 Productive Plan', '30078 Lucky Seven', '30112 Mad Dash']);
});

test('Pal and Group outings are skill sources at their own rates', () => {
  const lightHello = must(data.cardById.get(30052));
  const seeYa = resolveTarget(201661, data)!; // Playtime's Over (white) / See Ya Later! (gold)
  assert.equal(seeYa.gold?.id, 201662);
  const srcs = cardSourcesForTarget(lightHello, 4, seeYa, 20, T, data, settings);
  const finale = must(srcs.find((s) => s.kind === 'recreation'));
  assert.ok(finale.gold && Math.abs(finale.pObtain - settings.palChainRate) < 1e-9, 'the finale gives the gold form at the date-chain rate');
  assert.ok(combineSources(srcs).pGold > 0.95, `See Ya Later! gold chance ${combineSources(srcs).pGold}`);
  const throne = must(data.cardById.get(30067));
  assert.ok(Math.abs(must(cardSourcesForTarget(throne, 4, resolveTarget(201113, data)!, 20, T, data, settings).find((s) => s.kind === 'recreation')).pObtain - settings.groupFinaleRate) < 1e-9);
  assert.ok(Math.abs(must(cardSourcesForTarget(throne, 4, resolveTarget(200452, data)!, 20, T, data, settings).find((s) => s.kind === 'recreation')).pObtain - settings.groupOutingRate) < 1e-9);
});

test('lineage sparks: each copy rolls twice at the assumed affinity to hand over the hint, and each copy multiplies the spark chance', () => {
  const t = resolveTarget(200352, data)!;
  const ctx = ctxOf({ trainee: sw, lineage: new Map([[t.id, [3, 0, 0, 3, 0, 0]]]) });
  const lin = must((traineeCoverage([t], ctx).sources.get(t.id) ?? []).find((s) => s.kind === 'lineage'));
  const perEvent = Math.min(1, settings.whiteSparkInheritRates[2]! * affinityMultiplier(settings));
  assert.ok(Math.abs(lin.pObtain - (1 - Math.pow(1 - perEvent, 4))) < 1e-9, 'two sparks, two inspiration events each');
  const weak = { ...settings, affinity: 0 };
  const lin0 = must((traineeCoverage([t], { ...ctx, settings: weak }).sources.get(t.id) ?? []).find((s) => s.kind === 'lineage'));
  assert.ok(lin0.pObtain < lin.pObtain, 'a lower affinity lowers the hint chance');
});

test('lineage totals: copies fill the parents first at 3★, alternating sides, and stars move one at a time on the copies already entered', () => {
  assert.deepEqual(lineageFromTotals(3, 9), [3, 3, 0, 3, 0, 0], 'the third copy lands on parent 1\'s grandparent');
  assert.deepEqual(lineageFromTotals(3, 7), [3, 2, 0, 2, 0, 0], 'a lower total takes stars from the last-filled copies first');
  assert.deepEqual(lineageFromTotals(3, 1), [1, 1, 0, 1, 0, 0], 'every copy keeps at least one star');
  assert.deepEqual(lineageFromTotals(9, 99), [3, 3, 3, 3, 3, 3], 'out-of-range totals clamp to the six umas');
  const entered = [0, 2, 0, 0, 0, 1];  // a grandparent on each side, entered per parent
  assert.deepEqual(withLineageCopies(entered, 3), [3, 2, 0, 0, 0, 1], 'a new copy starts at 3★ on the first empty slot without moving the others');
  assert.deepEqual(withLineageCopies(entered, 1), [0, 2, 0, 0, 0, 0], 'removing a copy clears the last-filled slot');
  assert.deepEqual(withLineageCopies(entered, 0), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(withLineageStars(entered, 5), [0, 3, 0, 0, 0, 2], 'extra stars raise the lowest copy first');
  assert.deepEqual(withLineageStars(entered, 2), [0, 1, 0, 0, 0, 1], 'fewer stars lower the highest copy first');
  assert.deepEqual(withLineageStars([3, 2, 2, 3, 2, 2], 15), [3, 3, 2, 3, 2, 2]);
  assert.deepEqual(lineageSparks([0, 2, 0, 3, 0, 1]), [2, 3, 1]);
  assert.deepEqual(lineageFromSides(2, 5, 1, 3), [3, 2, 0, 3, 0, 0], 'older per-side totals place their copies the same way');
  assert.deepEqual(lineageFromSides(2, 0, 0, 0), [1, 1, 0, 0, 0, 0], 'an unentered total gives each copy one star');
  assert.deepEqual(sanitizeLineage([0, 2, 0, 3, 0, 1]), [0, 2, 0, 3, 0, 1]);
  for (const bad of [[1, 2, 3], [0, 0, 0, 0, 0, 4], [0, 0, 0, 0, 0, -1], [0, 0, 0, 0, 0, 1.5], [0, 0, 0, 0, 0, '1'], { k1: 1 }, null]) assert.equal(sanitizeLineage(bad), null, JSON.stringify(bad));
});

test("Our Grand Concert's Senior November event: a linked character in the run (as trainee or card) turns her option gold, every option is a prioritized-skill candidate", () => {
  const focus = target('Focus');
  assert.equal(focus.gold?.name, 'Concentration');
  const ctx = ctxOf();
  const bourbon = must(cards.find((c) => c.charName === 'Mihono Bourbon' && c.type === 'wit'));
  const without = evaluate(traineeCoverage([focus], ctx), [focus], ctx).map.get(focus.id)!.filter((s) => s.kind === 'scenario');
  assert.equal(without.length, 1); assert.ok(!without[0]!.gold, 'Focus (normal) when Bourbon is absent');
  const d = buildDeck([{ card: bourbon, lb: 4 }], [focus], ctx, { pinnedIds: [bourbon.id] });
  const withCard = d.coverage.get(focus.id)!.filter((s) => s.kind === 'scenario');
  assert.equal(withCard.length, 1); assert.ok(withCard[0]!.gold, 'Concentration when Bourbon is in the deck');
  const bourbonUma = must(characters.find((c) => c.name === 'Mihono Bourbon'));
  const asTrainee = ctxOf({ trainee: bourbonUma });
  assert.ok(evaluate(traineeCoverage([focus], asTrainee), [focus], asTrainee).map.get(focus.id)!.some((s) => s.kind === 'scenario' && s.gold), 'Concentration when Bourbon is the trainee');
  assert.ok(!cardSourcesForTarget(kitasan, 4, focus, 20, T, data, settings).some((s) => s.kind === 'scenario'), 'a card alone is not a scenario source');
  // Tachyon as a card: her option is the gold Come What May, listed instead of All I've Got
  const allIveGot = target("All I've Got");
  const tachyon = must(cards.find((c) => c.charName === 'Agnes Tachyon' && c.rarity === 'SSR'));
  const e = buildDeck([{ card: tachyon, lb: 4 }], [allIveGot], ctx, { pinnedIds: [tachyon.id] });
  assert.ok(e.coverage.get(allIveGot.id)!.filter((s) => s.kind === 'scenario').every((s) => s.gold), 'Tachyon in the deck makes every scenario option gold');
  const wl = wishlistCandidates(e.deck, [allIveGot], ctx).map((w) => w.name);
  assert.ok(wl.includes('Come What May') && !wl.includes("All I've Got"), `list: ${wl.join(', ')}`);
  // with Focus also targeted, both scenario options stay listed even though only one can be taken
  const both = { ...ctx, priority: [focus.id, allIveGot.id] };
  const names = wishlistCandidates(buildDeck([{ card: tachyon, lb: 4 }], [allIveGot, focus], both, { pinnedIds: [tachyon.id] }).deck, [allIveGot, focus], both).map((w) => w.name);
  assert.ok(names.includes('Come What May') && names.includes('Focus'), `both options listed: ${names.join(', ')}`);
  // every option is a candidate even with no targets
  const bare = wishlistCandidates([], [], ctx).map((w) => w.name);
  for (const n of ['Focus', "All I've Got", 'Full Tilt', 'Rosy Outlook', 'Lane Legerdemain']) assert.ok(bare.includes(n), `${n} missing from ${bare.join(', ')}`);
  const bareBourbon = wishlistCandidates([], [], asTrainee).map((w) => w.name);
  assert.ok(bareBourbon.includes('Concentration') && !bareBourbon.includes('Focus'), `Bourbon as trainee lists Concentration, not Focus: ${bareBourbon.join(', ')}`);
});

test('one option per event: the prioritized order decides which target takes it, the loser stays listed, and an option that gives two targets keeps both', () => {
  const groundwork = resolveTarget(201601, data)!, focus = target('Focus');
  const falcon = must(cards.find((c) => c.charName === 'Smart Falcon' && c.rarity === 'SSR' && c.type === 'power')); // chain 1 offers Groundwork or Focus
  const targets = [groundwork, focus];
  const a = buildDeck([{ card: falcon, lb: 4 }], targets, ctxOf({ priority: [groundwork.id, focus.id] }), { pinnedIds: [] });
  assert.equal(a.conflicts.length, 1);
  assert.equal(a.conflicts[0]!.taken.target, groundwork.id);
  const key = a.conflicts[0]!.eventKey;
  assert.ok(a.coverage.get(groundwork.id)!.some((s) => eventKeyOf(s) === key) && !a.coverage.get(focus.id)!.some((s) => eventKeyOf(s) === key), 'Focus is not counted from the shared event');
  const b = buildDeck([{ card: falcon, lb: 4 }], targets, ctxOf({ priority: [focus.id, groundwork.id] }), { pinnedIds: [] });
  assert.equal(b.conflicts[0]!.taken.target, focus.id);
  assert.ok((a.sparks.get(groundwork.id) ?? 0) > (b.sparks.get(groundwork.id) ?? 0), 'Groundwork spark chance rises when it is first');
  const names = wishlistCandidates(a.deck, targets, ctxOf({ priority: [groundwork.id, focus.id] })).map((w) => w.name);
  assert.ok(names.includes('Groundwork') && names.includes('Focus'), `both options listed: ${names.join(', ')}`);
  // Ines Fujin chain 2: option 1 gives Medium Straightaways ○ and Sympathy together; option 2 gives Standard Distance ○ and Final Push
  const ines = must(data.cardById.get(20030));
  const straight = target('Medium Straightaways ○'), sympathy = target('Sympathy'), standard = target('Standard Distance ○');
  const ikey = `${ines.id}:chain:2`;
  const c = buildDeck([{ card: ines, lb: 4 }], [straight, sympathy], ctxOf({ priority: [straight.id, sympathy.id] }), { pinnedIds: [] });
  assert.ok(c.coverage.get(straight.id)!.some((s) => eventKeyOf(s) === ikey) && c.coverage.get(sympathy.id)!.some((s) => eventKeyOf(s) === ikey), 'the same option awards both');
  assert.ok(!c.conflicts.some((x) => x.eventKey === ikey), 'nothing to report');
  const d = buildDeck([{ card: ines, lb: 4 }], [straight, standard], ctxOf({ priority: [straight.id, standard.id] }), { pinnedIds: [] });
  assert.ok(!d.coverage.get(standard.id)!.some((s) => eventKeyOf(s) === ikey), 'Standard Distance ○ loses the option to Medium Straightaways ○');
  assert.equal(d.conflicts.find((x) => x.eventKey === ikey)?.dropped[0]?.target, standard.id);
});

test('a target absent from the calculated list gets nothing from its choice events, and nothing is reported', () => {
  const focus = target('Focus'), lane = byName('Lane Legerdemain');
  const base = ctxOf();
  const listed = evaluate(traineeCoverage([focus], base), [focus], base);
  assert.ok(listed.map.get(focus.id)!.some((s) => s.kind === 'scenario'), 'before calculating the list every target counts as listed');
  const unlisted = evaluate(traineeCoverage([focus], base), [focus], { ...base, priority: [lane.id] });
  assert.ok(!unlisted.map.get(focus.id)!.some((s) => s.kind === 'scenario'), 'the scenario option is not credited');
  assert.equal(unlisted.map.get(focus.id)!.length, listed.map.get(focus.id)!.filter((s) => !s.isChoice).length, 'sources that need no choice stay');
  assert.ok(unlisted.conflicts.some((c) => c.taken.skillId === lane.id && c.dropped.some((d) => d.target === focus.id)), 'a listed extra on the event takes it and the loss is reported');
  const nobody = evaluate(traineeCoverage([focus], base), [focus], { ...base, priority: [byName('Maverick ○').id] });
  assert.ok(!nobody.map.get(focus.id)!.some((s) => s.kind === 'scenario') && nobody.conflicts.length === 0, 'with no listed skill on the event, nothing is taken and nothing is reported');
});

test('a non-target option ranked above a target takes the event and is reported, with every form of its family ranked together', () => {
  const focus = target('Focus'), lane = byName('Lane Legerdemain'), allIveGot = target("All I've Got");
  const base = ctxOf();
  assert.ok(wishlistCandidates([], [focus], base)[0]!.isTarget, 'targets come first');
  const normal = evaluate(traineeCoverage([focus], base), [focus], { ...base, priority: [focus.id, lane.id] });
  assert.ok(normal.map.get(focus.id)!.some((s) => s.kind === 'scenario') && normal.conflicts.length === 0, 'Focus keeps the scenario event when ranked first');
  const blocked = evaluate(traineeCoverage([focus], base), [focus], { ...base, priority: [lane.id, focus.id] });
  assert.ok(!blocked.map.get(focus.id)!.some((s) => s.kind === 'scenario'), 'Lane Legerdemain ranked first takes the event');
  assert.equal(blocked.conflicts.length, 1);
  assert.equal(blocked.conflicts[0]!.taken.skillId, lane.id);
  assert.equal(blocked.conflicts[0]!.taken.target, null);
  // Come What May ranked first as a non-target; with Tachyon absent the event offers All I've Got instead, which still outranks Focus
  const r = evaluate(traineeCoverage([focus], base), [focus], { ...base, priority: [...allIveGot.familyIds, focus.id] });
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0]!.taken.skillId, allIveGot.white!.id);
});

const raceAt = (surface: Race['surface'], category: Race['category']): Race => ({ calendarId: 't', raceInstanceId: 0, raceId: 1, name: 't', distance: 2000, category, surface, year: 2, month: 5, half: 1, fansNeeded: 0, fansGain: 0, unreleasedEn: false });
const aptOf = (turf: Aptitudes['turf'], medium: Aptitudes['medium']): Aptitudes => traineeAptitudes(null, { turf, medium });

test("independent-training win odds: 110% at A/A minus the surface and distance penalties, then the streak penalty, clamped to 0..100% (Shoppo_ura's data)", () => {
  const r = raceAt('turf', 'medium');
  assert.ok(Math.abs(rawWinScore(r, aptOf('A', 'A')) - 1.1) < 1e-9);
  assert.equal(baseWinChance(r, aptOf('A', 'A')), 1);
  assert.equal(baseWinChance(r, aptOf('S', 'A')), 1, 'S counts as A');
  const cases: [Aptitudes['turf'], Aptitudes['medium'], number][] = [['A', 'B', 1.0], ['B', 'A', 1.0], ['A', 'E', 0.7], ['E', 'A', 0.6], ['A', 'G', 0.2], ['G', 'A', 0.2], ['C', 'E', 0.5], ['G', 'G', 0]];
  for (const [t, m, p] of cases) assert.ok(Math.abs(baseWinChance(r, aptOf(t, m)) - p) < 1e-9, `${t}/${m} -> ${p}`);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((k) => Number(winChance(1.1, k).toFixed(4))), [1, 1, 1, 0.9, 0.8, 0.6, 0.6], 'A/A absorbs the third race');
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((k) => Number(winChance(1.0, k).toFixed(4))), [1, 1, 0.95, 0.8, 0.7, 0.5], 'A/B loses from the third race');
  assert.deepEqual([1, 3, 4, 6].map((k) => Number(winChance(0.2, k).toFixed(4))), [0.2, 0.15, 0, 0]);
});

test('the agenda: one race per slot above the threshold, each G1 once, manual picks honoured, the streak penalty drops a race and says so', () => {
  const apt = traineeAptitudes(sw, {});
  const sched = buildSchedule(data.races, apt, 0.8, new Map());
  const sum = scheduleSummary(sched);
  assert.ok(sum.count > 5 && sum.count < 30, `count ${sum.count}`);
  const sel = sched.filter((s) => s.selected);
  assert.ok(sel.every((s) => s.pWin >= 0.8), 'every selected race meets the threshold');
  assert.equal(new Set(sel.map((s) => s.race.raceId)).size, sel.length, 'each G1 at most once');
  assert.equal(new Set(sel.map((s) => s.slot)).size, sel.length, 'one race per slot');
  const dirt = sched.find((s) => s.race.surface === 'dirt');
  assert.ok(dirt && dirt.base <= 0.5, 'a dirt race is penalised on turf aptitudes');
  const arima = sched.filter((s) => s.race.name === 'Arima Kinen');
  const forced = buildSchedule(data.races, apt, 0.8, new Map([[arima[0]!.race.calendarId, true], [arima[1]!.race.calendarId, false]]));
  assert.ok(must(forced.find((s) => s.race.calendarId === arima[0]!.race.calendarId)).selected && !must(forced.find((s) => s.race.calendarId === arima[1]!.race.calendarId)).selected);
  const allA = traineeAptitudes(null, { turf: 'A', dirt: 'A', sprint: 'A', mile: 'A', medium: 'A', long: 'A' });
  const tight = buildSchedule(data.races, allA, 0.95, new Map());
  const tightSel = tight.filter((s) => s.selected);
  assert.ok(tightSel.length > 10 && tightSel.every((s) => s.consecutive <= 3), 'a fourth race in a row would sit at 90% and fail a 95% threshold');
  assert.ok(tightSel.some((s) => s.consecutive === 3 && s.pWin === 1), 'three in a row is still 100%');
  assert.ok(tight.some((s) => !s.selected && s.reason.startsWith('Streak penalty')), 'the dropped race says so');
  assert.ok(buildSchedule(data.races, allA, 0.85, new Map()).some((s) => s.selected && s.consecutive === 4), 'at 85% a fourth race (90%) gets through');
});

test('career goals are fixed in the agenda: a placement objective is won automatically, a participation-only one rolls the odds', () => {
  const seiun = must(characters.find((c) => c.name === 'Seiun Sky'));
  const goals = goalRaces(seiun);
  assert.ok(goals.some((g) => g.name.includes('Tokyo Yushun')), "Seiun Sky's goals include the Tokyo Yushun");
  const sched = buildSchedule(data.races, traineeAptitudes(seiun, {}), 0.8, new Map(), new Map(), goals);
  const derby = must(sched.find((s) => s.race.name.includes('Tokyo Yushun') && s.selected));
  assert.ok(derby.goal && derby.pWin === 1, 'the Derby is a selected goal and a top-five requirement, so it is won');
  assert.ok(!sched.some((s) => s.race.name === 'Japanese Oaks' && s.selected), 'the Oaks cannot be run in the Derby slot');
  assert.equal(sched.filter((s) => s.race.name === 'Arima Kinen' && s.selected).length, 2, 'both Arima goals run even though it is the same G1');
  const urara = must(characters.find((c) => c.name === 'Haru Urara'));
  const ug = goalRaces(urara);
  assert.equal(must(ug.find((g) => g.name === 'Arima Kinen')).autoWin, false, 'Haru Urara only has to take part in the Arima Kinen');
  assert.equal(must(ug.find((g) => g.name === 'JBC Sprint')).autoWin, true, 'she must win the JBC Sprint');
  const us = buildSchedule(data.races, traineeAptitudes(urara, {}), 0.8, new Map(), new Map(), ug);
  assert.ok(must(us.find((s) => s.selected && s.goal && s.race.name === 'Arima Kinen')).pWin < 0.3, 'turf G on her default aptitudes');
  assert.equal(must(us.find((s) => s.selected && s.goal && s.race.name === 'JBC Sprint')).pWin, 1);
});

test('rating: the UmaTools stat table exactly (values computed from its code), skills by form and aptitude bucket, the unique skill by stars and level', () => {
  for (const [v, pts] of [[0, 0], [-5, 0], [400, 577], [600, 1143], [1000, 2635], [1199, 3835], [1200, 3841], [1201, 3849], [1249, 4240], [1250, 4249], [1500, 6773], [1999, 14261], [2000, 14280], [2001, 14298]] as const) assert.equal(statScore(v), pts, `stat ${v}`);
  assert.equal(skillScore(byName('Groundwork'), null), 217);
  const sprint = must(skills.find((s) => isNormal(s) && s.tags.includes('sho') && !s.unreleasedEn));
  const apt = (g: Aptitudes['sprint']) => traineeAptitudes(null, { sprint: g });
  assert.deepEqual((['A', 'C', 'E', 'G'] as const).map((g) => skillScore(sprint, apt(g))), [1.1, 0.9, 0.8, 0.7].map((m) => Math.round(217 * m)));
  assert.equal(skillScore(byName('Groundwork'), apt('G')), 217, 'an unconditioned skill ignores aptitudes');
  assert.equal(skillScore(byName('Concentration'), null), 394);
  const breakaway = byName('Breakaway Scheme');
  assert.equal(breakaway.rarity, 6);
  assert.deepEqual([skillScore(breakaway, null), skillScore(breakaway, traineeAptitudes(null, { front: 'A' }))], [633, 696], 'an evolved skill scores its own rating');
  assert.equal(skillScore({ ...breakaway, rating: undefined }, null), 200, 'an evolved skill without a rating falls back to 200');
  assert.deepEqual([uniqueSkillScore(3, 3), uniqueSkillScore(5, 6), uniqueSkillScore(2, 4), uniqueSkillScore(1, 1)], [510, 1020, 480, 120]);
  // The upgraded unique starts again at Lv1 at 3★; each career adds at most three levels.
  const turf = traineeAptitudes(null, {});
  assert.deepEqual([1, 2, 3, 4, 5].map((stars) => uniqueSkillLevel(stars, turf, () => 0, settings)), [1, 2, 1, 2, 3]);
  assert.deepEqual([1, 2, 3, 4, 5].map((stars) => uniqueSkillLevel(stars, turf, () => 200000, { ...settings, uniqueAprilBondRate: 1 })), [4, 5, 4, 5, 6]);
  assert.equal(uniqueSkillLevel(3, turf, () => 200000, { ...settings, uniqueAprilBondRate: 0.5 }), 3.5);
  assert.equal(uniqueSkillLevel(5, turf, () => 200000, { ...settings, uniqueAprilBondRate: 1 }), 6, 'capped');
  assert.equal(uniqueSkillLevel(3, turf, (slot) => (slot > 60 ? 130000 : 50000), settings), 2, 'only the December check is reached');
  assert.equal(uniqueSkillLevel(3, turf, (slot) => (slot >= 71 ? 120000 : 50000), settings), 2, 'fans through early December qualify for Christmas');
  assert.equal(uniqueSkillLevel(3, turf, (slot) => (slot >= 72 ? 120000 : 50000), settings), 1, 'fans from Arima Kinen in slot 71 arrive after the Christmas check');
  assert.equal(uniqueSkillLevel(3, traineeAptitudes(null, { turf: 'G', dirt: 'A' }), () => 45000, { ...settings, uniqueAprilBondRate: 1 }), 2, 'a dirt trainee clears the 40,000-fan February check');
});

test('the default blue spark rolls and the race and scenario spark allowance are the averages logged in the calibration runs', () => {
  type Factor = { name_en_gl?: string; name_en?: string; effects: { type: number; value_1: number[] }[] };
  const factors: Record<string, Factor[]> = JSON.parse(readFileSync(new URL('../data/raw/factors.json', import.meta.url), 'utf8'));
  const statSparks = new Map([...must(factors.race), ...must(factors.scenario)].map((factor) => [factor.name_en_gl ?? factor.name_en, factor.effects.filter((effect) => effect.type >= 1 && effect.type <= STATS.length)]));
  const blue = lineageRuns.shared.parents.flatMap((parent) => [parent, ...parent.legacyOrigins]).flatMap((uma) => uma.sparks.filter((spark) => spark.kind === 'blue'))
    .map((spark) => ({ stat: STATS.findIndex((stat) => stat === spark.name.toLowerCase()), stars: spark.stars }));
  assert.equal(blue.length, 6);
  assert.ok(blue.every((spark) => spark.stat >= 0 && spark.stars >= 2), 'the lineage has no 1★ blue spark');

  const raceScenarioStats = calibrationRuns.runs.map((run) => {
    const other = STATS.map(() => 0);
    for (const sparks of [run.activatedSparks.classic, run.activatedSparks.senior]) for (const spark of sparks) {
      if (typeof spark === 'string') continue;
      const [name, stars] = spark as [string, number];
      for (const effect of statSparks.get(name) ?? []) other[effect.type - 1]! += must(effect.value_1[stars - 1]);
    }
    return other;
  });
  STATS.forEach((stat, i) => {
    const logged = raceScenarioStats.reduce((sum, other) => sum + other[i]!, 0) / raceScenarioStats.length;
    assert.ok(Math.abs(DEFAULT_SETTINGS.raceScenarioSparkStats[i]! - logged) <= 0.5, `${stat} allowance against ${logged.toFixed(1)} logged per run`);
  });

  // Each stat of each run is one equation: logged blue rolls = events × (2★ sparks × mean2 + 3★ sparks × mean3).
  const equations = calibrationRuns.runs.flatMap((run, runIndex) => {
    const other = raceScenarioStats[runIndex]!;
    return STATS.flatMap((_, stat) => {
      const sparks = blue.filter((spark) => spark.stat === stat);
      if (!sparks.length) return [];
      const count = (stars: number) => INSPIRATION_EVENTS * sparks.filter((spark) => spark.stars === stars).length;
      return [{ two: count(2), three: count(3), rolled: run.inspirationStats[stat]! - gainOfSparks(sparks.map((spark) => spark.stars)) - other[stat]! }];
    });
  });
  assert.equal(equations.reduce((n, e) => n + e.two, 0), 40);
  assert.equal(equations.reduce((n, e) => n + e.three, 0), 20);
  // Least squares, each equation weighted by the inverse of its number of rolls.
  let a = 0, b = 0, c = 0, d = 0, e = 0;
  for (const { two, three, rolled } of equations) {
    const weight = 1 / (two + three);
    a += weight * two * two; b += weight * two * three; c += weight * three * three; d += weight * two * rolled; e += weight * three * rolled;
  }
  const determinant = a * c - b * b;
  const mean2 = (d * c - b * e) / determinant, mean3 = (a * e - b * d) / determinant;
  assert.ok(Math.abs(DEFAULT_SETTINGS.blueInspirationGainMean[1]! - mean2) < 0.25, `2★ default against ${mean2.toFixed(2)} logged`);
  assert.ok(Math.abs(DEFAULT_SETTINGS.blueInspirationGainMean[2]! - mean3) < 0.25, `3★ default against ${mean3.toFixed(2)} logged`);
});

test('blue sparks: 20 distinct start gains each decoding to one star combination, fixed start gains, uncaps, and an assumed mean roll per inspiration proc at the affinity setting', () => {
  assert.equal(START_GAINS.length, 20);
  assert.equal(MAX_START_GAIN, 63);
  assert.equal(new Set(START_GAINS.map((g) => g.gain)).size, 20, 'no two star combinations show the same +XX');
  for (const g of START_GAINS) assert.equal(gainOfSparks(g.stars), g.gain);
  assert.deepEqual(sparksFromGain(26), [1, 3], '+26 is a 1★ and a 3★');
  assert.deepEqual(sparksFromGain(63), [3, 3, 3]);
  assert.deepEqual(sparksFromGain(7), [], 'a value the screen cannot show has no sparks');
  assert.deepEqual(sparksFromStars(7), [3, 3, 1], 'old slider totals still pack into sparks for migration');
  const s = { ...settings, affinity: 150, blueInspirationGainMean: [5.5, 8.5, 14.5] };
  const full = inheritedFromGain(63, s);
  assert.equal(full.start, 63, 'the start gain is fixed');
  assert.equal(full.startUncap, 48, 'three 3★ sparks raise the cap by 16 each at the start');
  assert.ok(Math.abs(full.inspirationUncap - 3 * 2 * inspirationUncapPerProc(3, 14.5)) < 1e-9, 'and by their expected roll at each certain proc');
  assert.equal(full.uncap, full.startUncap + full.inspirationUncap);
  assert.ok(Math.abs(full.inspiration - 3 * 2 * 14.5) < 1e-9, 'at 150 every proc is certain and adds the assumed mean roll, twice');
  assert.equal(full.inspirationMax, 3 * 2 * 28, 'at most 28 per proc');
  const mixed = inheritedFromGain(26, { ...s, affinity: 0 });
  assert.ok(Math.abs(mixed.inspiration - 2 * (0.9 * 14.5 + 0.7 * 5.5)) < 1e-9, 'at 0 affinity each spark rolls at its own star odds');
  assert.equal(mixed.startUncap, 16 + 4);
  assert.ok(Math.abs(mixed.inspirationUncap - 2 * (0.9 * inspirationUncapPerProc(3, 14.5) + 0.7 * inspirationUncapPerProc(1, 5.5))) < 1e-9);
  const two = inheritedFromParents([[63, 0, 0, 0, 0], [21, 0, 0, 0, 0]], 0, s);
  assert.equal(two.start, 84);
  assert.equal(two.startUncap, 64);
});

const rollLevels = (stars: number) => BLUE_SPARK_ROLL_LEVELS.filter((level) => level.stat <= must(BLUE_SPARK_INSPIRATION_RANGE_BY_STARS[stars])[1]);
const average = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

type Factor = { name_en_gl?: string; name_en?: string; type?: number; effects: { type: number; value_1: number[] }[] };
const factors: Record<string, Factor[]> = JSON.parse(readFileSync(new URL('../data/raw/factors.json', import.meta.url), 'utf8'));
const factorName = (factor: Factor) => factor.name_en_gl ?? factor.name_en;
const uncapStat = (type: number) => type - 61;
const greenUncaps = new Map(must(factors.other).filter((factor) => factor.type === 3)
  .map((factor) => [factorName(factor), factor.effects.filter((effect) => uncapStat(effect.type) >= 0 && uncapStat(effect.type) < STATS.length)]));
const lineageUmas = lineageRuns.shared.parents.flatMap((parent) => [parent, ...parent.legacyOrigins]);
const lineageBlue = lineageUmas.flatMap((uma) => uma.sparks.filter((spark) => spark.kind === 'blue'))
  .map((spark) => ({ stat: STATS.findIndex((stat) => stat === spark.name.toLowerCase()), stars: spark.stars }));
const lineageSparksOf = (stat: number) => lineageBlue.filter((spark) => spark.stat === stat).map((spark) => spark.stars);
type ActivatedSpark = string | (string | number)[];
/** The least and most cap increase the green sparks activated at the inspiration events can give. */
function greenRange(sparks: ActivatedSpark[]) {
  const low = STATS.map(() => 0), high = STATS.map(() => 0);
  for (const spark of sparks) {
    if (typeof spark === 'string') continue;
    for (const effect of greenUncaps.get(spark[0] as string) ?? []) {
      low[uncapStat(effect.type)]! += Math.min(...effect.value_1);
      high[uncapStat(effect.type)]! += Math.max(...effect.value_1);
    }
  }
  return { low, high };
}
/** Without a spark list, every green spark of the lineage may have activated at both events. */
const unrecordedGreen = (() => {
  const all = lineageUmas.flatMap((uma) => uma.sparks.filter((spark) => spark.kind === 'green').map((spark): ActivatedSpark => [spark.name, spark.stars]));
  return { low: STATS.map(() => 0), high: greenRange([...all, ...all]).high };
})();
const capRows = [
  ...lineageRuns.runs.map((run) => ({ id: run.id, rolledStats: run.inspirationStats, logged: run.inspirationCapIncrease, activated: [] as ActivatedSpark[], green: unrecordedGreen })),
  ...calibrationRuns.runs.map((run) => {
    const activated: ActivatedSpark[] = [...run.activatedSparks.classic, ...run.activatedSparks.senior];
    return { id: run.id, rolledStats: run.inspirationStats, logged: run.inspirationCapIncrease, activated, green: greenRange(activated) };
  }),
];

test('a blue spark proc raises the cap by the level its roll lands on, so the expected increase follows the mean roll', () => {
  for (const stars of [1, 2, 3]) {
    const levels = rollLevels(stars);
    assert.equal(inspirationUncapPerProc(stars, levels[0]!.stat), 1, 'rolls that all land on the lowest level raise the cap by 1');
    assert.equal(inspirationUncapPerProc(stars, levels[levels.length - 1]!.stat), levels[levels.length - 1]!.uncap, 'and all top rolls by the top level');
    const even = inspirationUncapPerProc(stars, average(levels.map((level) => level.stat)));
    assert.ok(Math.abs(even - average(levels.map((level) => level.uncap))) <= 0.05, `${stars}★ rolls spread evenly over the levels: ${even}`);
    const curve = [1, 5, 10, 15, 20, 25, 28].map((roll) => inspirationUncapPerProc(stars, roll));
    assert.ok(curve.every((v, i) => i === 0 || v >= curve[i - 1]!), 'a higher mean roll never lowers the cap increase');
  }
  assert.deepEqual(rollLevels(2).map((level) => level.uncap), [1, 1, 1, 2, 2, 2], 'a 2★ spark rolls at most 16, level 6');
});

test('the expected stat cap increases for the logged lineage match its seven logged rows', () => {
  const expected = STATS.map((_, stat) => inheritedFromSparks(lineageSparksOf(stat), DEFAULT_SETTINGS).uncap);
  assert.deepEqual(STATS.map((_, stat) => inheritedFromSparks(lineageSparksOf(stat), DEFAULT_SETTINGS).startUncap), [43, 9, 0, 16, 0]);
  // Three standard deviations of the inspiration events' cap increase when every roll lands evenly on its star's levels.
  const tolerance = STATS.map((_, stat) => 3 * Math.sqrt(INSPIRATION_EVENTS * lineageSparksOf(stat).reduce((sum, stars) => {
    const uncaps = rollLevels(stars).map((level) => level.uncap);
    return sum + average(uncaps.map((u) => u * u)) - average(uncaps) ** 2;
  }, 0)));
  assert.equal(capRows.length, 7);
  for (const { id, logged, green } of capRows) STATS.forEach((stat, i) => {
    if (lineageSparksOf(i).length) {
      const blueShare = logged[i]! - green.low[i]!;
      assert.ok(Math.abs(blueShare - expected[i]!) <= tolerance[i]!, `${id} ${stat}: ${blueShare} logged beyond green sparks, ${expected[i]!.toFixed(1)} expected ± ${tolerance[i]!.toFixed(1)}`);
    } else {
      assert.equal(expected[i], 0);
      assert.ok(logged[i]! >= green.low[i]! && logged[i]! <= green.high[i]!, `${id} ${stat}: ${logged[i]} within what its green sparks can give`);
    }
  });
});

test('every logged cap increase is one that blue rolls adding up to the logged stats can give', () => {
  const statSparks = new Map([...must(factors.race), ...must(factors.scenario)].map((factor) => [factorName(factor), factor.effects.filter((effect) => effect.type >= 1 && effect.type <= STATS.length)]));
  const scenarioSparks = new Set(must(factors.scenario).map(factorName));
  /** The cap increases rolls of these sparks, each rolling at both events, can give when their stats add up to `rolled`. */
  const capsFor = (sparks: number[], rolled: number) => {
    let sums = new Map([[0, new Set([0])]]);
    for (const stars of sparks.flatMap((stars) => Array(INSPIRATION_EVENTS).fill(stars) as number[])) {
      const next = new Map<number, Set<number>>();
      for (const [stat, caps] of sums) for (const level of rollLevels(stars)) for (const cap of caps) {
        const key = stat + level.stat;
        if (!next.has(key)) next.set(key, new Set());
        next.get(key)!.add(cap + level.uncap);
      }
      sums = next;
    }
    return [...(sums.get(rolled) ?? [])].sort((a, b) => a - b);
  };
  let checked = 0, exact = 0;
  for (const { id, rolledStats, logged, activated, green } of capRows) {
    // The scenario sparks' logged stats do not match their listed values (independent-training-scenarios.md).
    if (activated.some((spark) => typeof spark !== 'string' && scenarioSparks.has(spark[0] as string))) continue;
    STATS.forEach((stat, i) => {
      const sparks = lineageSparksOf(i);
      if (!sparks.length) return;
      const other = activated.reduce((sum, spark) => typeof spark === 'string' ? sum
        : sum + (statSparks.get(spark[0] as string) ?? []).filter((effect) => effect.type === i + 1).reduce((a, effect) => a + must(effect.value_1[(spark[1] as number) - 1]), 0), 0);
      const caps = capsFor(sparks, rolledStats[i]! - gainOfSparks(sparks) - other);
      const beyondStart = logged[i]! - inheritedFromSparks(sparks, DEFAULT_SETTINGS).startUncap;
      assert.ok(caps.some((cap) => cap >= beyondStart - green.high[i]! && cap <= beyondStart - green.low[i]!), `${id} ${stat}: ${beyondStart} beyond the start, minus green sparks ${green.low[i]} to ${green.high[i]}, against ${caps.join(', ')} from the rolls`);
      checked++;
      if (caps.length === 1 && green.low[i] === green.high[i]) exact++;
    });
  }
  assert.equal(checked, 15, 'five runs without a scenario spark, three blue stats each');
  assert.equal(exact, 4, 'logged values with only one possible blue share');
  const fiveRolls = 2 * must(rollLevels(3).at(-1)).uncap + 3 * must(rollLevels(2).at(-1)).uncap;
  for (const { id, logged, green } of capRows.filter((row) => row.activated.length)) {
    const least = logged[0]! - inheritedFromSparks(lineageSparksOf(0), DEFAULT_SETTINGS).startUncap - green.high[0]!;
    assert.ok(least > fiveRolls, `${id}: speed rolls raised the cap by at least ${least}, more than five rolls can give, so all eight procced`);
  }
});

test('sparks per uma: each of a side\'s three umas carries one blue spark, and the "+XX" per stat is the sum of the sparks on it', () => {
  assert.deepEqual(gainsOfParentSparks(defaultParentSparks()), [0, 0, 0, 0, 0], 'the default side has no entered sparks');
  assert.deepEqual(gainsOfParentSparks([{ stat: 'speed', stars: 3 }, { stat: 'speed', stars: 1 }, null]), [26, 0, 0, 0, 0]);
  assert.deepEqual(parentSparksFromGains([26, 0, 0, 0, 12]), [{ stat: 'speed', stars: 3 }, { stat: 'speed', stars: 1 }, { stat: 'wit', stars: 2 }], 'gains decode in stat order, strongest spark first');
  assert.deepEqual(parentSparksFromGains([5, 0, 0, 0, 0]), [{ stat: 'speed', stars: 1 }, null, null]);
  assert.equal(parentSparksFromGains([63, 5, 0, 0, 0]), null, 'four sparks do not fit three umas');
  assert.equal(parentSparksFromGains([7, 0, 0, 0, 0]), null, 'a value the screen cannot show');
});

test('gain edits preserve matching sparks and reuse the same uma before an empty slot', () => {
  const side: ParentSparks = [{ stat: 'speed', stars: 1 }, { stat: 'speed', stars: 3 }, { stat: 'power', stars: 2 }];
  assert.deepEqual(withParentGain(side, 0, 26), side, 'reapplying a gain preserves ownership');
  assert.deepEqual(withParentGain(side, 0, 17), [{ stat: 'speed', stars: 1 }, { stat: 'speed', stars: 2 }, side[2]], 'only the 3★ grandparent changes');
  assert.deepEqual(withParentGain(side, 0, 5), [side[0], null, side[2]], 'shrinking keeps the matching parent spark');
  assert.deepEqual(withParentGain([null, side[1]!, side[2]!], 0, 12), [null, { stat: 'speed', stars: 2 }, side[2]], 'an existing spark stays on its uma even with an earlier empty slot');
});

test('unsupported gain values and stat indices leave entered sparks unchanged', () => {
  const side: ParentSparks = [{ stat: 'speed', stars: 2 }, null, { stat: 'wit', stars: 1 }];
  for (const gain of [-1, 7, 12.5, 64, NaN, Infinity]) assert.deepEqual(withParentGain(side, 0, gain), side);
  for (const index of [-1, 5, 0.5, NaN, Infinity]) assert.deepEqual(withParentGain(side, index, 21), side);
  assert.deepEqual(withParentGain(side, 0, 0), [null, null, side[2]], '+0 still clears the chosen stat');
});

test('every supported gain edit keeps the requested total and as many existing matching sparks as possible', () => {
  const slots: ParentSparks = [null, ...STATS.flatMap((stat) => [1, 2, 3].map((stars) => ({ stat, stars })))];
  for (const a of slots) for (const b of slots) for (const c of slots) {
    const side = [a, b, c];
    const before = structuredClone(side);
    for (const [si, stat] of STATS.entries()) for (const gain of START_GAINS) {
      const next = withParentGain(side, si, gain.gain);
      assert.equal(next.length, 3);
      assert.equal(gainsOfParentSparks(next)[si], gain.gain);
      assert.deepEqual(side, before, 'editing does not mutate the input');
      for (const stars of [1, 2, 3]) {
        const oldCount = side.filter((s) => s?.stat === stat && s.stars === stars).length;
        const newCount = gain.stars.filter((s) => s === stars).length;
        const kept = side.filter((s, i) => s?.stat === stat && s.stars === stars && next[i]?.stat === stat && next[i]?.stars === stars).length;
        assert.equal(kept, Math.min(oldCount, newCount), 'matching sparks stay on their umas');
      }
      const others = side.filter((s) => s && s.stat !== stat).length;
      if (others + gain.stars.length <= 3) side.forEach((s, i) => {
        if (s && s.stat !== stat) assert.deepEqual(next[i], s, 'other stats stay unchanged when there is room');
      });
      if (gainsOfParentSparks(side)[si] === gain.gain) assert.deepEqual(next, side, 'reapplying the same gain is a no-op');
    }
  }
});

test('setting a start gain replaces that stat\'s umas first, then empty slots, then the other stats\' weakest umas, grandparents before the parent', () => {
  const side: ParentSparks = [{ stat: 'speed', stars: 3 }, { stat: 'stamina', stars: 1 }, null];
  assert.deepEqual(withParentGain(side, 0, 26), [{ stat: 'speed', stars: 3 }, { stat: 'stamina', stars: 1 }, { stat: 'speed', stars: 1 }], 'Speed 3★ stays put, the extra 1★ takes the empty slot');
  assert.deepEqual(withParentGain(side, 2, 21), [{ stat: 'speed', stars: 3 }, { stat: 'stamina', stars: 1 }, { stat: 'power', stars: 3 }], 'an empty slot is used before anyone is evicted');
  assert.deepEqual(withParentGain(side, 2, 42), [{ stat: 'speed', stars: 3 }, { stat: 'power', stars: 3 }, { stat: 'power', stars: 3 }], 'the 1★ Stamina goes before the 3★ Speed');
  assert.deepEqual(withParentGain([{ stat: 'speed', stars: 2 }, { stat: 'stamina', stars: 2 }, { stat: 'power', stars: 2 }], 3, 24), [{ stat: 'speed', stars: 2 }, { stat: 'guts', stars: 2 }, { stat: 'guts', stars: 2 }], 'on equal stars the grandparents go first');
  assert.deepEqual(withParentGain(side, 0, 0), [null, { stat: 'stamina', stars: 1 }, null], '+0 frees the stat and leaves the rest');
  assert.deepEqual(withParentGain(defaultParentSparks(), 4, 63), Array(3).fill({ stat: 'wit', stars: 3 }));
});

test('deck: six distinct characters, one borrowed slot at the borrowed limit break, the trainee excluded', () => {
  const ctx = ctxOf({ trainee: sw });
  const targets = [200352, 200762].map((id) => resolveTarget(id, data)!);
  const pool = cards.filter((c) => c.rarity === 'SSR').map((card) => ({ card, lb: 4 }));
  const r = rankCards(pool, targets, traineeCoverage(targets, ctx), ctx);
  assert.ok(r[0]!.marginalValue >= r[r.length - 1]!.marginalValue, 'ranking is ordered by marginal value');
  const d = buildDeck(pool, targets, ctx, { pinnedIds: [30052] });
  assert.equal(d.deck.length, 6);
  assert.equal(d.deck[0]!.card.id, 30052);
  assert.equal(new Set(d.deck.map((x) => x.card.charId)).size, 6);
  assert.ok(!d.deck.some((x) => x.card.charId === sw.charId), "the trainee's own character is excluded");
  const p = predictDeck(d.deck.map((x) => ({ card: x.card, lb: x.lb })), sw, 20, 'stamina', 1, data.model, settings);
  assert.ok(p.mean.every((v) => v > 300 && v < 1600), JSON.stringify(p.mean));
  const srPool = cards.filter((c) => c.rarity === 'SR').map((card) => ({ card, lb: 2 }));
  const e = buildDeck(srPool, [resolveTarget(200352, data)!, resolveTarget(201601, data)!], ctx, { pinnedIds: [], borrowPool: all4 });
  assert.equal(e.deck.filter((x) => x.borrowed).length, 1);
  assert.ok(must(e.deck.find((x) => x.borrowed)).lb === 4);
  assert.equal(new Set(e.deck.map((x) => x.card.charId)).size, 6);
});

test('pins are a shortlist: the best five owned pins fill the owned slots, a leftover pin is borrowed unless borrowFromAll, the rest are reported', () => {
  const corner = resolveTarget(200352, data)!;
  const targets = [corner, resolveTarget(201601, data)!];
  const ctx = ctxOf();
  const pool = cards.map((card) => ({ card, lb: 2 }));
  const seen = new Set<number>(); const pins: number[] = [];
  for (const c of cards.filter((c) => c.rarity === 'SSR')) { if (!seen.has(c.charId)) { seen.add(c.charId); pins.push(c.id); } if (pins.length === 8) break; }
  const d = buildDeck(pool, targets, ctx, { pinnedIds: pins, borrowPool: all4 });
  const owned = d.deck.filter((x) => !x.borrowed);
  assert.equal(owned.length, 5);
  assert.ok(owned.every((x) => pins.includes(x.card.id)), 'every owned slot is a pin');
  const b = must(d.deck.find((x) => x.borrowed));
  assert.ok(pins.includes(b.card.id) && b.lb === 4, "the friend's slot goes to a leftover pin at LB4");
  assert.equal(d.steps.filter((s) => s.includes('pinned but not chosen')).length, 2);
  const lastChosen = owned[owned.length - 1]!;
  const before = traineeCoverage(targets, ctx);
  for (const id of pins.filter((id) => !owned.some((x) => x.card.id === id))) assert.ok(rankCards([{ card: must(data.cardById.get(id)), lb: 2 }], targets, before, ctx)[0]!.marginalValue <= rankCards([{ card: lastChosen.card, lb: 2 }], targets, before, ctx)[0]!.marginalValue + 1e-9, 'no left-out pin outscores the last chosen');
  const srPins = cards.filter((c) => c.rarity === 'SR' && c.charName !== 'Kitasan Black').filter((c, i, arr) => arr.findIndex((x) => x.charId === c.charId) === i).slice(0, 7).map((c) => c.id);
  const among = buildDeck(pool, [corner], ctx, { pinnedIds: srPins, borrowPool: all4 });
  const b1 = must(among.deck.find((x) => x.borrowed));
  assert.ok(srPins.includes(b1.card.id) && b1.lb === 4 && among.deck.filter((x) => srPins.includes(x.card.id)).length === 6, 'the borrow is a leftover SR pin at LB4 and all six slots are pins');
  const overall = buildDeck(pool, [corner], ctx, { pinnedIds: srPins, borrowPool: all4, borrowFromAll: true });
  assert.ok(must(overall.deck.find((x) => x.borrowed)).marginalValue >= b1.marginalValue - 1e-9, 'a free choice is at least as good as the best leftover pin');
  assert.equal(overall.steps.filter((s) => s.includes('pinned but not chosen')).length, 2);
});

test('one card per character among pins: the better of two pins of one character is kept, whether owned or unowned, and the other is reported', () => {
  const corner = resolveTarget(200352, data)!;
  const ctx = ctxOf();
  const kitas = cards.filter((c) => c.charName === 'Kitasan Black').map((c) => c.id);
  assert.ok(kitas.length >= 2, 'Kitasan Black has at least two cards');
  const d = buildDeck(all4, [corner], ctx, { pinnedIds: kitas, borrowPool: all4 });
  assert.equal(d.deck.filter((x) => x.card.charName === 'Kitasan Black').length, 1);
  assert.ok(d.steps.some((s) => s.includes('pinned but not chosen, same character as')));
  const kitaSr = must(cards.find((c) => c.charName === 'Kitasan Black' && c.id !== kitasan.id));
  // the other Kitasan card owned at LB0; the SSR unowned and hinting Corner Recovery at LB4: the borrow wins
  const e = buildDeck([{ card: kitaSr, lb: 0 }], [corner], ctx, { pinnedIds: [kitaSr.id, kitasan.id], borrowPool: all4 });
  assert.ok(e.deck.some((x) => x.card.id === kitasan.id && x.borrowed) && !e.deck.some((x) => x.card.id === kitaSr.id), 'the unowned SSR is borrowed and the owned SR is dropped');
  assert.ok(e.steps.some((s) => s.startsWith(kitaSr.name) && s.includes('same character as')), 'the dropped SR says which card replaced her');
  // a pinned card of a character with another card in the pool keeps its own card in the deck
  const bourbon = must(cards.find((c) => c.charName === 'Mihono Bourbon' && c.type === 'wit'));
  const f = buildDeck(cards.map((card) => ({ card, lb: 2 })), [target('Focus')], ctx, { pinnedIds: [bourbon.id], borrowPool: all4 });
  const bourbons = f.deck.filter((x) => x.card.charId === bourbon.charId);
  assert.equal(bourbons.length, 1);
  assert.equal(bourbons[0]!.card.id, bourbon.id);
});

test("unowned pins ask for the friend's slot: the best one is borrowed over a better free choice, the rest say where the slot went", () => {
  const corner = resolveTarget(200352, data)!;
  const ctx = ctxOf();
  const ownedPool = cards.filter((c) => c.charName !== 'Kitasan Black' && c.rarity !== 'SSR').map((card) => ({ card, lb: 2 }));
  const weak = must(ownedPool.find((p) => !p.card.hintSkills.includes(200352) && !p.card.eventSkills.length)); // no way to give Corner Recovery
  assert.ok(buildDeck(ownedPool, [corner], ctx, { pinnedIds: [weak.card.id], borrowPool: all4 }).deck.some((x) => x.card.id === weak.card.id && !x.borrowed), 'an owned pin takes an owned slot');
  const palmer = must(cards.find((c) => c.charName === 'Mejiro Palmer' && c.rarity === 'SSR')); // not in the owned pool
  const e = buildDeck(ownedPool, [corner], ctx, { pinnedIds: [palmer.id], borrowPool: all4 });
  const b = must(e.deck.find((x) => x.borrowed));
  assert.ok(b.card.id === palmer.id && b.lb === 4, 'the unowned pin is the borrow');
  const rPool = cards.filter((c) => c.rarity === 'R').map((card) => ({ card, lb: 4 }));
  const unowned = cards.filter((c) => c.rarity === 'SSR').filter((c, i, arr) => arr.findIndex((x) => x.charId === c.charId) === i).slice(0, 3).concat(kitasan).map((c) => c.id);
  const f = buildDeck(rPool, [corner], ctx, { pinnedIds: unowned, borrowPool: all4 });
  assert.equal(f.deck.filter((x) => x.borrowed).length, 1);
  assert.equal(must(f.deck.find((x) => x.borrowed)).card.id, kitasan.id, 'Kitasan hints Corner Recovery, so she is the best of the unowned pins');
  assert.equal(f.steps.filter((s) => s.includes("the friend's slot went to")).length, 3);
});

test("the upgrade check borrows a deck card's LB4 copy when that frees a slot worth more, but never evicts a pinned borrow, and a pin of the trainee's own character is reported", () => {
  const corner = resolveTarget(200352, data)!;
  const ctx = ctxOf();
  // only Kitasan owned (at LB0) and only Kitasan borrowable: the upgrade step swaps the owned copy for the LB4 borrow
  const d = buildDeck([{ card: kitasan, lb: 0 }], [corner], ctx, { pinnedIds: [30028], borrowPool: [{ card: kitasan, lb: 4 }] });
  const k = must(d.deck.find((x) => x.card.id === 30028));
  assert.ok(k.borrowed && k.lb === 4 && d.deck.length === 1, 'the owned LB0 Kitasan is replaced by her LB4 borrow');
  // with borrowFromAll, an owned LB0 pin that is the best card overall ends up as the LB4 borrow
  const others = cards.filter((c) => c.rarity === 'SSR' && c.charName !== 'Kitasan Black').filter((c, i, arr) => arr.findIndex((x) => x.charId === c.charId) === i).slice(0, 5).map((c) => c.id);
  const e = buildDeck(cards.map((card) => ({ card, lb: 0 })), [corner], ctx, { pinnedIds: [...others, 30028], borrowPool: all4, borrowFromAll: true });
  const kita = must(e.deck.find((x) => x.card.id === 30028));
  assert.ok(kita.borrowed && kita.lb === 4 && e.deck.length === 6, 'with borrowFromAll the best pin becomes the LB4 borrow');
  // a pinned borrow holds even when the upgrade would prefer Kitasan LB4
  const swCtx = ctxOf({ trainee: sw });
  const palmer = must(cards.find((c) => c.charName === 'Mejiro Palmer' && c.rarity === 'SSR'));
  const f = buildDeck([{ card: kitasan, lb: 0 }], [corner], swCtx, { pinnedIds: [palmer.id], borrowPool: all4 });
  assert.equal(must(f.deck.find((x) => x.borrowed)).card.id, palmer.id);
  assert.ok(f.deck.some((x) => x.card.id === kitasan.id && x.lb === 0), 'the owned LB0 Kitasan stays when the borrow is pinned');
  const swCard = must(cards.find((c) => c.charId === sw.charId));
  const g = buildDeck(all4, [corner], swCtx, { pinnedIds: [swCard.id], borrowPool: all4 });
  assert.ok(!g.deck.some((x) => x.card.charId === sw.charId) && g.steps.some((s) => s.includes("the trainee's own card")), "the trainee's own card is excluded and reported");
});

test('deck card stats include the complete deck', () => {
  const ctx = ctxOf({ races: 28 });
  const lightHello = must(cards.find((c) => c.charId === SCENARIO_LINK_CHAR[OUR_GRAND_CONCERT] && c.rarity === 'SSR'));
  const result = buildDeck(all4, [], ctx, { pinnedIds: [30090, lightHello.id], borrowPool: all4 });
  assert.ok(result.deck.length === 6 && result.deck.some((d) => d.card.id === lightHello.id));
  for (const d of result.deck) {
    const actual = cardContribution(d.card, d.lb, data.model, uniqueExtras(d.card, d.lb, data.model, { deck: result.deck }));
    assert.deepEqual(d.stats, actual.stats, `card ${d.card.id} must include the other five cards`);
    assert.equal(d.sp, actual.sp + raceBonusSp(d.card, d.lb, 28, data.model, ctx.settings.scenarioId), `card ${d.card.id} SP adds the career SP of its Race Bonus`);
  }
});

test('deck stat contributions use the training focus', () => {
  const pool = cards.map((card) => ({ card, lb: 2 }));
  const ctx = ctxOf({ trainee: sw });
  const f = data.model.focus;
  buildDeck(pool, [], { ...ctx, settings: { ...settings, focus: 'sprint' } }, { pinnedIds: [30052], borrowPool: all4 }).deck.forEach((d) => assert.ok(Math.abs(d.statPower - d.stats.reduce((a, v, i) => a + v * f.sprint[i]!, 0)) < 1e-6, 'stat power is focus-weighted'));
  buildDeck(pool, [], { ...ctx, settings: { ...settings, focus: 'balanced' } }, { pinnedIds: [30052], borrowPool: all4 }).deck.forEach((d) => assert.ok(Math.abs(d.statPower - d.stats.reduce((a, v) => a + v, 0)) < 1e-6));
});

test('the focus multiplies the card rows in Our Grand Concert, and in Grandmasters only its fitted Events row carries the focus', () => {
  const deck = all4.slice(0, 6);
  const cardPart = (scenarioId: number, focus: 'sprint' | 'balanced') => {
    const s = { ...settings, scenarioId, focus };
    const p = predictDeck(deck, sw, 21, focus, 0, data.model, s);
    const built = buildDeck(all4, [], { ...ctxOf({ trainee: sw, races: 21 }), settings: s }, { pinnedIds: deck.map((d) => d.card.id), borrowPool: [] });
    return { toFinal: p.mean.map((v, i) => v - p.eventStats[i]!), statPower: built.deck.map((d) => d.statPower), steps: built.steps.join('\n') };
  };
  const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-6);
  const masters = [cardPart(GRANDMASTERS, 'sprint'), cardPart(GRANDMASTERS, 'balanced')];
  assert.ok(close(masters[0]!.toFinal, masters[1]!.toFinal), `Grandmasters card part: ${masters.map((m) => m.toFinal.map(Math.round).join('/')).join(' against ')}`);
  assert.ok(close(masters[0]!.statPower, masters[1]!.statPower), 'Grandmasters stat power');
  assert.ok(/\+\d+ stats\)/.test(masters[0]!.steps) && !masters[0]!.steps.includes('focus-weighted'), masters[0]!.steps);
  const concert = [cardPart(OUR_GRAND_CONCERT, 'sprint'), cardPart(OUR_GRAND_CONCERT, 'balanced')];
  assert.ok(!close(concert[0]!.toFinal, concert[1]!.toFinal), 'Our Grand Concert card part follows the focus');
  assert.ok(!close(concert[0]!.statPower, concert[1]!.statPower), 'Our Grand Concert stat power follows the focus');
  assert.ok(concert[0]!.steps.includes('focus-weighted stats'), concert[0]!.steps);
});

test('base schedule fans include the placing reward for likely losses', () => {
  const brian = must(data.charByCardId.get(101601));
  const sched = buildSchedule(data.races, brian.aptitudes, 0.8, new Map(), new Map(), goalRaces(brian));
  const sum = scheduleSummary(sched);
  assert.ok(sum.expectedFans > 0, 'the schedule expects fans');
  assert.equal(sum.expectedFans, expectedFansBefore(sched, SLOT_COUNT));
  const winsOnly = sched.filter((s) => s.selected).reduce((a, s) => a + s.race.fansGain * Math.min(1, s.pWin), 0);
  assert.ok(sum.expectedFans >= winsOnly, 'losses still pay placing fans');
});

test('chain stages: reach chances nest, so the per-skill odds and the joint forms agree and stay probabilities', () => {
  const focus = target('Focus');
  const chain = (reaches: number[], stages = [1, 2, 3]): EventSource[] => stages.map((stage) => ({ kind: 'chain', isChoice: false, skillId: focus.white!.id, pObtain: reaches[stage - 1]!,
    detail: '', gold: false, circle: false, event: { key: `c:${stage}`, label: '', option: '', optionIndex: 0 }, chain: { key: 'c', stage, pReach: reaches[stage - 1]! },
    roll: { pFire: reaches[stage - 1]!, outcomes: [[[{ skillId: focus.white!.id, share: 1, rolled: false, gold: false, circle: false }]]] } }));
  const jointAny = (sources: EventSource[]) => 1 - (jointSkillForms([focus], new Map([[focus.id, sources]]), data).components[0]!.distribution.states.get('0') ?? 0);
  for (const reaches of [[0.69, 0.36, 0.12], [1, 0.5, 0.5], [0.3, 0, 0]]) {
    for (const stages of [[1, 2, 3], [1, 3], [2, 3]]) {
      const sources = chain(reaches, stages);
      const own = combineSources(sources);
      assert.ok(Math.abs(own.pAny - reaches[stages[0]! - 1]!) < 1e-9, `${reaches} at stages ${stages}: owned once the first offering stage is reached`);
      assert.ok(Math.abs(own.pAny - jointAny(sources)) < 1e-9, `${reaches} at stages ${stages}: marginal ${own.pAny}, joint ${jointAny(sources)}`);
    }
  }
  assert.deepEqual(nestedReaches([1, 0, 1]), [1, 0, 0], 'a later stage cannot be reached more often than an earlier one');
  const impossible = chain([1, 0, 1]);
  assert.equal(combineSources(impossible).pAny, 1);
  assert.equal(jointAny(impossible), 1);
});

test('scenario options: only the linked characters present change them, so other characters share one cached list', () => {
  const linked = new Set(data.scenarioEvents.filter((ev) => ev.scenarioId === settings.scenarioId).flatMap((ev) => ev.choices.flatMap((ch) => ch.linkedCharId == null ? [] : [ch.linkedCharId])));
  const [first] = [...linked];
  const unlinked = characters.map((c) => c.charId).filter((id) => !linked.has(id));
  assert.ok(first !== undefined && unlinked.length >= 2);
  const base = scenarioOptions(data, settings, new Set([first!, unlinked[0]!]));
  assert.equal(scenarioOptions(data, settings, new Set([first!, unlinked[1]!])), base, 'an unlinked character does not change the options');
  assert.notEqual(scenarioOptions(data, settings, new Set([unlinked[1]!])), base);
  assert.ok(base.some((o) => o.linkedCharId === first && o.event.option.includes('gold version')), 'the linked character present upgrades her option');
});

test('skill tiers: gold, ◎, white and debuff forms are told apart in one place', () => {
  const corner = resolveTarget(200352, data)!; // Corner Recovery ○ / Swinging Maestro
  // Rarity numbers are the data's own codes (1 normal, 2 gold, 3 to 5 unique, 6 evolved), checked here directly.
  const tier = (s: Skill) => [isGold(s), isCircle(s), isWhite(s), isDebuff(s), isNormal(s), isNormalOrGold(s)];
  assert.deepEqual(tier(corner.gold!), [true, false, false, false, false, true]);
  assert.deepEqual(tier(corner.white!), [false, false, true, false, true, true], 'a ○ skill is the white form');
  assert.deepEqual(tier(must(skills.find((s) => s.name.includes('◎') && s.rarity === 1))), [false, true, false, false, true, true]);
  assert.deepEqual(tier(byName('Gatekept')), [false, false, false, true, true, true]);
  for (const rarity of [3, 4, 5, 6]) {
    assert.deepEqual(tier(must(skills.find((s) => s.rarity === rarity))), [false, false, false, false, false, false], `rarity ${rarity} is neither normal nor gold`);
  }
});

test('settings at the ends of their accepted ranges keep every chance a probability and every inspiration mean below its maximum', () => {
  const targets = [200352, 201601, byName('Focus').id].map((id) => resolveTarget(id, data)!);
  const deck = buildDeck(all4, targets, ctxOf({ trainee: sw }), { pinnedIds: [], borrowPool: all4 }).deck;
  const sources = targets.flatMap((t) => describeDeck(deck, targets, ctxOf({ trainee: sw })).coverage.get(t.id) ?? []);
  assert.ok(sources.some((src) => 'chain' in src && src.chain) && sources.some((src) => src.kind === 'hint'), 'the deck covers the targets through chain events and hints');
  const ends = (key: keyof Settings): unknown[] => {
    const spec = SETTING_SPEC[key];
    if (spec.kind === 'number' || spec.kind === 'number-or-null') return [spec.min, spec.max];
    if (spec.kind !== 'list') return [];
    const unit = (i: number) => Array.from({ length: spec.length }, (_, j) => Number(i === j));
    return [Array(spec.length).fill(spec.min), Array(spec.length).fill(spec.max), unit(0), unit(spec.length - 1),
      spec.bounds?.map(([low]) => low), spec.bounds?.map(([, high]) => high)].filter((v) => v && isValidSetting(key, v));
  };
  const probability = (p: number, what: string) => assert.ok(p >= -1e-12 && p <= 1 + 1e-12, `${what}: ${p}`);
  let checked = 0;
  for (const key of Object.keys(SETTING_SPEC) as (keyof Settings)[]) {
    for (const value of ends(key)) {
      const s = { ...settings, [key]: value } as Settings;
      const ctx = makeCtx({ data, settings: s, races: 20, totalTurns: T, trainee: sw });
      const result = describeDeck(deck, targets, ctx);
      for (const t of targets) {
        const own = combineSources(result.coverage.get(t.id) ?? []);
        for (const [form, p] of Object.entries(own)) probability(p, `${key}=${JSON.stringify(value)} ${t.name} ${form}`);
        probability(result.sparks.get(t.id) ?? 0, `${key}=${JSON.stringify(value)} ${t.name} spark`);
      }
      const joint = jointSkillForms(targets, result.coverage, data);
      for (const component of joint.components) {
        const total = [...component.distribution.states.values()].reduce((a, p) => a + p, 0);
        assert.ok(Math.abs(total - 1) < 1e-9, `${key}=${JSON.stringify(value)} joint forms sum to ${total}`);
      }
      for (const stars of [1, 2, 3]) {
        const inheritance = inheritedFromSparks([stars], s);
        assert.ok(inheritance.inspiration <= inheritance.inspirationMax + 1e-9 && inheritance.variance >= 0, `${key}=${JSON.stringify(value)} ${stars}★ inspiration`);
      }
      checked++;
    }
  }
  assert.ok(checked > 40, `${checked} setting values checked`);
});

test('each real run\'s Training Log rows add up to its logged stats and skill points', () => {
  assert.equal(realRuns.runs.length, 23);
  for (const run of realRuns.runs) {
    const setup = realSetup(run.setupId);
    const trainee = must(data.characters.find((c) => c.cardId === setup.traineeCardId), `${run.id} trainee`);
    const base = statsAtStars(trainee, setup.traineeStars);
    assert.deepEqual(run.cards.map((c) => c.id).sort(), setup.deck.map((c) => c.id).sort(), `${run.id}: one row per deck card`);
    for (const card of setup.deck) assert.ok(data.cardById.has(card.id), `${run.id}: card ${card.id}`);
    assert.equal(run.cards.reduce((a, c) => a + c.sp, 0) + run.events.sp, run.skillPoints, `${run.id} skill points`);
    const raw = STATS.map((_, i) => base[i]! + run.cards.reduce((a, c) => a + c.stats[i]!, 0) + run.events.stats[i]! + run.inspirationStats[i]!);
    assert.deepEqual(raw.map((v, i) => displayedStat(v) - (run.rowsOver?.[i] ?? 0)), run.stats, `${run.id} stats`);
    assert.equal(run.races, setup.agenda.length + 3, `${run.id}: the agenda with the debut, and three scenario races`);
  }
});
