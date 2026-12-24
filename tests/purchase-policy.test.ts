import { purchaseGoal, type PurchaseGoal } from './purchase-goal.ts';
import { statGoalMoments } from '../src/model/goal.ts';
import { statScore } from '../src/model/rank.ts';
import { DEFAULT_GOAL } from '../src/model/goal-input.ts';
import { fitPurchaseResidual } from './purchase-fit.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import type { Skill } from '../src/types.ts';
import { atHintLevel, decodeEventRoll, type EventSource, type SkillSource, type Target } from '../src/model/sparks.ts';
import { offerDistribution } from './purchase-offers.ts';
import { purchasePolicy } from './purchase-policy.ts';

const data = loadData();
function family(id: number, cost: number | null, gold?: number): Target {
  const white: Skill = { ...data.skills[0]!, id, name: 'White', iconId: null, rarity: 1, tags: [], cost, rating: 150, unreleasedEn: false };
  return { id, name: white.name, white, circle: null, gold: gold ? { ...white, id: id + 10, cost: gold, rarity: 2, rating: 400 } : null,
    familyIds: new Set(gold ? [id, id + 10] : [id]) };
}
const hints = (...ids: number[]) => new Map(ids.map((id) => [id, 0]));
const required = [{ id: 1, stars: 1 }];
const empty = { required: [], preferred: [] };

test('reserve each Required family, credit only the final form and never spend a reserve twice', () => {
  const buy = purchasePolicy([family(1, 120, 160), family(2, 100, 100)], { required, preferred: [] }, null);
  const white = buy(hints(1, 12), 300);
  assert.equal(white.goldCount, 0);
  assert.equal(white.bought.get(1)?.cost, 120);
  assert.equal(white.left, 80);
  const gold = buy(hints(11, 12), 300);
  assert.equal(gold.bought.get(1)?.cost, 280);
  assert.equal(gold.left, 20);
  assert.equal(gold.rating, 400);
  assert.equal(buy(hints(11), 279).rating, 150);
  assert.equal(buy(hints(11), 119).rating, 0);
  assert.equal(buy(new Map([[1, 5]]), 72).left, 0);
  assert.equal(buy(new Map([[1, 5]]), 71).rating, 0);
});

test('gold, Preferred order and useful skills follow visible choices independently of rating', () => {
  const targets = [family(1, 100), family(2, 100), family(3, 100), family(4, 100, 100)];
  targets[0]!.white!.rating = 10;
  targets[2]!.white!.tags = ['cor'];
  const buy = (ids: number[], offers = hints(1, 2, 3, 14)) => purchasePolicy(targets,
    { required: [], preferred: ids.map((id, priority) => ({ id, priority })) }, null)(offers, 300);
  assert.deepEqual([...buy([1, 2]).bought.keys()], [4, 1]);
  assert.deepEqual([...buy([2, 1]).bought.keys()], [4, 2]);
  assert.deepEqual([...buy([1, 2], hints(3, 14)).bought.keys()], [4, 3]);
  assert.deepEqual([...buy([]).bought.keys()], [4, 3]);
  assert.equal(buy([1, 2]).rating, 410);
  targets[0]!.white!.rating = 600;
  assert.equal(buy([1, 2]).rating, 1000);
  assert.deepEqual([...buy([1, 2]).bought.keys()], [4, 1]);
});

test('unpriced and unavailable skills differ, circle upgrades share the base hint', () => {
  const target = family(1, 100);
  target.circle = { ...target.white!, id: 11, name: 'White ◎', cost: 100, rating: 225 };
  const result = purchasePolicy([target, family(2, null), family(3, 100)], empty, null)(new Map([[1, 5], [2, 1]]), 120);
  assert.deepEqual([...result.unknown], [2]);
  assert.deepEqual([...result.available], [1, 2]);
  assert.equal(result.rating, 225);
  assert.equal(result.left, 0);
});

function event(id: number, outcomes: Parameters<typeof decodeEventRoll>[0]['outcomes'], stage: number, p = 1): EventSource {
  return { kind: 'chain', detail: '', gold: false, circle: false, skillId: id, pObtain: p, isChoice: false,
    event: { key: String(stage), label: '', option: '', optionIndex: 0 }, chain: { key: 'test', stage, pReach: p },
    roll: decodeEventRoll({ pFire: p, outcomes }, data, DEFAULT_SETTINGS) };
}
const sk = (d: number, v = '+1') => ({ t: 'sk', d, v });
test('each stage shares offers, discounts and exits, with exclusive rewards and capped hints', () => {
  const a = [[sk(1), sk(2), { t: 'ee' }], [sk(1, '+4')]];
  const b = [[sk(1, '+3'), { t: 'sr', d: [{ d: 3, v: '+2' }, { d: 4, v: '+3' }] }]];
  const dist = offerDistribution(new Map([[1, [event(1, a, 1), event(1, b, 2)]], [2, [event(2, a, 1)]],
    [3, [event(3, b, 2)]], [4, [event(4, b, 2)]]]));
  assert.ok(dist.exact);
  const rows: unknown[] = [];
  dist.each(128, (offers, p) => rows.push([p, [...offers]]));
  assert.deepEqual(rows, [[.5, [[1, 1], [2, 1]]], [.25, [[1, 5], [3, 2]]], [.25, [[1, 5], [4, 3]]]]);
});

test('unchanged sources repeat across reordered pools and a rare shared chain keeps its weight', () => {
  const sources = new Map<number, SkillSource[]>();
  for (let id = 3; id < 14; id++) sources.set(id, [{ kind: 'hint', detail: '', gold: false, circle: false,
    skillId: id, pObtain: .5, isChoice: false, hintLevels: atHintLevel(1) }]);
  const rare = [[sk(1), sk(2)]];
  for (const id of [1, 2]) sources.set(id, [event(id, rare, 1, .00001)]);
  const trials = (map: typeof sources) => {
    const dist = offerDistribution(map, [1, 2]);
    assert.ok(!dist.exact);
    let chance = 0;
    const draws: number[][] = [];
    dist.each(128, (offers, p) => {
      if (offers.has(1) && offers.has(2)) chance += p;
      draws.push([...offers.keys()]);
    });
    assert.ok(Math.abs(chance - .00001) < 1e-12);
    return draws;
  };
  assert.deepEqual(trials(sources), trials(new Map([...sources].reverse())));
});

test('purchase spread only adds residual variance absent from the simulated draws', () => {
  const training = [9, 18, 27].map((races, i) => ({ races, predicted: 100, logged: 100 + races + [1, -2, 1][i]!, variance: 2 }));
  const fit = fitPurchaseResidual(training);
  assert.equal(fit.correction(28), 27);
  assert.equal(fit.correction(8), 9);
  assert.equal(fit.sd, 2);
  assert.equal(fitPurchaseResidual(training.map((r) => ({ ...r, variance: 10 }))).sd, 0);
});

const fixedGoal = (budget: number, chance = 1): PurchaseGoal => {
  const rewards = [[sk(1), sk(2)]];
  return { budget, available: chance, targets: [family(1, 100), family(2, 100)],
    coverage: new Map([1, 2].map((id) => [id, [event(id, rewards, 1, chance)]])), apt: null, copies: [0, 0],
    goal: { ...DEFAULT_GOAL, blueStars: 1, required: [1, 2].map((id) => ({ id, stars: 1 })), preferred: [] },
    pink: { lowerProbability: 1, probability: 1, upperProbability: 1, warnings: [], eligibility: [] },
    settings: DEFAULT_SETTINGS, stats: { rawMean: [900, 800, 950, 540, 870], sd: [0, 0, 0, 0, 0], skillPoints: 1000, skillSd: 0 }, ssMin: 17500 };
};
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-10, `${a} vs ${b}`);

test('a shared offer can be certain while the second purchase is one SP out of reach', () => {
  const low = purchaseGoal(fixedGoal(179), 128);
  assert.equal(low.available, 1);
  assert.equal(low.affordable, 0);
  assert.equal(low.probability, 0);
  assert.equal(low.score!.count, 3);
  const exact = purchaseGoal(fixedGoal(180), 128);
  assert.equal(exact.affordable, 1);
  close(exact.probability!, DEFAULT_SETTINGS.whiteSparkRate ** 2);
  const unknown = fixedGoal(180);
  unknown.targets[0]!.white!.cost = null;
  assert.equal(purchaseGoal(unknown, 128).probability, null);
});

test('rare shared rewards count once, with Preferred sparks conditional on success and a zero pink lower bound', () => {
  const x = fixedGoal(180, .00001);
  x.goal.required.pop();
  x.goal.preferred = [{ id: 2, priority: 1 }];
  x.pink.lowerProbability = 0;
  const result = purchaseGoal(x, 128);
  assert.equal(result.lowerProbability, 0);
  close(result.upperProbability!, .00001 * DEFAULT_SETTINGS.whiteSparkRate);
  close(result.score!.preferred, DEFAULT_SETTINGS.whiteSparkRate / 2);
  close(result.score!.comparison, result.upperProbability!);
  const low = purchaseGoal({ ...x, budget: 90 }, 128);
  assert.equal(low.score!.preferred, 0);
});

function unrelatedSources(x: PurchaseGoal) {
  for (let id = 3; id < 14; id++) x.coverage.set(id, [{ kind: 'hint', detail: '', gold: false, circle: false,
    skillId: id, pObtain: .5, isChoice: false }]);
}

test('a fixed purchase reproduces the rank and blue calculation with or without Required whites', () => {
  const x = fixedGoal(180);
  x.stats.sd = [50, 60, 70, 80, 90];
  x.stats.skillSd = 120;
  x.goal.required[0]!.stars = 3;
  x.goal.blueStars = 2;
  const expected = statGoalMoments({ ...x.stats, skillPoints: 1300 }, x.goal, x.ssMin);
  close(purchaseGoal(x, 2048).probability!, expected.blueAllWhiteStars * DEFAULT_SETTINGS.whiteSparkRate ** 2);
  unrelatedSources(x);
  close(purchaseGoal(x, 2048).probability!, expected.blueAllWhiteStars * DEFAULT_SETTINGS.whiteSparkRate ** 2);
  x.goal.required = [];
  close(purchaseGoal(x, 2048).probability!, expected.blue);
});

test('sampled purchases preserve rare shared rewards and leave unsampled successes unresolved', () => {
  const x = fixedGoal(180, .00001);
  unrelatedSources(x);
  const result = purchaseGoal(x, 128);
  close(result.probability!, .00001 * DEFAULT_SETTINGS.whiteSparkRate ** 2);
  close(result.affordable!, result.available);
  assert.equal(purchaseGoal({ ...x, budget: 0 }, 128).probability, null);
  assert.deepEqual(purchaseGoal({ ...x, coverage: new Map([...x.coverage].reverse()) }, 128), result);
});

test('scenario co-rewards retain the separate prices of their source hints', () => {
  const both = [[{ t: 'sk', d: 1 }, { t: 'sk', d: 2 }]];
  const dist = offerDistribution(new Map([1, 2].map((id) => [id, [{ ...event(id, both, 1), kind: 'scenario', hintLevels: atHintLevel(id + 1) }]])));
  dist.each(128, (offers) => assert.deepEqual([...offers], [[1, 2], [2, 3]]));
});

test('a costly gold outcome contributes its own rank and spark odds to the same run', () => {
  const x = fixedGoal(500);
  x.goal.required = [{ id: 1, stars: 3 }];
  x.goal.preferred = [{ id: 2, priority: 0 }];
  x.targets[0] = family(1, 100, 150);
  x.targets[0]!.gold!.rating = 3500;
  x.stats.skillPoints = x.ssMin - x.stats.rawMean.reduce((sum, v) => sum + statScore(v), 0) - 200;
  const rolls = [[sk(1)], [sk(11), sk(2)]];
  x.coverage = new Map([[1, [event(1, rolls, 1), event(11, rolls, 1)]], [2, [event(2, rolls, 1)]]]);
  const joint = purchaseGoal(x, 128);
  const quality = (rating: number) => statGoalMoments({ ...x.stats, skillPoints: x.stats.skillPoints + rating }, x.goal, x.ssMin).blueAllWhiteStars;
  const white = quality(150) * x.settings.whiteSparkRate, gold = quality(3650) * x.settings.goldSparkRate;
  assert.notEqual(quality(150), quality(3650));
  close(joint.probability!, (white + gold) / 2);
  close(joint.score!.preferred, x.settings.whiteSparkRate * gold / (white + gold));
});

test('the same Preferred edit changes the winning deck, and unresolved costs fall back for the entire pool', async () => {
  const { rerank } = await import('./purchase-search.ts');
  const base = fixedGoal(90);
  base.goal.required = [];
  base.goal.preferred = [{ id: 1, priority: 0 }, { id: 2, priority: 1 }];
  const baseline = purchaseGoal(base, 128).score!;
  const candidates = [1, 2].map((id) => ({
    key: String(id), statPower: 0, score: { ...baseline, preferred: id === 1 ? 1 : 0 },
    orders: [{ ...base, coverage: new Map([[id, base.coverage.get(id)!]]) }],
  }));
  const winner = () => rerank(candidates, .02, 128);
  assert.equal(winner().best.key, '1');
  base.goal.preferred = [{ id: 2, priority: 0 }, { id: 1, priority: 1 }];
  assert.equal(winner().best.key, '2');
  assert.ok(!winner().fallback);
  base.targets[0]!.white!.cost = null;
  assert.ok(winner().fallback);
  assert.equal(winner().best.key, '1');
});
