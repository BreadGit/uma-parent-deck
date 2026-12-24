import { test } from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS, whiteGenerationBands } from '../src/settings.ts';
import { DEFAULT_RUN, migrate, defaultState, STATE_VERSION } from '../src/state.ts';
import { DEFAULT_GOAL, emptyPinkLineage, sanitizePinkLineage, sanitizeGoal, goalFamily, goalWithTargets, type ResolvedGoal } from '../src/model/goal-input.ts';
import { goalRankBands, attemptsFor, pinkEstimate, pinkGoalsEstimate, atLeastStarsChance, statGoalMoments, evaluateParentGoal, type ChanceBounds, type GoalStats } from '../src/model/goal.ts';
import { jointSkillForms, whiteGenerationMoments } from '../src/model/goal-skills.ts';
import { decodeEventRoll, hasWhiteSpark, isDebuff, lineageSources, resolveTarget, pruneConflicts, type EventSource, type SkillSource } from '../src/model/sparks.ts';
import { BLUE_GENERATION_BANDS, PINK_GENERATION_RATES } from '../src/model/rules.ts';
import { ssThreshold, statScore } from '../src/model/rank.ts';
import { phi } from '../src/model/stats.ts';
import { planRun, predictRunDeck, unavailableRunChoices } from '../src/model/run.ts';
import { makeCtx, evaluate, traineeCoverage, type Ctx } from '../src/model/deck.ts';
import { APTITUDE_KEYS, perStat, type AptKey, type Grade, type Stat, type StatValues } from '../src/types.ts';

const data = loadData(), settings = structuredClone(DEFAULT_SETTINGS);
const RESOLVED_DEFAULT_GOAL = goalWithTargets(DEFAULT_GOAL, []);
const WHITE_GENERATION_BANDS = whiteGenerationBands(settings);
const momentsAtSS = (stats: GoalStats, goal: ResolvedGoal) => statGoalMoments(stats, goal, ssThreshold(data.ranks));
const blueChance = (rawMean: StatValues, blueStats: Stat[], blueStars: number) =>
  momentsAtSS({ rawMean, sd: perStat(() => 0), skillPoints: 0, skillSd: 0 }, { ...RESOLVED_DEFAULT_GOAL, blueStats, blueStars }).blue;
const migrateGoal = (raw: unknown, data: Parameters<typeof migrate>[1]) => {
  const { run } = migrate({ current: { version: 13, run: { goal: raw } } }, data);
  return goalWithTargets(run.goal, run.targets);
};
function evaluateTraineeGoal(goal: ResolvedGoal, lineage: Parameters<typeof evaluateParentGoal>[1], apt: Parameters<typeof evaluateParentGoal>[2], ctx: Ctx, stats: GoalStats, issues: string[]) {
  const targets = [...goal.required.map((r) => r.id), ...goal.preferred.map((p) => p.id)].map((id) => resolveTarget(id, ctx.data)!);
  const result = evaluate(traineeCoverage(targets, ctx), targets, ctx);
  return evaluateParentGoal(goal, lineage, apt, { coverage: result.map, conflicts: result.conflicts }, ctx, stats, issues);
}
const target = (name: string) => resolveTarget(must(data.skills.find((s) => s.name === name), `skill ${name}`).id, data)!;
const a = target('Groundwork'), b = target('Corner Recovery ○');
const close = (actual: number, expected: number, tolerance = 1e-10) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
const apt = (): Record<AptKey, Grade> => Object.fromEntries(APTITUDE_KEYS.map((k) => [k, k === 'turf' ? 'A' : 'G'])) as Record<AptKey, Grade>;
const lineage = () => Array.from({ length: 6 }, () => ({ aptitude: 'turf' as const, stars: 3 }));
const plain = (skillId: number, pObtain = 1): SkillSource => ({ kind: 'hint', skillId, pObtain, gold: false, circle: false, isChoice: false, detail: 'Test hint' });
const event = (skillId: number, { roll, ...overrides }: Omit<Partial<EventSource>, 'roll'> & { roll?: Parameters<typeof decodeEventRoll>[0] } = {}): EventSource => ({ kind: 'random', skillId, pObtain: 0.5, gold: false, circle: false, isChoice: false, detail: 'Test event', event: { key: 'event', label: 'Event', option: 'one', optionIndex: 0 }, ...overrides, ...(roll ? { roll: decodeEventRoll(roll, data, settings) } : {}) });

test('negative skills cannot generate or inherit white sparks, and saved targets remain available for review', () => {
  for (const skill of data.skills.filter(isDebuff)) {
    const t = resolveTarget(skill.id, data)!;
    assert.equal(goalFamily(skill.id, data), null, `${skill.name} cannot be selected as a goal`);
    assert.equal(hasWhiteSpark(t), false, `${skill.name} cannot generate a spark`);
    assert.deepEqual(t.familyIds, new Set([skill.id]), 'negative skills stay separate from positive counterparts');
  }
  assert.equal(goalFamily(200431, data), 200432, 'Concentration still resolves to Focus');
  assert.ok(hasWhiteSpark(resolveTarget(200432, data)!));

  const gatekept = resolveTarget(200433, data)!;
  const ctx = makeCtx({ data, settings, trainee: data.charByCardId.get(100701)!, races: 20, totalTurns: 72 });
  const coverage = evaluate(traineeCoverage([gatekept], ctx), [gatekept], ctx);
  assert.ok(coverage.map.get(gatekept.id)!.some((s) => s.pObtain > 0), 'Gold Ship can receive the negative skill');
  assert.equal(coverage.sparks.get(gatekept.id), 0);
  const moments = whiteGenerationMoments(jointSkillForms([gatekept], coverage.map, data), [], settings);
  assert.deepEqual(moments.available, [0]);
  assert.deepEqual(moments.each, [0]);

  const saved = defaultState(data);
  saved.run.traineeCardId = 100701;
  saved.run.targets = [{ id: gatekept.id, role: 'required', stars: 1, priority: 0 }];
  saved.run.targetLineage[String(gatekept.id)] = [3, 0, 0, 0, 0, 0];
  assert.deepEqual(lineageSources(gatekept, saved.run.targetLineage[String(gatekept.id)], settings), []);
  const migrated = migrate({ current: saved }, data);
  assert.deepEqual(migrated.run, saved.run, 'saved choices survive unchanged');
  assert.deepEqual(unavailableRunChoices(migrated.run, data).skills, [gatekept.id]);
  const plan = planRun(migrated.run, settings, migrated.inventory, data, { search: false });
  assert.deepEqual(plan.goalEstimate.required, []);
  assert.ok(!plan.priorities.listed.some((w) => w.skillId === gatekept.id), 'a negative skill does not consume a prioritized slot');
});

test('generation defaults use audited star tables and inclusive blue boundaries', () => {
  assert.deepEqual(BLUE_GENERATION_BANDS.map((b) => b.rates), [[.9, .1, 0], [.5, .45, .05], [.2, .7, .1]]);
  close(atLeastStarsChance(PINK_GENERATION_RATES, 2), .8);
  close(atLeastStarsChance(WHITE_GENERATION_BANDS[1]!.rates, 2), .5);
  close(atLeastStarsChance(WHITE_GENERATION_BANDS[2]!.rates, 2), .8);
  for (const [stat, expected] of [[599, .02], [600, .1], [1099, .1], [1100, .16]]) close(blueChance([stat!, 0, 0, 0, 0], ['speed'], 2), expected!);
  close(blueChance([1100, 1100, 1100, 1100, 1100], ['speed', 'power'], 2), .32);
  close(blueChance([1100, 1100, 1100, 1100, 1100], ['speed', 'stamina', 'power', 'guts', 'wit'], 2), .8);
  close(blueChance([1100, 1100, 1100, 1100, 1100], [], 2), 0);
});

test('attempt counts handle boundaries and use the selected confidence', () => {
  assert.deepEqual([.5, .75, .95].map((q) => attemptsFor(.005, q)), [139, 277, 598]);
  assert.equal(attemptsFor(0, .95), Infinity);
  assert.equal(attemptsFor(1, .95), 1);
  assert.ok(Number.isFinite(attemptsFor(1e-15, .95)), 'a tiny chance still gives a finite attempt count');
});

test('pink eligibility includes B-to-A and dilution from competing aptitudes', () => {
  const grades = { ...apt(), end: 'B' as const };
  const sparks = lineage();
  const end = [{ aptitude: 'end' as const, stars: 3 }, ...sparks.slice(1)];
  const result = pinkEstimate(grades, 'end', 2, end, 150);
  close(result.probability!, (1 - .875 ** 2) * .8 / 2);
  const competitor = pinkEstimate(grades, 'turf', 2, end, 150);
  close(competitor.probability!, .8 * (.875 ** 2 + (1 - .875 ** 2) / 2));
  const six = pinkEstimate(grades, 'end', 2, Array.from({ length: 6 }, () => end[0]!), 150);
  close(six.probability!, (1 - .875 ** 12) * .8 / 2);
  close(pinkEstimate(grades, 'end', 2, sparks, 150).probability!, 0);
  close(pinkEstimate({ ...grades, end: 'A' }, 'end', 2, sparks, 150).probability!, .4);
});

test('Any pink counts all eligible types and needs no ancestry when one is already eligible', () => {
  const allA = Object.fromEntries(APTITUDE_KEYS.map((k) => [k, 'A'])) as Record<AptKey, Grade>;
  for (const grades of [apt(), allA, { ...apt(), end: 'B' as const }]) {
    for (const sparks of [emptyPinkLineage(), lineage(), [{ aptitude: 'end' as const, stars: 3 }, ...lineage().slice(1)]]) {
      for (const [stars, expected] of [[1, 1], [2, .8], [3, .1]]) {
        const result = pinkEstimate(grades, 'any', stars!, sparks, 150);
        close(result.probability!, expected!);
      }
    }
  }
  const noA = { ...apt(), turf: 'B' as const };
  close(pinkEstimate(noA, 'any', 2, lineage(), 150).probability!, (1 - .875 ** 12) * .8);
  assert.equal(pinkEstimate(noA, 'any', 2, emptyPinkLineage(), 150).probability, 0);
});

test('Any pink contributes its star chance to the complete goal', () => {
  const ctx = makeCtx({ data, settings, races: 0, totalTurns: 72, trainee: data.characters[0]! });
  const stats: GoalStats = { rawMean: perStat(() => 1100), sd: perStat(() => 0), skillPoints: 3000, skillSd: 0 };
  for (const [pinkStars, expected] of [[2, .64], [3, .08]]) {
    const result = evaluateTraineeGoal({ ...RESOLVED_DEFAULT_GOAL, pink: [{ aptitude: 'any', stars: pinkStars! }] }, emptyPinkLineage(), apt(), ctx, stats, []);
    assert.deepEqual(result.issues, []);
    close(result.probability!, expected!);
  }
});

test('pink goals default to Any at one star and migrate unchosen goals without losing a star preference', () => {
  assert.deepEqual(defaultState(data).run.goal.pink, [{ aptitude: 'any', stars: 1 }]);
  for (const pink of [undefined, null, '', 'invalid', 'any']) {
    const saved = migrate({ current: { version: 12, run: { goal: { enabled: true, pink, pinkStars: 3 } } } }, data);
    assert.deepEqual(saved.run.goal.pink, [{ aptitude: 'any', stars: 3 }]);
    assert.ok(!('enabled' in saved.run.goal), 'the retired toggle is dropped');
    assert.deepEqual(migrate({ current: saved }, data), saved);
  }
  assert.deepEqual(migrateGoal({ pink: 'end' }, data).pink, [{ aptitude: 'end', stars: 2 }]);
});

test('empty pink slots count as zero sparks and partial lineage gives an estimate without a warning', () => {
  const grades = { ...apt(), end: 'B' as const };
  const empty = pinkEstimate(grades, 'turf', 2, emptyPinkLineage(), 150);
  close(empty.probability!, .8);
  assert.equal(empty.probability, empty.upperProbability);
  assert.deepEqual(empty.warnings, []);
  close(pinkEstimate(grades, 'end', 2, emptyPinkLineage(), 150).probability!, 0);
  const partial = [{ aptitude: 'end' as const, stars: 3 }, ...emptyPinkLineage().slice(1)];
  const proc = 1 - .875 ** 2;
  close(pinkEstimate(grades, 'end', 2, partial, 150).probability!, proc * .8 / 2);
  close(pinkEstimate(grades, 'turf', 2, partial, 150).probability!, .8 * (1 - proc / 2));
  assert.deepEqual(pinkEstimate(grades, 'end', 2, partial, 150).warnings, []);
  assert.deepEqual(pinkEstimate(grades, 'end', 2, lineage(), 150).warnings, []);
  assert.deepEqual(pinkEstimate(grades, 'any', 2, partial, 150).warnings, []);
  const ctx = makeCtx({ data, settings, races: 0, totalTurns: 72, trainee: data.characters[0]! });
  const stats: GoalStats = { rawMean: perStat(() => 1100), sd: perStat(() => 0), skillPoints: 3000, skillSd: 0 };
  const goal = { ...RESOLVED_DEFAULT_GOAL, pink: [{ aptitude: 'turf' as const, stars: 2 }] };
  const result = evaluateTraineeGoal(goal, emptyPinkLineage(), grades, ctx, stats, []);
  close(result.probability!, .64);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.pink.warnings, []);
  assert.ok(result.notes.some((note) => note.includes('Empty pink slots count as zero sparks')), 'the note explains empty pink slots');
  assert.equal(evaluateTraineeGoal(goal, partial, grades, ctx, stats, ['Incomplete deck']).probability, null);
});

const bounds = (c: ChanceBounds) => [c.lowerProbability, c.probability, c.upperProbability];
const closeAll = (actual: number[], expected: number[]) => { assert.equal(actual.length, expected.length); actual.forEach((p, i) => close(p, expected[i]!)); };

test('an aptitude below B gives an estimate within the range its hidden activation points allow', () => {
  // One 3★ spark at 150 affinity activates at 12.5% per event. C needs two grades: one grade in each event at the
  // fewest points, or one activation at the most. With 1 to 5 points equally likely, 4 or 5 give two grades at once.
  const one = [{ aptitude: 'end' as const, stars: 3 }, ...lineage().slice(1)], p = .125, single = p * .6;
  const reach = [p ** 2, 1 - (1 - p) ** 2 - 2 * (1 - p) * single, 1 - (1 - p) ** 2];
  const c = { ...apt(), end: 'C' as const };
  const end = pinkEstimate(c, 'end', 2, one, 150);
  closeAll(bounds(end), reach.map((q) => q * .4));
  assert.match(end.warnings.join(' '), /End Closer starts below B/);
  closeAll(bounds(end.eligibility.find((e) => e.aptitude === 'end')!), reach);
  // The same uncertainty lowers a rival aptitude's chance.
  closeAll(bounds(pinkEstimate(c, 'turf', 2, one, 150)), reach.map((q) => .8 - q * .4).reverse());
  const any = pinkEstimate(c, 'any', 2, one, 150);
  closeAll(bounds(any), [.8, .8, .8]);
  assert.equal(any.lowerProbability, any.upperProbability, 'an uncertain aptitude that cannot change the goal gives no range');
  assert.deepEqual(any.warnings, []);
});

test('points from one event add up before they raise a grade', () => {
  // Two certain activations per event at zero affinity: 2 points an event at the fewest, 10 at the most.
  const two = [{ aptitude: 'end' as const, stars: 3 }, { aptitude: 'end' as const, stars: 3 }], always = [1, 1, 1];
  const reach = (grade: Grade) => bounds(pinkEstimate({ ...apt(), end: grade }, 'end', 1, two, 0, always).eligibility.find((e) => e.aptitude === 'end')!);
  assert.equal(reach('C')[0], 1, 'one grade per event');
  assert.equal(reach('D')[0], 0);
  assert.equal(reach('G')[2], 1, 'four grades, then the last two');
});

test('eligibility falls with the starting grade and an unreachable grade has no range', () => {
  const one = [{ aptitude: 'end' as const, stars: 3 }, ...lineage().slice(1)];
  const chances = (['B', 'C', 'D', 'E', 'F', 'G'] as const).map((grade) => pinkEstimate({ ...apt(), end: grade }, 'end', 2, one, 150));
  chances.forEach((c, i) => {
    assert.ok(c.lowerProbability <= c.probability && c.probability <= c.upperProbability, `${bounds(c)}`);
    if (i) bounds(c).forEach((p, k) => assert.ok(p <= bounds(chances[i - 1]!)[k]!, `${p} at step ${i}`));
  });
  // One activation raises two grades at most, so a lone spark covers four over two events.
  assert.ok(chances[3]!.upperProbability > 0);
  for (const c of chances.slice(4)) { assert.deepEqual(bounds(c), [0, 0, 0]); assert.deepEqual(c.warnings, []); }
});

test('a certain aptitude shares the pink roll with every other aptitude at A', () => {
  const allA = Object.fromEntries(APTITUDE_KEYS.map((k) => [k, 'A'])) as Record<AptKey, Grade>;
  close(pinkEstimate(allA, 'end', 2, emptyPinkLineage(), 150).probability!, .08, 1e-10);
});

test('restored pink ancestry migration preserves old inputs and defaults missing ancestry to zero sparks', () => {
  const run = { aptOverrides: { end: 'B', mile: 'A' }, pinkLineage: lineage() };
  const old = migrate({ current: { version: 8, run } }, data);
  assert.equal(old.version, STATE_VERSION);
  assert.deepEqual(old.run.pinkLineage, lineage());
  assert.deepEqual(old.run.aptOverrides, run.aptOverrides);
  const v9 = migrate({ current: { version: 9, run: { aptOverrides: run.aptOverrides } } }, data);
  assert.deepEqual(v9.run.pinkLineage, emptyPinkLineage());
  assert.deepEqual(v9.run.aptOverrides, run.aptOverrides);
  assert.deepEqual(migrate({ current: old }, data), old);
});

test('inspiration prediction does not mutate or reapply inheritance to entered grades', () => {
  const grades = { ...apt(), mile: 'A' as const, medium: 'S' as const, end: 'B' as const };
  const before = structuredClone(grades);
  const sparks = [{ aptitude: 'end' as const, stars: 3 }, ...lineage().slice(1)];
  close(pinkEstimate(grades, 'end', 2, sparks, 150).probability!, (1 - .875 ** 2) * .8 / 4);
  close(pinkEstimate({ ...grades, end: 'A' }, 'end', 2, sparks, 150).probability!, .8 / 4);
  assert.deepEqual(grades, before);
});

test('joint skill model preserves simultaneous and mutually exclusive event outcomes', () => {
  const check = (outcomes: Parameters<typeof decodeEventRoll>[0]) => {
    const sources = new Map([[a.id, [event(a.id, { roll: outcomes })]], [b.id, [event(b.id, { roll: outcomes })]]]);
    return whiteGenerationMoments(jointSkillForms([a, b], sources, data), [0, 0], settings);
  };
  const exclusive = check({ pFire: 1, outcomes: [[{ t: 'sk', d: a.id }], [{ t: 'sk', d: b.id }]] });
  close(exclusive.all, 0);
  close(exclusive.each[0]!, .1);
  const together = check({ pFire: .5, outcomes: [[{ t: 'sk', d: a.id }, { t: 'sk', d: b.id }]] });
  close(together.allAvailable, .5);
  close(together.all, .5 * .2 * .2);
  const random = check({ pFire: 1, outcomes: [[{ t: 'sr', d: [{ d: a.id, v: '1' }, { d: b.id, v: '1' }] }]] });
  close(random.all, 0);
});

test('independent hint pickups combine without double-counting repeated sources', () => {
  const forms = jointSkillForms([a, b], new Map([[a.id, [plain(a.id, .5), plain(a.id, .5)]], [b.id, [plain(b.id, .4)]]]), data);
  const result = whiteGenerationMoments(forms, [0, 0], settings);
  close(result.available[0]!, .75);
  close(result.available[1]!, .4);
  close(result.allAvailable, .75 * .4);
  close(result.all, .75 * .4 * .2 ** 2);
});

test('one event choice cannot supply two conflicting required targets', () => {
  const sources = new Map<number, SkillSource[]>([[a.id, [event(a.id, { isChoice: true, pObtain: 1 })]], [b.id, [event(b.id, { isChoice: true, pObtain: 1, event: { key: 'event', label: 'Event', option: 'two', optionIndex: 1 } })]]]);
  const { map } = pruneConflicts(sources, [a.id, b.id], [], settings, [a, b]);
  close(whiteGenerationMoments(jointSkillForms([a, b], map, data), [], settings).all, 0);
});

test('later chain stage implies earlier stages without independent reach rolls', () => {
  const stage = (skillId: number, index: number, pReach: number) => event(skillId, { kind: 'chain', event: { key: `chain:${index}`, label: 'Chain', option: '', optionIndex: 0 }, chain: { key: 'card', stage: index, pReach }, roll: { pFire: pReach, outcomes: [[{ t: 'sk', d: skillId }]] } });
  const forms = jointSkillForms([a, b], new Map([[a.id, [stage(a.id, 1, .7)]], [b.id, [stage(b.id, 3, .2)]]]), data);
  close([...forms.components[0]!.distribution.states.values()].reduce((x, p) => x + p, 0), 1);
  const result = whiteGenerationMoments(forms, [0, 0], settings);
  close(result.allAvailable, .2);
  close(result.available[0]!, .7);
  close(result.available[1]!, .2);
});

test('gold-or-white outcome and duplicate prerequisite rewards yield one family roll', () => {
  const roll = { pFire: 1, outcomes: [[{ t: 'sr', d: [{ d: b.gold!.id, v: '1' }, { d: b.id, v: '1' }] }]] };
  const goldSource = event(b.gold!.id, { gold: true, roll });
  const whiteSource = event(b.id, { roll });
  const forms = jointSkillForms([b], new Map([[b.id, [goldSource, whiteSource]]]), data);
  close(whiteGenerationMoments(forms, [2], settings).each[0]!, (.75 * .4 + .25 * .2) * 1.1 ** 2);
  const doubled = jointSkillForms([b], new Map([[b.id, [event(b.id, { roll: { pFire: 1, outcomes: [[{ t: 'sk', d: b.id }, { t: 'sk', d: b.id }]] } })]]]), data);
  close(whiteGenerationMoments(doubled, [0], settings).each[0]!, .2);
});

test('rank bands share a stat outcome with blue and both required white stars', () => {
  const goal = { ...structuredClone(RESOLVED_DEFAULT_GOAL), required: [{ id: a.id, stars: 2 }, { id: b.id, stars: 2 }] };
  const means: StatValues = [1090, 1000, 1000, 1000, 1000];
  goal.blueStats = ['speed'];
  const points = 17500 - means.reduce((p, v) => p + statScore(v), 0);
  const shared = momentsAtSS({ rawMean: means, sd: [120, 0, 0, 0, 0], skillPoints: points, skillSd: 0 }, goal);
  assert.ok(shared.blueAllWhiteStars > shared.blue * shared.whiteStars[0]! * shared.whiteStars[1]!, 'strong stat outcomes improve both blue and white star odds');
  const fixed = (score: number) => momentsAtSS({ rawMean: [1100, 0, 0, 0, 0], sd: [0, 0, 0, 0, 0], skillPoints: score - statScore(1100), skillSd: 0 }, goal);
  close(fixed(17499).blueAllWhiteStars, .16 * .5 ** 2);
  close(fixed(17500).blueAllWhiteStars, .16 * .8 ** 2);
  close(fixed(6500).whiteStars[0]!, .5);
  close(fixed(6499).whiteStars[0]!, .1);
  close(fixed(28800).whiteStars[0]!, .825);
  const capped = momentsAtSS({ rawMean: [2000, 0, 0, 0, 0], caps: [1099, 1200, 1200, 1200, 1200], sd: [0, 0, 0, 0, 0], skillPoints: 0, skillSd: 0 }, goal);
  close(capped.blue, .1);
});

test('rare blue thresholds retain finite attempts and their shared white-rank outcome', () => {
  const goal = { ...structuredClone(RESOLVED_DEFAULT_GOAL), blueStats: ['stamina' as const], blueStars: 3, pink: [{ aptitude: 'any' as const, stars: 2 }] };
  const trainee = { ...data.characters[0]!, innateSkills: [a.id, b.id], awakeningSkills: [], eventSkills: [], events: [] };
  const ctx = makeCtx({ data, settings, races: 0, totalTurns: 72, trainee });
  const stats: GoalStats = { rawMean: [1100, 490, 1100, 1100, 1100], sd: [0, 32, 0, 0, 0], skillPoints: 17500 - 4 * statScore(1100) - statScore(600), skillSd: 0 };
  const expectedBlue = .01 * (phi((490 - 599.5) / 32) + phi((490 - 1099.5) / 32));
  const estimate = (required = goal.required, caps?: StatValues) => evaluateTraineeGoal({ ...goal, required }, emptyPinkLineage(), apt(), ctx, { ...stats, caps }, []);
  const blueOnly = estimate();
  close(blueOnly.blue / expectedBlue, 1);
  close(blueOnly.probability! / (expectedBlue * .8), 1);
  assert.ok(Number.isFinite(attemptsFor(blueOnly.probability!, .95)), 'a rare blue spark still gives finite attempts');
  const required = [{ id: a.id, stars: 2 }, { id: b.id, stars: 2 }];
  const withWhites = estimate(required);
  // Every outcome that generates this blue spark also reaches SS, even though the mean rank is below SS.
  close(withWhites.probability! / (expectedBlue * .8 * (.2 * .8) ** 2), 1);
  assert.deepEqual(estimate(required), withWhites);
  assert.equal(estimate(required, [1200, 599, 1200, 1200, 1200]).probability, 0);
  assert.equal(attemptsFor(estimate([], [1200, 599, 1200, 1200, 1200]).probability!, .95), Infinity);
});

test('blue marginals integrate rounding, capped tails, and multiple acceptable stats', () => {
  const stats: GoalStats = { rawMean: [590, 1090, 500, 590, 1090], sd: [32, 32, 0, 32, 32], caps: [599, 1099, 1200, 600, 1100], skillPoints: 3000, skillSd: 400 };
  const goal = structuredClone(RESOLVED_DEFAULT_GOAL);
  const middleTail = phi((590 - 599.5) / 32), highTail = phi((1090 - 1099.5) / 32);
  close(momentsAtSS(stats, { ...goal, blueStars: 1 }).blue, 1);
  close(momentsAtSS({ ...stats, rawMean: perStat(() => 599.5), sd: perStat(() => 32) }, { ...goal, blueStars: 1 }).blue, 1);
  close(momentsAtSS(stats, goal).blue, (.1 + .5 + .1 + (.1 + .4 * middleTail) + (.5 + .3 * highTail)) / 5);
  close(momentsAtSS(stats, { ...goal, blueStars: 3 }).blue, (.05 + .05 * middleTail + .05 + .05 * highTail) / 5);
  const extreme: GoalStats = { ...stats, rawMean: [0, 0, 0, 0, 0], sd: [70, 0, 0, 0, 0], caps: [1200, 1200, 1200, 1200, 1200] };
  const rare = momentsAtSS(extreme, { ...goal, blueStats: ['speed'], blueStars: 3 });
  close(rare.blue / (.01 * (phi(-599.5 / 70) + phi(-1099.5 / 70))), 1);
  assert.ok(rare.blueAllWhiteStars > 0, 'upper tails smaller than machine epsilon remain reachable');
});

test('goal evaluation runs by default and ignores the retired toggle in saved goals', () => {
  const goals = [undefined, { ...DEFAULT_GOAL, enabled: false, pink: 'turf', pinkStars: 3 }, { ...DEFAULT_GOAL, enabled: true }];
  for (const goal of goals) {
    const saved = migrate({ current: { version: 14, run: { traineeCardId: 100101, goal } } }, data);
    assert.ok(!('enabled' in saved.run.goal), 'the retired toggle is dropped');
    assert.deepEqual(saved.run.goal.pink, sanitizeGoal(goal).pink);
    const result = planRun(saved.run, saved.settings, saved.inventory, data, { search: false }).goalEstimate;
    assert.ok(result, 'the goal is evaluated without a toggle');
    assert.ok(result.probability !== null && result.probability > 0, `a positive chance, got ${result.probability}`);
    assert.deepEqual(migrate({ current: saved }, data), saved);
  }
});

test('goal migration keeps old targets as preferred and normalizes family identities', () => {
  const saved = migrate({ current: { version: 6, run: { targets: [b.gold!.id, b.id, a.id] } } }, data);
  assert.ok(!('enabled' in saved.run.goal), 'the retired toggle is dropped');
  assert.deepEqual(goalWithTargets(saved.run.goal, saved.run.targets).preferred, [{ id: b.id, priority: 0 }, { id: a.id, priority: 0 }]);
  assert.deepEqual(goalWithTargets(saved.run.goal, saved.run.targets).required.map((r) => r.id), []);
  const goal = migrateGoal({ enabled: true, required: [{ id: b.gold!.id, stars: 3 }, { id: b.id, stars: 99 }], preferred: [b.id, a.id, -1], blueStats: ['power', 'nope', 'power'], pink: 'end' }, data);
  assert.deepEqual(goal.required, [{ id: b.id, stars: 3 }]);
  assert.deepEqual(goal.preferred, [{ id: a.id, priority: 0 }]);
  assert.deepEqual(goal.blueStats, ['power']);
  assert.deepEqual(sanitizePinkLineage([{ aptitude: 'end', stars: 3 }, { aptitude: 'end', stars: 4 }]), [{ aptitude: 'end', stars: 3 }, null, null, null, null, null]);
  const current = migrate({ current: { version: 13, run: { goal } } }, data);
  assert.deepEqual(migrate({ current }, data), current);
});

test('goal editing drives selection while supplied-deck prediction stays consistent', () => {
  const input = structuredClone(DEFAULT_RUN);
  input.traineeCardId = must(data.characters.find((c) => c.name === 'Special Week')).cardId;
  input.targets = [a.id, b.id].map((id) => ({ id, role: 'preferred', stars: 2, priority: 0 }));
  // A small budget: the assertions compare the two searches, not their best decks.
  const before = planRun(input, settings, {}, data, { budget: 8 });
  input.goal = { ...structuredClone(DEFAULT_GOAL), pink: [{ aptitude: 'turf', stars: 2 }] };
  input.targets.forEach((t) => { t.role = 'required'; });
  input.pinkLineage = lineage();
  const after = planRun(input, settings, {}, data, { budget: 8 });
  assert.ok(before.search && after.search, 'both plans searched');
  assert.equal(after.search.score.total, 4);
  assert.equal(before.search.score.total, 2);
  assert.ok(after.search.score.comparison > 0, 'the required goal has a comparison score');
  assert.ok(after.goalEstimate, 'the estimate is present');
  assert.deepEqual(predictRunDeck(after.deckResult.deck, input, after.ctx, after.apt, after.sum.expectedLosses).finalMean, after.finalMean);
});

test('unavailable required skills give zero; incomplete inputs give no complete estimate', () => {
  const goal = { ...structuredClone(RESOLVED_DEFAULT_GOAL), pink: [{ aptitude: 'turf' as const, stars: 2 }], required: [{ id: a.id, stars: 2 }, { id: b.id, stars: 2 }] as ParentGoalRequired };
  const trainee = { ...data.characters[0]!, innateSkills: [], awakeningSkills: [], eventSkills: [], events: [] };
  const ctx = makeCtx({ data, settings: { ...settings, scenarioPickRate: 0 }, races: 0, totalTurns: 72, trainee });
  const stats: GoalStats = { rawMean: [1000, 1000, 1000, 1000, 1000], sd: [0, 0, 0, 0, 0], skillPoints: 3000, skillSd: 0 };
  const result = evaluateTraineeGoal(goal, lineage(), apt(), ctx, stats, []);
  assert.equal(result.probability, 0);
  assert.equal(evaluateTraineeGoal({ ...goal, blueStats: [] }, lineage(), apt(), ctx, stats, []).probability, null);
});
type ParentGoalRequired = typeof RESOLVED_DEFAULT_GOAL.required;

test('zero, one, and many required whites use a product within each shared rank outcome; preferred extras do not constrain success', () => {
  const c = target('Right-Handed ○');
  const trainee = { ...data.characters[0]!, innateSkills: [a.id, b.id, c.id], awakeningSkills: [], eventSkills: [], events: [] };
  const ctx = makeCtx({ data, settings, races: 0, totalTurns: 72, trainee });
  const grades = Object.fromEntries(APTITUDE_KEYS.map((k) => [k, 'A'])) as Record<AptKey, Grade>;
  const stats: GoalStats = { rawMean: [1100, 1100, 1100, 1100, 1100], sd: [0, 0, 0, 0, 0], skillPoints: 17500 - 5 * statScore(1100), skillSd: 0 };
  const requirements = [{ id: a.id, stars: 2 }, { id: b.id, stars: 3 }, { id: c.id, stars: 1 }];
  const each = [.2 * .8, .2 * .1, .25];
  const goal = (n: number) => ({ ...structuredClone(RESOLVED_DEFAULT_GOAL), pink: [{ aptitude: 'turf' as const, stars: 2 }], required: requirements.slice(0, n), preferred: [] });
  for (const n of [0, 1, 2, 3]) {
    const result = evaluateTraineeGoal(goal(n), emptyPinkLineage(), grades, ctx, stats, []);
    close(result.probability!, .8 * .08 * each.slice(0, n).reduce((all, p) => all * p, 1));
    close(result.allAvailable, 1);
    assert.equal(result.required.length, n);
    result.required.forEach((r, i) => close(r.probability, each[i]!));
  }
  const full = evaluateTraineeGoal(goal(3), emptyPinkLineage(), grades, ctx, stats, []);
  const preferred = evaluateTraineeGoal({ ...goal(3), preferred: [{ id: target('Lucky Seven').id, priority: 0 }] }, emptyPinkLineage(), grades, ctx, stats, []);
  close(preferred.probability!, full.probability!);
  close(preferred.preferred[0]!.probability, 0);
  assert.equal(evaluateTraineeGoal(goal(3), emptyPinkLineage(), grades, ctx, stats, ['Incomplete deck']).probability, null);
});

test('three families connected through overlapping events keep their joint availability', () => {
  const c = target('Lucky Seven');
  const ab = { pFire: .5, outcomes: [[{ t: 'sk', d: a.id }, { t: 'sk', d: b.id }]] };
  const bc = { pFire: .4, outcomes: [[{ t: 'sk', d: b.id }, { t: 'sk', d: c.id }]] };
  const source = (id: number, key: string, roll: Parameters<typeof decodeEventRoll>[0]) => event(id, { event: { key, label: key, option: '', optionIndex: 0 }, roll });
  const forms = jointSkillForms([a, b, c], new Map([[a.id, [source(a.id, 'ab', ab)]], [b.id, [source(b.id, 'ab', ab), source(b.id, 'bc', bc)]], [c.id, [source(c.id, 'bc', bc)]]]), data);
  const result = whiteGenerationMoments(forms, [0, 0, 0], settings);
  close(result.allAvailable, .5 * .4);
  close(result.available[1]!, .7);
  close(result.all, .5 * .4 * .2 ** 3);
  assert.equal(result.approximate, false);
});

const manyFamilies = [...new Map(data.skills.map((s) => resolveTarget(s.id, data)).filter((t) => t?.white && !t.white.unreleasedEn && !t.circle && !t.white.name.includes('×') && goalFamily(t.id, data) === t.id).map((t) => [t!.id, t!])).values()];
test('many independent required families retain tiny probabilities without exponential expansion', () => {
  const targets = manyFamilies.slice(0, 50);
  assert.equal(targets.length, 50);
  const forms = jointSkillForms(targets, new Map(targets.map((t) => [t.id, [plain(t.id, .5)]])), data);
  assert.equal(forms.components.length, 50);
  const result = whiteGenerationMoments(forms, [], settings);
  close(result.all / (.5 * .2) ** 50, 1);
  close(result.allAvailable / .5 ** 50, 1);
  assert.equal(result.approximate, false);
  assert.equal(result.each.length, 50);
});

test('large linked outcome groups are bounded, deterministic, and marked approximate', () => {
  const targets = [...new Map(manyFamilies.filter((t) => t.gold && !t.gold.unreleasedEn).map((t) => [t.gold!.id, t])).values()].slice(0, 16);
  assert.equal(targets.length, 16);
  const rewards = targets.map((t) => ({ t: 'sr', d: [{ d: t.gold!.id, v: '1' }, { d: t.id, v: '1' }] }));
  const coverage = new Map(targets.map((t) => [t.id, [t.id, t.gold!.id].map((id) => event(id, { roll: { pFire: 1, outcomes: [rewards] } }))]));
  const evaluate = () => whiteGenerationMoments(jointSkillForms(targets, coverage, data), [], settings);
  const first = evaluate();
  assert.equal(first.approximate, true);
  close(first.allAvailable, 1);
  assert.deepEqual(evaluate(), first);
  close(first.all / (.75 * .4 + .25 * .2) ** targets.length, 1, .1);
});

test('v7 required slots become a variable list and old goal-only skills join the target chips', () => {
  const raw = { version: 7, run: { targets: [a.id], goal: { enabled: true, required: [{ id: null, stars: 2 }, { id: b.id, stars: 3 }], preferred: [200012] } } };
  const saved = migrate({ current: raw }, data);
  assert.deepEqual(goalWithTargets(saved.run.goal, saved.run.targets).required, [{ id: b.id, stars: 3 }]);
  assert.deepEqual(goalWithTargets(saved.run.goal, saved.run.targets).preferred, [{ id: a.id, priority: 0 }, { id: 200012, priority: 0 }]);
  assert.deepEqual(new Set(saved.run.targets.map((t) => t.id)), new Set([a.id, b.id, 200012]));
  const targets = manyFamilies.slice(0, 25);
  const goal = migrateGoal({ required: [{ id: null }, ...targets.map((t) => ({ id: t.id, stars: 3 })), { id: targets[0]!.id, stars: 1 }], preferred: targets.map((t) => t.id) }, data);
  assert.equal(goal.required.length, 25);
  assert.deepEqual(goal.preferred, []);
  assert.deepEqual(migrateGoal({ required: [] }, data).required, []);
  assert.deepEqual(migrateGoal({ required: [{ id: 200432, stars: 2 }, { id: 200433, stars: 2 }] }, data).required, [{ id: 200432, stars: 2 }, { id: 200433, stars: 2 }], 'distinct white skills sharing a gold upgrade remain separate targets');
});


test('warm stat distributions respect changed means, spread, caps and blue requirements', () => {
  const caps: StatValues = [1200, 0, 0, 0, 0];
  const stats: GoalStats = { rawMean: [600, 0, 0, 0, 0], sd: [0, 0, 0, 0, 0], caps, skillPoints: 0, skillSd: 0 };
  const goal = { ...structuredClone(RESOLVED_DEFAULT_GOAL), blueStats: ['speed' as const], blueStars: 3 };
  const estimate = () => goalRankBands(stats, goal, 17500).blue;
  close(estimate(), .01);
  stats.rawMean[0] = 599;
  close(estimate(), 0);
  stats.rawMean[0] = 600; stats.sd[0] = 32;
  close(estimate(), .01 * (phi(.5 / 32) + phi(-499.5 / 32)));
  caps[0] = 599;
  close(estimate(), 0);
  caps[0] = 1200; stats.sd[0] = 0;
  close(estimate(), .01);
  goal.blueStars = 2;
  close(estimate(), .1);
  goal.blueStats = [];
  close(estimate(), 0);
});

test('shared stat distributions retain separate sample dimensions and sample counts', () => {
  const stats: GoalStats = { rawMean: perStat(() => 1000), sd: perStat(() => 120), skillPoints: 3000, skillSd: 250 };
  // Recorded with the uncached sampler. Identical distributions still use five different Halton dimensions.
  const expected = [
    { count: 32, pSS: .09053644696617877, blueSS: .07722426755514515 },
    { count: 64, pSS: .15565609273757156, blueSS: .10959656453644886 },
  ];
  for (const { count, pSS, blueSS } of [...expected, ...expected].reverse()) {
    const result = goalRankBands(stats, RESOLVED_DEFAULT_GOAL, 17500, settings, count);
    close(result.pSS, pSS);
    close(result.blueRank[2]!, blueSS);
    close(result.blue, .5608824045267831);
  }
  // Cached stat draws must not retain a previous deck's purchased skill rating or SS threshold.
  const low = goalRankBands(stats, RESOLVED_DEFAULT_GOAL, 17500, settings, 32);
  const high = goalRankBands({ ...stats, skillPoints: 13000 }, RESOLVED_DEFAULT_GOAL, 17500, settings, 32);
  close(high.pSS, 1);
  close(goalRankBands({ ...stats, skillPoints: 13000 }, RESOLVED_DEFAULT_GOAL, 27500, settings, 32).pSS, low.pSS);
});

test('a stat with no outcomes fails loudly instead of yielding an empty rank basis', () => {
  const stats: GoalStats = { rawMean: perStat(() => 800), sd: [50, 50, 50, NaN, 50], skillPoints: 3000, skillSd: 250 };
  assert.throws(() => goalRankBands(stats, RESOLVED_DEFAULT_GOAL, 17500, settings, 32), /guts has no stat outcomes/);
  assert.throws(() => goalRankBands({ ...stats, sd: [NaN, 50, 50, 50, 50] }, RESOLVED_DEFAULT_GOAL, 17500, settings, 32), /speed has no stat outcomes/);
});

test('pink alternatives add exclusive outcomes and share uncertainty scenarios', () => {
  const goals = [{ aptitude: 'turf' as const, stars: 2 }, { aptitude: 'mile' as const, stars: 3 }];
  const grades = { ...apt(), mile: 'A' as const, medium: 'A' as const };
  const estimate = pinkGoalsEstimate(grades, goals, emptyPinkLineage(), 150);
  close(estimate.probability, .3);
  close(estimate.upperProbability, .3);
  close(estimate.alternatives![0]!.probability, .8 / 3);
  close(estimate.alternatives![1]!.probability, .1 / 3);
  const impossible = pinkGoalsEstimate(apt(), goals, emptyPinkLineage(), 150);
  close(impossible.probability, .8);
  // Unknown Mile can dilute the stronger Turf result. Both bounds use one shared eligibility set.
  const uncertain = pinkGoalsEstimate({ ...apt(), mile: 'C' }, goals, [{ aptitude: 'mile', stars: 3 }], 150);
  closeAll(bounds(uncertain), [.234375, .103125, .015625].map((q) => .8 - .35 * q));
  assert.ok(uncertain.warnings.length, 'uncertain mile eligibility warns');
  for (const g of goals) {
    const single = pinkEstimate(grades, g.aptitude, g.stars, [], 150);
    assert.ok(estimate.probability >= single.probability, `${g.aptitude} alone ${single.probability} cannot exceed the combined ${estimate.probability}`);
    assert.deepEqual(pinkGoalsEstimate(grades, [g], [], 150), single);
  }
});

test('pink list validation preserves specific thresholds and excludes Any and duplicate aptitudes', () => {
  const pink = [{ aptitude: 'any', stars: 3 }, { aptitude: 'turf', stars: 2 }, { aptitude: 'turf', stars: 3 }, { aptitude: 'mile', stars: 3 }, { aptitude: 'bogus', stars: 1 }];
  const goal = sanitizeGoal({ pink });
  assert.deepEqual(goal.pink, [{ aptitude: 'turf', stars: 2 }, { aptitude: 'mile', stars: 3 }]);
  assert.deepEqual(sanitizeGoal({ pink: [] }).pink, [{ aptitude: 'any', stars: 1 }]);
  const saved = migrate({ current: { version: STATE_VERSION, run: { goal } } }, data);
  assert.deepEqual(saved.run.goal, goal);
  assert.deepEqual(migrate({ current: saved }, data), saved);
});

test('preferred targets migrate priority zero and count one-star sparks without constraining required goals', () => {
  const saved = migrate({ current: { version: 18, run: { targets: [{ id: a.id, role: 'preferred', stars: 3 }] } } }, data);
  assert.deepEqual(saved.run.targets, [{ id: a.id, role: 'preferred', stars: 3, priority: 0 }]);
  assert.deepEqual(migrate({ current: saved }, data), saved);
  const goal = goalWithTargets(saved.run.goal, saved.run.targets);
  const trainee = { ...data.characters[0]!, innateSkills: [a.id], awakeningSkills: [], eventSkills: [], events: [] };
  const oneStar = { ...settings, whiteSparkRate: .2, whiteStarsBelowB: [1, 0, 0] };
  const ctx = makeCtx({ data, settings: oneStar, races: 0, totalTurns: 72, trainee });
  const stats: GoalStats = { rawMean: perStat(() => 0), sd: perStat(() => 0), skillPoints: 0, skillSd: 0 };
  const result = evaluateTraineeGoal(goal, [], apt(), ctx, stats, []);
  close(result.preferred[0]!.probability, .2);
  close(result.probability!, evaluateTraineeGoal({ ...goal, preferred: [] }, [], apt(), ctx, stats, []).probability!);
});
