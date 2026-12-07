import { test } from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS } from '../src/settings.ts';
import { DEFAULT_GOAL, emptyPinkLineage } from '../src/model/goal-input.ts';
import { applyEdit, editedInput, listChange, planRun, type Action, type ExtraStatus, type ListChange, type PriorityList, type RunEdit, type RunInput } from '../src/model/run.ts';
import { resolveTarget } from '../src/model/sparks.ts';
import type { WishlistEntry } from '../src/model/deck.ts';
import { GRANDMASTERS } from '../src/model/rules.ts';
import { addTip, adviceText, comesWithText, describe, entryName, heldChipLabel, heldChipTip, heldItems, keptOffTip, lostWarning, panelNames, REASONS, swapLabel, type TextContext } from '../src/ui/priority-text.ts';

const data = loadData();
const gm = { ...DEFAULT_SETTINGS, scenarioId: GRANDMASTERS, inventoryOverrides: { R: null, SR: null, SSR: null } };
const inventory = Object.fromEntries(data.cards.map((card) => [card.id, 4]));
const id = (name: string) => must(data.skills.find((s) => s.name === name && !s.unreleasedEn), `released skill ${name}`).id;
const empty: RunInput = { goal: structuredClone(DEFAULT_GOAL), pinkLineage: emptyPinkLineage(), targets: [], targetLineage: {}, addedExtras: [], traineeCardId: 102001, traineeStars: 4, aptOverrides: {}, raceOverrides: {}, pinnedIds: [], borrowFromAll: false, ignoredIds: [], borrowIgnored: false, parentSparks: [[null, null, null], [null, null, null]] };

/** Sweep Tosho (20023): chain event 1 gives Lucky Seven on option 1 and Maverick ○ on option 2, which ends the chain; chain event 2 gives Levelheaded or Lone Wolf. */
const SWEEP = [20023, 20009, 20005, 30107, 30137, 30078];
const sweepWith = (card: number) => SWEEP.map((c) => c === 20005 ? card : c);

interface Setup { input: RunInput; deck: number[] }
const setup = (deck: number[], targets: [string, 'required' | 'preferred', number?][], extras: string[] = []): Setup => ({ deck,
  input: { ...empty, addedExtras: extras.map(id), targets: targets.map(([name, role, priority]) => ({ id: id(name), role, stars: 2, priority: priority ?? 0 })) } });
const listOf = ({ input, deck }: Setup) => planRun(input, gm, inventory, data, { selection: deck.map((c, i) => ({ id: c, lb: c === 30137 ? 0 : 4, borrowed: i === 5 })), search: false }).priorities;
const textOf = (s: Setup, list = listOf(s)): TextContext => ({ list, searches: false, grandmasters: true,
  names: panelNames(list, { skill: (i) => data.skillById.get(i)?.name ?? String(i), family: (i) => resolveTarget(i, data)?.name ?? String(i), target: (i) => s.input.targets.find((t) => t.id === i) }) });
const entry = (list: PriorityList, name: string) => must([...list.entries.values()].find((w) => w.skillId === id(name) && !w.form) ?? [...list.entries.values()].find((w) => w.skillId === id(name)), name);
const statusOf = (list: PriorityList, name: string) => must(list.extras.find((x) => x.entry.skillId === id(name)), `${name} among the extras`).status;
const lostOf = (list: PriorityList, name: string) => must(list.unlisted.find((u) => u.entry.skillId === id(name) && u.reason === 'lost'), `${name} lost`);
const lines = (text: string) => text.split('\n');

/** The saved run after `edit`, planned on the same cards. */
const after = (s: Setup, edit: RunEdit): Setup => ({ deck: s.deck, input: { ...s.input, ...editedInput(s.input, edit) } });
/** The keys a change names, for comparing a stated change with the one replanning gives. */
const keysOf = (c: ListChange) => ({ listed: c.listed.map((w) => w.key).sort(), unlisted: c.unlisted.map((w) => w.key).sort(),
  sources: Object.fromEntries(c.sources.map((x) => [x.entry.key, [x.lost, x.gained, x.less.map((g) => g.event), x.more.map((g) => g.event)].map((es) => es.map((e) => e.key).sort())])) });
/** Applies an offered action's edit, replans, and checks that what the action says it changes is what changes. */
function replay(s: Setup, list: PriorityList, action: Action) {
  const next = after(s, action.edit), now = listOf(next);
  assert.deepEqual(keysOf(action.change), keysOf(listChange(list, now, action.edit.kind === 'extras' ? action.edit.remove : [])), 'the action states exactly what its edit changes');
  return { next, now };
}

test('a swap applies its edit to the latest saved run, so an extra added since in another tab stays', () => {
  const s = setup(sweepWith(20055), [], ['Maverick ○']), list = listOf(s);
  const swap = statusOf(list, 'Levelheaded');
  assert.ok(swap.kind === 'swap');
  assert.deepEqual(swap.action.edit, { kind: 'extras', remove: [id('Maverick ○')] }, 'the swap is one edit: remove Maverick ○');
  const saved = { targets: [], addedExtras: [id('Maverick ○'), id('Countermeasure')] };
  applyEdit(saved, swap.action.edit);
  assert.deepEqual(saved.addedExtras, [id('Countermeasure')], 'Countermeasure, added in another tab after the page drew the swap, is kept');
  const text = describe(textOf(s, list), swap.action, entry(list, 'Levelheaded'));
  assert.equal(lines(text)[0], 'Removes Maverick ○ from the list.');
  replay(s, list, swap.action);
});

test('the reorder for Maverick ○ moves it just above Levelheaded at the same priority', () => {
  const s = setup(SWEEP, [['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred']]), list = listOf(s), t = textOf(s, list);
  const advice = lostOf(list, 'Maverick ○').advice;
  assert.ok(advice?.kind === 'raise');
  assert.deepEqual(advice.action.edit, { kind: 'target', id: id('Maverick ○'), role: 'preferred', before: id('Levelheaded') });
  const [item] = heldItems(list, entry(list, 'Lucky Seven').key);
  assert.ok(item);
  assert.equal(heldChipLabel(t, item), 'Move Maverick ○ above Levelheaded in Parent goal');
  assert.deepEqual(lines(heldChipTip(t, entry(list, 'Lucky Seven').key, item)), [
    'Maverick ○ is a targeted skill below Lucky Seven in Parent goal, and they share an event that the run takes one option of.',
    'Moves Maverick ○ to just above Levelheaded in Parent goal\'s preferred targets.',
    'With these cards:',
    'Lists Maverick ○.',
    'Maverick ○: gets Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 2 instead of option 1, which ends the card\'s chain.',
    'Levelheaded: loses Sweep Tosho\'s chain event 2 "Premeditated Mischief"; then gets no source in this deck.',
    'Lucky Seven: loses Sweep Tosho\'s chain event 1 "Some Very Green Friends"; still gets it from Matikanefukukitaru\'s chain event 3 "Finding Miraculous Joy!" (gives Super Lucky Seven, part of the time).',
  ]);
  const { next, now } = replay(s, list, advice.action);
  assert.deepEqual(next.input.targets.map((x) => [x.id, x.priority]), [[id('Maverick ○'), 0], [id('Levelheaded'), 0], [id('Lucky Seven'), 0]], 'Maverick ○ moves to just above Levelheaded and keeps priority 0');
  assert.deepEqual(now.listed.map((w) => w.skillId), [id('Maverick ○')], 'and is then listed');
});

test('a reorder moves a family as one target, so its white form stays with its gold form', () => {
  const s = setup(SWEEP, [['Earth\'s Blessing', 'preferred'], ['Sea\'s Blessing', 'preferred']]), list = listOf(s), t = textOf(s, list);
  const holder = list.listed[0]!;
  const items = heldItems(list, holder.key);
  const sea = must(items.find((i) => i.action.edit.kind === 'target' && i.action.edit.id === id('Sea\'s Blessing')), 'a reorder for Sea\'s Blessing');
  assert.equal(items.filter((i) => JSON.stringify(i.action.edit) === JSON.stringify(sea.action.edit)).length, 1, 'the white and gold forms share one chip');
  assert.equal(lines(heldChipTip(t, holder.key, sea))[1], 'Moves Sea\'s Blessing to just above Earth\'s Blessing in Parent goal\'s preferred targets.');
  const { now } = replay(s, list, sea.action);
  assert.deepEqual(now.listed.map(entryName), ['Wisdom of the Sea (for Sea\'s Blessing)']);
  assert.ok(!now.unlisted.some((u) => u.reason === 'lost' && u.entry.form === 'Sea\'s Blessing'), 'neither form of Sea\'s Blessing is left without its event');
});

test('a reorder names the added extra it costs', () => {
  const s = setup(SWEEP, [['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred']], ['Lone Wolf']), list = listOf(s), t = textOf(s, list);
  const u = lostOf(list, 'Maverick ○');
  assert.equal(REASONS.lost.tip(t, u), 'Lucky Seven, higher in Parent goal, takes another option of every event that gives this skill, so it gets no source in this deck. Moving Maverick ○ to just above Lucky Seven in Parent goal would list it, at a cost to Lucky Seven and Lone Wolf.');
  const [item] = heldItems(list, entry(list, 'Lucky Seven').key);
  const text = lines(heldChipTip(t, entry(list, 'Lucky Seven').key, must(item)));
  assert.ok(text.includes('Lone Wolf leaves the list.'));
  assert.ok(text.includes('Lone Wolf: loses Sweep Tosho\'s chain event 2 "Premeditated Mischief".'));
  replay(s, list, must(item).action);
});

test('a swap names every source it costs another extra', () => {
  const s = setup(sweepWith(20029), [], ['Lone Wolf']), list = listOf(s), t = textOf(s, list);
  const swap = statusOf(list, 'Maverick ○');
  assert.ok(swap.kind === 'swap');
  assert.equal(swapLabel(t, swap.with, entry(list, 'Maverick ○'), swap.action), 'List Maverick ○ instead of Lone Wolf');
  assert.deepEqual(lines(describe(t, swap.action, entry(list, 'Maverick ○'))), [
    'Replaces Lone Wolf with Maverick ○ in the list.',
    'Maverick ○: gets Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 2 instead of option 1, which ends the card\'s chain.',
    'Lucky Seven: loses Sweep Tosho\'s chain event 1 "Some Very Green Friends"; still gets it from Seeking the Pearl\'s chain event 1 "No More Words ♪ Use Body Language!".',
    'Lone Wolf: loses Sweep Tosho\'s chain event 2 "Premeditated Mischief".',
  ]);
  replay(s, list, swap.action);
});

test('the reason two required targets were decided quotes the chances it compared and what they are chances of', () => {
  const s = setup(SWEEP, [['Maverick ○', 'required'], ['Levelheaded', 'required']]), list = listOf(s), t = textOf(s, list);
  const u = lostOf(list, 'Levelheaded');
  assert.ok(u.advice?.kind === 'decided' && u.advice.kept && u.advice.other);
  assert.deepEqual([u.advice.kept.count, u.advice.kept.total, u.advice.other.count], [3, 4, 3]);
  assert.equal(lostWarning(t, [u]), 'Levelheaded loses its chain event, because Maverick ○, another required target, takes an option that ends the chain first. Levelheaded and Maverick ○ are both required, and the tool kept Maverick ○: neither can meet the whole parent goal, and keeping Maverick ○ gives a 4.5% chance of meeting 3 of 4 parent goal parts against 1.7% with Levelheaded kept instead.');
  assert.ok(!heldItems(list, entry(list, 'Maverick ○').key).some((i) => i.w.key === u.entry.key), 'no reorder is offered between required targets');
});

test('a swap that costs another extra an event is offered and says so', () => {
  const s = setup([30071, 30112, 30047, 20022, 20018, 30063], [], ['Late Surger Corners ○', 'Early Lead']), list = listOf(s), t = textOf(s, list);
  const swap = statusOf(list, 'Pace Chaser Corners ○');
  assert.ok(swap.kind === 'swap');
  const text = lines(describe(t, swap.action, entry(list, 'Pace Chaser Corners ○')));
  assert.equal(text[0], 'Replaces Late Surger Corners ○ with Pace Chaser Corners ○ in the list.');
  assert.ok(text.includes('Early Lead: loses Daitaku Helios\'s chain event 1 "A Legendary Smile in the House!"; still gets it from Twin Turbo\'s random event 2 "I\'m All Fired Up!".'));
  replay(s, list, swap.action);
});

test('a full list names only the skills an add also lists', () => {
  const s = setup([30068, 30048, 30070, 30008, 30091, 30017], [['Intimidate', 'preferred'], ['Second Wind', 'preferred'], ['Snowy Days ○', 'preferred']],
    ['Pace Chaser Savvy ○', 'Deep Breaths', 'Subdued Late Surgers', 'Focus', 'Keeping the Lead', 'Earth\'s Blessing', 'Corner Acceleration ○']);
  const list = listOf(s), status = statusOf(list, 'Playtime\'s Over!');
  assert.deepEqual(status, { kind: 'full', lists: [entry(list, 'Snowy Days ○').key], free: 1 });
  assert.equal(addTip(textOf(s, list), entry(list, 'Playtime\'s Over!'), status as Extract<ExtraStatus, { kind: 'full' }>),
    'The game takes 10 skills, and the list has room for 1 more. Adding Playtime\'s Over! also lists Snowy Days ○, so it needs 2.');
});

test('short reasons name the form an event gives, the absence of a source, and partial reach', () => {
  const yukino = setup(sweepWith(30070), [['Corner Acceleration ○', 'preferred'], ['Playtime\'s Over!', 'preferred']]), yl = listOf(yukino), yt = textOf(yukino, yl);
  const playtime = lostOf(yl, 'Playtime\'s Over!');
  assert.equal(REASONS.lost.label(yt, playtime), 'would end the chain before Corner Connoisseur (for Corner Acceleration ○)');
  const [item] = heldItems(yl, entry(yl, 'Corner Acceleration ○').key);
  assert.ok(lines(heldChipTip(yt, entry(yl, 'Corner Acceleration ○').key, must(item))).includes(
    'Corner Acceleration ○: loses Yukino Bijin\'s chain event 3 "Star of the Show" (gives Corner Connoisseur); still gets it from Yukino Bijin\'s random event 2 "Aiming for the City Spots".'));
  replay(yukino, yl, must(item).action);

  const sweep = setup(SWEEP, [['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred']]), sl = listOf(sweep);
  assert.equal(REASONS.lost.label(textOf(sweep, sl), lostOf(sl, 'Maverick ○')), 'Lucky Seven takes its event');
  assert.match(lostWarning(textOf(sweep, sl), [lostOf(sl, 'Maverick ○')]), /^Maverick ○ gets no source in this deck, because/, 'Maverick ○ has no hint source, so the warning does not say it gets only hints');

  const ticket = setup(sweepWith(30046), [['Medium Straightaways ○', 'preferred']]), tl = listOf(ticket);
  const straight = entry(tl, 'Medium Straightaways ○');
  assert.equal(tl.listed.length, 0);
  assert.ok(tl.extras.some((x) => x.status.kind === 'anyway' && x.status.with === straight.key), 'an extra comes with Medium Straightaways ○');
  assert.equal(comesWithText(textOf(ticket, tl), straight.key), 'On the same option as Medium Straightaways ○, option 1 of its event, which the run takes without a listing, so it gets both.');
});

test('a kept-off extra says where its action is', () => {
  const s = setup(SWEEP, [['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred']]), list = listOf(s);
  const lone = statusOf(list, 'Lone Wolf');
  assert.equal(keptOffTip(textOf(s, list), entry(list, 'Lone Wolf'), lone),
    'Lone Wolf shares an event with Levelheaded, a targeted skill, and the run takes only one option. Adding Lone Wolf to Parent goal just above Levelheaded would list it, at a cost to Levelheaded. That change is offered under Levelheaded in Targeted skills not listed.');
});

test('every action offered on real decks states exactly what its edit changes', () => {
  const decks = [SWEEP, sweepWith(20029), sweepWith(20055), sweepWith(30070), [30071, 30112, 30047, 20022, 20018, 30063], [30070, 30017, 20021, 20005, 30032, 30036]];
  const names = ['Maverick ○', 'Levelheaded', 'Lucky Seven', 'Lone Wolf', 'Playtime\'s Over!', 'Corner Acceleration ○', 'Snowy Days ○', 'Ramp Up', 'Early Lead', 'Sea\'s Blessing', 'Earth\'s Blessing'];
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  let checked = 0;
  for (let n = 0; n < 16; n++) {
    const deck = decks[n % decks.length]!, picked = names.filter(() => rand() < 0.35);
    const targets = picked.filter(() => rand() < 0.6).map((name): [string, 'required' | 'preferred', number] => [name, rand() < 0.3 ? 'required' : 'preferred', Math.floor(rand() * 3)]);
    const extras = picked.filter((name) => !targets.some(([t]) => t === name));
    const s = setup(deck, targets, extras), list = listOf(s);
    const actions = [...list.extras.flatMap((x) => x.status.kind === 'add' || x.status.kind === 'swap' ? [x.status.action] : []),
      ...[...list.entries.keys()].flatMap((k) => heldItems(list, k).map((i) => i.action))];
    for (const action of actions) { replay(s, list, action); checked++; }
  }
  assert.ok(checked > 50, `checked ${checked} actions`);
});


test('an Add tooltip says when the option it takes ends the card\'s chain, even when no other skill is cut off', () => {
  const s = setup(SWEEP, []), list = listOf(s);
  const corner = statusOf(list, 'Corner Recovery ○');
  assert.ok(corner.kind === 'add');
  assert.ok(lines(describe(textOf(s, list), corner.action, entry(list, 'Corner Recovery ○'))).includes(
    'Corner Recovery ○: gets Mihono Bourbon\'s chain event 1 "I\'m Not a Cyborg", option 2 instead of option 1, which ends the card\'s chain.'));
});

test('a targeted skill with no event choice names the sources it has, not hints it lacks', () => {
  const s = setup(SWEEP, [['Fast-Paced', 'preferred']]), list = listOf(s), t = textOf(s, list);
  const u = must(list.unlisted.find((x) => x.entry.skillId === id('Fast-Paced')), 'Fast-Paced unlisted');
  assert.equal(u.reason, 'hints');
  const tip = REASONS.hints.tip(t, u);
  assert.match(tip, /^No event in this deck offers this skill as an option to choose, so listing it changes nothing\. /);
  if (!u.entry.hints) assert.doesNotMatch(tip, /hints/);
});

test('a Parent goal move whose anchor another tab removed keeps the target in its place', () => {
  const run = { addedExtras: [], targets: [10, 20, 30].map((i) => ({ id: i, role: 'preferred' as const, stars: 2, priority: 0 })) };
  applyEdit(run, { kind: 'target', id: 30, role: 'preferred', before: 99 });
  assert.deepEqual(run.targets.map((x) => x.id), [10, 20, 30]);
  applyEdit(run, { kind: 'target', id: 30, role: 'preferred', before: 10 });
  assert.deepEqual(run.targets.map((x) => x.id), [30, 10, 20]);
});

test('a targeted skill the trainee owns names that source instead of none', () => {
  const s = setup([30068, 30048, 30070, 30008, 30091, 30017], [['Keeping the Lead', 'preferred']]), list = listOf(s);
  assert.ok(entry(list, 'Keeping the Lead').others?.includes('Seiun Sky: Innate skill'));
});

test('a move that would still leave a skill off a full list is described but offers no chip', () => {
  const make = (key: number, isTarget: boolean): WishlistEntry => ({ key, skillId: key, name: `s${key}`, form: null, gated: true, isTarget, role: isTarget ? 'preferred' : 'extra', targetId: isTarget ? key : null, reason: '', weight: 1, events: [], owner: '' });
  const holder = make(1, true), lost = make(2, true);
  const list: PriorityList = { entries: new Map([[1, holder], [2, lost]]), listed: [holder], overflow: [], extras: [], holders: new Map(), got: new Map(), taken: new Map(),
    unlisted: [{ entry: lost, reason: 'lost', by: 1, advice: { kind: 'raise', above: [1], then: 'full', action: { edit: { kind: 'target', id: 2, role: 'preferred', before: 1 }, change: { listed: [], unlisted: [], removed: [], sources: [], steered: [] } } } }] };
  const t: TextContext = { list, searches: false, grandmasters: true, names: panelNames(list, { skill: (k) => `s${k}`, family: (k) => `s${k}`, target: (k) => ({ id: k, role: 'preferred', stars: 2, priority: 0 }) }) };
  assert.deepEqual(heldItems(list, 1), []);
  assert.equal(adviceText(t, lost, 1, list.unlisted[0]!.advice), 'Moving s2 to just above s1 in Parent goal would still leave it off the list: the game takes 10 skills and the list is full.');
});

test('making a skill required is offered only when it gains an event, not one its chain still reaches anyway', () => {
  const s = setup(sweepWith(30070), [['Maverick ○', 'required'], ['Levelheaded', 'required'], ['Corner Acceleration ○', 'required'], ['Playtime\'s Over!', 'required'], ['Lucky Seven', 'preferred']]), list = listOf(s);
  const advice = lostOf(list, 'Lucky Seven').advice;
  assert.ok(advice?.kind === 'required');
  if (advice.action) {
    const { now } = replay(s, list, advice.action);
    assert.ok(!now.unlisted.some((u) => u.entry.skillId === id('Lucky Seven') && u.reason === 'lost'), 'an offered action wins back the lost event');
  }
});

test('making a skill required names what the order the tool then keeps costs other targets', () => {
  const s = setup(SWEEP, [['Levelheaded', 'required'], ['Lucky Seven', 'preferred']]), list = listOf(s), t = textOf(s, list);
  const item = heldItems(list, entry(list, 'Lucky Seven').key).find((i) => i.w.skillId === id('Maverick ○'));
  if (!item) return;
  const text = lines(heldChipTip(t, entry(list, 'Lucky Seven').key, item));
  replay(s, list, item.action);
  for (const c of item.action.change.sources.filter((x) => x.lost.length)) assert.ok(text.some((l) => l.startsWith(`${entryName(c.entry)}: loses`)), `the tooltip names ${entryName(c.entry)}'s loss:\n${text.join('\n')}`);
  assert.ok(item.action.change.sources.some((c) => c.entry.skillId === id('Levelheaded') && c.lost.length), 'Levelheaded, required, loses its chain event and the action says so');
});
