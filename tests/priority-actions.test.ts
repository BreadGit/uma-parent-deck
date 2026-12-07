import { test } from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS, type Settings } from '../src/settings.ts';
import { DEFAULT_GOAL, emptyPinkLineage } from '../src/model/goal-input.ts';
import { actionId, applyEdit, deckFixed, editedInput, heldItems, panelActions, planRun, type ExtraStatus, type PanelAction, type PriorityList, type RunInput, type RunPlan } from '../src/model/run.ts';
import { actionOutcome, editEffects, type Effect } from '../src/model/edit-effects.ts';
import { creditedSources, creditedTargets } from '../src/model/skill-purchases.ts';
import { resolveTarget } from '../src/model/sparks.ts';
import { expectedEffects, onlyNamed } from './effect-oracle.ts';
import type { WishlistEntry } from '../src/model/deck.ts';
import { GRANDMASTERS } from '../src/model/rules.ts';
import { actionLabel, addTip, adviceText, comesWithText, confirmText, effectLines, EMPTY_LIST, entryName, heldChipTip, keptOffTip, lostWarning, panelNames, REASONS, swapTip, type TextContext } from '../src/ui/priority-text.ts';

const data = loadData();
const gm = { ...DEFAULT_SETTINGS, scenarioId: GRANDMASTERS, inventoryOverrides: { R: null, SR: null, SSR: null } };
const inventory = Object.fromEntries(data.cards.map((card) => [card.id, 4]));
const id = (name: string) => must(data.skills.find((s) => s.name === name && !s.unreleasedEn), `released skill ${name}`).id;
const empty: RunInput = { goal: structuredClone(DEFAULT_GOAL), pinkLineage: emptyPinkLineage(), targets: [], targetLineage: {}, addedExtras: [], traineeCardId: 102001, traineeStars: 4, aptOverrides: {}, raceOverrides: {}, pinnedIds: [], borrowFromAll: false, ignoredIds: [], borrowIgnored: false, parentSparks: [[null, null, null], [null, null, null]] };

/** Sweep Tosho (20023): chain event 1 gives Lucky Seven on option 1 and Maverick ○ on option 2, which ends the chain; chain event 2 gives Levelheaded or Lone Wolf. */
const SWEEP = [20023, 20009, 20005, 30107, 30137, 30078];
const sweepWith = (card: number) => SWEEP.map((c) => c === 20005 ? card : c);
const HELIOS = [30071, 30112, 30047, 20022, 20018, 30063];

interface Setup { input: RunInput; deck: number[]; settings: Settings }
type TargetSpec = [string, 'required' | 'preferred', number?, number?];
const setup = (deck: number[], targets: TargetSpec[], extras: string[] = [], settings: Settings = gm): Setup => ({ deck, settings,
  input: { ...empty, addedExtras: extras.map(id), targets: targets.map(([name, role, priority, stars]) => ({ id: id(name), role, stars: stars ?? 2, priority: priority ?? 0 })) } });
const planOf = ({ input, deck, settings }: Setup) => planRun(input, settings, inventory, data, { selection: deck.map((c, i) => ({ id: c, lb: c === 30137 ? 0 : 4, borrowed: i === 5 })), search: false });
const textOf = (s: Setup, list: PriorityList, also?: PriorityList): TextContext => ({ list, grandmasters: true,
  names: panelNames(also ? { ...list, entries: new Map([...also.entries, ...list.entries]) } : list, { skill: (i) => data.skillById.get(i)?.name ?? String(i), family: (i) => resolveTarget(i, data)?.name ?? String(i),
    card: (i) => { const c = data.cardById.get(i); return c ? `${c.charName} ${c.title}` : String(i); }, target: (i) => s.input.targets.find((t) => t.id === i) }) });
/** Plans the run as the page does after an edit while it keeps the cards shown: on the same deck. */
const onDeck = (plan: RunPlan, settings: Settings) => (run: RunInput) => planRun(run, settings, inventory, data, { selection: selectionOf(plan), search: false, panel: false });
const selectionOf = (plan: RunPlan) => plan.deckResult.deck.map((e) => ({ id: e.card.id, lb: e.lb, ...(e.borrowed ? { borrowed: true } : {}) }));
const entry = (list: PriorityList, name: string) => must([...list.entries.values()].find((w) => w.skillId === id(name) && !w.form) ?? [...list.entries.values()].find((w) => w.skillId === id(name)), name);
const statusOf = (list: PriorityList, name: string) => must(list.extras.find((x) => x.entry.skillId === id(name)), `${name} among the extras`).status;
const lostOf = (list: PriorityList, name: string) => must(list.unlisted.find((u) => u.entry.skillId === id(name) && u.reason === 'lost'), `${name} lost`);
const actionFor = (list: PriorityList, kind: PanelAction['kind'], name: string) => must(panelActions(list).find((a) => a.kind === kind && (list.entries.get(a.key)?.skillId === id(name) || a.kind === 'goal' && a.edit.id === id(name))), `${kind} for ${name}`);
const name = (skillId: number) => data.skillById.get(skillId)!.name;

/** What clicking `action` on `s` shows: the effects, whether a dialog asks first, and the dialog's lines. */
function click(s: Setup, kind: PanelAction['kind'], skill: string) {
  const plan = planOf(s), action = actionFor(plan.priorities, kind, skill);
  const outcome = actionOutcome(plan, s.input, action, onDeck(plan, s.settings));
  const t = textOf(s, plan.priorities, outcome.after.priorities);
  return { plan, action, ...outcome, lines: effectLines(t, outcome.effects), dialog: outcome.asks,
    text: confirmText(t, action, outcome.effects, { gains: outcome.gains, relabeled: false, search: false }) };
}
const sourceChanges = (effects: readonly Effect[]) => effects.flatMap((e) => e.kind === 'source'
  ? [`${name(e.source.skillId)} | ${e.source.event ? `${e.source.event.key}@${e.source.event.optionIndex + 1}` : e.source.detail} | ${e.before.toFixed(4)} -> ${e.after.toFixed(4)}`] : []);

/** Checks an action's dialog against applying it: the effects, their order, the lines naming them, and whether it asks first. */
function checkAction(s: Setup, plan: RunPlan, action: PanelAction) {
  const outcome = actionOutcome(plan, s.input, action, onDeck(plan, s.settings));
  const edited = editedInput(s.input, action.edit);
  const applied = planRun({ ...s.input, ...edited }, s.settings, inventory, data, { selection: selectionOf(plan), search: false });
  const what = `${actionId(action)} on ${JSON.stringify({ deck: s.deck, targets: s.input.targets, extras: s.input.addedExtras })}`;
  const deck = (p: RunPlan) => p.deckResult.deck.map((e) => ({ card: e.card, lb: e.lb }));
  const families = [...creditedTargets(deck(plan), plan.ctx), ...creditedTargets(deck(applied), applied.ctx)];
  const ids = (p: RunPlan) => p.deckResult.deck.map((e) => e.card.id);
  const range = ({ goalEstimate: g }: RunPlan) => g.probability === null ? null : { low: g.probability, high: g.upperProbability ?? g.probability };
  const expected = expectedEffects({ saved: s.input, list: plan.priorities, sources: creditedSources(deck(plan), plan.ctx, families).values(), deck: ids(plan), chance: range(plan) },
    { saved: edited, list: applied.priorities, sources: creditedSources(deck(applied), applied.ctx, families).values(), deck: ids(applied), chance: range(applied) }, action);
  assert.deepEqual(outcome.effects, expected, `${what}: the dialog lists exactly what applying changes, in order`);
  if (!outcome.side.length) assert.ok(onlyNamed(outcome.effects, action, plan.priorities), `${what}: applied without a dialog, it changes only what its label names`);
  else assert.ok(!onlyNamed(outcome.effects, action, plan.priorities), `${what}: it asks first only when something besides its label changes`);
  const t = textOf(s, plan.priorities, applied.priorities), lines = effectLines(t, outcome.effects);
  const sources = outcome.effects.filter((e) => e.kind === 'source'), skills = [...new Set(sources.map((e) => e.source.skillId))];
  const sourceLines = lines.slice(lines.length - skills.length);
  assert.equal(lines.length, outcome.effects.length - sources.length + skills.length, `${what}: one line per effect and per skill`);
  skills.forEach((skill, i) => {
    assert.ok(sourceLines[i]!.startsWith(`${name(skill)}: `), `${what}: line ${i} is ${name(skill)}'s\n${lines.join('\n')}`);
    for (const e of sources.filter((x) => x.source.skillId === skill)) assert.ok(sourceLines[i]!.includes(e.source.event ? e.source.event.label.replace(/^\[[^\]]*\] /, '') : e.source.detail), `${what}: ${name(skill)}'s line names each of its sources\n${lines.join('\n')}`);
  });
  return outcome;
}

test('an action is worked out again for the latest save, so a stale chip neither recreates, demotes nor copies an old promise', () => {
  const targets: TargetSpec[] = [['Levelheaded', 'preferred', 0], ['Lucky Seven', 'preferred', 0], ['Maverick ○', 'preferred', 3, 3]];
  const s = setup(SWEEP, targets), rendered = actionFor(planOf(s).priorities, 'goal', 'Maverick ○');
  assert.equal(actionLabel(textOf(s, planOf(s).priorities), rendered), 'Move Maverick ○ above Levelheaded in Parent goal');
  const fresh = (next: TargetSpec[]) => { const n = setup(SWEEP, next), plan = planOf(n); return { n, plan, action: panelActions(plan.priorities).find((a) => actionId(a) === actionId(rendered)) }; };
  assert.equal(fresh(targets.filter(([t]) => t !== 'Maverick ○')).action, undefined, 'another tab removed Maverick ○: the move no longer applies, so nothing is re-added');
  assert.equal(fresh(targets.map((t) => t[0] === 'Maverick ○' ? ['Maverick ○', 'required', 3, 3] : t)).action, undefined, 'another tab made it required: nothing demotes it');
  for (const next of [targets.filter(([t]) => t !== 'Levelheaded'), targets.map((t) => t[0] === 'Levelheaded' ? ['Levelheaded', 'preferred', 2] as TargetSpec : t)]) {
    const { n, plan, action } = fresh(next);
    const a = must(action, 'the move is still offered');
    assert.equal(actionLabel(textOf(n, plan.priorities), a), 'Move Maverick ○ above Lucky Seven in Parent goal', 'its label follows the latest save, so the dialog says so');
    const { effects } = checkAction(n, plan, a);
    assert.ok(effects.some((e) => e.kind === 'target-priority' && e.from === 3 && e.to === 0), 'the dialog names the priority it takes');
    assert.ok(effects.some((e) => e.kind === 'listed' && plan.priorities.entries.get(e.key)?.skillId === id('Maverick ○')));
  }
  // The Aston Machan swap keeps Countermeasure, added in another tab, and the dialog describes the run with it.
  const before = setup(sweepWith(20055), [], ['Maverick ○']), swap = actionFor(planOf(before).priorities, 'swap', 'Levelheaded');
  const newer = setup(sweepWith(20055), [], ['Maverick ○', 'Countermeasure']), plan = planOf(newer);
  const now = must(panelActions(plan.priorities).find((a) => actionId(a) === actionId(swap)));
  assert.deepEqual(now.edit, { kind: 'extras', remove: [id('Maverick ○')] });
  const { effects } = checkAction(newer, plan, now);
  assert.ok(effects.some((e) => e.kind === 'listed' && e.key === id('Countermeasure')), 'Countermeasure is then listed, and the dialog says so');
  const saved = { targets: [], addedExtras: [id('Maverick ○'), id('Countermeasure')] };
  applyEdit(saved, now.edit);
  assert.deepEqual(saved.addedExtras, [id('Countermeasure')]);
});

test('the dialog names every source the estimate loses or gains, including chain events an option cuts off', () => {
  const helios = click(setup(HELIOS, [], ['Late Surger Corners ○', 'Early Lead']), 'swap', 'Pace Chaser Corners ○');
  assert.ok(helios.dialog);
  assert.ok(helios.lines.includes('Escape Artist: loses Daitaku Helios\'s chain event 3 "A Smile for the World", option 1 (6.0% chance).'), helios.lines.join('\n'));
  assert.ok(helios.lines.includes('Fast-Paced: loses Daitaku Helios\'s chain event 3 "A Smile for the World", option 1 (6.0% chance).'));
  const bourbon = click(setup(SWEEP, []), 'add', 'Corner Recovery ○');
  assert.ok(bourbon.dialog, 'an add that cuts off another skill asks first');
  assert.deepEqual(bourbon.lines, ['Lists Corner Recovery ○.', 'Corner Recovery ○: gets Mihono Bourbon\'s chain event 1 "I\'m Not a Cyborg", option 2 (74% chance).',
    'Front Runner Straightaways ○: loses Mihono Bourbon\'s chain event 2 "New Values Installed", option 1 (35% chance).']);
  const lucky = click(setup(SWEEP, [['Maverick ○', 'required']]), 'goal', 'Lucky Seven');
  assert.deepEqual(sourceChanges(lucky.effects), [], 'making Lucky Seven required changes no source the estimate credits');
  assert.equal(lucky.gains, false);
  assert.ok(lucky.dialog, 'an edit that gets its skill nothing asks first, though its label names everything it changes');
  assert.ok(lucky.text.intro.includes('This gets Lucky Seven no new source with these cards.'), 'and the dialog says it gains nothing rather than claim Super Lucky Seven');
});

test('removing an extra says what joins the list, and a swap says which added extras it drops', () => {
  const s = setup(sweepWith(20055), [], ['Maverick ○', 'Lone Wolf']);
  const remove = click(s, 'remove', 'Maverick ○');
  assert.ok(remove.dialog, 'Lone Wolf then joins the list, so the remove button asks first');
  assert.deepEqual(remove.lines.slice(0, 2), ['Takes Maverick ○ off the list.', 'Lists Lone Wolf.']);
  assert.ok(remove.lines.includes('Lone Wolf: gets Sweep Tosho\'s chain event 2 "Premeditated Mischief", option 2 (35% chance).'));
  const swap = click(s, 'swap', 'Levelheaded');
  assert.equal(swap.text.title, 'Remove Maverick ○ to get Levelheaded?');
  assert.deepEqual(swap.lines.slice(0, 2), ['Takes Maverick ○ off the list.', 'Removes Lone Wolf from the extras you added; the list leaves it out now.'],
    'Lone Wolf was not in the list: the dialog says it leaves the added extras, not the list');
});

test('two required targets are explained with the targets-only chances the deck search compared, as Parent goal shows them', () => {
  const goal = { ...structuredClone(DEFAULT_GOAL), blueStats: ['speed' as const], blueStars: 3 };
  for (const rate of [0.253, 0.09434]) {
    const settings = { ...gm, circleSparkRate: rate };
    const input = { ...setup(SWEEP, [['Maverick ○', 'required'], ['Levelheaded', 'required']], ['Subdued Late Surgers'], settings).input, pinnedIds: SWEEP, goal };
    const plan = planRun(input, settings, inventory, data, { budget: 8 });
    const u = must(plan.priorities.unlisted.find((x) => x.reason === 'lost'));
    assert.ok(u.advice?.kind === 'decided' && u.advice.kept && plan.search);
    assert.equal(u.advice.kept.probability, plan.search.score.probability, 'the chance quoted for the order kept is the fallback chance Parent goal shows');
    const text = lostWarning(textOf({ input, deck: SWEEP, settings }, plan.priorities), [u]);
    assert.match(text, /for the targeted skills alone, without your extras, keeping Maverick ○ gives a /, 'it says which comparison decided');
  }
  const tie = planOf(setup(SWEEP, [['Sun\'s Blessing', 'required'], ['Earth\'s Blessing', 'required']], ['Lone Wolf'])).priorities;
  const tied = lostOf(tie, 'Earth\'s Blessing');
  assert.equal(tied.advice?.kind, 'tied');
  assert.match(lostWarning(textOf(setup(SWEEP, []), tie), [tied]), /for the targeted skills alone, without your extras, keeping Earth's Blessing gives the same parent goal chance as keeping/);
});

test('the deck search worker builds no statuses or advice', () => {
  const s = setup(SWEEP, [['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred']], ['Lone Wolf']);
  const list = planRun(s.input, gm, inventory, data, { selection: SWEEP.map((c, i) => ({ id: c, lb: 4, borrowed: i === 5 })), search: false, panel: false }).priorities;
  assert.deepEqual(list.extras, []);
  assert.ok(list.unlisted.every((u) => !u.advice));
});

test('short reasons describe reach, availability and priority as they are', () => {
  const turbo = setup([30026, 20009, 20005, 30107, 30137, 30078], []), tl = planOf(turbo).priorities;
  assert.equal(addTip(textOf(turbo, tl), entry(tl, 'Watchful Eye'), statusOf(tl, 'Watchful Eye') as Extract<ExtraStatus, { kind: 'add' }>),
    'Adds Watchful Eye to the list. It is option 2 of Twin Turbo\'s chain event 3 "Turbo Is Strong!", which the run reaches on 25% of runs.');
  const fuku = setup(SWEEP.map((c) => c === 20023 ? 20022 : c), [['Lucky Seven', 'preferred']]), fl = planOf(fuku).priorities;
  const superLucky = must(fl.unlisted.find((u) => u.reason === 'hints'));
  assert.match(REASONS.hints.tip(textOf(fuku, fl), superLucky), /It can come from Matikanefukukitaru's chain event 3 "Finding Miraculous Joy!"( \(part of the time\))? and hints\.$/);
  const right = setup(SWEEP, [['Right-Handed ○', 'required']]), rp = planOf(right);
  assert.equal(rp.priorities.listed.length, 0);
  assert.equal(rp.goalEstimate.required[0]!.available, 0, 'Right-Handed has no source in this deck');
  assert.doesNotMatch(EMPTY_LIST, /gets every/, 'the empty list does not claim the run gets every targeted skill');
  const p3 = setup(SWEEP, [['Maverick ○', 'preferred', 3], ['Lucky Seven', 'preferred', 0]]), pl = planOf(p3).priorities;
  const [item] = heldItems(pl, entry(pl, 'Lucky Seven').key);
  assert.equal(heldChipTip(textOf(p3, pl), entry(pl, 'Lucky Seven').key, must(item)),
    'Move Maverick ○ above Lucky Seven in Parent goal. Maverick ○ ranks below Lucky Seven in Parent goal, at priority 3 against 0, and they share an event that the run takes one option of.');
});

test('the dialog names the parent goal chance an edit changes', () => {
  const blue = { ...structuredClone(DEFAULT_GOAL), blueStats: ['speed' as const], blueStars: 3 };
  const s = setup(SWEEP, [['Maverick ○', 'required']]), withGoal = { ...s, input: { ...s.input, goal: blue } };
  const lucky = click(withGoal, 'goal', 'Lucky Seven');
  const chance = must(lucky.effects.find((e) => e.kind === 'goal-chance'), 'a goal-chance effect');
  assert.ok(chance.after.low < chance.before.low, 'a required target with no source lowers the chance');
  assert.ok(lucky.dialog);
  assert.match(lucky.lines.join('\n'), /^The parent goal chance drops from [\d.]+% to [\d.]+%\.$/m);
  assert.ok(lucky.lines.includes('Adds Lucky Seven to Parent goal as a required target at 2★+, at the end of Parent goal\'s required targets.'), 'a new required target joins the end of the required group');
  const state = { saved: withGoal.input, list: lucky.plan.priorities, sources: new Map(), deck: [] };
  const range = editEffects({ ...state, chance: { low: 0, high: 0.051 } }, { ...state, chance: { low: 0, high: 0.063 } }, lucky.action);
  assert.deepEqual(range, [{ kind: 'goal-chance', before: { low: 0, high: 0.051 }, after: { low: 0, high: 0.063 } }], 'a range that moves only at its top end is a change');
  assert.deepEqual(effectLines(textOf(withGoal, lucky.plan.priorities), range), ['The parent goal chance rises from between 0% and 5.1% to between 0% and 6.3%.']);
});

test('a goal chance change too small to show at the page\'s precision is not a change', () => {
  const s = setup(SWEEP, [['Maverick ○', 'required']]), blue = { ...s, input: { ...s.input, goal: { ...structuredClone(DEFAULT_GOAL), blueStats: ['speed' as const], blueStars: 3 } } };
  const plan = planOf(blue), shownAlike = (a: number, b: number) => (a * 100).toFixed(2) === (b * 100).toFixed(2);
  const adds = panelActions(plan.priorities).filter((a) => a.kind === 'add').map((a) => ({ exact: actionOutcome(plan, blue.input, a, onDeck(plan, gm)), shown: actionOutcome(plan, blue.input, a, onDeck(plan, gm), shownAlike) }));
  assert.ok(adds.some(({ exact }) => exact.effects.some((e) => e.kind === 'goal-chance')), 'listing an extra moves the chance through the rank estimate');
  for (const { shown } of adds) for (const e of shown.effects) if (e.kind === 'goal-chance') assert.ok(!shownAlike(e.before.low, e.after.low) || !shownAlike(e.before.high, e.after.high));
  assert.ok(adds.some(({ exact, shown }) => exact.asks && !shown.asks), 'an add that only moves the chance unseen applies at once');
});

test('a skill a preferred target holds, behind a required one, is offered as required', () => {
  const s = setup(SWEEP, [['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred'], ['Levelheaded', 'required'], ['Lone Wolf', 'preferred']]);
  const plan = planOf(s), maverick = lostOf(plan.priorities, 'Maverick ○');
  assert.equal(maverick.advice?.kind, 'required', 'moving Maverick ○ above Lucky Seven would leave it to Levelheaded');
  const action = actionFor(plan.priorities, 'goal', 'Maverick ○');
  assert.equal(actionLabel(textOf(s, plan.priorities), action), 'Make Maverick ○ required');
  assert.ok(checkAction(s, plan, action).gains, 'and making it required gets it its event');
  assert.match(adviceText(textOf(s, plan.priorities), maverick.entry, maverick.by!, maverick.advice),
    /^Above Lucky Seven in Parent goal, Maverick ○ would still lose the event to Levelheaded, which is required: required targets keep their events over preferred ones\. Making Maverick ○ required is offered under Lucky Seven/);
});

test('a Parent goal edit on a deck the page rebuilds from the goal names the cards that change', () => {
  const base = setup([], [['Maverick ○', 'required']]), s = { ...base, input: { ...base.input, goal: { ...base.input.goal, blueStats: [] } } };
  const plan = planRun(s.input, gm, inventory, data, { search: false });
  const replan = (run: RunInput) => planRun(run, gm, inventory, data, { previous: selectionOf(plan), search: false, panel: false });
  const moves = panelActions(plan.priorities).filter((a) => a.kind === 'goal').map((a) => ({ a, o: actionOutcome(plan, s.input, a, replan) }));
  const changed = must(moves.find(({ o }) => o.effects.some((e) => e.kind === 'deck')), 'a goal edit that changes the cards without blue sparks');
  const t = textOf(s, plan.priorities, changed.o.after.priorities);
  const text = confirmText(t, changed.a, changed.o.effects, { gains: changed.o.gains, relabeled: false, search: false });
  assert.ok(changed.o.asks, 'a change of cards asks first');
  assert.ok(!text.intro.some((x) => x.includes('these cards')), 'the dialog does not say it keeps these cards');
  assert.match(effectLines(t, changed.o.effects).join('\n'), /^The deck (then uses .+ in place of|gains|loses) .+\.$/m);
});

test('the deck search note shows only when a search can change the deck', () => {
  const s = setup(SWEEP, []);
  assert.equal(deckFixed(planOf(s)), false);
  assert.equal(deckFixed(planOf({ ...s, input: { ...s.input, pinnedIds: SWEEP } })), true, 'six pinned cards are the whole deck');
  const lucky = click(setup(SWEEP, [['Maverick ○', 'required']]), 'goal', 'Lucky Seven');
  const t = textOf(setup(SWEEP, []), lucky.plan.priorities);
  assert.equal(confirmText(t, lucky.action, lucky.effects, { gains: false, relabeled: false, search: false }).note, null);
  assert.equal(confirmText(t, lucky.action, lucky.effects, { gains: false, relabeled: false, search: true }).note, 'The deck search then runs again for the changed goal and may pick other cards.');
});

test('an add that changes nothing else applies at once', () => {
  const quiet = click(setup(SWEEP, []), 'add', 'Subdued Late Surgers');
  assert.equal(quiet.dialog, false);
  assert.deepEqual(quiet.effects.map((e) => e.kind), ['listed', 'source']);
});

test('a Parent goal move names where the target goes and what each skill gains and loses', () => {
  const move = click(setup(SWEEP, [['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred', 3]]), 'goal', 'Maverick ○');
  assert.equal(move.text.title, 'Move Maverick ○ above Levelheaded in Parent goal?');
  assert.deepEqual(move.lines, [
    'Moves Maverick ○ to just above Levelheaded in Parent goal.',
    'Sets Maverick ○\'s priority to 0 instead of 3.',
    'Lists Maverick ○.',
    'Maverick ○: gets Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 2 (74% chance).',
    'Levelheaded: loses Sweep Tosho\'s chain event 2 "Premeditated Mischief", option 1 (35% chance).',
    'Lucky Seven: loses Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 1 (74% chance).',
  ]);
  const family = click(setup(SWEEP, [['Earth\'s Blessing', 'preferred'], ['Sea\'s Blessing', 'preferred']]), 'goal', 'Sea\'s Blessing');
  assert.ok(family.after.priorities.listed.some((w) => w.form === 'Sea\'s Blessing'), 'a family moves as one target');
  assert.equal(heldItems(family.plan.priorities, family.plan.priorities.listed[0]!.key).filter((i) => i.edit.id === id('Sea\'s Blessing')).length, 1, 'its white and gold forms share one chip');
});

test('tooltips describe the current plan: a swap says why the skills compete, a kept-off extra where its action is', () => {
  const s = setup(sweepWith(20029), [], ['Lone Wolf']), list = planOf(s).priorities, swap = statusOf(list, 'Maverick ○');
  assert.ok(swap.kind === 'swap');
  assert.equal(swapTip(textOf(s, list), entry(list, 'Maverick ○'), swap), 'List Maverick ○ instead of Lone Wolf. The option that gives Maverick ○ would end the chain before the event that gives Lone Wolf.');
  const k = setup(SWEEP, [['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred']]), kl = planOf(k).priorities;
  assert.equal(keptOffTip(textOf(k, kl), entry(kl, 'Lone Wolf'), statusOf(kl, 'Lone Wolf')),
    'Lone Wolf shares an event with Levelheaded, a targeted skill, and the run takes only one option. Adding Lone Wolf to Parent goal just above Levelheaded as a preferred target is offered under Levelheaded in Targeted skills not listed.');
  const ticket = setup(sweepWith(30046), [['Medium Straightaways ○', 'preferred']]), tl = planOf(ticket).priorities;
  assert.equal(comesWithText(textOf(ticket, tl), entry(tl, 'Medium Straightaways ○').key), 'On the same option as Medium Straightaways ○, option 1 of its event, which the run takes without a listing, so it gets both.');
});

test('a full list names only the skills an add also lists', () => {
  const s = setup([30068, 30048, 30070, 30008, 30091, 30017], [['Intimidate', 'preferred'], ['Second Wind', 'preferred'], ['Snowy Days ○', 'preferred']],
    ['Pace Chaser Savvy ○', 'Deep Breaths', 'Subdued Late Surgers', 'Focus', 'Keeping the Lead', 'Earth\'s Blessing', 'Corner Acceleration ○']);
  const list = planOf(s).priorities, status = statusOf(list, 'Playtime\'s Over!');
  assert.deepEqual(status, { kind: 'full', lists: [entry(list, 'Snowy Days ○').key], free: 1 });
  assert.equal(addTip(textOf(s, list), entry(list, 'Playtime\'s Over!'), status as Extract<ExtraStatus, { kind: 'full' }>),
    'The game takes 10 skills, and the list has room for 1 more. Adding Playtime\'s Over! also lists Snowy Days ○, so it needs 2.');
});

test('a Parent goal move whose anchor another tab removed keeps the target in its place', () => {
  const run = { addedExtras: [], targets: [10, 20, 30].map((i) => ({ id: i, role: 'preferred' as const, stars: 2, priority: 0 })) };
  applyEdit(run, { kind: 'target', id: 30, role: 'preferred', before: 99 });
  assert.deepEqual(run.targets.map((x) => x.id), [10, 20, 30]);
  applyEdit(run, { kind: 'target', id: 30, role: 'preferred', before: 10 });
  assert.deepEqual(run.targets.map((x) => x.id), [30, 10, 20]);
});

test('every action offered on real decks lists exactly what applying it changes in the estimate, and asks first unless only its label changes', () => {
  const decks = [SWEEP, sweepWith(20029), sweepWith(20055), sweepWith(30070), HELIOS, [30070, 30017, 20021, 20005, 30032, 30036], [30026, 20009, 20005, 30107, 30137, 30078]];
  const names = ['Maverick ○', 'Levelheaded', 'Lucky Seven', 'Lone Wolf', 'Playtime\'s Over!', 'Corner Acceleration ○', 'Snowy Days ○', 'Ramp Up', 'Early Lead', 'Sea\'s Blessing', 'Earth\'s Blessing', 'Late Surger Corners ○', 'Corner Recovery ○'];
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const seen = { add: 0, remove: 0, swap: 0, goal: 0, direct: 0, dialog: 0, chance: 0 };
  for (let n = 0; n < 21; n++) {
    const deck = decks[n % decks.length]!, picked = names.filter(() => rand() < 0.35);
    const targets = picked.filter(() => rand() < 0.6).map((t): TargetSpec => [t, rand() < 0.3 ? 'required' : 'preferred', Math.floor(rand() * 3)]);
    const plain = setup(deck, targets, picked.filter((t) => !targets.some(([x]) => x === t)));
    const s = n % 2 ? { ...plain, input: { ...plain.input, goal: { ...plain.input.goal, blueStats: ['speed' as const], blueStars: 3 } } } : plain, plan = planOf(s);
    for (const action of panelActions(plan.priorities)) {
      const { side, effects } = checkAction(s, plan, action);
      seen[action.kind]++;
      if (effects.some((e) => e.kind === 'goal-chance')) seen.chance++;
      seen[side.length ? 'dialog' : 'direct']++;
    }
  }
  for (const [kind, count] of Object.entries(seen)) assert.ok(count >= 3, `the setups exercise ${kind} (${count})`);
});

test('labels name what each action does', () => {
  const s = setup(sweepWith(20055), [], ['Maverick ○']), list = planOf(s).priorities, t = textOf(s, list);
  const labels = panelActions(list).filter((a) => a.kind !== 'add').map((a) => actionLabel(t, a));
  for (const label of ['Remove Maverick ○ to get Levelheaded', 'List Lone Wolf instead of Maverick ○', 'Remove Maverick ○ from the list']) assert.ok(labels.includes(label), `${label} among ${labels.join('; ')}`);
  const w: WishlistEntry = entry(list, 'Maverick ○');
  assert.equal(entryName(w), 'Maverick ○');
});
