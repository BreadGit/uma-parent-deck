import { test } from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import { GOAL_CHANCE_TIE, GOAL_CHANCE_TIE_SHARE, chooseDeck, chooseGoal, scoreGoal, type GoalScore } from '../src/model/goal-objective.ts';
import { searchGoalDeck, goalDeckKey, type GoalDeckEntry } from '../src/model/goal-deck.ts';
import { goalRankBands, type GoalRankBands, type GoalStats } from '../src/model/goal.ts';
import { projectForms, subsetGeneration, type FormDistribution } from '../src/model/goal-skills.ts';
import { DEFAULT_GOAL, type ResolvedGoal } from '../src/model/goal-input.ts';
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import { defaultState } from '../src/state.ts';
import { OUR_GRAND_CONCERT } from '../src/model/rules.ts';
import { loadData } from '../src/data.ts';
import { planRun } from '../src/model/run.ts';
import type { Card } from '../src/types.ts';

const data = loadData();
const settings = { ...DEFAULT_SETTINGS, whiteSparkRate: 1, whiteStarsBelowB: [0, 1, 0] };
const goal: ResolvedGoal = { ...DEFAULT_GOAL, blueStars: 1, required: [], preferred: [] };
const basis: GoalRankBands = { blue: 1, rank: [1, 0, 0, 0], blueRank: [1, 0, 0, 0], pSS: 0, approximateRank: 1 };
const pink = { lowerProbability: 1, probability: 1, upperProbability: 1, warnings: [], eligibility: [] };
const distribution = (count: number, states: [string, number][]): FormDistribution => ({ count, components: [{ indices: Array.from({ length: count }, (_, i) => i), distribution: { states: new Map(states), approximate: false } }] });
const score = (p: number, preferred = 0, count = 2): GoalScore => ({ count, total: 2, comparison: p, lowerProbability: p, probability: p, upperProbability: p, preferred, whiteIds: [], blue: true, pink: true, approximate: false, subsetApproximate: false });
const candidate = (key: string, p: number, preferred = 0) => ({ key, score: score(p, preferred), statPower: 0 });

test('relative ties stay anchored to the best chance, including rare goals and zero tolerance', () => {
  const c = [candidate('best', .1), candidate('edge', .1 * .999, 1), candidate('drift', .1 * .9985, 2)];
  for (const order of [c, [...c].reverse(), [c[1]!, c[2]!, c[0]!]]) {
    assert.equal(chooseGoal(order, .001).key, 'edge');
    assert.equal(chooseGoal(order, 0).key, 'best');
  }
  assert.equal(chooseGoal([candidate('best', 1e-20), candidate('close', 1e-20 * .999, 1), candidate('far', 1e-20 * .998, 2)], .001).key, 'close');
  assert.equal(chooseGoal([candidate('zero', 0, 99), candidate('tiny', 1e-30)], 1).key, 'tiny');
});

test('preferred-score roundoff cannot buy a lower required chance', () => {
  const c = [candidate('stronger', .020568056124440234, .31641689373297),
    candidate('roundoff', .020448554059959925, .31641689373297005)];
  for (const order of [c, [...c].reverse()]) assert.equal(chooseGoal(order, .02).key, 'stronger');
  assert.equal(chooseGoal([c[0]!, candidate('improved', c[1]!.score.comparison, .31641690)], .02).key, 'improved', 'a real preferred gain still decides');
  assert.equal(chooseGoal([candidate('none', .02), candidate('rare', .0199, 1e-20)], .02).key, 'rare', 'small positive scores remain distinct from zero');
});

test('preferred roundoff ties stay anchored to the best preferred score regardless of order', () => {
  const c = [candidate('best-preferred', .0197, 1), candidate('near', .0198, 1 - .75e-12), candidate('drift', .02, 1 - 1.5e-12)];
  for (const first of c) for (const second of c.filter((c) => c !== first)) {
    const third = c.find((c) => c !== first && c !== second)!;
    assert.equal(chooseGoal([first, second, third], .02).key, 'near');
  }
});

test('the default window trades at most two percent of required chance for preferred sparks', () => {
  const c = [candidate('best', .02, .1), candidate('edge', .0196, .2), candidate('outside', .01959, .3)];
  assert.equal(chooseGoal(c, DEFAULT_SETTINGS.goalTieTolerance).key, 'edge');
  assert.equal(chooseGoal(c, 0).key, 'best');
});

test('preferred extras count on successful parents and preserve shared source outcomes', () => {
  const g = { ...goal, required: [{ id: 10, stars: 1 }], preferred: [{ id: 11, priority: 0 }] };
  const a = scoreGoal(g, { copies: [0, 0], forms: distribution(2, [['11', .01], ['10', .09], ['01', .29], ['00', .61]]) }, basis, pink, settings);
  const b = scoreGoal(g, { copies: [0, 0], forms: distribution(2, [['11', .06], ['10', .04], ['01', .04], ['00', .86]]) }, basis, pink, settings);
  assert.ok(Math.abs(a.comparison - .1) < 1e-12, `${a.comparison} != .1`);
  assert.ok(Math.abs(a.preferred - .1) < 1e-12, `${a.preferred} != .1`);
  assert.ok(Math.abs(b.preferred - .6) < 1e-12, `${b.preferred} != .6`);
  assert.equal(chooseGoal([{ key: 'a', score: a, statPower: 0 }, { key: 'b', score: b, statPower: 0 }], .001).key, 'b');
});

test('preferred appearances retain required blue and rank coupling without an extra star condition', () => {
  const g = { ...goal, required: [{ id: 10, stars: 2 }], preferred: [{ id: 11, priority: 0 }] };
  const shared = { ...basis, blue: .6, rank: [0, .5, .5, 0], blueRank: [0, .2, .4, 0] };
  const result = scoreGoal(g, { copies: [0, 0], forms: distribution(2, [['11', 1]]) }, shared, pink, settings);
  assert.ok(Math.abs(result.comparison - (.2 * .5 + .4 * .8)) < 1e-12, `${result.comparison} != .2 * .5 + .4 * .8`);
  assert.ok(Math.abs(result.preferred - 1) < 1e-12, `${result.preferred} != 1`);
});

test('a zero required spark preserves the other required goals; uncertain pink is not discarded', () => {
  const g = { ...goal, required: [{ id: 10, stars: 2 }, { id: 11, stars: 2 }] };
  const sources = { copies: [0, 0], forms: distribution(2, [['10', .4], ['00', .6]]) };
  const result = scoreGoal(g, sources, basis, { ...pink, lowerProbability: 0, probability: .1, upperProbability: .3 }, settings);
  assert.deepEqual(result.whiteIds, [10]);
  assert.equal(result.count, 3);
  assert.equal(result.total, 4);
  assert.equal(result.comparison, .4);
  assert.equal(result.lowerProbability, 0);
  assert.ok(Math.abs(result.probability - .04) < 1e-12, `${result.probability} != .04`);
  assert.equal(result.upperProbability, .12);
  const impossiblePink = scoreGoal(g, sources, basis, { ...pink, lowerProbability: 0, probability: 0, upperProbability: 0 }, settings);
  assert.equal(impossiblePink.count, 2);
  assert.equal(impossiblePink.probability, .4);
});

test('mutually exclusive required families choose the largest jointly possible subset', () => {
  const g = { ...goal, required: [{ id: 10, stars: 1 }, { id: 11, stars: 1 }, { id: 12, stars: 1 }] };
  const result = scoreGoal(g, { copies: [0, 0, 0], forms: distribution(3, [['110', .3], ['101', .7]]) }, basis, pink, settings);
  assert.equal(result.count, 4);
  assert.deepEqual(result.whiteIds, [10, 12]);
  assert.equal(result.comparison, .7);
});

test('projected marginals and required intersections use the original shared sample', () => {
  const forms = distribution(3, [['111', .2], ['101', .3], ['000', .5]]);
  forms.components[0]!.distribution.approximate = true;
  const projected = projectForms(forms, [2, 0]);
  assert.equal(subsetGeneration(forms, [0, 0, 0], [0, 2], settings), .5);
  assert.equal(subsetGeneration(projected, [0, 0], [0, 1], settings), .5);
  assert.equal(projected.components[0]!.distribution.approximate, true);
});

test('a bounded conflict search still retains achievable requirements', () => {
  const count = 12;
  const g = { ...goal, required: Array.from({ length: count }, (_, id) => ({ id, stars: 1 })) };
  const forms = distribution(count, g.required.map((_, i) => ['0'.repeat(i) + '1' + '0'.repeat(count - i - 1), 1 / count]));
  const result = scoreGoal(g, { copies: Array(count).fill(0), forms }, basis, pink, settings);
  assert.equal(result.subsetApproximate, true);
  assert.equal(result.count, 3, 'blue, pink and one of the mutually exclusive white sparks');
  assert.ok(Math.abs(result.comparison - 1 / count) < 1e-12, `${result.comparison} != 1 / ${count}`);
});

test('fallback subset scoring does not spend the relative tie window before deck comparison', () => {
  const g = { ...goal, required: [{ id: 10, stars: 1 }, { id: 11, stars: 1 }], preferred: [{ id: 12, priority: 0 }] };
  const forms = distribution(3, [['101', .1], ['010', .10005], ['000', .79995]]);
  const result = scoreGoal(g, { copies: [0, 0, 0], forms }, basis, pink, settings);
  assert.deepEqual(result.whiteIds, [11]);
  assert.equal(result.comparison, .10005);
});

test('between decks whose parent goal chances are within 0.1 points, the one with more stats is chosen', () => {
  assert.deepEqual([GOAL_CHANCE_TIE, GOAL_CHANCE_TIE_SHARE], [.001, .002]);
  const deck = (key: string, p: number, statPower: number, preferred = 0, upper = p) => ({ key, score: { ...score(p, preferred), upperProbability: upper }, statPower });
  const pair = [deck('chance', .50624, 100), deck('stats', .50607, 600)];
  for (const order of [pair, [...pair].reverse()]) {
    assert.equal(chooseGoal(order, .02).key, 'chance');
    assert.equal(chooseDeck(order, .02).key, 'stats');
  }
  assert.equal(chooseDeck([deck('chance', .5072, 100), deck('stats', .5061, 600)], .02).key, 'chance', 'more than 0.1 points apart, the chance decides');
  assert.equal(chooseDeck([deck('chance', .50624, 600), deck('stats', .50607, 600)], .02).key, 'chance', 'equal stats keep the better chance');
  assert.equal(chooseDeck([deck('chance', .50624, 100), deck('stats', .50607, 600, 0, .6)], .02).key, 'chance', 'an upper bound more than 0.1 points away is not a tie');
  assert.equal(chooseDeck([deck('preferred', .50607, 100, 1), deck('stats', .50624, 600)], .02).key, 'preferred', 'preferred sparks still decide before stats');
  const chain = [deck('best', .5070, 100), deck('near', .5063, 300), deck('far', .5057, 900)];
  for (const order of [chain, [...chain].reverse()]) assert.equal(chooseDeck(order, 0).key, 'near', 'ties are anchored to the best chance, not chained');
  assert.equal(chooseDeck([{ key: 'short', score: score(.5, 0, 1), statPower: 900 }, deck('full', .4995, 100)], .02).key, 'full', 'a deck meeting fewer goal parts does not tie');
  assert.equal(chooseDeck([deck('chance', .004, 100), deck('stats', .0035, 600)], .02).key, 'chance', 'a rare goal ties only within 0.2% of the chance itself');
  assert.equal(chooseDeck([deck('chance', .004, 100), deck('stats', .003995, 600)], .02).key, 'stats');
  const traded = [deck('best', .5, 100), deck('preferred', .49, 100, 1), deck('below', .4891, 900, 1)];
  for (const order of [traded, [...traded].reverse()]) assert.equal(chooseDeck(order, .02).key, 'preferred', 'stats do not take a deck below the preferred-spark window of the best chance');
  const level = [deck('best', .5, 100), deck('b', .4998, 110), deck('a', .4999, 110)];
  for (const order of [level, [...level].reverse(), [level[1]!, level[0]!, level[2]!]]) assert.equal(chooseDeck(order, .02).key, 'a', 'equal stats fall back to the better chance, whatever the order');
  const equal = [deck('first', .5, 100), deck('second', .5, 100)];
  for (const order of [equal, [...equal].reverse()]) assert.equal(chooseDeck(order, .02).key, chooseGoal(order, .02).key, 'with nothing to separate them the goal pick stands');
});

const card = (id: number, charId = id): GoalDeckEntry => ({ card: { ...data.cards[0]!, id, charId } as Card, lb: 4 });
test('the deck search shows the deck with more stats among fully evaluated decks within 0.1 points of the best chance', () => {
  const owned = [card(1), card(2), card(3)];
  const chance = (entries: GoalDeckEntry[]) => entries.some((e) => e.card.id === 3) ? .50607 : .50624;
  const find = (gap: number) => searchGoalDeck({ owned, borrows: [], ownedOrders: [owned], borrowOrders: [], pinnedIds: [1], borrowFromAll: false, traineeId: null, size: 2, tolerance: 0,
    evaluate: (entries) => ({ score: score(chance(entries) + (entries.some((e) => e.card.id === 3) ? 0 : gap)), statPower: entries.some((e) => e.card.id === 3) ? 600 : 100, value: null }) })!;
  assert.ok(find(0).best.entries.some((e) => e.card.id === 3), 'within 0.1 points the stronger deck is shown');
  assert.ok(find(.002).best.entries.some((e) => e.card.id === 2), 'past 0.1 points the better chance is shown');
});

test('stats between tied chances do not change which decks a bounded search evaluates', () => {
  const owned = Array.from({ length: 6 }, (_, i) => card(i + 1));
  const chances: Record<string, number> = { '1,2': .2165, '1,3': .2019, '1,4': .4995, '1,5': .3814, '1,6': .254, '2,3': .1563, '2,4': .3801, '2,5': .2364, '2,6': .1018,
    '3,4': .182, '3,5': .9, '3,6': .2738, '4,5': .5, '4,6': .2023, '5,6': .2247 };
  const ids = (entries: GoalDeckEntry[]) => entries.map((e) => e.card.id).sort((a, b) => a - b).join(',');
  const run = (pulled: boolean) => {
    const at = (entries: GoalDeckEntry[]) => ({ score: score(must(chances[ids(entries)])), statPower: pulled && ids(entries) === '1,4' ? 900 : 100 });
    return searchGoalDeck({ owned, borrows: [], ownedOrders: [owned], borrowOrders: [], pinnedIds: [], borrowFromAll: false, traineeId: null, size: 2, tolerance: 0, budget: 1, screenBudget: 9,
      evaluate: (entries) => ({ ...at(entries), value: null }), explore: at, screen: at })!;
  };
  const flat = run(false), pulled = run(true);
  assert.ok(!flat.exhaustive, 'the fixture is larger than the search budget');
  assert.deepEqual(pulled.candidates.map((c) => c.key).sort(), flat.candidates.map((c) => c.key).sort(), 'a stronger deck tied with an interim best does not redirect the search');
  assert.deepEqual([ids(flat.best.entries), ids(pulled.best.entries)], ['3,5', '3,5']);
});

test('small search matches independent exhaustive enumeration and respects borrow and pin constraints', () => {
  const owned = [card(1), card(2), card(3), card(4)], borrows = [card(5), card(6), card(7, 1)];
  const value = (entries: GoalDeckEntry[]) => entries.reduce((n, e) => n + e.card.id, 0) + (entries.some((e) => e.card.id === 2) && entries.some((e) => e.card.id === 3) ? 10 : 0);
  const found = searchGoalDeck({ owned, borrows, ownedOrders: [owned], borrowOrders: [borrows], pinnedIds: [1], borrowFromAll: false,
    traineeId: null, size: 3, tolerance: 0, evaluate: (entries) => ({ score: score(value(entries) / 100), statPower: 0, value: null }) })!;
  const all: GoalDeckEntry[][] = [];
  for (const a of owned) for (const b of owned) for (const c of borrows) {
    if (a.card.id >= b.card.id || new Set([a.card.charId, b.card.charId, c.card.charId]).size < 3) continue;
    if (![a, b].some((e) => e.card.id === 1)) continue;
    all.push([a, b, { ...c, borrowed: true }]);
  }
  const maximum = Math.max(...all.map(value));
  assert.equal(found.best.score.comparison, maximum / 100);
  assert.equal(found.evaluated, all.length);
  assert.ok(found.exhaustive, 'a four-by-three space is enumerated exhaustively');
  assert.equal(found.best.entries.filter((e) => e.borrowed).length, 1);
  assert.ok(found.best.entries.some((e) => !e.borrowed && e.card.id === 1), 'the pinned card 1 fills an owned slot');
});

test('a stat card with no target hints wins by crossing the required blue threshold', () => {
  const owned = [card(1), card(2), card(3)];
  const power = new Map([[1, 250], [2, 250], [3, 350]]);
  const g = { ...goal, blueStats: ['speed' as const], blueStars: 3 };
  const found = searchGoalDeck({ owned, borrows: [], ownedOrders: [owned], borrowOrders: [], pinnedIds: [], borrowFromAll: false,
    traineeId: null, size: 2, tolerance: 0, evaluate: (entries) => {
      const total = entries.reduce((n, e) => n + power.get(e.card.id)!, 0);
      const rank = goalRankBands({ rawMean: [total, 0, 0, 0, 0], sd: [0, 0, 0, 0, 0], skillPoints: 0, skillSd: 0 }, g, 17500, settings);
      return { score: scoreGoal(g, { copies: [], forms: { count: 0, components: [] } }, rank, pink, settings), statPower: total, value: null };
    } })!;
  assert.ok(found.best.entries.some((e) => e.card.id === 3), 'the stronger stat card 3 crosses the blue threshold');
  assert.ok(Math.abs(found.best.score.comparison - .01) < 1e-12, `${found.best.score.comparison} != .01`);
});

test('deck search trades SS white-star quality against blue odds and keeps the common pink factor', () => {
  const owned = [card(1), card(2), card(3)];
  const find = (ssSpeed: number, stars: number, pinkChance: number) => {
    const g = { ...goal, blueStats: ['speed' as const], blueStars: 3, required: [{ id: 10, stars }] };
    return searchGoalDeck({ owned, borrows: [], ownedOrders: [owned], borrowOrders: [], pinnedIds: [1], borrowFromAll: false,
      traineeId: null, size: 2, tolerance: 0, evaluate: (entries) => {
        const ss = entries.some((e) => e.card.id === 3);
        const rank = goalRankBands({ rawMean: [ss ? ssSpeed : 1200, 0, 0, 0, 0], sd: [ss ? 1 : 0, 0, 0, 0, 0],
          skillPoints: ss ? 18000 : 8000, skillSd: 0 }, g, 17500, DEFAULT_SETTINGS);
        return { score: scoreGoal(g, { copies: [0], forms: distribution(1, [['1', 1]]) }, rank,
          { ...pink, lowerProbability: pinkChance, probability: pinkChance, upperProbability: pinkChance }, DEFAULT_SETTINGS), statPower: ss ? ssSpeed : 1200, value: rank };
      } })!;
  };
  // One white skill generates at .2. At B..S+, 2+ stars has probability .5; at SS+, .8.
  // Speed-only 3-star blue odds are .02 at 1200, or .015 when half the outcomes reach 1100.
  const trade = find(1099.5, 2, .1);
  assert.ok(trade.best.entries.some((e) => e.card.id === 3), 'SS offsets a modest loss of blue chance');
  assert.ok(Math.abs(trade.best.score.probability - .2 * .8 * .015 * .1) < 1e-8);
  const blueWins = find(800, 2, .1);
  assert.ok(blueWins.best.entries.some((e) => e.card.id === 2), 'SS cannot offset halving the blue chance');
  assert.ok(Math.abs(blueWins.best.score.probability - .2 * .5 * .02 * .1) < 1e-8);
  const anyWhite = find(1099.5, 1, .1);
  assert.ok(anyWhite.best.entries.some((e) => e.card.id === 2), 'SS does not improve any-star white generation');
  const otherPink = find(1099.5, 2, .3);
  assert.equal(goalDeckKey(otherPink.best.entries), goalDeckKey(trade.best.entries), 'a common pink factor does not change deck order');
  assert.ok(Math.abs(otherPink.best.score.probability / trade.best.score.probability - 3) < 1e-10);
});

test('balanced required coverage beats a larger sum of individual spark chances', () => {
  const owned = [card(1), card(2), card(3)];
  const g = { ...goal, required: [{ id: 10, stars: 1 }, { id: 11, stars: 1 }] };
  const found = searchGoalDeck({ owned, borrows: [], ownedOrders: [owned], borrowOrders: [], pinnedIds: [1], borrowFromAll: false,
    traineeId: null, size: 2, tolerance: .001, evaluate: (entries) => {
      const rates = entries.some((e) => e.card.id === 2) ? [.6, .6] : [.99, .3];
      const forms: FormDistribution = { count: 2, components: rates.map((p, i) => ({ indices: [i], distribution: { states: new Map([['1', p], ['0', 1 - p]]), approximate: false } })) };
      return { score: scoreGoal(g, { forms, copies: [0, 0] }, basis, pink, settings), statPower: 0, value: null };
    } })!;
  assert.ok(found.best.entries.some((e) => e.card.id === 2), 'card 2 balances both required sparks');
  assert.equal(found.best.score.comparison, .36);
});

test('a requirement missing from the first deck is recovered before any partial-goal fallback wins', () => {
  const owned = [card(1), card(2), card(3)];
  const g = { ...goal, required: [{ id: 10, stars: 1 }, { id: 11, stars: 1 }] };
  const found = searchGoalDeck({ owned, borrows: [], ownedOrders: [owned], borrowOrders: [], pinnedIds: [1], borrowFromAll: false,
    traineeId: null, size: 2, tolerance: .001, evaluate: (entries) => {
      const complete = entries.some((e) => e.card.id === 3);
      const forms = complete ? distribution(2, [['11', .001], ['00', .999]]) : distribution(2, [['10', 1]]);
      return { score: scoreGoal(g, { forms, copies: [0, 0] }, basis, pink, settings), statPower: 0, value: null };
    } })!;
  assert.ok(found.best.entries.some((e) => e.card.id === 3), 'card 3 completes the second requirement');
  assert.equal(found.best.score.count, 4);
  assert.equal(found.best.score.comparison, .001);
});

test('required targets outrank custom preferred ordering and excluded choices remain excluded', () => {
  const saved = defaultState(data);
  const focus = must(data.skills.find((s) => s.name === 'Focus'));
  const falcon = must(data.cards.find((c) => c.charName === 'Smart Falcon' && c.rarity === 'SSR' && c.type === 'power'));
  saved.run.traineeCardId = 100101;
  saved.run.pinnedIds.push(falcon.id);
  saved.run.targets = [{ id: 201601, role: 'required', stars: 2, priority: 0 }, { id: focus.id, role: 'preferred', stars: 2, priority: 0 }];
  // naming targets among the added extras changes nothing: the goal orders them
  saved.run.addedExtras = [focus.id, 201601];
  const named = structuredClone(saved.run.addedExtras);
  const plan = planRun(saved.run, saved.settings, saved.inventory, data, { search: false });
  const plain = planRun({ ...saved.run, addedExtras: [] }, saved.settings, saved.inventory, data, { search: false });
  assert.deepEqual(plan.priorities.listed.map((w) => w.key), plain.priorities.listed.map((w) => w.key));
  assert.ok(!plan.priorities.listed.some((w) => w.role === 'extra'));
  assert.ok(!plan.deckResult.coverage.get(focus.id)!.some((s) => s.isChoice && s.event.key.startsWith(`${falcon.id}:chain`)), 'the required target keeps the chain event');
  assert.deepEqual(saved.run.addedExtras, named);
  assert.ok(plan.deckResult.coverage.get(201601)!.some((s) => s.isChoice && s.skillId === 201601), 'its choice source counts');
});

test('complete search and displayed goal agree; fallback preserves the original requirements', () => {
  const saved = defaultState(data);
  saved.run.traineeCardId = 100101;
  saved.run.targets = [{ id: 200352, role: 'required', stars: 2, priority: 0 }, { id: 201601, role: 'preferred', stars: 2, priority: 0 }];
  const full = planRun(saved.run, saved.settings, saved.inventory, data, { budget: 16 });
  assert.ok(Math.abs(full.goalEstimate.probability! - full.search!.score.probability) < 1e-12, `displayed ${full.goalEstimate.probability} != searched ${full.search!.score.probability}`);
  const selection = full.deckResult.deck.map((e) => ({ id: e.card.id, lb: e.lb, borrowed: e.borrowed }));
  const restored = planRun(saved.run, saved.settings, saved.inventory, data, { selection, summary: full.search! });
  assert.equal(goalDeckKey(restored.deckResult.deck), goalDeckKey(full.deckResult.deck));
  assert.equal(restored.goalEstimate.probability, full.goalEstimate.probability);
  saved.run.targets.push({ id: must(data.skills.find((s) => s.name === 'Runaway')).id, role: 'required', stars: 2, priority: 0 });
  const before = structuredClone(saved.run);
  const fallback = planRun(saved.run, saved.settings, saved.inventory, data, { budget: 16 });
  assert.equal(fallback.goalEstimate.probability, 0);
  assert.equal(fallback.search!.score.count, 3);
  assert.ok(fallback.search!.score.probability > 0, 'the partial goal keeps a positive chance');
  assert.deepEqual(saved.run, before);
});

test('added ids that are not extras of this deck are kept in the input and change nothing', () => {
  const saved = defaultState(data);
  const id = must(data.skills.find((s) => s.name === 'Runaway')).id;
  saved.run.traineeCardId = 100101;
  saved.run.targets = [{ id, role: 'required', stars: 2, priority: 0 }];
  saved.run.addedExtras = [id, 999];
  const result = planRun(saved.run, saved.settings, saved.inventory, data, { search: false });
  assert.ok(!result.priorities.listed.some((w) => w.role === 'extra'), 'neither id is an extra this deck offers');
  assert.deepEqual(saved.run.addedExtras, [id, 999]);
});

test('screening scores never replace fully evaluated scores or discard a stronger incumbent', () => {
  const owned = Array.from({ length: 30 }, (_, i) => card(i + 1));
  const actual = (entries: GoalDeckEntry[]) => entries.some((e) => e.card.id === 2) ? .8 : .1;
  const progress: number[] = [], cheap = new Set<string>();
  const found = searchGoalDeck({ owned, borrows: [], ownedOrders: [owned], borrowOrders: [],
    pinnedIds: [1], borrowFromAll: false, traineeId: null, size: 2, tolerance: 0, budget: 1, screenBudget: 128,
    seeds: [[owned[0]!, owned[1]!]],
    evaluate: (entries) => ({ score: score(actual(entries)), statPower: 0, value: null }),
    explore: (entries) => { cheap.add(goalDeckKey(entries)); return { score: score(actual(entries) === .8 ? .01 : .99), statPower: 0 }; },
    screen: (entries) => { cheap.add(goalDeckKey(entries)); return { score: score(actual(entries) === .8 ? .01 : .99), statPower: 0 }; },
    onProgress: (result) => progress.push(result.best.score.probability),
  })!;
  assert.deepEqual(progress, [.8]);
  assert.ok(found.screened > 1, 'screening ran over the wider pool');
  assert.equal(found.screened, cheap.size, 'screened counts each cheaply estimated deck once across both tiers');
  assert.equal(found.best.score.probability, .8);
  for (const c of found.candidates) assert.equal(c.score.probability, actual(c.entries));
});

test('final refinement checks replacements beyond the shortlist and keeps deck constraints', () => {
  const owned = Array.from({ length: 40 }, (_, i) => card(i + 1));
  const borrows = [card(101), card(102), card(103, 1), card(104, 50)];
  const evaluated = new Set<string>(), screened = new Set<string>();
  const actual = (entries: GoalDeckEntry[]) => entries.some((e) => e.card.id === 40) ? .9
    : entries.some((e) => e.card.id === 102) ? .8 : .5;
  const found = searchGoalDeck({ owned, borrows, ownedOrders: [owned], borrowOrders: [borrows],
    pinnedIds: [1], borrowFromAll: false, traineeId: 50, size: 3, tolerance: 0, budget: 1, screenBudget: 1,
    seeds: [[owned[0]!, owned[1]!, { ...borrows[0]!, borrowed: true }]],
    evaluate: (entries) => {
      evaluated.add(goalDeckKey(entries));
      return { score: score(actual(entries)), statPower: 0, value: 'full' };
    },
    screen: (entries) => {
      screened.add(goalDeckKey(entries));
      // A cheap overestimate must not replace the fully evaluated winner.
      return { score: score(entries.some((e) => e.card.id === 39) ? 1 : actual(entries)), statPower: 0 };
    },
  })!;
  assert.equal(found.best.score.probability, .9, 'the last owned card is checked despite the small exploration budget');
  assert.ok(found.candidates.some((c) => c.entries.some((e) => e.borrowed && e.card.id === 102)), 'borrow replacements also reach full evaluation');
  assert.ok(found.candidates.every((c) => found.legal(c.entries) && c.value === 'full'), 'pins, characters and ownership stay legal');
  assert.equal(found.evaluated, evaluated.size);
  assert.equal(found.screened, screened.size, 'cached screens count each deck once');
});

test('local exploration fully evaluates only finalists and retains a stronger seed', () => {
  const owned = Array.from({ length: 30 }, (_, i) => card(i + 1));
  const ownedOrders = Array.from({ length: 6 }, (_, i) => [...owned.slice(i * 5), ...owned.slice(0, i * 5)]);
  const actual = (entries: GoalDeckEntry[]) => entries.some((e) => e.card.id === 2) ? .8 : .1;
  const evaluated: string[] = [], explored = new Set<string>();
  const found = searchGoalDeck({ owned, borrows: [], ownedOrders, borrowOrders: [],
    pinnedIds: [1], borrowFromAll: false, traineeId: null, size: 2, tolerance: 0, budget: 24,
    seeds: [[owned[0]!, owned[1]!]],
    evaluate: (entries) => {
      evaluated.push(goalDeckKey(entries));
      return { score: score(actual(entries)), statPower: 0, value: 'full' };
    },
    explore: (entries) => { explored.add(goalDeckKey(entries)); return { score: score(actual(entries) === .8 ? .01 : .99), statPower: 0 }; },
  })!;
  assert.ok(found.screened > found.evaluated, 'unpromising explored decks do not need a full evaluation');
  assert.equal(found.screened, explored.size, 'without population screening, screened is the exploration count');
  assert.equal(new Set(evaluated).size, found.evaluated, 'each finalist is fully evaluated once');
  assert.equal(found.best.score.probability, .8, 'the cheap estimate cannot evict the stronger seed');
  for (const c of found.candidates) {
    assert.equal(c.score.probability, actual(c.entries));
    assert.equal(c.value, 'full');
    assert.ok(found.legal(c.entries));
  }
});

test('many owned cards with five fixed pins still use exhaustive search when only two decks are legal', () => {
  const owned = Array.from({ length: 30 }, (_, i) => card(i + 1)), borrows = [card(31), card(32)];
  const found = searchGoalDeck({ owned, borrows, ownedOrders: [owned], borrowOrders: [borrows],
    pinnedIds: [1, 2, 3, 4, 5], borrowFromAll: false, traineeId: null, tolerance: 0,
    evaluate: (entries) => ({ score: score(must(entries.find((e) => e.borrowed)).card.id / 100), statPower: 0, value: null }),
    explore: () => { throw new Error('Small legal spaces must fully evaluate every deck'); },
    screen: () => { throw new Error('Small legal spaces do not need screening'); },
  })!;
  assert.equal(found.evaluated, 2);
  assert.ok(found.exhaustive, 'two legal decks are enumerated rather than screened');
  assert.equal(found.screened, 0);
  assert.equal(found.best.score.probability, .32);
});

test('screening can exchange competing pins without weakening the pin constraint', () => {
  const owned = Array.from({ length: 30 }, (_, i) => card(i + 1));
  const rate = (entries: GoalDeckEntry[]) => entries.some((e) => e.card.id === 30) ? .9 : .1;
  const found = searchGoalDeck({ owned, borrows: [], ownedOrders: [owned], borrowOrders: [],
    pinnedIds: owned.map((e) => e.card.id), borrowFromAll: false, traineeId: null, size: 2, tolerance: 0, budget: 1, screenBudget: 256,
    evaluate: (entries) => ({ score: score(rate(entries)), statPower: 0, value: null }),
    screen: (entries) => ({ score: score(rate(entries)), statPower: 0 }),
  })!;
  assert.ok(found.screened > 1, 'screening ran with every card pinned');
  assert.equal(found.best.score.probability, .9);
  assert.ok(found.candidates.every((c) => found.legal(c.entries)), 'every candidate honours the pin constraint');
});

test('cheap rank sampling leaves analytic blue odds and subsequent full evaluations intact', () => {
  const stats: GoalStats = { rawMean: [1000, 900, 800, 700, 600], sd: [50, 50, 50, 50, 50], skillPoints: 5000, skillSd: 400 };
  const full = goalRankBands(stats, goal, 17500, settings);
  const cheap = goalRankBands(stats, goal, 17500, settings, 32);
  assert.equal(cheap.blue, full.blue);
  assert.deepEqual(goalRankBands(stats, goal, 17500, settings), full);
});

// A Fuji Kiseki player reported this six-card Our Grand Concert deck, Smart Falcon borrowed, for a required Groundwork spark.
// Evaluating it as a fixed selection gives the chance the search must reach without being told to pin Maruzensky.
const FUJI_DECK = [30017, 30107, 30052, 30020, 30078, 30083].map((id, i) => ({ id, lb: 4, borrowed: i === 0 }));
const fujiState = () => {
  const saved = defaultState(data, OUR_GRAND_CONCERT);
  saved.inventory = Object.fromEntries(data.cards.map((card) => [card.id, 4]));
  saved.run.traineeCardId = 100501;
  saved.run.targets = [{ id: 201601, role: 'required', stars: 2, priority: 0 }];
  saved.inventory['30017'] = null;
  return saved;
};
const fujiReference = (saved = fujiState()) => planRun(saved.run, saved.settings, saved.inventory, data, { selection: FUJI_DECK, search: false }).goalEstimate.probability!;

test('Fuji Kiseki finds a deck at least as good as the reported Maruzensky pin without requiring the pin', () => {
  const saved = fujiState();
  const before = structuredClone(saved);
  const reference = fujiReference(saved);
  assert.ok(reference > 0, 'the reported deck is a legal selection with a positive chance');
  const result = planRun(saved.run, saved.settings, saved.inventory, data);
  assert.ok(result.goalEstimate.probability! >= reference, `search reached ${result.goalEstimate.probability} against the reported deck's ${reference}`);
  assert.ok(result.search!.screened > 0, 'the search screened the wider pool');
  assert.ok(!result.deckResult.deck.some((e) => e.card.id === 30017 && !e.borrowed), 'Smart Falcon is not owned, so she cannot fill an owned slot');
  assert.deepEqual(saved, before);
});

test('preferred priorities weight any-star appearances without changing required success', () => {
  const g = { ...goal, required: [{ id: 10, stars: 2 }], preferred: [{ id: 11, priority: 0 }, { id: 12, priority: 1 }] };
  const sources = { copies: [0, 0, 0], forms: distribution(3, [['111', .2], ['110', .2], ['101', .1], ['100', .5]]) };
  const lowRank = { ...settings, whiteStarsBelowB: [1, 0, 0] };
  // Required cannot roll 2 stars here; its fallback leaves blue and pink, with .4 + .3/2 preferred score.
  const fallback = scoreGoal(g, sources, basis, pink, lowRank);
  assert.equal(fallback.count, 2);
  assert.ok(Math.abs(fallback.preferred - .55) < 1e-12, `${fallback.preferred} != .55`);
  const original = scoreGoal(g, sources, basis, pink, settings);
  const changed = scoreGoal({ ...g, preferred: [{ id: 11, priority: 2 }, { id: 12, priority: 2 }] }, sources, basis, pink, settings);
  assert.equal(changed.probability, original.probability);
  assert.equal(changed.comparison, original.comparison);
  assert.ok(Math.abs(changed.preferred - .175) < 1e-12, `${changed.preferred} != .175`);
  const huge = scoreGoal({ ...g, preferred: g.preferred.map((p) => ({ ...p, priority: Number.MAX_SAFE_INTEGER })) }, sources, basis, pink, settings);
  assert.equal(huge.preferred, 0);
  assert.equal(huge.probability, original.probability);
});

test('candidate decks are evaluated after a bounded search and win by its own rule, without changing where it explores', () => {
  const owned = [1, 2, 3, 4, 5, 6].map((id) => card(id));
  const target = [4, 5, 6];
  const value = (entries: GoalDeckEntry[]) => target.every((id) => entries.some((e) => e.card.id === id)) ? 1 : entries.reduce((n, e) => n + e.card.id, 0) / 100;
  const run = (candidates?: GoalDeckEntry[][]) => searchGoalDeck({ owned, borrows: [], ownedOrders: [owned], borrowOrders: [], pinnedIds: [], borrowFromAll: false,
    traineeId: null, size: 3, tolerance: 0, budget: 1, candidates, evaluate: (entries) => ({ score: score(value(entries)), statPower: 0, value: null }) })!;
  const alone = run();
  assert.ok(!alone.exhaustive && alone.best.score.comparison < 1, 'the bounded search does not reach the target deck by itself');
  const withCandidate = run([target.map((id) => ({ ...card(id), borrowed: false }))]);
  assert.equal(withCandidate.best.score.comparison, 1);
  assert.equal(withCandidate.evaluated, alone.evaluated + 1, 'the candidate is counted with the evaluated decks');
});
