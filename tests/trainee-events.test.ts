import { DEFAULT_GOAL, emptyPinkLineage } from '../src/model/goal-input.ts';
import type { TraineeEvent } from '../src/types.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import { conditionChance, resolveTarget, traineeEventSources, traineeSources } from '../src/model/sparks.ts';
import { buildSchedule, goalRaces, raceWinChances, raceWinKey, traineeAptitudes, type RaceWins } from '../src/model/races.ts';
import { evaluate, makeCtx, traineeCoverage, wishlistCandidates } from '../src/model/deck.ts';
import { planRun, type RunInput } from '../src/model/run.ts';

const data = loadData();
const settings = { ...DEFAULT_SETTINGS };
const byName = (n: string) => must(data.skills.find((s) => s.name === n && !s.unreleasedEn), `released skill ${n}`);
const sw = must(data.characters.find((c) => c.name === 'Special Week'));
const wins = (entries: [string, number][]): RaceWins => new Map(entries);

/** Special Week's agenda with the two runnings her secret event needs forced in (the Classic-year Japan Cup and the Senior-year Takarazuka Kinen). */
function specialWeekAgenda(force: boolean, exclude: string[] = []) {
  const base = buildSchedule(data.races, traineeAptitudes(sw, {}), 0.8, new Map(), new Map(), goalRaces(sw));
  const id = (name: string, year: number) => must(base.find((s) => s.race.name === name && s.race.year === year)).race.calendarId;
  const forced = new Map<string, boolean>(force ? [[id('Japan Cup', 2), true], [id('Takarazuka Kinen', 3), true]] : []);
  for (const e of exclude) forced.set(e, false);
  return { sched: buildSchedule(data.races, traineeAptitudes(sw, {}), 0.8, forced, new Map(), goalRaces(sw)), id, forced };
}

test('secret events: conditions are scored from the agenda (wins multiply, any-of combines, n-of counts, participation is 0 or 1, unknown falls back), per year and for any year', () => {
  const w = wins([['1005|2', 0.8], ['1005', 0.8], ['1015|2', 0.5], ['1015', 0.5]]);
  assert.equal(conditionChance({ type: 'win', races: [{ raceId: 1005, year: 2 }] }, w, settings), 0.8);
  assert.equal(conditionChance({ type: 'win', races: [{ raceId: 1019 }] }, w, settings), 0, 'a race not in the agenda cannot be won');
  assert.ok(Math.abs(conditionChance({ type: 'win_all', races: [{ raceId: 1005 }, { raceId: 1015 }] }, w, settings) - 0.4) < 1e-9);
  assert.ok(Math.abs(conditionChance({ type: 'win_any', races: [{ raceId: 1005 }, { raceId: 1015 }] }, w, settings) - 0.9) < 1e-9);
  assert.ok(Math.abs(conditionChance({ type: 'win_n_of', n: 1, races: [{ raceId: 1005 }, { raceId: 1015 }] }, w, settings) - 0.9) < 1e-9);
  assert.ok(Math.abs(conditionChance({ type: 'win_n_of', n: 2, races: [{ raceId: 1005 }, { raceId: 1015 }, { raceId: 1019 }] }, w, settings) - 0.4) < 1e-9);
  assert.equal(conditionChance({ type: 'participate', race: { raceId: 1005 } }, w, settings), 1);
  assert.equal(conditionChance({ type: 'do_not_participate', race: { raceId: 1005 } }, w, settings), 0);
  assert.equal(conditionChance({ type: 'date' }, w, settings), 1);
  assert.equal(conditionChance({ type: 'unknown', raw: ['beat_rival', 1] }, w, { ...settings, charConditionFallbackRate: 0.25 }), 0.25);
  const seiun = must(data.characters.find((c) => c.name === 'Seiun Sky'));
  const sched = buildSchedule(data.races, traineeAptitudes(seiun, {}), 0.8, new Map(), new Map(), goalRaces(seiun));
  const rw = raceWinChances(sched);
  const derby = must(sched.find((s) => s.race.name.includes('Tokyo Yushun') && s.selected));
  assert.equal(rw.get(`${derby.race.raceId}|2`), Math.min(1, derby.pWin));
  assert.equal(rw.get(String(derby.race.raceId)), Math.min(1, derby.pWin));
  const arima = sched.filter((s) => s.race.name === 'Arima Kinen' && s.selected);
  assert.equal(arima.length, 2, 'both Arima goals are in the agenda');
  const ps = arima.map((a) => Math.min(1, a.pWin));
  assert.ok(Math.abs(rw.get(String(arima[0]!.race.raceId))! - (1 - (1 - ps[0]!) * (1 - ps[1]!))) < 1e-9, 'any-year chance combines the two runnings');
  assert.equal(rw.has('1019|2'), sched.some((s) => s.selected && s.race.raceId === 1019 && s.race.year === 2));
});

test("Special Week's secret event needs runnings the default agenda skips; forced in, it is worth the product of the five wins, in planRun too", () => {
  const stamina = resolveTarget(byName('Stamina to Spare').id, data)!;
  const plain = specialWeekAgenda(false);
  assert.equal(traineeSources(sw, stamina, data, settings, raceWinChances(plain.sched)).filter((s) => s.kind === 'secret').length, 0, 'the Classic-year Japan Cup is not in the default agenda, so the event cannot fire');
  const forced = specialWeekAgenda(true);
  const w = raceWinChances(forced.sched);
  const src = must(traineeSources(sw, stamina, data, settings, w).find((s) => s.kind === 'secret'));
  const ev = must(sw.events.find((e) => e.kind === 'secret' && e.choices.some((c) => c.outcomes.flat().some((r) => r.t === 'sk' && r.d === stamina.white?.id))));
  const expected = ev.conditions!.reduce((a, c) => a * conditionChance(c, w, settings), 1);
  assert.ok(src && Math.abs(src.pObtain - expected) < 1e-9 && expected > 0, `secret ${src?.pObtain} vs ${expected}`);
  const dropped = specialWeekAgenda(true, [forced.id('Japan Cup', 2)]);
  assert.equal(traineeSources(sw, stamina, data, settings, raceWinChances(dropped.sched)).filter((s) => s.kind === 'secret').length, 0, 'excluding one required running kills the event');
  const base: RunInput = { goal: structuredClone(DEFAULT_GOAL), pinkLineage: emptyPinkLineage(), targets: [stamina.id].map((id) => ({ id, role: 'preferred' as const, stars: 2, priority: 0 })), targetLineage: {}, addedExtras: [], traineeCardId: sw.cardId, traineeStars: 3, aptOverrides: {}, raceOverrides: {}, pinnedIds: [], borrowFromAll: false, ignoredIds: [], borrowIgnored: false, parentSparks: [[null, null, null], [null, null, null]] };
  const plainRun = planRun(base, settings, {}, data, { search: false });
  const selection = plainRun.deckResult.deck.map((e) => ({ id: e.card.id, lb: e.lb, borrowed: e.borrowed }));
  const withRuns = planRun({ ...base, raceOverrides: Object.fromEntries(forced.forced) }, settings, {}, data, { selection, search: false });
  const secretOf = (p: typeof plainRun) => (p.existing.sources.get(stamina.id) ?? []).find((s) => s.kind === 'secret');
  assert.equal(secretOf(plainRun), undefined);
  assert.ok(secretOf(withRuns) && secretOf(withRuns)!.pObtain > 0, 'the forced runnings make the secret event fire in planRun');
  assert.ok((withRuns.deckResult.sparks.get(stamina.id) ?? 0) > (plainRun.deckResult.sparks.get(stamina.id) ?? 0), 'the secret event raises the spark chance');
});

test('a post-race event is labelled a race event and scored from the agenda like a secret event', () => {
  const plain = specialWeekAgenda(false);
  const w = raceWinChances(plain.sched);
  const src = must(traineeEventSources(sw, w, settings, data).find((s) => s.event.label.includes('After the Japan Cup: To the Top!')));
  assert.match(src.event.label, /^Special Week's race event \d+ "After the Japan Cup: To the Top!"$/);
  const ev = must(sw.events.find((e) => e.name === 'After the Japan Cup: To the Top!'));
  assert.ok(Math.abs(src.pObtain - ev.conditions!.reduce((a, c) => a * conditionChance(c, w, settings), 1)) < 1e-9 && src.pObtain > 0);
});

test('the skill on a count branch of a secret event gets the chance of its counts, the rest the chance the event fires', () => {
  const runnings = Array.from({ length: 10 }, (_, i) => ({ raceId: 1001 + i, year: 3 }));
  const atLeast = (n: number) => conditionChance({ type: 'win_n_of', n, races: runnings }, w, settings);
  const w = wins(runnings.map((r) => [raceWinKey(r.raceId, r.year), 0.8]));
  const [both, nine] = [200332, 200492];
  const oath: TraineeEvent = { kind: 'secret', index: 1, name: 'Oath', conditions: [{ type: 'win_n_of', n: 7, races: runnings }],
    choices: [{ outcomes: [[{ t: 'sk', d: both }, { t: 'nl' }, { t: 'sk', d: both }, { t: 'sk', d: nine }]] }], countBranches: { condition: 0, skills: { [nine]: { min: 9 } } } };
  const kris = { ...sw, events: [oath], eventSkills: [] };
  const sources = traineeEventSources(kris, w, settings, data);
  const chance = (id: number) => must(sources.find((s) => s.skillId === id)).pObtain;
  assert.ok(Math.abs(chance(both) - atLeast(7)) < 1e-9, `the skill both branches give: ${chance(both)}`);
  assert.ok(Math.abs(chance(nine) - atLeast(9)) < 1e-9 && chance(nine) < chance(both), `9 or more wins: ${chance(nine)}`);
  assert.match(must(sources.find((s) => s.skillId === nine)).detail, /only with 9 or more wins/);
  const eight = traineeEventSources(kris, wins(runnings.slice(0, 8).map((r) => [raceWinKey(r.raceId, r.year), 0.8])), settings, data);
  assert.deepEqual(eight.map((s) => s.skillId), [both], 'with 8 G1s on the agenda the 9-win skill is not a source');
});

test('a first-place skill after beating a rival needs the race won, so an agenda without the race cannot give it', () => {
  const tannhauser = must(data.characters.find((c) => c.name === 'Matikanetannhauser'));
  const ev = must(tannhauser.events.find((e) => e.name === 'After the Mile Championship: High-Key Happy'));
  const mile = must(ev.conditions?.flatMap((c) => c.type === 'win' ? c.races : [])[0]);
  assert.ok(ev.conditions?.some((c) => c.type === 'unknown'), 'beating the rival is still a fallback');
  const of = (w: RaceWins) => traineeEventSources(tannhauser, w, settings, data).filter((s) => s.event.label.includes('High-Key Happy'));
  assert.equal(of(new Map()).length, 0, 'the Mile Championship is not run');
  const src = must(of(wins([[raceWinKey(mile.raceId, mile.year), 0.6]]))[0]);
  assert.ok(Math.abs(src.pObtain - 0.6 * settings.charConditionFallbackRate) < 1e-9, `got ${src.pObtain}`);
});

test("the trainee's choice and outing events: choice-gated at their own rates, one option per event by prioritized order, a non-target option can block a target", () => {
  const pace = resolveTarget(byName('Pace Strategy').id, data)!;
  const choice = must(traineeSources(sw, pace, data, settings, new Map()).find((s) => s.kind === 'choice'));
  assert.ok(choice && choice.isChoice && choice.pObtain === settings.charStoryEventRate, 'Pace Strategy is one option of a choice event');
  const haste = resolveTarget(byName('Homestretch Haste').id, data)!;
  const outing = must(traineeSources(sw, haste, data, { ...settings, charOutingRate: 0.3 }, new Map()).find((s) => s.kind === 'outing'));
  assert.ok(outing && outing.isChoice && Math.abs(outing.pObtain - 0.3) < 1e-9, `Homestretch Haste comes from an outing at the outing rate, got ${outing?.pObtain}`);
  const all = traineeEventSources(sw, new Map(), settings, data);
  assert.ok(all.every((s) => s.event.key.startsWith('trainee:')) && !all.some((s) => s.kind === 'secret'), 'with no agenda no secret event can fire');
  const adept = resolveTarget(byName('Corner Adept ○').id, data)!;
  const targets = [haste, adept];
  const mk = (priority: number[]) => makeCtx({ data, settings, races: 20, totalTurns: data.model.races.totalTurns, trainee: sw, priority });
  const a = evaluate(traineeCoverage(targets, mk([...haste.familyIds])), targets, mk([...haste.familyIds]));
  const cf = must(a.conflicts.find((c) => c.eventKey.startsWith('trainee:outing')));
  assert.ok(cf && cf.taken.target === haste.id && !a.map.get(adept.id)!.some((s) => s.kind === 'outing'), 'Corner Adept loses the outing');
  const b = evaluate(traineeCoverage(targets, mk([...adept.familyIds])), targets, mk([...adept.familyIds]));
  assert.equal(must(b.conflicts.find((c) => c.eventKey.startsWith('trainee:outing'))).taken.target, adept.id);
  const names = wishlistCandidates([], targets, mk([])).map((w) => w.name);
  assert.ok(names.includes('Homestretch Haste') && names.includes('Corner Adept ○'), `both options listed: ${names.join(', ')}`);
  assert.ok(wishlistCandidates([], [], mk([])).map((w) => w.name).includes('Pace Strategy'), 'trainee choice options are candidates');
  const blocked = evaluate(traineeCoverage([haste], mk([])), [haste], mk([byName('Corner Adept ○').id, ...haste.familyIds]));
  assert.equal(blocked.conflicts.length, 1);
  assert.equal(blocked.conflicts[0]!.taken.target, null, 'the non-target option takes the outing');
});

test("an alternate outfit's own events are decoded from its page, and a skill no decoded event gives uses the undecoded rate, not 100%", () => {
  const summer = must(data.characters.find((c) => c.cardId === 100102)); // Special Week [Hopp'n♪Happy Heart]
  const fighter = resolveTarget(byName('Fighter').id, data)!;
  const pace = resolveTarget(byName('Pace Strategy').id, data)!; // one option of a decoded choice event of hers
  const own = traineeSources(summer, fighter, data, settings, new Map()).filter((s) => s.kind === 'story' || s.kind === 'choice');
  assert.ok(own.length && own.every((s) => !s.detail.includes('not decoded')), 'Fighter comes from her outfit event "To My Dear Mama"');
  assert.ok(!traineeSources(sw, fighter, data, settings, new Map()).length, 'the base outfit does not have that event');
  // A skill listed for the character without a decoded event offering it: build one rather than hope the data has one.
  const offered = new Set(sw.events.flatMap((e) => e.choices.flatMap((ch) => ch.outcomes.flat().flatMap((r) => (r.t === 'sk' && typeof r.d === 'number' ? [r.d] : r.t === 'sr' && Array.isArray(r.d) ? r.d.map((x) => x.d) : [])))));
  assert.ok(!offered.has(fighter.white!.id) && !sw.eventSkills.includes(fighter.white!.id), 'Fighter is neither offered by nor listed for the base outfit');
  const listed = { ...sw, eventSkills: [...sw.eventSkills, fighter.white!.id] };
  const undecoded = { ...settings, charUndecodedEventRate: 0.35 };
  const src = traineeSources(listed, fighter, data, undecoded, new Map()).filter((s) => s.detail.includes('not decoded'));
  assert.equal(src.length, 1, 'one flat source for the undecoded listing');
  assert.ok(Math.abs(src[0]!.pObtain - 0.35) < 1e-9, `the undecoded rate applies, got ${src[0]!.pObtain}`);
  assert.ok(!traineeSources(listed, pace, data, undecoded, new Map()).some((s) => s.detail.includes('not decoded')), 'a listed skill a decoded event offers gets no flat source');
});
