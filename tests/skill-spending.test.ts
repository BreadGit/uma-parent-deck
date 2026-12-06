import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import { makeCtx, purchaseCoverage } from '../src/model/deck.ts';
import { estimatePurchases, estimateSkillRating, hintLevelsOf, hintPrice, ratingFromCoverage, targetSpCost, whiteHintLevels } from '../src/model/skill-purchases.ts';
import { isGold, type Reward } from '../src/types.ts';
import { atHintLevel, cardSourcesForTarget, goldRollChance, isDebuff, isEventSource, NO_HINT, pickupHintLevels, resolveTarget, optionHintLevels, rewardHintLevels, scenarioCompletionSources, scenarioOptions, scenarioSources, traineeSources, type SkillSource, type EventSource, type EventRoll, type Target } from '../src/model/sparks.ts';
import { EFFECT } from '../src/model/support-effects.ts';
import { raceWinKey } from '../src/model/races.ts';
import { prepareRunSources } from '../src/model/run-sources.ts';
import { planRun } from '../src/model/run.ts';
import { defaultState } from '../src/state.ts';
import { GRANDMASTERS, OUR_GRAND_CONCERT } from '../src/model/rules.ts';

const data = loadData();
const apt = data.characters[0]!.aptitudes;
const focus = resolveTarget(200432, data)!;
/** A hint at level 0, so these tests price skills in full; the discount tests set their own levels. */
const hint = (skillId: number, pObtain: number, level = 0): SkillSource => ({ kind: 'hint', skillId, pObtain, hintLevels: atHintLevel(level), isChoice: false, gold: false, circle: false, detail: 'Test hint' });

const reference = { ...focus.white!, tags: [], cost: 100, rating: 100 };

test('rank limits skill purchases by availability and spends the remaining SP at the reference rate', () => {
  const a = { ...focus, white: { ...focus.white!, tags: [], cost: 20, rating: 100 }, circle: null, gold: { ...focus.gold!, tags: [], cost: 80, rating: 260 } };
  const b = { ...focus, id: 2, white: { ...focus.white!, id: 2, tags: [], cost: 60, rating: 130 }, circle: null, gold: null };
  const coverage = new Map([[a.id, [hint(a.id, 1), { ...hint(a.gold!.id, .5), gold: true }]], [b.id, [hint(b.id, .5)]]]);
  // A supplies 100 base points and .5*160 upgrade points for 20 + .5*80 SP.
  // B supplies .5*130 points for .5*60 SP. The remaining 810 SP earns 810 points.
  const rating = ratingFromCoverage([a, b], coverage, 900, apt, [reference]);
  assert.equal(rating.score, 1055);
  assert.equal(rating.referenceSp, 810);
  assert.equal(rating.fallback, false);
  assert.equal(ratingFromCoverage([a, b], coverage, 1800, apt, [reference]).score, 1955, 'extra SP cannot repeatedly buy the same skills');
  assert.equal(ratingFromCoverage([a, b], coverage, 0, apt, [reference]).score, 0);
  assert.equal(ratingFromCoverage([a, b], coverage, 10, apt, [reference]).score, 50, 'a tight budget takes the most efficient segment');
  assert.equal(ratingFromCoverage([a, b], coverage, 35, apt, [reference]).score, 132.5, 'the other white skill precedes the less efficient upgrade');
  const missing = { ...b, white: { ...b.white, cost: null } };
  assert.equal(ratingFromCoverage([a, missing], coverage, 900, apt, [reference]).score, 1020, 'unknown prices do not contribute purchase value');
});

test('optional low-value skills and upgrades cannot lower Rank', () => {
  const a = { ...focus, white: { ...focus.white!, tags: [], cost: 100, rating: 200 }, circle: null, gold: null };
  const b = { ...a, id: 2, white: { ...a.white, id: 2, rating: 50 } };
  const coverage = new Map([[a.id, [hint(a.id, 1)]], [b.id, [hint(b.id, 1)]]]);
  const base = ratingFromCoverage([a], coverage, 1000, apt, [reference]);
  assert.equal(base.score, 1100);
  assert.equal(ratingFromCoverage([a, b], coverage, 1000, apt, [reference]).score, base.score);
  const upgraded = { ...a, circle: { ...a.white, id: 3, name: 'Optional ◎', cost: 100, rating: 210 } };
  assert.equal(ratingFromCoverage([upgraded], coverage, 1000, apt, [reference]).score, base.score, 'an inefficient circle upgrade can be skipped');
  const gold = { ...a, gold: { ...focus.gold!, tags: [], cost: 200, rating: 250 } };
  coverage.set(a.id, [hint(a.id, 1), { ...hint(gold.gold.id, 1), gold: true }]);
  assert.equal(ratingFromCoverage([gold], coverage, 1000, apt, [reference]).score, base.score, 'a gold hint does not force a purchase');
});

test('efficient upgrades include their prerequisite cost and uncertain access is capped', () => {
  const a = { ...focus, white: { ...focus.white!, tags: [], cost: 100, rating: 50 }, circle: null,
    gold: { ...focus.gold!, tags: [], cost: 100, rating: 400 } };
  const coverage = new Map([[a.id, [{ ...hint(a.gold.id, .25), gold: true }]]]);
  const rating = ratingFromCoverage([a], coverage, 1000, apt, [reference]);
  assert.equal(rating.score, 1050, '.25 * 400 points for .25 * 200 SP, plus 950 reference points');
  assert.equal(rating.referenceSp, 950);
  coverage.set(a.id, [{ ...hint(a.gold.id, .5), gold: true }]);
  assert.equal(ratingFromCoverage([a], coverage, 1000, apt, [reference]).score, 1100, 'better availability cannot lower the estimate');
  assert.equal(ratingFromCoverage([a, a], coverage, 1000, apt, [reference]).score, 1100, 'a family is counted once');
});

test('rank includes unlisted hints while target cost includes only obtainable goal and listed families', () => {
  const ids = [201601, 200432, 200352];
  const skills = ids.map((id, i) => ({ ...data.skillById.get(id)!, versions: [], tags: [], rating: [100, 300, 100][i], cost: 100 }));
  const fixture = { ...data, skills, skillById: new Map(skills.map((s) => [s.id, s])), scenarioEvents: [] };
  const [a, b, absent] = ids.map((id) => resolveTarget(id, fixture)!);
  const card = { ...data.cardById.get(30028)!, hintSkills: ids.slice(0, 2), eventSkills: [], chainEvents: [], randomEvents: [], recreationEvents: [], specialEvents: [] };
  const ctx = makeCtx({ data: fixture, settings: DEFAULT_SETTINGS, races: 20, totalTurns: 72, trainee: null, priority: [a!.id] });
  const deck = [{ card, lb: 4 }];
  const rating = estimateSkillRating(deck, ctx, 1000, apt);
  assert.equal(rating.referenceRate, 5 / 3, 'the reference uses the same released skill data regardless of deck');
  assert.ok(rating.score > 1000 * rating.referenceRate, 'the high-value unlisted hint adds value');
  assert.ok(rating.score < 1000 * rating.referenceRate + 300, 'a possible hint cannot be bought repeatedly');
  const cost = estimatePurchases(deck, [a!, absent!], ctx);
  assert.equal(cost.goalCost.total, 100, 'listed A is not counted twice and the unavailable target contributes nothing');
  assert.deepEqual(cost.goalCost.items.map((it) => it.target.id), [a!.id]);
  assert.equal(cost.extrasCost.total, 0, 'a listed goal target is not an extra');
  assert.equal(estimatePurchases(deck, [a!, b!, absent!], ctx).goalCost.total, 200, 'an unlisted preferred target with a hint is included');
  const listed = estimatePurchases(deck, [a!, absent!], { ...ctx, priority: [a!.id, b!.id] });
  assert.deepEqual([listed.goalCost.total, listed.extrasCost.total], [100, 100], 'a listed extra is priced apart from the goal');
  const none = estimatePurchases(deck, [a!], { ...ctx, settings: { ...DEFAULT_SETTINGS, hintScale: 0 } });
  assert.equal(none.goalCost.total + none.extrasCost.total, 0, 'zero-probability sources cost nothing');
});

test('rank discloses its reference pool when no obtainable form has a known price', () => {
  const skill = { ...focus.white!, cost: 100, rating: 150, tags: [] };
  const rating = ratingFromCoverage([], new Map(), 1000, apt, [skill]);
  assert.deepEqual(rating, { score: 1500, pointsPerSp: 1.5, referenceRate: 1.5, referenceSp: 1000, fallback: true, unverified: [] });
});

test('with no target to list and no extra added, the empty list steers no choice rewards', () => {
  const saved = defaultState(data);
  saved.run.traineeCardId = 100501;
  saved.run.targets = [];
  const hidden = planRun(saved.run, saved.settings, saved.inventory, data, { search: false });
  assert.deepEqual(hidden.priorities.listed, []);
  assert.deepEqual(hidden.ctx.priority, []);
  const coverage = purchaseCoverage(hidden.deckResult.deck, [focus], hidden.ctx).get(focus.id)!;
  assert.equal(coverage.filter((s) => s.isChoice && s.event.optionIndex > 0).length, 0, 'no later option is credited');
  assert.deepEqual(coverage, purchaseCoverage(hidden.deckResult.deck, [focus], { ...hidden.ctx, priority: [-1] }).get(focus.id));
  assert.equal(hidden.purchases.goalCost.total + hidden.purchases.extrasCost.total, 0);
  assert.ok(hidden.skillRating.score > 0, 'Rank still spends the full SP budget');
});

test('obtainable gold-only skills cost full price even though they cannot generate a white spark', () => {
  const target = resolveTarget(202061, data)!;
  const card = data.cards.find((c) => c.name === '[Passing the Dream On] Team Sirius')!;
  assert.ok(card);
  assert.equal(target.gold!.cost, 360);
  const ctx = makeCtx({ data, settings: DEFAULT_SETTINGS, races: 20, totalTurns: 72, trainee: null, priority: [...target.familyIds] });
  const purchases = estimatePurchases([{ card, lb: 4 }], [target], ctx);
  assert.equal(purchases.goalCost.total, 360);
  assert.equal(purchases.goalCost.incomplete, false);
  assert.deepEqual([...purchases.forms.components[0]!.distribution.states], [['0', 1]], 'gold-only skills still cannot generate white sparks');
});

test('full-price cost retains rare gold sources omitted by bounded joint sampling', () => {
  const skills = Array.from({ length: 13 }, (_, i) => [0, 1].map((form) => ({
    ...focus.white!, id: 900000 + i * 2 + form, name: `Test ${i} ${form}`, rarity: form ? 2 : 1,
    cost: form ? 90 : 10, versions: [900000 + i * 2 + (1 - form)],
  }))).flat();
  const fixture = { ...data, skillById: new Map(skills.map((s) => [s.id, s])) };
  const targets = Array.from({ length: 13 }, (_, i) => resolveTarget(900000 + i * 2, fixture)!);
  const reward = (skillId: number, share: number) => ({ skillId, share, gold: isGold(fixture.skillById.get(skillId)!), circle: false, rolled: false });
  const rare = 1e-8;
  const roll = { pFire: 1, outcomes: [targets.map((t, i) => i ? [reward(t.id, .5)] : [reward(t.id, 1 - rare), reward(t.gold!.id, rare)])] };
  const coverage = new Map(targets.map((t, i) => [t.id, (i ? [{ id: t.id, p: .5 }] : [{ id: t.id, p: 1 - rare }, { id: t.gold!.id, p: rare }]).map(({ id, p }): EventSource => ({
    kind: 'chain', skillId: id, gold: isGold(fixture.skillById.get(id)!), circle: false, pObtain: p, isChoice: false,
    detail: 'Shared reward', event: { key: 'shared', label: 'Shared reward', option: '', optionIndex: 0 }, roll,
  }))]));
  const ctx = makeCtx({ data: fixture, settings: DEFAULT_SETTINGS, races: 20, totalTurns: 72, trainee: null, priority: [] });
  ctx.sources = { ...prepareRunSources(ctx), trainee: (t) => coverage.get(t.id) ?? [] };
  const purchases = estimatePurchases([], targets, ctx);
  assert.ok(purchases.forms.components[0]!.distribution.approximate, 'the fixture exceeds the joint state bound');
  assert.ok(![...purchases.forms.components[0]!.distribution.states].some(([state]) => state[0] === '3'), 'sampling misses the rare gold outcome');
  assert.equal(purchases.goalCost.total, 100 + 12 * 10, 'the first family costs white plus gold, the other twelve cost white');
  assert.equal(purchases.goalCost.incomplete, false);
});

test('source costs include circle upgrades and prerequisites, and disclose unknown prices', () => {
  const white = { ...focus.white!, cost: 20 };
  const circle = { ...white, id: 999001, name: 'Test ◎', cost: 30, unreleasedEn: false };
  const gold = { ...focus.gold!, cost: 80 };
  const target: Target = { ...focus, white, circle, gold };
  const ctx = makeCtx({ data, settings: DEFAULT_SETTINGS, races: 20, totalTurns: 72, trainee: null, priority: [] });
  const sources = [hint(white.id, .5), { ...hint(gold.id, 0), gold: true }];
  ctx.sources = { ...prepareRunSources(ctx), trainee: () => sources };
  const buy = (t = target) => estimatePurchases([], [t], ctx);
  assert.equal(buy().goalCost.total, 50, 'a white hint permits the released circle upgrade, with its white prerequisite');
  assert.equal(buy({ ...target, circle: { ...circle, unreleasedEn: true } }).goalCost.total, 20, 'unreleased circle upgrades cannot be bought');
  sources[1]!.pObtain = .01;
  assert.equal(buy().goalCost.total, 130, 'gold costs white plus circle plus gold regardless of probability');
  const unknown = buy({ ...target, gold: { ...gold, cost: null } });
  assert.equal(unknown.goalCost.incomplete, true, 'the highest obtainable form has an unknown price');
  assert.equal(unknown.goalCost.total, 0, 'the unknown family does not inflate the lower bound');
});

test('debuff skills are neither purchases nor part of the reference pool', () => {
  const gatekept = data.skills.find((s) => s.name === 'Gatekept')!;
  assert.ok(isDebuff(gatekept) && isDebuff(data.skills.find((s) => s.name === 'Right-Handed ×')!) && !isDebuff(focus.white!));
  const clean = ratingFromCoverage([], new Map(), 1000, apt, [reference]);
  assert.deepEqual(ratingFromCoverage([], new Map(), 1000, apt, [reference, { ...gatekept, cost: 10 }]), clean, 'an unbuyable debuff does not raise the reference rate');
  const debuffTarget = resolveTarget(gatekept.id, data)!;
  const coverage = new Map([[debuffTarget.id, [hint(gatekept.id, 1)]]]);
  assert.equal(ratingFromCoverage([debuffTarget], coverage, 1000, apt, [reference]).score, clean.score, 'a debuff the run is given cannot be bought for rating');
  assert.equal(targetSpCost([debuffTarget], coverage).total, 0);
  const real = estimateSkillRating([], makeCtx({ data, settings: DEFAULT_SETTINGS, races: 20, totalTurns: 72, trainee: null }), 1000, apt);
  assert.ok(!real.unverified.some((id) => isDebuff(data.skillById.get(id)!)), 'the released pool reports no debuff as an unverified rating');
});

test('purchases separate the goal targets from the listed extras and share the worst-case cost rule', () => {
  const ids = [201601, 200432];
  const skills = ids.map((id) => ({ ...data.skillById.get(id)!, versions: [], tags: [], rating: 100, cost: 100 }));
  const fixture = { ...data, skills, skillById: new Map(skills.map((s) => [s.id, s])), scenarioEvents: [] };
  const [a, b] = ids.map((id) => resolveTarget(id, fixture)!);
  const card = { ...data.cardById.get(30028)!, hintSkills: ids, eventSkills: [], chainEvents: [], randomEvents: [], recreationEvents: [], specialEvents: [] };
  const ctx = makeCtx({ data: fixture, settings: DEFAULT_SETTINGS, races: 20, totalTurns: 72, trainee: null, priority: [b!.id] });
  const purchases = estimatePurchases([{ card, lb: 4 }], [a!], ctx);
  assert.equal(purchases.goalCost.total, 100);
  assert.equal(purchases.extrasCost.total, 100, 'the listed extra is the part the run does not need');
  assert.equal(purchases.goalCost.total, targetSpCost([a!], purchaseCoverage([{ card, lb: 4 }], [a!], ctx)).total, 'the target part is the Target coverage rule');
  const unpriced = estimatePurchases([{ card, lb: 4 }], [{ ...a!, white: { ...a!.white!, cost: null } }], ctx);
  assert.deepEqual([unpriced.goalCost.incomplete, unpriced.extrasCost.incomplete], [true, false], 'an unknown goal price does not mark the extras as a lower bound');
});

const near = (actual: readonly number[], expected: number[], what: string) =>
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]!) < 1e-9, `${what}: level ${i} has ${v}, expected ${expected[i]}`));

test('a hint level discounts the price by 0, 10, 20, 30, 35 or 40 percent, rounded down, and stops at level 5', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((level) => hintPrice(110, level)), [110, 99, 88, 77, 71, 66, 66]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((level) => hintPrice(170, level)), [170, 153, 136, 119, 110, 102]);
});

test('hint levels from separate sources add up to level 5, and only runs where a source yields count as hinted', () => {
  const at = (level: number, p: number) => hint(1, p, level);
  near(hintLevelsOf([at(3, 1)]).given, [0, 0, 0, 1, 0, 0], 'one certain source');
  const two = hintLevelsOf([at(1, .5), at(3, .5)]);
  near(two.overall, [.25, .25, 0, .25, .25, 0], 'neither, one, the other or both');
  near(two.given, [0, 1 / 3, 0, 1 / 3, 1 / 3, 0], 'given at least one');
  near(hintLevelsOf([at(3, 1), at(4, 1)]).given, [0, 0, 0, 0, 0, 1], 'capped at 5');
  near(hintLevelsOf([{ kind: 'innate', skillId: 1, pObtain: 1, hintLevels: NO_HINT, isChoice: false, gold: false, circle: false, detail: 'Innate' }, at(1, .5)]).given, [.5, .5, 0, 0, 0, 0], 'an innate skill is available without a hint');
  near(hintLevelsOf([]).overall, [1, 0, 0, 0, 0, 0], 'no source');
  const event = (optionIndex: number, level: number): EventSource => ({ kind: 'chain', skillId: 1, gold: false, circle: false, pObtain: .5, hintLevels: atHintLevel(level), isChoice: false,
    detail: 'Test chain', event: { key: 'test', label: 'Test', option: '', optionIndex }, chain: { key: 'test-chain', stage: optionIndex + 1, pReach: .5 } });
  near(hintLevelsOf([event(0, 1), event(1, 3)]).given, [0, .5, 0, .5, 0, 0], 'two stages of one chain yield the skill once');
});

test('a training hint adds one level plus the card\'s Hint Levels each pickup, from a Poisson count of pickups', () => {
  const mean = .5, e = Math.exp(-mean), pAny = 1 - e;
  const poisson = (k: number) => e * mean ** k / [1, 1, 2, 6, 24][k]! / pAny;
  near(pickupHintLevels(mean, 1), [0, poisson(1), poisson(2), poisson(3), poisson(4), 1 - poisson(1) - poisson(2) - poisson(3) - poisson(4)], 'one level a pickup');
  near(pickupHintLevels(mean, 3), [0, 0, 0, poisson(1), 0, 1 - poisson(1)], 'a second pickup reaches the cap');
  near(pickupHintLevels(mean, 5), [0, 0, 0, 0, 0, 1], 'one pickup reaches the cap');

  const shinko = data.cardById.get(30117)!;
  assert.equal(shinko.effectsByLb[4]![String(EFFECT.hintLevels)], 3);
  const wet = resolveTarget(200162, data)!;
  assert.equal(wet.white!.name, 'Wet Conditions ○');
  const [source] = cardSourcesForTarget(shinko, 4, wet, 21, 78, data, DEFAULT_SETTINGS);
  const given = source!.hintLevels!;
  assert.ok(given[4]! > .5 && given[4]! + given[5]! > 1 - 1e-9, 'a pickup gives level 4, two give the cap');
});

test('event hints give the level GameTora lists, and the trainee\'s innate and awakening skills have none', () => {
  near(rewardHintLevels([{ v: '+1', weight: 1 }]), [0, 1, 0, 0, 0, 0], '+1');
  near(rewardHintLevels([{ v: '+1/+3', weight: 1 }]), [0, .5, 0, .5, 0, 0], 'either level');
  near(rewardHintLevels([{ v: '+2', weight: 1 }, { v: '+3', weight: 1 }]), [0, 0, .5, .5, 0, 0], 'two rewards that always drop');
  near(rewardHintLevels([{ v: '+1', weight: .25 }, { v: '+3', weight: 1 }]), [0, .2, 0, .8, 0, 0], 'a reward that drops a quarter of the time weighs a quarter');
  near(rewardHintLevels([{ weight: 1 }]), [0, 1, 0, 0, 0, 0], 'a hint without a listed level');
  const group = data.cardById.get(30137)!;
  const divine = resolveTarget(data.skills.find((s) => s.name === 'Divine Speed')!.id, data)!;
  const divineSources = cardSourcesForTarget(group, 0, divine, 21, 78, data, DEFAULT_SETTINGS).filter((s) => s.gold);
  assert.ok(divineSources.length > 0);
  for (const s of divineSources) near(s.hintLevels!, [0, 0, 0, 1, 0, 0], 'Divine Speed +3');
  const seiun = data.charByCardId.get(102001)!;
  const fastPaced = resolveTarget(data.skills.find((s) => s.name === 'Fast-Paced')!.id, data)!;
  const tripleCrown = new Map([1005, 1010, 1015].map((raceId) => [raceWinKey(raceId, 2), 1]));
  const own = traineeSources(seiun, fastPaced, data, DEFAULT_SETTINGS, tripleCrown);
  assert.deepEqual(own.filter((s) => s.kind === 'innate').map((s) => s.hintLevels), [NO_HINT]);
  const secret = own.filter((s) => s.kind === 'secret' && s.skillId === fastPaced.white!.id);
  assert.equal(secret.length, 1, 'her Triple Crown secret event');
  near(secret[0]!.hintLevels!, [0, 0, 1, 0, 0, 0], 'her event gives +2');
});

test('an event\'s hint level counts each outcome by its chance of dropping the skill', () => {
  // Ines Fujin [Watch My Star Fly!], chain event 3: one outcome rolls Restless +1 against its white form, the other gives Restless +3.
  const card = data.cardById.get(30011)!;
  const restless = resolveTarget(201281, data)!;
  assert.equal(restless.gold!.cost, 180);
  assert.equal(goldRollChance(DEFAULT_SETTINGS.goldRollStat), .75);
  const [source] = cardSourcesForTarget(card, 4, restless, 21, 78, data, DEFAULT_SETTINGS).filter((s) => s.skillId === 201281 && s.kind === 'chain');
  near(source!.hintLevels!, [0, 3 / 7, 0, 4 / 7, 0, 0], '.75 of a drop at +1 against a certain drop at +3');
  const given = hintLevelsOf([source!]).given;
  const expected = 3 / 7 * 162 + 4 / 7 * 126;
  assert.ok(Math.abs(expected - 141.43) < .005);
  assert.ok(Math.abs(given.reduce((a, q, l) => a + q * hintPrice(180, l), 0) - expected) < 1e-9, 'the 180 SP gold at about 141.43');
});

test('a repeated reward row in one outcome is one draw for the hint level, as it is for the chance', () => {
  const id = 200331;
  assert.equal(data.skillById.get(id)!.cost, 180);
  const outcomes = [[{ t: 'sk', v: '+1', d: id }, { t: 'sk', v: '+1', d: id }], [{ t: 'sk', v: '+3', d: id }]] as Reward[][];
  const levels = optionHintLevels(outcomes, id, data, DEFAULT_SETTINGS);
  near(levels, [0, .5, 0, .5, 0, 0], 'one draw at +1 and one at +3, equally likely');
  assert.equal(levels.reduce((a, q, l) => a + q * hintPrice(180, l), 0), (162 + 126) / 2);
  near(optionHintLevels([[{ t: 'sk', v: '+3', d: id }, { t: 'sk', v: '+2', d: id }, { t: 'sk', v: '+1', d: id }]] as Reward[][], id, data, DEFAULT_SETTINGS),
    [0, 1 / 3, 1 / 3, 1 / 3, 0, 0], 'different levels in one draw keep equal weights');
});

test('rank prices each form at its hint level: the ◎ form at the white form\'s, a gold form at its own with unhinted prerequisites in full', () => {
  const white = { ...focus.white!, tags: [], cost: 100, rating: 200 };
  const plain = { ...focus, white, circle: null, gold: null };
  const coverage = new Map([[plain.id, [hint(plain.id, 1, 3)]]]);
  assert.equal(ratingFromCoverage([plain], coverage, 1000, apt, [reference]).score, 200 + (1000 - 70), 'white at level 3 costs 70');

  const circled = { ...plain, circle: { ...white, id: 999001, name: 'Test ◎', cost: 110, rating: 400 } };
  coverage.set(plain.id, [hint(plain.id, 1, 2)]);
  assert.equal(ratingFromCoverage([circled], coverage, 1000, apt, [reference]).score, 400 + (1000 - 80 - 88), 'the ◎ upgrade takes the white hint\'s level 2');

  const golden = { ...plain, white: { ...white, rating: 50 }, gold: { ...focus.gold!, tags: [], cost: 100, rating: 400 } };
  coverage.set(plain.id, [{ ...hint(golden.gold.id, 1, 3), gold: true }]);
  assert.equal(ratingFromCoverage([golden], coverage, 1000, apt, [reference]).score, 400 + (1000 - 100 - 70), 'unhinted white at full price, gold at level 3');
  coverage.set(plain.id, [{ ...hint(golden.gold.id, 1, 3), gold: true }, hint(plain.id, .5, 1)]);
  assert.equal(ratingFromCoverage([golden], coverage, 1000, apt, [reference]).score, 400 + (1000 - (.5 * 100 + .5 * 90) - 70), 'a white hint half the time');
});

test('rank prices a gold\'s white prerequisite at the level it has in the runs that bring the gold', () => {
  const white = { ...focus.white!, tags: [], cost: 100, rating: 50 };
  const plain = { ...focus, white, circle: null, gold: null };
  const golden = { ...plain, gold: { ...focus.gold!, tags: [], cost: 100, rating: 400 } };
  const coverage = new Map<number, SkillSource[]>();
  const event = { key: 'test', label: 'Test event', option: '', optionIndex: 0 };
  const reward = (skillId: number, gold: boolean) => ({ skillId, gold, circle: false, rolled: false, share: 1 });
  const fromRoll = (roll: EventRoll, pGold: number, pWhite: number): SkillSource[] => [
    { kind: 'random', skillId: golden.gold.id, gold: true, circle: false, pObtain: pGold, hintLevels: atHintLevel(3), isChoice: false, event, roll, detail: 'Test event' },
    { kind: 'random', skillId: plain.id, gold: false, circle: false, pObtain: pWhite, hintLevels: atHintLevel(1), isChoice: false, event, roll, detail: 'Test event' },
  ];
  coverage.set(plain.id, fromRoll({ pFire: .5, outcomes: [[[reward(golden.gold.id, true)], [reward(plain.id, false)]]] }, .5, .5));
  assert.equal(ratingFromCoverage([golden], coverage, 1000, apt, [reference]).score, .5 * 400 + (1000 - .5 * (90 + 70)),
    'half the runs get the gold with the white hint in the same outcome: white at level 1');
  coverage.set(plain.id, fromRoll({ pFire: 1, outcomes: [[[reward(golden.gold.id, true)]], [[reward(plain.id, false)]]] }, .5, .5));
  assert.equal(ratingFromCoverage([golden], coverage, 1000, apt, [reference]).score, .5 * 400 + (1000 - .5 * (100 + 70)),
    'the gold or the white hint, never both: white at full price under the gold, and the white form alone is not worth its 90');
});

test('hints from one shared outcome price a gold and its prerequisite together', () => {
  const sun = resolveTarget(210261, data)!;
  const goldPrice = (sources: SkillSource[]) => {
    const white = whiteHintLevels(sources).withGold, gold = hintLevelsOf(sources.filter((s) => s.gold)).given;
    const [whiteForm, goldForm] = [sources.find((s) => !s.gold)!, sources.find((s) => s.gold)!].map((s) => data.skillById.get(s.skillId)!);
    return white.reduce((a, q, l) => a + q * hintPrice(whiteForm!.cost!, l), 0) + gold.reduce((a, q, l) => a + q * hintPrice(goldForm!.cost!, l), 0);
  };
  const gm = { ...DEFAULT_SETTINGS, scenarioId: GRANDMASTERS, scenarioPickRate: .5 };
  const goddess = scenarioSources(sun, scenarioOptions(data, gm, new Set()), data, gm);
  assert.deepEqual(goddess.map((s) => s.skillId).sort(), [210261, 210262], 'the goddess option hints Wisdom of the Sun and Sun\'s Blessing');
  assert.equal(goldPrice(goddess), 180 + 140, 'Sun\'s Blessing at level 1 whenever Wisdom of the Sun comes at level 3');

  const concert = resolveTarget(210071, data)!;
  const ogc = { ...DEFAULT_SETTINGS, scenarioId: OUR_GRAND_CONCERT, scenarioSongsRate: .5 };
  const completion = scenarioCompletionSources(concert, data, ogc);
  assert.equal(completion.length, 2);
  near(whiteHintLevels(completion).withGold, [1, 0, 0, 0, 0, 0], 'the completion hints the white form only when the gold does not come');
  near(whiteHintLevels(completion).alone, [0, 1, 0, 0, 0, 0], 'fewer songs hint the white form at level 1');
  assert.equal(goldPrice(completion), 200 + 140, 'On the Way to Our Dream at full price under I Wanna Win with You at level 3');
});

test('a white hint shared with the gold in some outcomes and independent elsewhere mixes its levels by state', () => {
  const sun = resolveTarget(210261, data)!;
  const reward = (skillId: number, gold: boolean) => ({ skillId, gold, circle: false, rolled: false, share: 1 });
  const roll = { pFire: .5, outcomes: [[[reward(210261, true)], [reward(210262, false)]], [[reward(210262, false)]]] };
  const event = { key: 'test', label: 'Test event', option: '', optionIndex: 0 };
  const sources: SkillSource[] = [
    { kind: 'random', skillId: 210261, gold: true, circle: false, pObtain: .25, hintLevels: atHintLevel(3), isChoice: false, event, roll, detail: 'Test event' },
    { kind: 'random', skillId: 210262, gold: false, circle: false, pObtain: .5, hintLevels: atHintLevel(1), isChoice: false, event, roll, detail: 'Test event' },
    hint(210262, .5, 2),
  ];
  assert.equal(sun.white!.id, 210262);
  const levels = whiteHintLevels(sources);
  near(levels.withGold, [0, .5, 0, .5, 0, 0], 'the gold always comes with the event\'s level-1 white hint, half the time also the level-2 pickup');
  near(levels.alone, [0, .25, .5, .25, 0, 0], 'the white form alone: event only, event and pickup, or pickup only');
});

test('a chain stage that gives the white form in one outcome and the gold in the other never prices the gold\'s prerequisite at the chain\'s level', () => {
  const special = data.cardById.get(30001)!;
  const inBodyAndMind = resolveTarget(data.skills.find((s) => s.name === 'In Body and Mind')!.id, data)!;
  const sources = cardSourcesForTarget(special, 4, inBodyAndMind, 21, 78, data, DEFAULT_SETTINGS);
  const chain = sources.filter((s) => s.kind === 'chain');
  assert.deepEqual(chain.map((s) => [s.gold, s.hintLevels]), [[false, atHintLevel(1)], [true, atHintLevel(3)]], 'stage 3: Homestretch Haste +1 or In Body and Mind +3');
  near(whiteHintLevels(chain).withGold, [1, 0, 0, 0, 0, 0], 'the white hint never comes with the gold');
  near(whiteHintLevels(chain).alone, [0, 1, 0, 0, 0, 0], 'the white form alone at the chain\'s level 1');
  const pickup = sources.find((s) => s.kind === 'hint')!;
  const p = pickup.pObtain, levels = pickup.hintLevels!;
  near(whiteHintLevels(sources).withGold, levels.map((q, l) => p * q + (l === 0 ? 1 - p : 0)), 'with the gold, the white form is hinted only by the training pickups');
});

test('a gold from a later chain stage comes with an earlier stage\'s white hint only as often as that stage gives it', () => {
  const tannhauser = data.cardById.get(30103)!;
  const itsOn = resolveTarget(200461, data)!;
  const chain = cardSourcesForTarget(tannhauser, 4, itsOn, 21, 78, data, DEFAULT_SETTINGS).filter((s) => s.kind === 'chain');
  assert.deepEqual(chain.map((s) => [s.gold, isEventSource(s) ? s.chain?.stage : null]), [[false, 1], [true, 3]], 'stage 1: the white +1 in one of two outcomes; stage 3: the gold');
  near(whiteHintLevels(chain).withGold, [.5, .5, 0, 0, 0, 0], 'reaching stage 3 means stage 1 was reached, which hinted the white form half the time');
  near(whiteHintLevels(chain).alone, [0, 1, 0, 0, 0, 0], 'the white form alone at level 1');
  // The same chain if stage 1's outcome with the white hint ended it
  const ending = chain.filter(isEventSource).map((s): SkillSource => s.chain!.stage === 1
    ? { ...s, roll: { ...s.roll!, ends: [true, false] } }
    : { ...s, chain: { ...s.chain!, exits: [{ stage: 1, eventKey: `${tannhauser.id}:chain:1`, continues: [.5], option: 0 }] } });
  near(whiteHintLevels(ending).withGold, [1, 0, 0, 0, 0, 0], 'stage 3 comes only after the outcome without the white hint');
  near(whiteHintLevels(ending).alone, [0, 1, 0, 0, 0, 0], 'the white form alone at level 1');
});
