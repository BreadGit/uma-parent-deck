import { test } from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import { OUR_GRAND_CONCERT, SCENARIO_COMPLETION_SKILLS } from '../src/model/rules.ts';
import { evaluate, makeCtx } from '../src/model/deck.ts';
import { isGold } from '../src/types.ts';
import { decodeEventRoll, cardSourcesForTarget, combineSources, pruneConflicts, scenarioCompletionSources, resolveTarget, type EventSource, type SkillSource, type Target } from '../src/model/sparks.ts';
import { jointSkillForms, whiteGenerationMoments } from '../src/model/goal-skills.ts';

const data = loadData();
const settings = { ...DEFAULT_SETTINGS, scenarioId: OUR_GRAND_CONCERT, hintScale: 0, randomEventRate: 0 };
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);
const source = (skillId: number, roll: Parameters<typeof decodeEventRoll>[0], stage = 1): EventSource => ({
  kind: 'chain', skillId, gold: data.skillById.has(skillId) && isGold(data.skillById.get(skillId)!), circle: false,
  pObtain: roll.pFire / 2, isChoice: true, detail: 'Shared choice', roll: decodeEventRoll(roll, data, settings),
  event: { key: `test:chain:${stage}`, label: 'Shared choice', option: 'one', optionIndex: 0 },
  chain: { key: 'test:chain', stage, pReach: roll.pFire },
});
/** `priority` lists the target ids the prioritized list holds; null lists every target, while an empty list steers nothing. */
function check(targets: Target[], sources: Map<number, SkillSource[]>, priority: number[] | null) {
  const ctx = makeCtx({ data, settings, trainee: null, races: 20, totalTurns: 72, priority });
  const coverage = evaluate({ cards: [], chars: new Set(), sources }, targets, ctx);
  const joint = whiteGenerationMoments(jointSkillForms(targets, coverage.map, data), [], settings);
  targets.forEach((target, i) => {
    close(joint.available[i]!, combineSources(coverage.map.get(target.id)!).pAny);
    close(joint.each[i]!, coverage.sparks.get(target.id)!);
  });
  return joint;
}

test("Twin Turbo's chain reward is on its event's top option, so it counts whether or not the target is listed", () => {
  const card = must(data.cardById.get(30026)), target = resolveTarget(200532, data)!;
  const sources = cardSourcesForTarget(card, 4, target, 20, 72, data, settings);
  const listed = check([target], new Map([[target.id, sources]]), [target.id]);
  // Chain 3 comes in 12% of runs that do not end the chain earlier; the top options of chains 1 and 2 each end it in one
  // of two outcomes. Half its outcomes give gold (40%), half white (20%).
  const reach = .12 / 4;
  close(listed.available[0]!, reach);
  close(listed.each[0]!, reach * .5 * .4 + reach * .5 * .2);
  const unlisted = check([target], new Map([[target.id, sources]]), [200352]);
  close(unlisted.available[0]!, listed.available[0]!);
  close(unlisted.each[0]!, listed.each[0]!);
});

test('a shared reward gives both families, and a later chain stage guarantees the earlier ones', () => {
  const a = resolveTarget(200352, data)!, b = resolveTarget(201601, data)!, c = resolveTarget(201581, data)!;
  const roll = { pFire: .6, outcomes: [[{ t: 'sk', d: a.gold!.id }, { t: 'sk', d: b.id }], [{ t: 'sk', d: a.id }, { t: 'sk', d: b.id }]] };
  const later = source(c.id, { pFire: .2, outcomes: [[{ t: 'sk', d: c.id }]] }, 3);
  const bSource = { ...source(b.id, roll), pObtain: .6 };
  later.pObtain = .2;
  const joint = check([a, b, c], new Map([
    [a.id, [source(a.id, roll), source(a.gold!.id, roll)]], [b.id, [bSource]], [c.id, [later]],
  ]), null);
  close(joint.available[0]!, .6);
  close(joint.available[1]!, .6);
  close(joint.available[2]!, .2);
  // Reaching stage 3 guarantees stage 1, which always gives a (gold or white, half each) and b.
  close(joint.allAvailable, .2);
  close(joint.all, .2 * (.5 * .4 + .5 * .2) * .2 * .2);
});

test('simultaneous forms in one outcome count once at the best form', () => {
  const target = resolveTarget(200352, data)!;
  const roll = { pFire: .6, outcomes: [[{ t: 'sk', d: target.id }, { t: 'sk', d: target.gold!.id }]] };
  const sources = [target.id, target.gold!.id].map((id) => ({ ...source(id, roll), pObtain: .6 }));
  const joint = check([target], new Map([[target.id, sources]]), null);
  close(joint.available[0]!, .6);
  close(joint.each[0]!, .6 * .4);
});

test('an unlisted automatic event reward survives', () => {
  const target = resolveTarget(200352, data)!;
  const automatic = { ...source(target.id, { pFire: .6, outcomes: [[{ t: 'sk', d: target.id }]] }), pObtain: .6, isChoice: false };
  for (const priority of [[], [201601]]) {
    const result = check([target], new Map([[target.id, [automatic]]]), priority);
    close(result.available[0]!, .6);
    close(result.each[0]!, .6 * settings.whiteSparkRate);
  }
});

test('an event no listed skill steers gives its top option, and a choice there with it', () => {
  const a = resolveTarget(201601, data)!, b = resolveTarget(200352, data)!;
  const both = { pFire: .6, outcomes: [[{ t: 'sk', d: a.id }, { t: 'sk', d: b.id }]] };
  const onlyA = { pFire: .6, outcomes: [[{ t: 'sk', d: a.id }]] };
  const first = { ...source(a.id, both), pObtain: .6, isChoice: false };
  const second = { ...source(a.id, onlyA), pObtain: .6, isChoice: false, event: { ...first.event, optionIndex: 1 } };
  const choice = { ...source(b.id, both), pObtain: .6 };
  const coverage = pruneConflicts(new Map([[a.id, [first, second]], [b.id, [choice]]]), [999], [], settings, [a, b]).map;
  assert.deepEqual(coverage.get(a.id)!.map((s) => (s as EventSource).event.optionIndex), [0]);
  assert.equal(coverage.get(b.id)!.length, 1);
  const joint = whiteGenerationMoments(jointSkillForms([a, b], coverage, data), [], settings);
  close(joint.available[0]!, .6);
  close(joint.available[1]!, .6);
  const lower = { ...choice, event: { ...choice.event, optionIndex: 1 } };
  assert.equal(pruneConflicts(new Map([[a.id, [first, second]], [b.id, [lower]]]), [999], [], settings, [a, b]).map.get(b.id)!.length, 0, 'a lower option needs a listing');
});

test('the unlisted scenario completion reward retains its exclusive gold and white outcomes', () => {
  const target = resolveTarget(SCENARIO_COMPLETION_SKILLS[settings.scenarioId]!.white, data)!;
  assert.equal(target.gold!.name, 'I Wanna Win with You');
  const sources = scenarioCompletionSources(target, data, { ...settings, scenarioSongsRate: .8 });
  const coverage = pruneConflicts(new Map([[target.id, sources]]), [201601], [], settings, [target]).map;
  const own = combineSources(coverage.get(target.id)!);
  close(own.pAny, 1);
  close(own.pGold, .8);
  close(own.pWhite, .2);
});

test('with every target listed, a conflict reports the gold form its winning option gives', () => {
  const a = resolveTarget(200352, data)!, b = resolveTarget(201601, data)!;
  const roll = { pFire: .6, outcomes: [[{ t: 'sk', d: a.id }]] };
  const white = source(a.id, roll), gold = { ...source(a.gold!.id, roll), gold: true };
  const other = { ...source(b.id, roll), event: { ...white.event, optionIndex: 1 } };
  const { conflicts } = pruneConflicts(new Map([[a.id, [white, gold]], [b.id, [other]]]), null, [], settings, [a, b]);
  assert.equal(conflicts[0]?.taken.skillId, a.gold!.id);
  assert.deepEqual(conflicts[0]?.dropped.map((d) => d.target), [b.id]);
});
