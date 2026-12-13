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
