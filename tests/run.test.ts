import { DEFAULT_GOAL, emptyPinkLineage, goalWithTargets } from '../src/model/goal-input.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import { loadData } from '../src/data.ts';
import { isNormal, perStat, RARITIES, type StatValues } from '../src/types.ts';
import { DEFAULT_SETTINGS, parseSetting } from '../src/settings.ts';
import { alternativesTo, arrangePriorities, contestedRequired, editedInput, deriveOrder, derivePriority, effectiveLb, isLegalRunSelection, permutations, planRun, withRequiredOrder, type ExtraStatus, type RunInput } from '../src/model/run.ts';
import { targetSpCost } from '../src/model/skill-purchases.ts';
import { clampStars, hasExactStarTable, statsAtStars } from '../src/model/trainee.ts';
import { rankMoments, skillPointsOf, uniqueSkillLevel } from '../src/model/rank.ts';
import { combineSources, pruneConflicts, resolveTarget, scenarioOptions, type EventSource } from '../src/model/sparks.ts';
import { displayedStat, statMasses } from '../src/model/stat-outcomes.ts';
import { BORROWED_LB, GRANDMASTERS, OUR_GRAND_CONCERT, SCENARIO_COMPLETION_SKILLS, SCENARIO_LINK_CHAR, SCENARIO_NAME, SCENARIO_STAT_CAPS } from '../src/model/rules.ts';
import { hasLinkedCard, raceScale } from '../src/model/stats.ts';
import { buildDeck, deckStatPower, steeredEvents, wishlistCandidates, type EntryRole, type WishlistEntry, type WishlistEvent } from '../src/model/deck.ts';
import { goalDeckConstraints } from '../src/model/goal-deck.ts';
import type { ChainRef, Target } from '../src/model/sparks.ts';

const data = loadData();
const settings = { ...DEFAULT_SETTINGS, scenarioId: OUR_GRAND_CONCERT, inventoryOverrides: { R: null, SR: null, SSR: null } };
const inventory = Object.fromEntries(data.cards.map((card) => [card.id, 4]));
/** The cards out on Global by `date`, each owned at LB4. */
const releasedBy = (date: string) => {
  const cards = data.cards.filter((card) => card.releaseEn <= date);
  return { data: { ...data, cards }, inventory: Object.fromEntries(cards.map((card) => [card.id, 4])) };
};
const december2026 = releasedBy('2026-12-01');
const byName = (n: string) => must(data.skills.find((s) => s.name === n && !s.unreleasedEn), `released skill ${n}`);
const sw = must(data.characters.find((c) => c.name === 'Special Week'));
const empty: RunInput = { goal: structuredClone(DEFAULT_GOAL), pinkLineage: emptyPinkLineage(), targets: [], targetLineage: {}, addedExtras: [], traineeCardId: null, traineeStars: 3, aptOverrides: {}, raceOverrides: {}, pinnedIds: [], borrowFromAll: false, ignoredIds: [], borrowIgnored: false, parentSparks: [[null, null, null], [null, null, null]] };
const entry = (skillId: number, weight: number, key = skillId): WishlistEntry => ({ key, skillId, name: String(skillId), form: null, gated: true, isTarget: false, role: 'extra', targetId: null, reason: '', weight, events: [], owner: '' });
const targetEntry = (t: Target, role: EntryRole, weight: number, skillId = t.id): WishlistEntry => ({ ...entry(skillId, weight), isTarget: true, role, targetId: t.id });

test('inventory overrides take precedence without changing imported ownership or LB0', () => {
  const inventory = { 1: 0, 2: null, 3: 2 };
  const before = structuredClone(inventory);
  for (const rarity of RARITIES) {
    const usingInventory = { R: null, SR: null, SSR: null };
    assert.equal(effectiveLb(inventory, { id: 1, rarity }, usingInventory), 0);
    assert.equal(effectiveLb(inventory, { id: 2, rarity }, usingInventory), null);
    assert.equal(effectiveLb(inventory, { id: 4, rarity }, usingInventory), null);
    for (const lb of [0, 4]) {
      const overrides = { ...usingInventory, [rarity]: lb };
      for (const id of [1, 2, 3, 4]) assert.equal(effectiveLb(inventory, { id, rarity }, overrides), lb);
    }
  }
  assert.equal(effectiveLb(inventory, { id: 2, rarity: 'R' }, DEFAULT_SETTINGS.inventoryOverrides), 4);
  assert.equal(effectiveLb(inventory, { id: 2, rarity: 'SR' }, DEFAULT_SETTINGS.inventoryOverrides), null);
  assert.equal(effectiveLb(inventory, { id: 1, rarity: 'SSR' }, DEFAULT_SETTINGS.inventoryOverrides), 0);
  assert.deepEqual(inventory, before);
});

test('star tables: every listed table is used as is; only a missing one interpolates, and counts outside the range clamp', () => {
  const ch = must(data.characters.find((c) => c.fourStarStats && c.fiveStarStats && c.rarity === 3));
  assert.deepEqual(statsAtStars(ch, 3), ch.baseStats);
  assert.deepEqual(statsAtStars(ch, 4), ch.fourStarStats);
  assert.deepEqual(statsAtStars(ch, 5), ch.fiveStarStats);
  assert.deepEqual(statsAtStars(ch, 1), ch.baseStats, 'below the base rarity clamps to the base table');
  const only = { ...ch, twoStarStats: null, threeStarStats: null, fourStarStats: null, fiveStarStats: null };
  assert.deepEqual(statsAtStars(only, 5), ch.baseStats, 'one known table is used for every star count');
  // Gold Ship [Red Strife] is a 2★ card: GameTora lists her 3★ table, which is not the 2★/4★ midpoint
  const gold = must(data.charByCardId.get(100701));
  assert.equal(gold.rarity, 2);
  assert.deepEqual(statsAtStars(gold, 3), [87, 101, 105, 81, 76]);
  assert.ok(hasExactStarTable(gold, 3), 'Gold Ship lists an exact 3★ table');
  assert.deepEqual(statsAtStars({ ...gold, threeStarStats: null }, 3), [90, 105, 109, 84, 77], 'the old interpolation was off by up to four points');
  assert.ok(!hasExactStarTable({ ...gold, threeStarStats: null }, 3));
});

test('the share of the best-case skill rating scales the bought skills alone, and at 1 leaves the estimate as the best case', () => {
  const masses = perStat(() => statMasses(900, 50));
  const at = (skillRatingShare: number) => rankMoments(masses, 3000, sw, 5, 6, data, { ...settings, skillRatingShare });
  const full = at(1), share = at(0.9);
  assert.deepEqual([share.statPts, share.uniquePts, share.sd], [full.statPts, full.uniquePts, full.sd]);
  assert.equal(full.skillPts, 3000 + full.uniquePts);
  assert.ok(Math.abs(share.skillPts - share.uniquePts - 2700) < 1e-9);
  assert.ok(Math.abs(full.score - share.score - 300) < 1e-9);
  const input = { ...empty, traineeCardId: 100101 };
  const plan = (skillRatingShare: number) => planRun(input, { ...settings, skillRatingShare }, inventory, data, { search: false });
  const best = plan(1), shared = plan(DEFAULT_SETTINGS.skillRatingShare);
  assert.ok(Math.abs(best.rank.skillPts - best.rank.uniquePts - best.skillRating.score) < 1e-9, 'at 1 the bought skills count in full');
  assert.ok(Math.abs(shared.rank.skillPts - shared.rank.uniquePts - DEFAULT_SETTINGS.skillRatingShare * shared.skillRating.score) < 1e-9);
  assert.equal(shared.skillRating.score, best.skillRating.score, 'the share does not change which skills the estimate buys');
  assert.ok(shared.rank.pSS < best.rank.pSS && shared.goalEstimate.pSS < best.goalEstimate.pSS, 'the SS chance and the goal estimate follow the share');
});

test('rank moments: the unique skill at its level adds to the budgeted purchase score', () => {
  const rankAt = (mean: StatValues, sd: StatValues, purchased: number, trainee: typeof sw | null, stars: number, level: number) =>
    rankMoments(perStat((_, i) => statMasses(mean[i], sd[i])), purchased, trainee, stars, level, data, settings);
  const low = rankAt([600, 600, 600, 600, 600], [50, 50, 50, 50, 50], 300, sw, 3, 3);
  const high = rankAt([1100, 1100, 1100, 1100, 1100], [50, 50, 50, 50, 50], 600, sw, 5, 5);
  assert.ok(high.score > low.score, 'higher stats and stars raise the score');
  const noTrainee = rankAt([600, 600, 600, 600, 600], [50, 50, 50, 50, 50], 300, null, 3, 0);
  assert.equal(low.uniquePts, 510, 'a 3★ trainee at unique Lv3');
  assert.equal(low.score - noTrainee.score, 510, 'innate purchases are already in the budget and add no free rating');
  assert.equal(rankAt([600, 600, 600, 600, 600], [50, 50, 50, 50, 50], 300, sw, 5, 6).uniquePts, 1020);
  assert.equal(rankAt([600, 600, 600, 600, 600], [50, 50, 50, 50, 50], 300, sw, 5, 6).skillPts, skillPointsOf(300, sw, 5, 6, settings.skillRatingShare), 'the search scores skill points the way the rank reports them');
  assert.equal(skillPointsOf(300, sw, 5, 6, 1), 1320);
  assert.equal(skillPointsOf(300, null, 5, 6, 1), 300);
  assert.equal(rankAt([600, 600, 600, 600, 600], [50, 50, 50, 50, 50], 300, sw, 2, 2).uniquePts, 240, 'a 2★ trainee scores 120 per level');
  assert.equal(low.ssMin, must(data.ranks.find((r) => r.name === 'SS')).min);
});

test('the star count is clamped to the trainee: a count below her rarity cannot lower her unique skill', () => {
  assert.equal(clampStars(sw, 1), 3, 'Special Week is a 3★ uma');
  assert.equal(clampStars(sw, 9), 5);
  assert.equal(clampStars(sw, NaN), 3);
  assert.equal(clampStars(null, 1), 1);
  const urara = must(data.characters.find((c) => c.name === 'Haru Urara'));
  assert.equal(clampStars(urara, 1), 1, 'a 1★ uma can be 1★');
  const at = (traineeStars: number) => planRun({ ...empty, traineeCardId: sw.cardId, traineeStars }, settings, inventory, data, { search: false });
  const p1 = at(1), p3 = at(3), p5 = at(5);
  assert.equal(p1.rank.uniqueLevel, p3.rank.uniqueLevel);
  assert.equal(p1.rank.score, p3.rank.score, 'a stale 1★ scores like 3★');
  assert.ok(p3.rank.uniqueLevel <= 4 && p3.rank.uniquePts <= 680, 'a 3★ trainee cannot exceed unique Lv4');
  assert.ok(p5.rank.uniquePts > p3.rank.uniquePts && p5.rank.uniqueLevel <= 6, 'a 5★ trainee scores more unique points, up to Lv6');
});

test('the dirt fan thresholds follow the character, so an aptitude override on the legacy screen cannot switch them', () => {
  // Aptitude overrides do not change which fan thresholds the character uses.
  const strict = { ...settings, winThreshold: 0.95 };
  const p = planRun({ ...empty, traineeCardId: sw.cardId, traineeStars: 3, aptOverrides: { turf: 'G', dirt: 'A' } }, strict, {}, data, { search: false });
  const fans = p.ctx.fansBefore!;
  assert.equal(p.rank.uniqueLevel, uniqueSkillLevel(3, sw.aptitudes, fans, strict), 'the plan uses her own table');
  const lowFans = (slot: number) => slot < 54 ? 50000 : slot < 71 ? 65000 : 90000;
  assert.equal(uniqueSkillLevel(3, p.apt, lowFans, { ...strict, uniqueAprilBondRate: 0.5 }), 3.5, 'an overridden dirt table would use lower thresholds');
  assert.equal(uniqueSkillLevel(3, sw.aptitudes, lowFans, strict), 1, 'her own turf table does not pass these checks');
});

test('a total-turn override at or below the reference race count is rejected', () => {
  assert.equal(parseSetting('totalTurnsOverride', '28'), undefined);
  assert.equal(parseSetting('totalTurnsOverride', '20'), undefined);
  assert.equal(parseSetting('totalTurnsOverride', '29'), 29);
  assert.ok(Math.abs(raceScale(23, data.model, { ...settings, totalTurnsOverride: 78 }) - 55 / 50) < 1e-9);
});

test('the scenario completion reward is a source for I Wanna Win with You and On the Way to Our Dream, one outcome roll', () => {
  const spec = SCENARIO_COMPLETION_SKILLS[3]!;
  assert.equal(must(data.skillById.get(spec.gold)).name, 'I Wanna Win with You');
  assert.equal(must(data.skillById.get(spec.white)).name, 'On the Way to Our Dream');
  const target = resolveTarget(spec.white, data)!;
  assert.equal(target.gold?.id, spec.gold);
  const plan = planRun({ ...empty, targets: [target.id].map((id) => ({ id, role: 'preferred' as const, stars: 2, priority: 0 })) }, { ...settings, scenarioSongsRate: 0.8 }, {}, data);
  const srcs = plan.deckResult.coverage.get(target.id)!.filter((s) => s.kind === 'scenario');
  assert.equal(srcs.length, 2);
  assert.ok(Math.abs(must(srcs.find((s) => s.gold)).pObtain - 0.8) < 1e-9 && Math.abs(must(srcs.find((s) => !s.gold)).pObtain - 0.2) < 1e-9);
  const o = combineSources(srcs);
  assert.ok(Math.abs(o.pAny - 1) < 1e-9 && Math.abs(o.pGold - 0.8) < 1e-9, 'the two branches are exclusive, so one of them always happens');
  assert.ok((plan.deckResult.sparks.get(target.id) ?? 0) > 0.3, `spark chance ${plan.deckResult.sparks.get(target.id)}`);
  assert.ok(plan.priorities.unlisted.some((u) => u.reason === 'hints' && (u.entry.skillId === spec.gold || u.entry.skillId === spec.white)), 'a target given without a choice needs no listing');
});

test("predicted stats are clamped to the scenario caps plus the blue sparks' uncaps", () => {
  const caps = SCENARIO_STAT_CAPS[3]!;
  const heavy: RunInput = { ...empty, traineeCardId: sw.cardId, parentSparks: [Array(3).fill({ stat: 'stamina', stars: 3 }), Array(3).fill({ stat: 'stamina', stars: 3 })] };
  const plan = planRun(heavy, settings, inventory, data, { search: false });
  assert.deepEqual(plan.issues, []);
  assert.ok(plan.statCaps, 'the plan reports stat caps');
  assert.deepEqual(plan.inherited.map((x) => x.startUncap), [0, 96, 0, 0, 0], 'six 3★ stamina sparks raise only the stamina cap by 16 each at the start');
  assert.ok(plan.inherited[1].inspirationUncap > 0, 'and further at the inspiration events');
  const { cap, uncap, capped } = plan.statCaps!;
  assert.ok(!Number.isInteger(plan.inherited[1].uncap), 'the expected increase is fractional');
  assert.deepEqual(cap, caps.map((c, i) => Math.round(c + plan.inherited[i]!.uncap)), 'the cap the outcomes use is the nearest whole stat');
  assert.deepEqual(uncap, cap.map((c, i) => c - caps[i]!));
  plan.finalMean.forEach((v, i) => { assert.ok(v <= cap[i]! + 1e-9, `stat ${i} ${v} within cap`); assert.ok(v <= plan.rawFinalMean[i]! + 1e-6); });
  assert.deepEqual(capped, plan.rawFinalMean.map((v, i) => displayedStat(v) > cap[i]!));
  const light = planRun({ ...empty, traineeCardId: sw.cardId }, settings, inventory, data, { search: false });
  assert.ok(light.finalMean[0]! < light.rawFinalMean[0]!, 'above-1200 outcomes are reduced even without inheritance');
  assert.ok(Math.abs(light.finalMean[1]! - light.rawFinalMean[1]!) < .01, 'far below the threshold the conversion leaves the mean unchanged');
});

test('worst-case target SP cost: each family once with prerequisite costs, missing costs mark it incomplete', () => {
  const corner = resolveTarget(200352, data)!; // Corner Recovery ○ / Swinging Maestro
  const plan = planRun({ ...empty, targets: [corner.id].map((id) => ({ id, role: 'preferred' as const, stars: 2, priority: 0 })), pinnedIds: [30028] }, settings, inventory, data);
  const cost = targetSpCost([corner], new Map([[corner.id, plan.deckResult.coverage.get(corner.id)!]]));
  const goldCost = corner.gold!.cost!, whiteCost = corner.white!.cost!;
  assert.equal(cost.total, goldCost + whiteCost, 'buying the gold also requires buying the white form');
  assert.equal(targetSpCost([corner, corner], plan.deckResult.coverage).total, cost.total, 'a repeated target is bought once');
  assert.equal(cost.incomplete, false);
  assert.equal(plan.spCost.total, cost.total);
  assert.equal(targetSpCost([corner], new Map()).total, whiteCost, 'no source at all still buys the white form');
  assert.equal(targetSpCost([{ ...corner, white: { ...corner.white!, cost: null }, gold: null }], new Map()).incomplete, true);
});

test('prioritized skills: targets follow the goal (required, then preferred by priority), extras come by weight, and only the listed form of a family ranks', () => {
  const focus = resolveTarget(byName('Focus').id, data)!, groundwork = resolveTarget(201601, data)!, corner = resolveTarget(200352, data)!;
  const lane = byName('Lane Legerdemain').id, maverick = byName('Maverick ○').id;
  const cands = [entry(lane, 3), targetEntry(focus, 'preferred', 9, focus.gold!.id), targetEntry(focus, 'preferred', 8.5, focus.white!.id), targetEntry(groundwork, 'required', 1), entry(maverick, 5), targetEntry(corner, 'preferred', 9.9)];
  const goal = goalWithTargets(DEFAULT_GOAL, [{ id: groundwork.id, role: 'required', stars: 2, priority: 0 }, { id: focus.id, role: 'preferred', stars: 2, priority: 0 }, { id: corner.id, role: 'preferred', stars: 2, priority: 1 }]);
  const derived = deriveOrder(cands, goal);
  assert.deepEqual(derived.map((w) => w.key), [groundwork.id, focus.gold!.id, focus.white!.id, corner.id, maverick, lane], 'required, then preferred by priority with the gold form first, then extras by weight');
  const swapped = goalWithTargets(DEFAULT_GOAL, [{ id: groundwork.id, role: 'required', stars: 2, priority: 0 }, { id: focus.id, role: 'preferred', stars: 2, priority: 2 }, { id: corner.id, role: 'preferred', stars: 2, priority: 1 }]);
  assert.deepEqual(deriveOrder(cands, swapped).map((w) => w.key).slice(1, 4), [corner.id, focus.gold!.id, focus.white!.id], 'a lower priority number comes first');
  assert.deepEqual(derivePriority([targetEntry(focus, 'preferred', 9, focus.gold!.id), entry(lane, 3)]), [focus.gold!.id, lane], 'a listed skill steers only the options that give it, so its white form is not ranked');
});

test('prioritized skills: required targets sharing an event are the contested ones, and every order of them is tried', () => {
  const focus = resolveTarget(byName('Focus').id, data)!, groundwork = resolveTarget(201601, data)!, corner = resolveTarget(200352, data)!;
  const ev = (key: string) => ({ key, label: key, option: '', optionIndex: 0 });
  const on = (w: WishlistEntry, ...keys: string[]) => ({ ...w, events: keys.map(ev) });
  const ordered = [on(targetEntry(groundwork, 'required', 1), 'a'), on(targetEntry(focus, 'required', 1), 'a', 'b'), on(targetEntry(corner, 'required', 1), 'c'), on(entry(byName('Lane Legerdemain').id, 3), 'a')];
  assert.deepEqual(contestedRequired(ordered).sort(), [groundwork.id, focus.id].sort(), 'an extra on the event does not make the target contested');
  assert.deepEqual(withRequiredOrder(ordered, [focus.id, groundwork.id]).map((w) => w.targetId ?? 0), [focus.id, groundwork.id, corner.id, 0], 'the named targets swap places, the others stay in place');
  const uncontestedFirst = [on(targetEntry(corner, 'required', 1), 'c'), on(targetEntry(groundwork, 'required', 1, groundwork.gold!.id), 'a'), on(targetEntry(groundwork, 'required', 1), 'a'), on(targetEntry(focus, 'required', 1), 'a')];
  assert.deepEqual(withRequiredOrder(uncontestedFirst, [focus.id, groundwork.id]).map((w) => w.key), [corner.id, focus.id, groundwork.gold!.id, groundwork.id],
    'an uncontested required target listed first keeps its place above the contested ones, and a family moves with every form');
  assert.equal(permutations([1, 2, 3]).length, 6);
  assert.deepEqual(permutations<number>([]), [[]]);
});

/** A status's kind and the skills it names, without the details each kind carries. */
const brief = (s: ExtraStatus | undefined) => s && Object.fromEntries(Object.entries(s).filter(([k]) => ['kind', 'with', 'by', 'lists', 'chain'].includes(k)));
const optionEntry = (key: number, events: [string, number][], isTarget = false): WishlistEntry =>
  ({ ...entry(key, 1), isTarget, gated: events.length > 0, role: isTarget ? 'preferred' : 'extra', targetId: isTarget ? key : null, events: events.map(([k, optionIndex]) => ({ key: k, label: k, option: '', optionIndex })) });

test('prioritized skills: a target is listed only to move the run off an event\'s first option, or to keep a lower target from doing so', () => {
  const steering = optionEntry(1, [['a', 1]], true), hintsOnly = optionEntry(2, [], true), first = optionEntry(3, [['b', 0]], true);
  const defended = optionEntry(4, [['c', 0]], true), lower = optionEntry(5, [['c', 1], ['d', 2]], true);
  const lost = optionEntry(6, [['a', 2]], true), along = optionEntry(7, [['a', 1]], true);
  const list = arrangePriorities([steering, hintsOnly, first, defended, lower, lost, along], []);
  assert.deepEqual(list.listed.map((w) => w.key), [1, 4, 5], 'in goal order; the first option of event c stays above the target that would take it');
  assert.deepEqual(list.unlisted.map((u) => [u.entry.key, u.reason, u.by]), [[2, 'hints', null], [6, 'lost', 1], [7, 'along', 1], [3, 'first', null]]);
  const otherForm = { ...optionEntry(8, [['c', 1]], true), targetId: 9 }, listedForm = { ...optionEntry(9, [['g', 1]], true), targetId: 9 };
  assert.deepEqual(arrangePriorities([defended, otherForm, listedForm], []).listed.map((w) => w.key), [9],
    'a listed form steers only its own options, so the unlisted form on event c leaves its option 1 alone');
  const unaffiliated = (key: number, optionIndex: number, isTarget = false) => ({ ...optionEntry(key, [['scenario', optionIndex]], isTarget), events: [{ key: 'scenario', label: 'scenario', option: '', optionIndex, defaultIndex: 4 }] });
  const byDefault = arrangePriorities([unaffiliated(10, 4, true), unaffiliated(11, 0)], []);
  assert.deepEqual([byDefault.unlisted.map((u) => u.reason), byDefault.extras.map((x) => x.status.kind)], [['first'], ['blocked']],
    'an event with its own default option: the targeted skill there needs no listing and holds the event against its option 1');
  const crowded = arrangePriorities([steering, lower, optionEntry(30, [['d', 0]], true), optionEntry(31, [['h', 1]])], [], 1);
  assert.deepEqual([crowded.overflow.map((w) => w.key), crowded.unlisted.find((u) => u.entry.key === 30)?.reason], [[5], 'first'],
    'a targeted skill that does not fit steers nothing, so the skill on the default option of its event gets it');
  const short = arrangePriorities([steering, defended, lower], [], 2);
  assert.deepEqual([short.listed.map((w) => w.key), short.overflow.map((w) => w.key)], [[1, 4], [5]], 'targets past the game\'s limit overflow');
});

test('prioritized skills: added extras follow the targets while they steer a free event; the rest say what adding them would do', () => {
  const steering = optionEntry(1, [['a', 1]], true), first = optionEntry(2, [['b', 0]], true);
  const extra = (key: number, event: string, option: number) => optionEntry(key, [[event, option]]);
  const blockedBySteering = extra(11, 'a', 2), blockedByFirst = extra(12, 'b', 1), withTarget = extra(13, 'a', 1), firstOption = extra(14, 'e', 0);
  const added = extra(15, 'e', 1), rival = extra(16, 'e', 2), free = extra(17, 'f', 1);
  const ordered = [steering, first, blockedBySteering, blockedByFirst, withTarget, firstOption, added, rival, free];
  const list = arrangePriorities(ordered, [15, 16, 11, 1, 999]);
  assert.deepEqual(list.listed.map((w) => w.key), [1, 15], 'an added extra on a held event, a target id and an unknown id are not listed');
  assert.deepEqual(list.extras.map((x) => [x.entry.key, brief(x.status)]), [
    [11, { kind: 'blocked', by: 1 }], [12, { kind: 'blocked', by: 2 }], [13, { kind: 'anyway', with: 1 }], [14, { kind: 'swap', with: 15 }],
    [16, { kind: 'swap', with: 15 }], [17, { kind: 'add' }]]);
  assert.deepEqual(alternativesTo(list, 15).map((w) => w.key), [14, 16], 'the first option it moved the run off is an alternative too');
  assert.deepEqual(arrangePriorities(ordered, []).extras.find((x) => x.entry.key === 14)?.status, { kind: 'anyway', with: null }, 'unlisted, the run takes the first option');
  assert.deepEqual(arrangePriorities(ordered, [15], 2).extras.find((x) => x.entry.key === 17)?.status, { kind: 'full', lists: [], free: 0 });
  const twoEvents = optionEntry(18, [['g', 1], ['b', 2]]);
  const defending = arrangePriorities([...ordered, twoEvents], [18]);
  assert.deepEqual(defending.listed.map((w) => w.key), [1, 2, 18], 'an extra that would move the run off a targeted skill\'s option 1 lists that targeted skill above it');
  assert.ok(!defending.unlisted.some((u) => u.entry.key === 2));
  assert.equal(arrangePriorities([...ordered, twoEvents], [18], 2).extras.find((x) => x.entry.key === 18)?.status.kind, 'full', 'the targeted skill it lists needs room too');
  // A on X's default; B on X's other option and Y's default; C on Y's other option and a free event.
  const a = optionEntry(21, [['x', 0]], true), b = optionEntry(22, [['x', 1], ['y', 0]], true), c = optionEntry(23, [['y', 1], ['z', 1]]);
  const addC = arrangePriorities([a, b, c], []).extras[0]!.status;
  assert.ok(addC.kind === 'add');
  assert.deepEqual(addC.edit, { kind: 'extras', remove: [], add: 23 });
  const chained = arrangePriorities([a, b, c], [23]);
  assert.deepEqual(chained.listed.map((w) => w.key), [21, 22, 23]);
  assert.ok(!chained.unlisted.some((u) => u.entry.key === 21), 'A keeps its event and is listed, not left as option 1');
  assert.equal(arrangePriorities([a, b, c], [23], 2).listed.length, 0, 'the chain needs room for all three');
  const plan = planRun(empty, settings, inventory, data, { budget: 8 });
  assert.ok(plan.priorities.listed.every((w) => w.isTarget), 'nothing is added by default');
});

test('an option that ends a card\'s chain takes the later chain events from the skills they give, as a shared event does', () => {
  // Sweep Tosho's chain event 1 option 2 gives Maverick ○ and ends the chain; event 2 gives Levelheaded or Lone Wolf.
  // Mihono Bourbon's event 1 option 2 gives Corner Recovery ○ and ends it; every option of event 2 gives Front Runner Straightaways ○.
  const maverick = 200272, levelheaded = 201492, loneWolf = 201641, corner = 200352, straightaways = 201242;
  const gm = { ...settings, scenarioId: GRANDMASTERS };
  const selection = [[20023, 4], [20009, 4], [20005, 4], [30107, 4], [30137, 0], [30078, 4]].map(([id, lb], i) => ({ id: id!, lb: lb!, borrowed: i === 5 }));
  const planFor = (ids: number[], role: 'required' | 'preferred' = 'preferred') =>
    planRun({ ...empty, traineeCardId: 102001, traineeStars: 4, targets: ids.map((id) => ({ id, role, stars: 2, priority: 0 })) }, gm, inventory, data, { selection, search: false });
  const chainChance = (plan: ReturnType<typeof planFor>, id: number) => Math.max(0, ...[...plan.deckResult.coverage.values()].flat().filter((s) => s.kind === 'chain' && s.skillId === id).map((s) => s.pObtain));
  const summary = (plan: ReturnType<typeof planFor>) => ({ listed: plan.priorities.listed.map((w) => w.skillId),
    lost: plan.priorities.unlisted.filter((u) => u.reason === 'lost').map((u) => [u.entry.skillId, u.by, u.chain ?? null]) });

  const maverickFirst = planFor([maverick, levelheaded]);
  assert.deepEqual(summary(maverickFirst), { listed: [maverick], lost: [[levelheaded, maverick, 'ended']] }, 'the listed option ends the chain before Levelheaded\'s event');
  assert.ok(chainChance(maverickFirst, maverick) > 0.5);
  assert.equal(chainChance(maverickFirst, levelheaded), 0, 'the estimate credits Levelheaded nothing from the chain, as the panel says');

  const levelheadedFirst = planFor([levelheaded, maverick]);
  assert.deepEqual(summary(levelheadedFirst), { listed: [], lost: [[maverick, levelheaded, 'ends']] }, 'Maverick ○ is left off, since its option would end the chain before Levelheaded\'s event');
  assert.ok(levelheadedFirst.priorities.unlisted.some((u) => u.entry.skillId === levelheaded && u.reason === 'first'));
  assert.ok(chainChance(levelheadedFirst, levelheaded) > 0.3, 'Levelheaded keeps its chain event');
  assert.equal(chainChance(levelheadedFirst, maverick), 0);

  const loneWolfFirst = planFor([loneWolf, maverick]);
  assert.deepEqual(summary(loneWolfFirst), { listed: [loneWolf], lost: [[maverick, loneWolf, 'ends']] }, 'only the skill earlier in the goal\'s order is listed');
  assert.ok(chainChance(loneWolfFirst, loneWolf) > 0.3);

  assert.deepEqual(summary(planFor([corner, straightaways])), { listed: [corner], lost: [[straightaways, corner, 'ended']] },
    'a skill on every option of a later chain event is lost to the option that ends the chain, not shown as needing no choice');
  const straightawaysFirst = planFor([straightaways, corner]);
  assert.deepEqual(summary(straightawaysFirst), { listed: [], lost: [[corner, straightaways, 'ends']] });
  assert.ok(chainChance(straightawaysFirst, straightaways) > 0.3);

  const luckySeven = byName('Lucky Seven').id;
  assert.deepEqual(summary(planFor([levelheaded, maverick, luckySeven])).lost, [[maverick, levelheaded, 'ends']],
    'the skill on the default option of chain event 1 is lower in the goal, so Maverick ○ is not shown as lost to it');

  const added = [maverick, loneWolf];
  const extras = planRun({ ...empty, traineeCardId: 102001, traineeStars: 4, addedExtras: added }, gm, inventory, data, { selection, search: false }).priorities;
  assert.deepEqual(extras.listed.map((w) => w.skillId), [maverick]);
  const levelheadedSwap = must(extras.extras.find((x) => x.entry.skillId === levelheaded)).status;
  assert.deepEqual(brief(levelheadedSwap), { kind: 'swap', with: maverick, chain: 'ended' });
  assert.ok(levelheadedSwap.kind === 'swap');
  assert.deepEqual(levelheadedSwap.edit, { kind: 'extras', remove: [maverick, loneWolf] },
    'the swap also removes Lone Wolf, which would take chain event 2 once Maverick ○ no longer ends the chain, and adds nothing, since the run then gets Levelheaded by default');
  const afterSwap = planRun({ ...empty, traineeCardId: 102001, traineeStars: 4, addedExtras: editedInput({ targets: [], addedExtras: added }, levelheadedSwap.edit).addedExtras }, gm, inventory, data, { selection, search: false }).priorities;
  assert.deepEqual(afterSwap.extras.find((x) => x.entry.skillId === levelheaded)?.status, { kind: 'anyway', with: null }, 'after the swap the run gets Levelheaded on the default option');

  const required = planFor([maverick, levelheaded], 'required');
  const candidates = wishlistCandidates(required.deckResult.deck, required.targets, required.ctx, new Set([maverick, levelheaded]));
  assert.deepEqual(contestedRequired(candidates).sort(), [maverick, levelheaded].sort(), 'required targets on one chain are tried in both orders');
  assert.ok([[maverick, levelheaded], [levelheaded, maverick]].some(([kept, lost]) => summary(required).lost.some(([id, by]) => id === lost && by === kept)), 'one of them keeps the card');
});

test('every reason, advice and action the prioritized skills panel shows for a card\'s chain is borne out by the list it leads to', () => {
  // Sweep Tosho's chain event 1 gives Lucky Seven on option 1 and Maverick ○ on option 2, which ends the chain; event 2 gives Levelheaded or Lone Wolf.
  const maverick = 200272, levelheaded = 201492, luckySeven = byName('Lucky Seven').id;
  const gm = { ...settings, scenarioId: GRANDMASTERS };
  /** The deck of the test above with `card` in Agnes Digital's place. */
  const deckWith = (card?: number) => [20023, 20009, card ?? 20005, 30107, 30137, 30078].map((id, i) => ({ id, lb: id === 30137 ? 0 : 4, borrowed: i === 5 }));
  const planFor = (targets: [number, 'required' | 'preferred'][], card?: number, addedExtras: number[] = []) => planRun({ ...empty, traineeCardId: 102001, traineeStars: 4, addedExtras,
    targets: targets.map(([id, role]) => ({ id, role, stars: 2, priority: 0 })) }, gm, inventory, data, { selection: deckWith(card), search: false }).priorities;
  const lostOf = (list: ReturnType<typeof planFor>, id: number) => must(list.unlisted.find((u) => u.entry.skillId === id && u.reason === 'lost'), `${id} is lost`);

  // Required targets have no order to change: the tool keeps the order that gives the better parent goal chance, and says so.
  for (const order of [[maverick, levelheaded], [levelheaded, maverick]]) {
    const required = planFor(order.map((id) => [id, 'required']));
    assert.deepEqual(required.listed.map((w) => w.skillId), [maverick], 'either goal order keeps Maverick ○');
    assert.equal(lostOf(required, levelheaded).advice?.kind, 'decided', 'Levelheaded is not offered a reorder in Parent goal');
  }

  // A swap keeps the added extras that cannot take the incoming skill's event back: Countermeasure steers only Aston Machan.
  const countermeasure = byName('Countermeasure').id, aston = 20055;
  const extras = planFor([], aston, [maverick, countermeasure]);
  const swap = must(extras.extras.find((x) => x.entry.skillId === levelheaded)).status;
  assert.ok(swap.kind === 'swap' && swap.with === maverick, 'Levelheaded is offered in Maverick ○\'s place');
  assert.deepEqual(swap.edit, { kind: 'extras', remove: [maverick] }, 'the swap keeps Countermeasure and adds nothing, since the run then gets Levelheaded by default');
  const swapped = planFor([], aston, editedInput({ targets: [], addedExtras: [maverick, countermeasure] }, swap.edit).addedExtras);
  assert.deepEqual(swapped.listed.map((w) => w.skillId), [countermeasure], 'after the swap Countermeasure is listed on Aston Machan');
  assert.deepEqual(swapped.extras.find((x) => x.entry.skillId === levelheaded)?.status, { kind: 'anyway', with: null }, 'and the run gets Levelheaded on Sweep Tosho by default');

  // The reorder accounts for every higher skill in the way.
  const three = lostOf(planFor([[levelheaded, 'preferred'], [luckySeven, 'preferred'], [maverick, 'preferred']]), maverick);
  assert.ok(three.advice?.kind === 'raise');
  assert.deepEqual(three.advice.edit, { kind: 'target', id: maverick, role: 'preferred', before: levelheaded }, 'Maverick ○ has to rank above Lucky Seven and Levelheaded');
  assert.deepEqual(planFor([[maverick, 'preferred'], [levelheaded, 'preferred'], [luckySeven, 'preferred']]).listed.map((w) => w.skillId), [maverick], 'ranked above both, Maverick ○ is listed');
  const raised = lostOf(planFor([[maverick, 'preferred'], [levelheaded, 'preferred']]), levelheaded).advice;
  assert.ok(raised?.kind === 'raise');
  assert.deepEqual(raised.edit, { kind: 'target', id: levelheaded, role: 'preferred', before: maverick });

  // A lost target names the source it loses and the one it still gets.
  const lucky = lostOf(planFor([[maverick, 'preferred'], [luckySeven, 'preferred']]), luckySeven);
  assert.deepEqual(lucky.lost!.map((e) => e.event.key), ['20023:chain:1']);
  assert.deepEqual(lucky.still, [{ label: '[Touching Sleeves Is Good Luck! ♪] Matikanefukukitaru\'s chain event 3 "Finding Miraculous Joy!"', partly: true }], 'Lucky Seven does not get only hints, and gets that event part of the time');

  // The event an ending option cuts off is named by the form it gives: Yukino Bijin's chain event 3 gives Corner Connoisseur.
  const playtime = lostOf(planFor([[byName('Corner Acceleration ○').id, 'preferred'], [byName('Playtime\'s Over!').id, 'preferred']], 30070), byName('Playtime\'s Over!').id);
  assert.deepEqual([playtime.chain, playtime.at?.key, playtime.at?.skillId], ['ends', '30070:chain:3', byName('Corner Connoisseur').id]);

  // Twin Turbo's chain event 1 ends the chain on half the outcomes of option 1, so Leader's Pride at chain event 2 comes only part of the time.
  const pride = must(planFor([[byName('Leader\'s Pride').id, 'preferred']], 30026).unlisted.find((u) => u.entry.skillId === byName('Leader\'s Pride').id));
  assert.deepEqual([pride.reason, pride.partial], ['first', true]);

  // As a target, Ramp Up also has Yaeno Muteki's chain event 3, which Playtime's Over!'s option earlier in that chain cuts off.
  const rampUp = byName('Ramp Up').id, loneWolf = byName('Lone Wolf').id, playtime2 = byName('Playtime\'s Over!').id;
  const planOn = (deck: number[], targets: [number, 'required' | 'preferred'][], addedExtras: number[] = []) => planRun({ ...empty, traineeCardId: 102001, traineeStars: 4, addedExtras,
    targets: targets.map(([id, role]) => ({ id, role, stars: 2, priority: 0 })) }, gm, inventory, data,
  { selection: deck.map((id, i) => ({ id, lb: 4, borrowed: i === 5 })), search: false }).priorities;
  const rampDeck = [30070, 30017, 20021, 20005, 30032, 30036];
  const ramp = lostOf(planOn(rampDeck, [[loneWolf, 'preferred'], [playtime2, 'preferred'], [rampUp, 'preferred']]), rampUp);
  assert.deepEqual(ramp.lost!.map((l) => [l.by, l.chain ?? null]), [[loneWolf, null], [playtime2, 'ended']], 'each lost event names the skill that takes it');
  const asExtra = must(planOn(rampDeck, [[loneWolf, 'preferred'], [playtime2, 'preferred']], [rampUp]).extras.find((x) => x.entry.skillId === rampUp)).status;
  assert.ok(asExtra.kind === 'blocked');
  assert.ok(asExtra.advice?.kind === 'raise');
  assert.deepEqual(asExtra.advice.edit, { kind: 'target', id: rampUp, role: 'preferred', before: loneWolf }, 'Ramp Up is offered as a target just above Lone Wolf');

  // Made required, Playtime's Over! would be the fourth required target competing, past what the tool compares.
  const capDeck = [20023, 30070, 30078, 30064, 30137, 30107], snowy = byName('Snowy Days ○').id;
  const threeRequired: [number, 'required'][] = [[maverick, 'required'], [levelheaded, 'required'], [snowy, 'required']];
  const capped = lostOf(planOn(capDeck, [...threeRequired, [playtime2, 'preferred']]), playtime2).advice;
  assert.deepEqual(capped, { kind: 'required', by: snowy, edit: { kind: 'target', id: playtime2, role: 'required' } });
  const four = planOn(capDeck, [...threeRequired, [playtime2, 'required']]);
  assert.equal(lostOf(four, playtime2).advice?.kind, 'order', 'made required, Playtime\'s Over! keeps the goal\'s order');
  assert.ok(four.goalOrderKept, 'and the list says the goal\'s order is kept');

  // The scenario event gives one Blessing, so required Sun's Blessing and Earth's Blessing give the same chance either way.
  const tie = planFor([[byName('Sun\'s Blessing').id, 'required'], [byName('Earth\'s Blessing').id, 'required']]);
  assert.equal(lostOf(tie, byName('Earth\'s Blessing').id).advice?.kind, 'tied');
});

test('prioritized skills: an option that ends a chain is weighed only against what it takes, and a swap is offered only when it lists the extra', () => {
  const exit = (eventKey: string, stage: number, continues: number[]) => ({ stage, eventKey, continues, option: 0 });
  const at = (key: string, optionIndex: number, chain?: ChainRef) => ({ key, label: key, option: '', optionIndex, ...(chain ? { chain } : {}) });
  const stage = (key: string, n: number, ...exits: ReturnType<typeof exit>[]): ChainRef => ({ key, stage: n, pReach: 1, ...(exits.length ? { exits } : {}) });
  const make = (key: number, isTarget: boolean, events: WishlistEvent[], reached?: WishlistEvent[]): WishlistEntry =>
    ({ ...optionEntry(key, [], isTarget), gated: true, events, ...(reached ? { reached } : {}) });

  const full = [...[1, 2, 3, 4, 5].map((k) => make(k, true, [at(`e${k}`, 1)])), make(7, true, [at('e7', 0)]), make(6, true, [at('e6', 1)]), make(101, false, [at('e7', 1)])];
  assert.deepEqual(brief(arrangePriorities(full, [], 6).extras[0]!.status), { kind: 'blocked', by: 7 },
    'with the list full, the extra on target 7\'s event is blocked by 7, not by target 6, which listing 7 would push out');

  const ends = exit('s3', 3, [1, 0]);
  const swapOff = [make(1, true, [at('a', 1)]), make(2, true, [at('b', 1)]), make(3, true, [at('s2', 0, stage('c', 2))]),
    make(101, false, [at('s4', 1, stage('c', 4, ends))]), make(103, false, [at('s2', 1, stage('c', 2)), at('s3', 1, stage('c', 3))])];
  assert.deepEqual(arrangePriorities(swapOff, [101], 3).extras.find((x) => x.entry.key === 103)?.status, { kind: 'full', lists: [3], free: 0 },
    'an extra ending the chain before an added extra is not offered as a swap when it would also need target 3 listed and the list is full');

  const needing = (n: number, from: number) => Array.from({ length: n }, (_, i) => make(from + i, true, [at(`n${i}`, 1)]));
  const crowded = arrangePriorities([...needing(10, 1), make(20, true, [at('A', 0)]), make(21, true, [at('B', 0), at('A', 2)]), make(101, false, [at('X', 1), at('B', 2)])], [], 10);
  assert.deepEqual(crowded.extras[0]!.status, { kind: 'full', lists: [21], free: 0 }, 'an extra that needs target 21 listed, which in turn needs 20, is full, not blocked');
  const pushing = [...needing(8, 10), make(1, true, [at('e4', 0)]), make(101, false, [at('e2', 0), { ...at('e1', 2), defaultIndex: 1 }]),
    make(103, false, [{ ...at('e1', 0), defaultIndex: 1 }, at('e4', 1)]), make(104, false, [at('e0', 2)])];
  const pushed = arrangePriorities(pushing, [101, 104], 10).extras.find((x) => x.entry.key === 103)?.status;
  assert.ok(pushed?.kind === 'swap' && pushed.with === 101);
  assert.deepEqual(arrangePriorities(pushing, editedInput({ targets: [], addedExtras: [101, 104] }, pushed.edit).addedExtras, 10).listed.slice(-2).map((w) => w.key), [1, 103],
    'a swap that pushes another listed extra off the full list is offered');
  const sameOption = arrangePriorities([make(1, true, [at('F', 2)]), make(101, false, [at('E', 1)]), make(102, false, [at('E', 2), at('F', 1)]), make(103, false, [at('F', 1)])], [101, 103]);
  const swapIn = sameOption.extras.find((x) => x.entry.key === 102)!.status;
  assert.ok(swapIn.kind === 'swap' && swapIn.with === 101);
  assert.deepEqual(swapIn.edit, { kind: 'extras', remove: [101], add: 102, at: 101 }, 'an added extra on the same option of the incoming extra\'s event stays');

  const exitA = exit('A1', 1, [1, 0]), exitB = exit('B1', 1, [1, 0]);
  const reaches = [make(1, true, [at('A2', 1, stage('A', 2, exitA)), at('B2', 1, stage('B', 2, exitB))]), make(2, true, [at('A1', 1, stage('A', 1))], [at('B2', 0, stage('B', 2, exitB))])];
  assert.deepEqual(arrangePriorities(reaches, []).unlisted.map((u) => [u.entry.key, u.reason, u.by, u.chain ?? null]), [[2, 'lost', 1, 'ends']],
    'a target still reaching a chain event on every option is not named lost to that event\'s holder; its option would end the higher one\'s chain');
});

test('a skill on several options of one event is entered at the option the estimate steers to', () => {
  const a = resolveTarget(byName('Focus').id, data)!, b = byName('Lane Legerdemain').id;
  const at = (skillId: number, optionIndex: number): EventSource => ({ kind: 'random', skillId, gold: false, circle: false, pObtain: 0.5, isChoice: true, detail: '',
    event: { key: 'e', label: 'e', option: `option ${optionIndex + 1}`, optionIndex } });
  const sources = [at(a.id, 1), at(a.id, 0)];
  const events = steeredEvents(sources, a, settings);
  const kept = pruneConflicts(new Map([[a.id, sources]]), [a.id], [], settings, [a]).map.get(a.id)!;
  assert.deepEqual(events.map((e) => e.optionIndex), (kept as EventSource[]).map((s) => s.event.optionIndex), 'the panel and the estimate pick the same option of a tie');
  const list = arrangePriorities([{ ...targetEntry(a, 'preferred', 1), events }, { ...entry(b, 1), events: [at(b, 1).event] }], []);
  assert.notEqual(list.extras[0]!.status.kind, 'anyway', 'a skill on the other option does not come with it');
});

test('the scenario skill event defaults to its unaffiliated option, which an unsteered run takes', () => {
  const options = scenarioOptions(data, settings, new Set());
  const lane = must(options.find((o) => o.skillId === byName('Lane Legerdemain').id));
  assert.ok(options.every((o) => o.event.defaultIndex === lane.event.optionIndex));
  const target = resolveTarget(byName('Focus').id, data)!;
  const plan = planRun({ ...empty, targets: [{ id: target.id, role: 'preferred', stars: 2, priority: 0 }], traineeCardId: sw.cardId }, settings, inventory, data, { search: false });
  assert.ok(plan.priorities.listed.some((w) => w.events.some((e) => e.key === lane.event.key)), 'Focus is not on the default option, so it is listed to steer the event');
});

test("planRun: the goal's priorities decide a shared event; arranging the list does not; an extra never takes an event from a listed target", () => {
  const groundwork = resolveTarget(201601, data)!;
  const focus = resolveTarget(byName('Focus').id, data)!;
  const falcon = must(data.cards.find((c) => c.charName === 'Smart Falcon' && c.rarity === 'SSR' && c.type === 'power'));
  const targets = (groundworkPriority: number, focusPriority: number) => [{ id: groundwork.id, role: 'preferred' as const, stars: 2, priority: groundworkPriority }, { id: focus.id, role: 'preferred' as const, stars: 2, priority: focusPriority }];
  const a = planRun({ ...empty, targets: targets(0, 1), pinnedIds: [falcon.id] }, settings, inventory, data);
  const b = planRun({ ...empty, targets: targets(1, 0), pinnedIds: [falcon.id] }, settings, inventory, data);
  const c = planRun({ ...empty, targets: targets(0, 1), pinnedIds: [falcon.id], addedExtras: [focus.id, groundwork.id] }, settings, inventory, data);
  const takesFalcon = (p: typeof a, t: Target) => p.deckResult.coverage.get(t.id)!.some((s) => s.isChoice && s.event.key.startsWith(`${falcon.id}:chain`));
  assert.ok(takesFalcon(a, groundwork) && !takesFalcon(a, focus), 'Groundwork ranks first and is option 1 of the chain event');
  assert.ok(takesFalcon(b, focus) && !takesFalcon(b, groundwork), 'Focus ranks first and steers the event to its option');
  assert.ok(takesFalcon(c, groundwork) && !takesFalcon(c, focus), 'naming targets among the added extras is not an input');
  // Lane Legerdemain shares the scenario event with Focus; added, it still cannot take the event from the target
  const lane = byName('Lane Legerdemain');
  const fixed: RunInput = { ...empty, targets: [{ id: focus.id, role: 'preferred', stars: 2, priority: 0 }], traineeCardId: sw.cardId, addedExtras: [lane.id] };
  // No search: the scenario event and the list order do not depend on the best deck.
  const plan = planRun(fixed, settings, inventory, data, { search: false });
  assert.ok(!plan.deckResult.conflicts.some((e) => e.eventKey.startsWith('scenario:') && e.taken.skillId === lane.id), 'Lane Legerdemain cannot take the scenario event');
  assert.ok(plan.deckResult.coverage.get(focus.id)!.some((s) => s.kind === 'scenario'), 'Focus keeps the scenario event');
  assert.equal(plan.priorities.extras.find((x) => x.entry.key === lane.id)?.status.kind, 'blocked', 'Lane Legerdemain is blocked by Focus');
  assert.ok(!plan.priorities.listed.some((w) => w.key === lane.id));
});

test('planRun: empty run input with owned cards still builds a full deck; the trainee, lineage and inventory shape the result', () => {
  // No search: the shape of the plan, not the best deck, is under test.
  const plan = planRun(empty, settings, inventory, data, { search: false });
  assert.equal(plan.trainee, null);
  assert.equal(plan.deckResult.deck.length, 6);
  assert.equal(plan.deckResult.deck.filter((d) => d.borrowed).length, 1);
  assert.ok(plan.priorities.listed.length <= 10, `the list has ${plan.priorities.listed.length} entries`);
  assert.equal(plan.ranking.length, data.cards.length);
  assert.ok(plan.rank.pSS >= 0 && plan.rank.pSS <= 1, 'P(SS) is a probability');
  const corner = resolveTarget(200352, data)!;
  const input: RunInput = { ...empty, traineeCardId: sw.cardId, traineeStars: 3, targets: [corner.id].map((id) => ({ id, role: 'preferred' as const, stars: 2, priority: 0 })), targetLineage: { [corner.id]: [3, 0, 0, 0, 0, 0] }, pinnedIds: [30052] };
  const withTrainee = planRun(input, settings, inventory, data, { search: false });
  assert.equal(withTrainee.trainee?.name, 'Special Week');
  assert.ok(withTrainee.deckResult.deck.some((d) => d.card.id === 30052), 'pinned Light Hello is in the deck');
  assert.ok(!withTrainee.deckResult.deck.some((d) => d.card.charId === sw.charId), "the trainee's own cards are excluded");
  assert.ok((withTrainee.existing.sources.get(corner.id) ?? []).some((s) => s.kind === 'lineage'), 'the lineage source is present for the target');
  // Hold the deck fixed: reoptimizing can trade this preferred spark for a stronger combined goal.
  const selection = withTrainee.deckResult.deck.map((d) => ({ id: d.card.id, lb: d.lb, borrowed: d.borrowed }));
  const withoutLineage = planRun({ ...input, targetLineage: {} }, settings, inventory, data, { selection });
  assert.deepEqual(withoutLineage.deckResult.deck.map((d) => d.card.id), selection.map((d) => d.id));
  assert.ok((withTrainee.deckResult.sparks.get(corner.id) ?? 0) > (withoutLineage.deckResult.sparks.get(corner.id) ?? 0), 'lineage raises the spark chance for the same deck');
  const unowned = planRun({ ...empty, pinnedIds: [30052] }, settings, { ...inventory, '30052': null }, data, { search: false });
  assert.ok(!unowned.deckResult.deck.some((d) => d.card.id === 30052 && !d.borrowed), 'an unowned pin is skipped');
  assert.ok(unowned.unowned.has(30052) && unowned.ranking.some((r) => r.card.id === 30052), 'still shown in the ranking: the model retains unowned cards for the UI visibility filter');
});

test('ignored cards are never suggested: not for an owned slot, not as the borrow, not even when pinned', () => {
  const input: RunInput = { ...structuredClone(empty), traineeCardId: sw.cardId, targets: [{ id: 200352, role: 'preferred', stars: 2, priority: 0 }] };
  const base = planRun(input, settings, inventory, data, { search: false });
  const owned = must(base.deckResult.deck.find((e) => !e.borrowed), 'an owned deck card');
  const borrowed = must(base.deckResult.deck.find((e) => e.borrowed), 'the borrowed deck card');
  const ignoredIds = [owned.card.id, borrowed.card.id];
  const without = planRun({ ...input, ignoredIds }, settings, inventory, data, { search: false });
  assert.deepEqual(without.ignoredIds, ignoredIds);
  assert.ok(without.deckResult.deck.every((e) => !ignoredIds.includes(e.card.id)), 'both ignored cards leave the deck');
  assert.equal(without.deckResult.deck.length, base.deckResult.deck.length, 'the deck is refilled');
  assert.ok(without.ranking.some((r) => r.card.id === owned.card.id), 'an ignored card is still ranked, so it can be un-ignored there');
  const pinnedToo = planRun({ ...input, ignoredIds, pinnedIds: [...input.pinnedIds, owned.card.id] }, settings, inventory, data, { search: false });
  assert.ok(!pinnedToo.deckResult.deck.some((e) => e.card.id === owned.card.id), 'ignoring wins over a stale pin');
  assert.ok(!pinnedToo.pinnedIds.includes(owned.card.id) && !pinnedToo.deckResult.steps.some((s) => s.includes('pinned but not chosen')), 'an ignored pin is not reported as a pin the search dropped');
  const previous = base.deckResult.deck.map((e) => ({ id: e.card.id, lb: e.lb, borrowed: e.borrowed }));
  const retained = planRun({ ...input, ignoredIds: [owned.card.id] }, settings, inventory, data, { previous, search: false });
  assert.ok(!retained.deckResult.deck.some((e) => e.card.id === owned.card.id), 'a retained deck cannot keep an ignored card');
  const goalInput: RunInput = { ...input, goal: { ...input.goal, blueStats: ['speed'] } };
  assert.equal(isLegalRunSelection(previous, goalInput, settings, inventory, data), true);
  assert.equal(isLegalRunSelection(previous, { ...goalInput, ignoredIds: [owned.card.id] }, settings, inventory, data), false, 'a saved recommendation with an ignored card is discarded');
  assert.equal(isLegalRunSelection(previous, { ...goalInput, ignoredIds: [borrowed.card.id] }, settings, inventory, data), false, 'the borrow cannot be an ignored card either');
  assert.equal(isLegalRunSelection(previous, { ...goalInput, ignoredIds: [99999999] }, settings, inventory, data), true, 'an ignored id missing from the data changes nothing');
  // allowing ignored cards in the friend's slot keeps them out of the owned slots only
  const lenient = { ...goalInput, ignoredIds, borrowIgnored: true };
  assert.equal(isLegalRunSelection(previous, lenient, settings, inventory, data), false, 'the owned ignored card still disqualifies the deck');
  assert.equal(isLegalRunSelection(previous, { ...lenient, ignoredIds: [borrowed.card.id] }, settings, inventory, data), true, 'the borrow may be an ignored card');
  const borrowable = planRun({ ...input, ignoredIds, borrowIgnored: true }, settings, inventory, data, { previous, search: false });
  assert.ok(!borrowable.deckResult.deck.some((e) => e.card.id === owned.card.id), 'the ignored owned card leaves the deck');
  assert.ok(borrowable.deckResult.deck.some((e) => e.card.id === borrowed.card.id && e.borrowed), 'the ignored borrow stays');
});

test('retained decks update estimates and limit breaks, but cannot bypass ownership, pins or trainee exclusion', () => {
  const input = { ...structuredClone(empty), traineeCardId: sw.cardId };
  const initial = planRun(input, settings, inventory, data, { search: false });
  const previous = initial.deckResult.deck.map((e) => ({ id: e.card.id, lb: e.lb, borrowed: e.borrowed }));
  const edited = { ...input, goal: { ...input.goal, pink: [{ aptitude: 'any' as const, stars: 3 }] } };
  const retained = planRun(edited, settings, inventory, data, { previous, search: false });
  const explicit = planRun(edited, settings, inventory, data, { selection: previous, search: false });
  assert.deepEqual(retained.deckResult.deck.map((e) => e.card.id), previous.map((e) => e.id));
  assert.deepEqual(retained.goalEstimate, explicit.goalEstimate, 'retention evaluates the latest goal');
  assert.notDeepEqual(retained.goalEstimate, initial.goalEstimate);
  const owned = must(previous.find((e) => !e.borrowed));
  const lower = planRun(input, settings, { ...inventory, [owned.id]: 0 }, data, { previous, search: false });
  assert.equal(lower.deckResult.deck.find((e) => e.card.id === owned.id && !e.borrowed)?.lb, 0);
  const unowned = planRun(input, settings, { ...inventory, [owned.id]: null }, data, { previous, search: false });
  assert.ok(!unowned.deckResult.deck.some((e) => e.card.id === owned.id && !e.borrowed), 'a card marked not owned leaves the owned slots');
  const pin = must(data.cards.find((c) => c.charId !== sw.charId && !previous.some((e) => e.id === c.id)));
  const pinned = planRun({ ...input, pinnedIds: [pin.id] }, settings, inventory, data, { previous, search: false });
  assert.ok(pinned.deckResult.deck.some((e) => e.card.id === pin.id), 'a new pin joins the retained deck');
  const nextTrainee = must(data.characters.find((c) => previous.some((e) => must(data.cardById.get(e.id)).charId === c.charId)));
  const changed = planRun({ ...input, traineeCardId: nextTrainee.cardId }, settings, inventory, data, { previous, search: false });
  assert.ok(changed.deckResult.deck.every((e) => e.card.charId !== nextTrainee.charId), "the new trainee's own character leaves the deck");
  const incomplete = planRun(input, settings, Object.fromEntries(data.cards.map((c) => [c.id, null])), data, { previous, search: false });
  assert.ok(incomplete.issues.some((s) => s.includes('Incomplete deck')), 'an empty inventory reports an incomplete deck');
  assert.ok(incomplete.deckResult.deck.every((e) => e.borrowed), 'only the borrowed card remains');
});

test('partial input still builds for new white targets when a full goal search cannot run', () => {
  const initial = planRun(empty, settings, inventory, data, { search: false });
  const previous = initial.deckResult.deck.map((e) => ({ id: e.card.id, lb: e.lb, borrowed: e.borrowed }));
  const target = resolveTarget(200352, data)!;
  const input = { ...empty, targets: [{ id: target.id, role: 'required' as const, stars: 2, priority: 0 as const }] };
  const partial = planRun(input, settings, inventory, data, { previous, search: false });
  const expected = planRun(input, settings, inventory, data, { search: false });
  assert.deepEqual(partial.deckResult.deck.map((e) => e.card.id), expected.deckResult.deck.map((e) => e.card.id));
  assert.ok(partial.deckResult.sparks.get(target.id)! > 0, 'white target coverage remains useful without a trainee');
});

test('contested required targets use shared outcome probability instead of multiplied marginals', () => {
  const a = 201601, b = 200432;
  const selection = [30028, 30052, 20031, 20005, 30017, 30078].map((id, i) => ({ id, lb: 4, borrowed: i === 5 }));
  const cards = selection.map(({ id }, i) => ({ ...data.cardById.get(id)!, hintSkills: [], eventSkills: i ? [] : [a, b],
    chainEvents: [], recreationEvents: [], specialEvents: [], randomEvents: i ? [] : [{ kind: 'random' as const, index: 1, choices: [
      { outcomes: [[{ t: 'sk', d: a }], [{ t: 'sk', d: b }]] },
      { outcomes: [[{ t: 'sk', d: b }], [{ t: 'sk', d: b }], [{ t: 'sk', d: b }], [], []] },
      { outcomes: [[]] },
    ] }] }));
  const trainee = { ...sw, innateSkills: [], awakeningSkills: [], eventSkills: [a], events: [
    { kind: 'story' as const, index: 1, choices: [{ outcomes: [[{ t: 'sk', d: a }]] }] },
  ] };
  const fixture = { ...data, cards, cardById: new Map(cards.map((c) => [c.id, c])), scenarioEvents: [], charByCardId: new Map([[trainee.cardId, trainee]]) };
  const p = planRun({ ...empty, traineeCardId: trainee.cardId, targets: [a, b].map((id) => ({ id, role: 'required', stars: 1, priority: 0 })) },
    { ...settings, randomEventRate: 1, charStoryEventRate: .1 }, {}, fixture, { selection, search: false });
  // A-first: P(A)=.55, P(B)=.5, but both require the independent .1 story and the .5 B reward.
  // B-first: P(A)=.1, P(B)=.6, so both sparks occur with .1*.6*.2*.2 = .0024, above .002.
  assert.equal(p.priorities.listed[0]?.targetId, b, 'B-first has the better true joint chance despite the smaller product of marginals');
  assert.ok(Math.abs(p.goalEstimate.allAvailable - .06) < 1e-12);
});

test('initial deck: a borrow never takes the last owned character a slot needs; the legal-deck rules fill what the greedy build misses', () => {
  const trainee = must(data.charByCardId.get(100101));
  const onlyOwned = (ids: number[]) => Object.fromEntries(data.cards.map((c) => [String(c.id), ids.includes(c.id) ? 4 : null]));
  const fiveCharacters = [30078, 30052, 20005, 30045, 30074];
  const input = { ...empty, traineeCardId: trainee.cardId };
  const plan = planRun(input, settings, onlyOwned(fiveCharacters), data, { search: false });
  assert.deepEqual(plan.issues, [], 'five owned characters and any borrow make a legal deck');
  assert.deepEqual(plan.deckResult.deck.filter((d) => !d.borrowed).map((d) => d.card.id).sort(), fiveCharacters.slice().sort());
  assert.equal(plan.deckResult.deck.filter((d) => d.borrowed).length, 1);
  assert.ok(planRun(input, settings, onlyOwned(fiveCharacters), data, { budget: 8 }).search, 'the search starts');
  // An unowned pin of an owned character makes the greedy build borrow it; the legal-deck rules still fill all six slots.
  const fuku = must(data.cardById.get(30078));
  const otherFuku = must(data.cards.find((c) => c.charId === fuku.charId && c.id !== fuku.id));
  const pinned = planRun({ ...input, pinnedIds: [otherFuku.id] }, settings, onlyOwned(fiveCharacters), data, { search: false });
  assert.deepEqual(pinned.issues, []);
  assert.equal(pinned.deckResult.deck.filter((d) => !d.borrowed).length, 5);

  // Small inventories built around the best borrow: the greedy build is complete exactly when a legal deck exists.
  const ctx = plan.ctx;
  const borrowPool = data.cards.map((card) => ({ card, lb: BORROWED_LB }));
  const best = must(buildDeck([], [], ctx, { pinnedIds: [], borrowPool }).deck.find((d) => d.borrowed)).card;
  const others = data.cards.filter((c) => c.charId !== trainee.charId && c.charId !== best.charId);
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let i = 0; i < 24; i++) {
    const owned = [best];
    const size = 4 + (i % 4); // five to eight cards, so some inventories have repeated characters
    while (owned.length < size) { const c = others[Math.floor(next() * others.length)]!; if (!owned.includes(c)) owned.push(c); }
    const pool = owned.map((card) => ({ card, lb: 4 }));
    const deck = buildDeck(pool, [], ctx, { pinnedIds: [], borrowPool }).deck;
    const legal = goalDeckConstraints({ owned: pool, borrows: borrowPool, pinnedIds: [], borrowFromAll: false, traineeId: trainee.charId }) !== null;
    assert.equal(deck.length === 6 && deck.filter((d) => d.borrowed).length === 1, legal, `inventory ${owned.map((c) => c.id).join(',')}`);
  }
});

test('worst-case target SP cost: a target the deck cannot give costs nothing, matching the purchase estimate', () => {
  const skill = must(data.skills.find((s) => isNormal(s) && s.cost && s.hintCards.length && !s.eventCards.length && !s.innateChars.length && !s.eventChars.length && !s.unreleasedEn && !s.name.includes('◎')));
  const trainee = must(data.charByCardId.get(100101));
  const used = new Set([trainee.charId]);
  const selection = data.cards.filter((c) => !skill.hintCards.includes(c.id) && !used.has(c.charId) && used.add(c.charId)).slice(0, 6).map((c, i) => ({ id: c.id, lb: 4, borrowed: i === 0 }));
  const plan = planRun({ ...empty, traineeCardId: trainee.cardId, targets: [{ id: skill.id, role: 'preferred', stars: 1, priority: 0 }] }, settings, inventory, data, { selection, search: false });
  assert.equal(plan.deckResult.coverage.get(skill.id)?.length ?? 0, 0, 'no card in the deck hints the skill');
  assert.equal(plan.spCost.total, 0);
  assert.deepEqual(plan.spCost, plan.purchases.goalCost);
});

const strongSticks = [30117, 30030, 30019, 30109, 30016];
const superCreek = 30016, fukukitaru = 30078, lightHello = 30052;
const ownedAt4 = (ids: number[], extra: Record<number, number> = {}) => Object.fromEntries(data.cards.map((c) => [c.id, ids.includes(c.id) ? 4 : extra[c.id] ?? null]));
const linkedIds = (scenarioId: number) => data.cards.filter((c) => c.charId === SCENARIO_LINK_CHAR[scenarioId]).map((c) => c.id);
const statTotal = (plan: ReturnType<typeof planRun>) => plan.finalMean.reduce((a, b) => a + b, 0);
const noLinkedNote = (scenarioId: number) => `No ${SCENARIO_NAME[scenarioId]} linked card is in the deck`;
const linkedChosenNote = (scenarioId: number) => `with this ${SCENARIO_NAME[scenarioId]} linked card no card is estimated at`;
const linkedEntry = (plan: ReturnType<typeof planRun>, scenarioId: number) => must(plan.deckResult.deck.find((d) => linkedIds(scenarioId).includes(d.card.id)), `a linked card in ${plan.deckResult.deck.map((d) => d.card.name).join(', ')}`);

for (const scenarioId of [OUR_GRAND_CONCERT, GRANDMASTERS]) {
  const scenario = { ...settings, scenarioId };
  test(`${SCENARIO_NAME[scenarioId]}: without a full search, the suggested deck borrows the linked card when none is owned`, () => {
    const noBlue = { ...empty, traineeCardId: 102001, traineeStars: 4, goal: { ...structuredClone(DEFAULT_GOAL), blueStats: [] } };
    for (const input of [empty, noBlue]) {
      const plan = planRun(input, scenario, ownedAt4(strongSticks), data);
      assert.equal(plan.search, null);
      const linked = linkedEntry(plan, scenarioId);
      assert.ok(linked.borrowed && linked.lb === BORROWED_LB);
      assert.ok(plan.deckResult.steps.some((s) => s.startsWith(linked.card.name) && s.includes(linkedChosenNote(scenarioId))), plan.deckResult.steps.join('\n'));
      assert.ok(!plan.deckResult.steps.some((s) => s.startsWith(noLinkedNote(scenarioId))));
    }
  });

  test(`${SCENARIO_NAME[scenarioId]}: borrowing the linked card frees the slot of the card the build would borrow for its owned copy`, () => {
    const plan = planRun(empty, scenario, ownedAt4([...strongSticks, fukukitaru]), data);
    assert.ok(linkedEntry(plan, scenarioId).borrowed);
    assert.ok(plan.deckResult.deck.some((d) => d.card.id === fukukitaru && !d.borrowed), plan.deckResult.deck.map((d) => d.card.name).join(', '));
  });

  test(`${SCENARIO_NAME[scenarioId]}: an incomplete deck borrows the linked card too`, () => {
    const plan = planRun(empty, scenario, ownedAt4(strongSticks.slice(0, 3)), data);
    assert.equal(plan.issues.length, 1, 'the deck is reported incomplete');
    assert.ok(linkedEntry(plan, scenarioId).borrowed);
  });

  test(`${SCENARIO_NAME[scenarioId]}: an ignored linked card stays out of the suggested deck, owned or borrowed, and the deck says it has none`, () => {
    const owningAll = ownedAt4([...strongSticks, ...linkedIds(scenarioId)]);
    for (const inventory of [ownedAt4(strongSticks), owningAll]) {
      const plan = planRun({ ...empty, ignoredIds: linkedIds(scenarioId) }, scenario, inventory, data);
      assert.ok(!hasLinkedCard(plan.deckResult.deck, scenario));
      assert.ok(plan.deckResult.steps.some((s) => s.startsWith(noLinkedNote(scenarioId))));
    }
    const borrowIgnored = planRun({ ...empty, ignoredIds: linkedIds(scenarioId), borrowIgnored: true }, scenario, owningAll, data);
    assert.ok(linkedEntry(borrowIgnored, scenarioId).borrowed, 'an ignored card can still be borrowed when the user allows it');
  });

  test(`${SCENARIO_NAME[scenarioId]}: a pinned borrow keeps the friend's slot when no linked card is owned`, () => {
    const plan = planRun({ ...empty, pinnedIds: [fukukitaru] }, scenario, ownedAt4(strongSticks), data);
    assert.ok(plan.deckResult.deck.some((d) => d.card.id === fukukitaru && d.borrowed));
    assert.ok(!hasLinkedCard(plan.deckResult.deck, scenario));
    assert.ok(plan.deckResult.steps.some((s) => s.startsWith(noLinkedNote(scenarioId))));
  });
}

test('an owned linked card replaces the weakest owned card, and a pinned card keeps its slot', () => {
  const inventory = ownedAt4(strongSticks, { [lightHello]: 2 });
  const plan = planRun(empty, settings, inventory, data);
  const deck = plan.deckResult.deck;
  assert.ok(deck.some((d) => d.card.id === lightHello && d.lb === 2 && !d.borrowed), deck.map((d) => d.card.name).join(', '));
  assert.ok(!deck.some((d) => d.card.id === superCreek));
  const withoutLinked = planRun(empty, settings, inventory, data, { selection: deck.map((d) => ({ id: d.card.id === lightHello ? superCreek : d.card.id, lb: d.card.id === lightHello ? 4 : d.lb, borrowed: !!d.borrowed })) });
  assert.ok(statTotal(plan) > statTotal(withoutLinked) + 300 && plan.pred.sp > withoutLinked.pred.sp + 300, 'the linked card is worth its slot by the prediction');
  const pinned = planRun({ ...empty, pinnedIds: [superCreek] }, settings, inventory, data).deckResult.deck;
  assert.ok(pinned.some((d) => d.card.id === superCreek));
  assert.ok(pinned.some((d) => d.card.id === lightHello && !d.borrowed), 'Light Hello takes an unpinned slot');
});

test('a pinned borrow keeps the friend\'s slot from a pinned linked card, and an owned linked card takes an owned slot', () => {
  const kitasanBlack = 30028, lightHelloR = 10083;
  const plan = planRun({ ...empty, pinnedIds: [lightHello, kitasanBlack] }, { ...settings, inventoryOverrides: { R: 4, SR: null, SSR: null } }, {}, data);
  const deck = plan.deckResult.deck;
  assert.ok(deck.some((d) => d.card.id === kitasanBlack && d.borrowed), deck.map((d) => d.card.name).join(', '));
  assert.ok(deck.some((d) => d.card.id === lightHelloR && !d.borrowed));
  assert.ok(plan.deckResult.steps.includes(`${must(data.cardById.get(lightHello)).name} (LB4), not owned: pinned but not chosen, the friend's slot went to ${must(data.cardById.get(kitasanBlack)).name}`), plan.deckResult.steps.join('\n'));
});

test('a linked card that would cost expected sparks is left out, and the deck says what it would cost', () => {
  const targets = ['Speed Eater', 'Final Push', 'Slipstream'].map((n) => ({ id: byName(n).id, role: 'preferred' as const, stars: 2, priority: 0 }));
  const plan = planRun({ ...empty, targets }, settings, inventory, data);
  assert.ok(!hasLinkedCard(plan.deckResult.deck, settings));
  assert.ok(plan.deckResult.steps.some((s) => /linked|Light Hello/.test(s) && /not chosen, since the deck with it would change this one by −\d+\.\d% expected sparks, \+\d+ focus-weighted stats/.test(s)), plan.deckResult.steps.join('\n'));
  assert.ok(plan.deckResult.steps.some((s) => s.startsWith(noLinkedNote(OUR_GRAND_CONCERT))));
});

test('the legal-deck fallback borrows the linked card when the deck is better with it', () => {
  const fiveCharacters = [fukukitaru, 30117, 20005, 30045, 30074];
  const otherFuku = must(data.cards.find((c) => c.charId === must(data.cardById.get(fukukitaru)).charId && c.id !== fukukitaru));
  const plan = planRun({ ...empty, traineeCardId: 100101, pinnedIds: [otherFuku.id] }, settings, ownedAt4(fiveCharacters), data, { search: false });
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.deckResult.steps[0], 'The greedy build left a slot empty, so this deck is a legal combination of your cards with a linked card.', plan.deckResult.steps.join('\n'));
  const linked = linkedEntry(plan, OUR_GRAND_CONCERT);
  assert.ok(linked.borrowed && linked.card.id === lightHello, 'the best of the linked borrows');
  assert.ok(plan.deckResult.steps.some((s) => s.includes(linkedChosenNote(OUR_GRAND_CONCERT))));
});

test('a spark loss below 0.1% that keeps the linked card out is still named in the note', () => {
  const focus = { id: byName('Focus').id, role: 'preferred' as const, stars: 2, priority: 0 };
  const scenario = { ...settings, scenarioId: GRANDMASTERS };
  const plan = planRun({ ...empty, targets: [focus] }, scenario, inventory, data);
  assert.ok(!hasLinkedCard(plan.deckResult.deck, scenario));
  assert.ok(plan.deckResult.steps.some((s) => /not chosen, since the deck with it would change this one by −(<0\.1|\d+\.\d)% expected sparks/.test(s)), plan.deckResult.steps.join('\n'));
});

test('an owned linked card at a low LB is noted as placed when the build then borrows its LB4 copy', () => {
  const plan = planRun(empty, settings, ownedAt4([...strongSticks, fukukitaru, 30028, 30020], { [lightHello]: 1 }), data);
  assert.ok(plan.deckResult.deck.some((d) => d.card.id === lightHello && d.borrowed && d.lb === BORROWED_LB));
  const name = must(data.cardById.get(lightHello)).name;
  assert.ok(plan.deckResult.steps.some((s) => s.startsWith(`${name} (LB1): ${linkedChosenNote(OUR_GRAND_CONCERT)}`)), plan.deckResult.steps.join('\n'));
  assert.ok(plan.deckResult.steps.some((s) => s.startsWith(`Borrow ${name} (LB4) instead of your own copy at LB1`)));
});

test('the legal-deck fallback keeps the pin the first legal combination kept', () => {
  const fiveCharacters = [fukukitaru, 30117, 20005, 30045, 30074];
  const fukukitaruSr = 20016, silenceSuzukaR = 10002;
  const plan = planRun({ ...empty, traineeCardId: 100101, pinnedIds: [fukukitaruSr, silenceSuzukaR, lightHello] }, settings, ownedAt4(fiveCharacters), data, { search: false });
  assert.ok(plan.deckResult.deck.some((d) => d.card.id === silenceSuzukaR && d.borrowed), plan.deckResult.deck.map((d) => d.card.name).join(', '));
  assert.equal(plan.deckResult.steps[0], 'The greedy build left a slot empty, so this deck is the first legal combination of your cards.');
  assert.ok(plan.deckResult.steps.some((s) => s.startsWith(noLinkedNote(OUR_GRAND_CONCERT))));
});

test('a pinned linked card whose owned copy finds no owned slot is borrowed, and the steps say so instead of skipping it', () => {
  const plan = planRun({ ...empty, pinnedIds: [...strongSticks, lightHello], borrowFromAll: true }, settings, ownedAt4(strongSticks, { [lightHello]: 0 }), data);
  assert.ok(plan.deckResult.deck.some((d) => d.card.id === lightHello && d.borrowed && d.lb === BORROWED_LB));
  const name = must(data.cardById.get(lightHello)).name;
  const about = plan.deckResult.steps.filter((s) => s.startsWith(name));
  assert.equal(about.length, 1, about.join('\n'));
  assert.ok(about[0]!.startsWith(`${name} (LB4), borrowed: your own copy at LB0 has no owned slot left, so this copy is borrowed; ${linkedChosenNote(OUR_GRAND_CONCERT)}`), about.join("\n"));
});

test("without a trainee, the linked card's stat gain in its note is the gain each deck's own fans give", () => {
  const naritaTopRoad = 30086;
  const owned = [naritaTopRoad, 30030, 30019, 30109, superCreek];
  const plan = planRun({ ...empty, pinnedIds: [naritaTopRoad] }, settings, ownedAt4(owned), data);
  const without = planRun({ ...empty, pinnedIds: [naritaTopRoad], ignoredIds: linkedIds(OUR_GRAND_CONCERT) }, settings, ownedAt4(owned), data);
  assert.ok(hasLinkedCard(plan.deckResult.deck, settings) && !hasLinkedCard(without.deckResult.deck, settings));
  const gain = deckStatPower(plan.deckResult.deck, plan.ctx) - deckStatPower(without.deckResult.deck, without.ctx);
  assert.ok(plan.deckResult.steps.some((s) => s.includes(`(+${gain.toFixed(0)} focus-weighted stats over the deck without it)`)), `${gain}\n${plan.deckResult.steps.join('\n')}`);
});

const preferredTargets = (names: string[]) => names.map((n) => ({ id: byName(n).id, role: 'preferred' as const, stars: 2, priority: 0 }));
for (const [scenarioId, names] of [[OUR_GRAND_CONCERT, ['Speed Eater', 'Final Push', 'Slipstream']], [GRANDMASTERS, ['Focus']]] as const) {
  test(`${SCENARIO_NAME[scenarioId]}: with a trainee, the parent goal chance decides for the linked card even when it costs expected sparks`, () => {
    const scenario = { ...settings, scenarioId };
    const input = { ...empty, targets: preferredTargets([...names]) };
    assert.ok(!hasLinkedCard(planRun(input, scenario, inventory, data).deckResult.deck, scenario), 'without a trainee the builder keeps the sparks');
    const plan = planRun({ ...input, traineeCardId: 100101 }, scenario, inventory, data, { search: false });
    const linked = linkedEntry(plan, scenarioId);
    const note = must(plan.deckResult.steps.find((s) => s.startsWith(linked.card.name)));
    const [, withIt, without] = must(/parent goal chance ([\d.]+)% against ([\d.]+)% without it/.exec(note), note);
    assert.ok(Number(withIt) > Number(without), note);
  });
}

test('between two linked cards whose parent goal chances count as equal, the one with more stats is suggested and found', () => {
  const [rare, strong] = [10083, 30052];
  const input = { ...empty, traineeCardId: sw.cardId };
  const chance = (pinnedIds: number[]) => must(planRun({ ...input, pinnedIds }, settings, inventory, data, { search: false }).goalEstimate.probability);
  const [withRare, withStrong] = [chance([rare]), chance([strong])];
  assert.ok(withRare > withStrong && withRare - withStrong < 0.001, `the weaker card's chance is ahead by less than 0.1 points: ${withRare} against ${withStrong}`);
  const has = (plan: ReturnType<typeof planRun>, id: number) => plan.deckResult.deck.some((d) => d.card.id === id);
  const suggested = planRun(input, settings, inventory, data, { search: false });
  assert.ok(has(suggested, strong) && !has(suggested, rare), suggested.deckResult.steps.join('\n'));
  const note = must(suggested.deckResult.steps.find((s) => s.startsWith(must(data.cardById.get(strong)).name)), suggested.deckResult.steps.join('\n'));
  assert.ok(note.includes(`; picked over ${must(data.cardById.get(rare)).name} for its stats, since their chances count as equal`), note);
  assert.ok(!/so stats decide/.test(note), `the chance, not stats, separates the linked deck from the one without it: ${note}`);
  const found = planRun(input, settings, inventory, data, { budget: 1 });
  assert.ok(has(found, strong) && !has(found, rare), found.deckResult.steps.join('\n'));
});

test('with a trainee, the parent goal chance can keep the linked card out, and the deck says so', () => {
  const required = ['Speed Eater', 'Final Push', 'Slipstream'].map((n) => ({ id: byName(n).id, role: 'required' as const, stars: 2, priority: 0 }));
  const plan = planRun({ ...empty, traineeCardId: 100101, targets: required }, settings, inventory, data, { search: false });
  assert.ok(!hasLinkedCard(plan.deckResult.deck, settings));
  assert.ok(plan.deckResult.steps.some((s) => /: not chosen, since the parent goal chance with it is [\d.]+% against [\d.]+% for this deck/.test(s)), plan.deckResult.steps.join('\n'));
  assert.ok(plan.deckResult.steps.some((s) => s.startsWith(noLinkedNote(OUR_GRAND_CONCERT))));
});

test('the searched deck is never below the suggested deck by the parent goal chance', () => {
  const input = { ...empty, traineeCardId: 100101, targets: preferredTargets(['Speed Eater', 'Final Push', 'Slipstream']) };
  const suggested = planRun(input, settings, inventory, data, { search: false });
  const searched = planRun(input, settings, inventory, data, { budget: 1 });
  assert.ok(searched.search);
  assert.ok(must(searched.goalEstimate.probability) >= must(suggested.goalEstimate.probability) * (1 - settings.goalTieTolerance) - 1e-12);
});

test('without a goal estimate, a trainee leaves the choice to the builder: no blue-stat goal, or an incomplete deck', () => {
  const slipstream = { id: byName('Slipstream').id, role: 'required' as const, stars: 2, priority: 0 };
  const noBlue = planRun({ ...empty, traineeCardId: 100101, goal: { ...structuredClone(DEFAULT_GOAL), blueStats: [] }, targets: [slipstream] }, settings, inventory, data);
  const incomplete = planRun({ ...empty, traineeCardId: 100101 }, settings, ownedAt4(strongSticks.slice(0, 3)), data, { search: false });
  assert.equal(incomplete.issues.length, 1);
  for (const plan of [noBlue, incomplete]) {
    assert.ok(!plan.deckResult.steps.some((s) => s.includes('goal chance') || s.includes('goal parts')), plan.deckResult.steps.join('\n'));
    assert.ok(plan.deckResult.steps.some((s) => s.includes('focus-weighted stats over the deck without it') || s.includes('the deck with it would change this one by')), plan.deckResult.steps.join('\n'));
  }
});

test('the legal-deck fallback offers no linked deck when its first combination already has one', () => {
  const plan = planRun({ ...empty, pinnedIds: [10044] }, settings, ownedAt4([fukukitaru, 30117, 20005, 30045, lightHello]), data, { search: false });
  assert.ok(hasLinkedCard(plan.deckResult.deck, settings));
  assert.equal(plan.deckResult.steps[0], 'The greedy build left a slot empty, so this deck is the first legal combination of your cards.');
  assert.ok(!plan.deckResult.steps.some((s) => s.includes('not chosen, since')), plan.deckResult.steps.join('\n'));
});

test('the legal-deck fallback says when it keeps the first combination\'s pins', () => {
  const plan = planRun({ ...empty, traineeCardId: 100101, pinnedIds: [10044, 30117] }, settings, ownedAt4([fukukitaru, 30117, 20005, 30045, 30074]), data, { search: false });
  assert.equal(plan.deckResult.steps[0], 'The greedy build left a slot empty, so this deck is a legal combination of your cards with a linked card, keeping the pins of the first legal combination.', plan.deckResult.steps.join('\n'));
  assert.ok(plan.deckResult.deck.some((d) => d.card.id === 30117));
});

test('a goal note for part of the parent goal names how many parts it covers', () => {
  const goal = { ...structuredClone(DEFAULT_GOAL), pink: [{ aptitude: 'dirt' as const, stars: 3 as const }] };
  const plan = planRun({ ...empty, traineeCardId: 100101, goal }, settings, inventory, data, { search: false });
  assert.ok(plan.deckResult.steps.some((s) => /chance of meeting \d of \d parent goal parts/.test(s)), plan.deckResult.steps.join('\n'));
});

test('a deck option outside the bounded search can win on preferred sparks within the goal tolerance', () => {
  const scenario = { ...settings, scenarioId: GRANDMASTERS, focus: 'balanced' as const, goalTieTolerance: 0.03 };
  const input = { ...empty, traineeCardId: 100101, targets: preferredTargets(['Speed Eater', 'Final Push', 'Slipstream']) };
  const suggested = planRun(input, scenario, december2026.inventory, december2026.data, { search: false });
  const searched = planRun(input, scenario, december2026.inventory, december2026.data, { budget: 1 });
  const ids = (plan: ReturnType<typeof planRun>) => plan.deckResult.deck.map((d) => `${d.borrowed ? 'b' : 'o'}${d.card.id}@${d.lb}`).sort();
  assert.deepEqual(ids(searched), ids(suggested));
});

for (const scenarioId of [OUR_GRAND_CONCERT, GRANDMASTERS]) {
  test(`${SCENARIO_NAME[scenarioId]}: no step says a pinned card was not chosen when the deck then borrows it`, () => {
    const linked = linkedIds(scenarioId).at(-1)!;
    for (const lb of [0, 4]) {
      const plan = planRun({ ...empty, pinnedIds: [...strongSticks, linked], borrowFromAll: true }, { ...settings, scenarioId }, ownedAt4(strongSticks, { [linked]: lb }), data);
      assert.ok(plan.deckResult.deck.some((d) => d.card.id === linked && d.borrowed));
      const skipped = plan.deckResult.steps.filter((s) => s.includes('pinned but not chosen'));
      assert.deepEqual(skipped.filter((s) => plan.deckResult.deck.some((d) => s.startsWith(d.card.name))), [], plan.deckResult.steps.join('\n'));
    }
  });
}

test('the goal chance a linked-card note quotes for the deck shown is the one the page shows, added prioritized skills included', () => {
  const slipstream = { id: byName('Slipstream').id, role: 'required' as const, stars: 2, priority: 0 };
  const plan = planRun({ ...empty, traineeCardId: 100101, targets: [slipstream], addedExtras: [byName('Focus').id] }, settings, inventory, data, { search: false });
  const note = must(plan.deckResult.steps.find((s) => s.includes('parent goal chance')), plan.deckResult.steps.join('\n'));
  const [, first, second] = must(/parent goal chance (?:with it is )?([\d.]+)% against ([\d.]+)%/.exec(note), note);
  const quoted = hasLinkedCard(plan.deckResult.deck, settings) ? first! : second!;
  const digits = quoted.split('.')[1]?.length ?? 0;
  assert.equal(quoted, (must(plan.goalEstimate.probability) * 100).toFixed(digits), note);
});

test('the search starts from the deck without a linked card, so its exploration is the one it had before deck options', () => {
  const goal = { ...structuredClone(DEFAULT_GOAL), blueStats: ['wit' as const], blueStars: 3 as const };
  const plan = planRun({ ...empty, traineeCardId: 100101, goal }, { ...settings, focus: 'balanced', goalTieTolerance: 0 }, december2026.inventory, december2026.data, { budget: 1 });
  assert.equal(must(plan.search).screened, 1548);
});
