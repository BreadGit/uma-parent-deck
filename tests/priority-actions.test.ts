import { test } from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.ts';
import { loadData } from '../src/data.ts';
import { DEFAULT_SETTINGS, type Settings } from '../src/settings.ts';
import { DEFAULT_GOAL, emptyPinkLineage } from '../src/model/goal-input.ts';
import { actionId, applyEdit, deckFixed, editedInput, heldItems, deckSearchChange, panelActions, planRun, type ExtraStatus, type PanelAction, type PriorityList, type RunInput, type RunPlan } from '../src/model/run.ts';
import { actionOutcome, editEffects, type ChanceRange, type DeckCard, type Effect, type Shown } from '../src/model/edit-effects.ts';
import { creditedSources, creditedTargets } from '../src/model/skill-purchases.ts';
import { isEventSource, resolveTarget, type SkillSource } from '../src/model/sparks.ts';
import { checkSeen, type PageView } from './dialog-reader.ts';
import type { WishlistEntry } from '../src/model/deck.ts';
import type { Inventory } from '../src/types.ts';
import { GRANDMASTERS } from '../src/model/rules.ts';
import { chanceRange } from '../src/ui/chance-text.ts';
import { placeText } from '../src/model/source-names.ts';
import { sourceChance } from '../src/ui/source-text.ts';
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
const textOf = (s: Setup, list: PriorityList, after?: PriorityList): TextContext => {
  const base = { skill: (i: number) => data.skillById.get(i)?.name ?? String(i), family: (i: number) => resolveTarget(i, data)?.name ?? String(i),
    card: (i: number) => { const c = data.cardById.get(i); return c ? `${c.charName} ${c.title}` : String(i); }, target: (i: number) => s.input.targets.find((t) => t.id === i) };
  return { list, grandmasters: true, names: panelNames(after ? { ...list, entries: new Map([...after.entries, ...list.entries]) } : list, base),
    ...(after ? { namesAfter: panelNames({ ...after, entries: new Map([...list.entries, ...after.entries]) }, base) } : {}) };
};
/** Plans the run as the page does after an edit while it keeps the cards shown: on the same deck. */
const onDeck = (plan: RunPlan, settings: Settings) => (run: RunInput) => planRun(run, settings, inventory, data, { selection: selectionOf(plan), search: false, panel: false });
const selectionOf = (plan: RunPlan) => plan.deckResult.deck.map((e) => ({ id: e.card.id, lb: e.lb, ...(e.borrowed ? { borrowed: true } : {}) }));
const entry = (list: PriorityList, name: string) => must([...list.entries.values()].find((w) => w.skillId === id(name) && !w.form) ?? [...list.entries.values()].find((w) => w.skillId === id(name)), name);
const statusOf = (list: PriorityList, name: string) => must(list.extras.find((x) => x.entry.skillId === id(name)), `${name} among the extras`).status;
const lostOf = (list: PriorityList, name: string) => must(list.unlisted.find((u) => u.entry.skillId === id(name) && u.reason === 'lost'), `${name} lost`);
const actionFor = (list: PriorityList, kind: PanelAction['kind'], name: string) => must(panelActions(list).find((a) => a.kind === kind && (list.entries.get(a.key)?.skillId === id(name) || a.kind === 'goal' && a.edit.id === id(name))), `${kind} for ${name}`);
const name = (skillId: number) => data.skillById.get(skillId)!.name;
/** The parent goal chance as the page's headline writes it. */
const shown = (c: ChanceRange) => chanceRange(c.low, c.high);
/** Chances as the page writes them: the headline's and Target coverage's. */
const SHOWN: Shown = { chance: shown, source: sourceChance };

/** What clicking `action` on `s` shows: the effects, whether a dialog asks first, and the dialog's lines. */
function click(s: Setup, kind: PanelAction['kind'], skill: string) {
  const plan = planOf(s), action = actionFor(plan.priorities, kind, skill);
  const outcome = actionOutcome(plan, s.input, action, onDeck(plan, s.settings), SHOWN);
  const t = textOf(s, plan.priorities, outcome.after.priorities);
  return { plan, action, ...outcome, lines: effectLines(t, outcome.effects), dialog: outcome.asks,
    text: confirmText(t, action, outcome.effects, { own: outcome.own, forms: outcome.forms, gains: outcome.gains, relabeled: false, search: false }) };
}
const sourceChanges = (effects: readonly Effect[]) => effects.flatMap((e) => e.kind === 'source'
  ? [`${name(e.source.skillId)} | ${e.source.event ? `${e.source.event.key}@${e.source.event.optionIndex + 1}` : e.source.detail} | ${e.before.toFixed(4)} -> ${e.after.toFixed(4)}`] : []);

/** A source's place as the page's tooltips show it: its event, with the card's character and title, and option, a card's hints, or its description. */
const placeOf = (src: SkillSource) => isEventSource(src) ? `${src.event.label.replace(/^\[([^\]]*)\] (.+?)'s /, "$2 [$1]'s ")}${src.event.option ? `, option ${src.event.optionIndex + 1}` : ''}`
  : src.cardName ? `${src.kind === 'hint' ? 'hints from ' : ''}${cardTitle(src.cardName)}${src.kind === 'hint' ? '' : `: ${src.detail}`}` : src.detail;
/** A card as the deck names it, character then title. */
const cardTitle = (cardName: string) => { const c = data.cards.find((x) => x.name === cardName); return c ? `${c.charName} ${c.title}` : cardName; };
const cardText = (e: RunPlan['deckResult']['deck'][number]) => `${e.card.charName} ${e.card.title} (${e.borrowed ? 'borrowed' : 'owned'} at LB${e.lb})`;
/**
 * What the page shows for `plan`, the plan of saved run `run`, with the sources the estimate credits each skill from among
 * `families`; a target is named as the panel names it, by its targeted skill's entry in either list, `t`.
 */
function viewOf(plan: RunPlan, run: RunInput, families: ReturnType<typeof creditedTargets>, t: TextContext): PageView {
  const sources = new Map<string, Map<string, number>>(), credited = creditedSources(plan.deckResult.deck.map((e) => ({ card: e.card, lb: e.lb })), plan.ctx, families);
  const shown = (list: readonly SkillSource[]) => list.map((src) => `${name(src.skillId)} ${placeOf(src)} ${sourceChance(src.pObtain)}`).sort();
  for (const target of plan.targets) assert.deepEqual(shown(credited.get(target.id) ?? []), shown(plan.deckResult.coverage.get(target.id) ?? []), `${target.name}'s sources and chances as Target coverage shows them`);
  for (const list of credited.values()) for (const src of list) {
    const bySkill = sources.get(name(src.skillId)) ?? new Map<string, number>(), place = placeOf(src);
    bySkill.set(place, (bySkill.get(place) ?? 0) + src.pObtain);
    sources.set(name(src.skillId), bySkill);
  }
  const g = plan.goalEstimate;
  return { list: plan.priorities.listed.map(entryName), extras: run.addedExtras.map(name), orderKept: !!plan.priorities.goalOrderKept,
    targets: run.targets.map((x) => ({ name: t.names.family(x.id), role: x.role, stars: x.stars, priority: x.priority })),
    deck: plan.deckResult.deck.map(cardText), chance: g.probability === null ? null : chanceRange(g.probability, g.upperProbability ?? g.probability), sources };
}
/** The skills an action is for: the extra it adds, removes or swaps in and the one it swaps out, or every skill of the target family it edits. */
function ownSkills(plan: RunPlan, action: PanelAction) {
  const skill = (key: number) => plan.priorities.entries.get(key)?.skillId ?? key;
  if (action.kind === 'goal') return [...must(resolveTarget(action.edit.id, data)).familyIds].map(name);
  return [name(skill(action.key)), ...(action.kind === 'swap' ? [name(skill(action.other))] : [])];
}
/**
 * Clicks `action` on `plan` as the page does, where `replan` is the plan the page first shows for a saved run, applies
 * it, and checks what the user saw against the page after, with the dialog's text read by the reader.
 */
function checkAction(s: Setup, plan: RunPlan, action: PanelAction, inv = inventory, page = false) {
  const options = page ? { previous: selectionOf(plan), search: false } : { selection: selectionOf(plan), search: false };
  const outcome = actionOutcome(plan, s.input, action, (run) => planRun(run, s.settings, inv, data, { ...options, panel: false }), SHOWN);
  const edited = editedInput(s.input, action.edit), run = { ...s.input, ...edited };
  const applied = planRun(run, s.settings, inv, data, options);
  const label = actionLabel(textOf(s, plan.priorities), action);
  const dialog = outcome.asks ? confirmText(textOf(s, plan.priorities, outcome.after.priorities), action, outcome.effects, { own: outcome.own, forms: outcome.forms, gains: outcome.gains, relabeled: false, search: false }) : null;
  const deck = (p: RunPlan) => p.deckResult.deck.map((e) => ({ card: e.card, lb: e.lb }));
  const families = [...creditedTargets(deck(plan), plan.ctx), ...creditedTargets(deck(applied), applied.ctx)];
  const where = `${actionId(action)} on ${JSON.stringify({ deck: s.deck, targets: s.input.targets, extras: s.input.addedExtras, blue: s.input.goal.blueStats, pins: s.input.pinnedIds })}`;
  const both = textOf(s, plan.priorities, applied.priorities);
  const forms = (ids: number[]) => [...new Set(ids.flatMap((i) => [...(resolveTarget(i, data)?.familyIds ?? [i])]))].map(name);
  const featured = forms([...s.input.targets, ...run.targets].map((x) => x.id).concat([plan, applied].flatMap((p) => p.priorities.listed.map((w) => w.skillId))));
  const way = checkSeen({ label, dialog, own: ownSkills(plan, action), featured }, viewOf(plan, s.input, families, both), viewOf(applied, run, families, both), where);
  return { ...outcome, way, dialog };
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
  assert.ok(helios.lines.includes('Escape Artist: loses Daitaku Helios\'s chain event 3 "A Smile for the World" (6.0% chance).'), helios.lines.join('\n'));
  assert.ok(helios.lines.includes('Fast-Paced: loses Daitaku Helios\'s chain event 3 "A Smile for the World" (6.0% chance).'));
  const bourbon = click(setup(SWEEP, []), 'add', 'Corner Recovery ○');
  assert.ok(bourbon.dialog, 'an add that cuts off another skill asks first');
  assert.deepEqual(bourbon.lines, ['Lists Corner Recovery ○.', 'Corner Recovery ○: gets Mihono Bourbon\'s chain event 1 "I\'m Not a Cyborg", option 2 (74.0% chance).',
    'Front Runner Straightaways ○: loses Mihono Bourbon\'s chain event 2 "New Values Installed" (35.0% chance).']);
  const lucky = click(setup(SWEEP, [['Maverick ○', 'required']]), 'goal', 'Lucky Seven');
  assert.deepEqual(sourceChanges(lucky.effects), [], 'making Lucky Seven required changes no source the estimate credits');
  assert.equal(lucky.gains, false);
  assert.ok(lucky.dialog, 'an edit that gets its skill nothing asks first, though its label names everything it changes');
  assert.ok(lucky.text.intro.includes('This gets Lucky Seven no new source with these cards.'), 'and the dialog says it gains nothing rather than claim Super Lucky Seven');
});

test('a skill every option of an event gives names no option and keeps its source when the option taken changes', () => {
  const sasami = click(setup([30080, ...SWEEP.filter((c) => c !== 30078 && c !== 20005), 30078], []), 'add', 'Risky Business');
  assert.ok(!sasami.lines.some((line) => line.startsWith('Nothing Ventured: ')), `Sasami Anshinzawa's date 3 gives Nothing Ventured on either option, so taking option 2 for Risky Business changes nothing for it:\n${sasami.lines.join('\n')}`);
  assert.equal(sasami.dialog, false, 'and adding Risky Business applies at once');
});

test('a skill tooltip names an event that gives the skill on every option when listing it raises the chance', () => {
  const s = setup([10074, ...SWEEP.filter((c) => c !== 30078 && c !== 20005), 30078], []), plan = planOf(s), risky = entry(plan.priorities, 'Risky Business');
  const sasami = click(s, 'add', 'Risky Business');
  assert.ok(sasami.lines.some((line) => line.startsWith('Risky Business: ') && line.includes('Sasami Anshinzawa\'s date 3 "The Final Race ☆ For a Worry-Free Future!" rises from 48.5% to 97.0% chance')), sasami.lines.join('\n'));
  assert.deepEqual(risky.events.map((e) => placeText(e)), ['Sasami Anshinzawa\'s random event 2 "A Pleasant Practice Partner?", option 3',
    'Sasami Anshinzawa\'s date 3 "The Final Race ☆ For a Worry-Free Future!"'], 'the tooltip names the date the listing steers, without an option, as Target coverage does');
  assert.equal(addTip(textOf(s, plan.priorities), risky, statusOf(plan.priorities, 'Risky Business') as Extract<ExtraStatus, { kind: 'add' }>),
    'Adds Risky Business to the list. It is option 3 of Sasami Anshinzawa\'s random event 2 "A Pleasant Practice Partner?" and Sasami Anshinzawa\'s date 3 "The Final Race ☆ For a Worry-Free Future!".');
});

test('removing an extra says what joins the list, and a swap says which added extras it drops', () => {
  const s = setup(sweepWith(20055), [], ['Maverick ○', 'Lone Wolf']);
  const remove = click(s, 'remove', 'Maverick ○');
  assert.ok(remove.dialog, 'Lone Wolf then joins the list, so the remove button asks first');
  assert.deepEqual(remove.lines.slice(0, 2), ['Takes Maverick ○ off the list.', 'Lists Lone Wolf.']);
  assert.ok(remove.lines.includes('Lone Wolf: gets Sweep Tosho\'s chain event 2 "Premeditated Mischief", option 2 (35.0% chance).'));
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
    'Adds Watchful Eye to the list. It is option 2 of Twin Turbo\'s chain event 3 "Turbo Is Strong!", which the chain goes on to 25% of the time after the options the run takes at its earlier events.',
    'the 25% is the share the earlier options leave the chain going, not the 3.0% chance the dialog gives the source');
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
  const range = editEffects({ ...state, chance: { low: 0, high: 0.051 } }, { ...state, chance: { low: 0, high: 0.063 } }, lucky.action, SHOWN);
  assert.deepEqual(range, [{ kind: 'goal-chance', before: { low: 0, high: 0.051 }, after: { low: 0, high: 0.063 } }], 'a range that moves only at its top end is a change');
  assert.deepEqual(effectLines(textOf(withGoal, lucky.plan.priorities), range), ['The parent goal chance rises from between 0% and 5.1% to between 0% and 6.3%.']);
});

test('a goal chance change asks only when the headline the page shows changes', () => {
  const fixedSpread = { ...gm, skillScoreSd: 240 };
  const s = setup(SWEEP, [['Maverick ○', 'required']], [], fixedSpread), blue = { ...s, input: { ...s.input, goal: { ...structuredClone(DEFAULT_GOAL), blueStats: ['speed' as const], blueStars: 3 } } };
  const plan = planOf(blue), exactly = (c: ChanceRange) => `${c.low} ${c.high}`;
  const adds = panelActions(plan.priorities).filter((a) => a.kind === 'add').map((a) => ({ exact: actionOutcome(plan, blue.input, a, onDeck(plan, fixedSpread), { ...SHOWN, chance: exactly }), page: actionOutcome(plan, blue.input, a, onDeck(plan, fixedSpread), SHOWN) }));
  assert.ok(adds.some(({ exact }) => exact.effects.some((e) => e.kind === 'goal-chance')), 'listing an extra moves the chance through the rank estimate');
  for (const { page } of adds) for (const e of page.effects) if (e.kind === 'goal-chance') assert.notEqual(shown(e.before), shown(e.after));
  assert.ok(adds.some(({ exact, page }) => exact.asks && !page.asks), 'an add that only moves the chance below the headline\'s precision applies at once');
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
  const moves = panelActions(plan.priorities).filter((a) => a.kind === 'goal').map((a) => ({ a, o: actionOutcome(plan, s.input, a, replan, SHOWN) }));
  const changed = must(moves.find(({ o }) => o.effects.some((e) => e.kind === 'deck')), 'a goal edit that changes the cards without blue sparks');
  const t = textOf(s, plan.priorities, changed.o.after.priorities);
  const text = confirmText(t, changed.a, changed.o.effects, { own: changed.o.own, forms: changed.o.forms, gains: changed.o.gains, relabeled: false, search: false });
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
  assert.equal(confirmText(t, lucky.action, lucky.effects, { own: lucky.own, forms: lucky.forms, gains: false, relabeled: false, search: false }).note, null);
  assert.equal(confirmText(t, lucky.action, lucky.effects, { own: lucky.own, forms: lucky.forms, gains: false, relabeled: false, search: 'cards' }).note, 'The deck search then runs again for the changed goal and may pick other cards.');
  assert.equal(confirmText(t, lucky.action, lucky.effects, { own: lucky.own, forms: lucky.forms, gains: false, relabeled: false, search: 'borrow' }).note, 'The deck search then runs again for the changed goal and may borrow a different one of your pinned cards.');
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
    'Maverick ○: gets Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 2 (74.0% chance).',
    'Levelheaded: loses Sweep Tosho\'s chain event 2 "Premeditated Mischief", option 1 (35.0% chance).',
    'Lucky Seven: loses Sweep Tosho\'s chain event 1 "Some Very Green Friends", option 1 (74.0% chance).',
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

test('on real decks, every offered action shows before applying exactly what the page shows after it', () => {
  const decks = [SWEEP, sweepWith(20029), sweepWith(20055), sweepWith(30070), HELIOS, [30070, 30017, 20021, 20005, 30032, 30036], [30026, 20009, 20005, 30107, 30137, 30078]];
  const names = ['Maverick ○', 'Levelheaded', 'Lucky Seven', 'Lone Wolf', 'Playtime\'s Over!', 'Corner Acceleration ○', 'Snowy Days ○', 'Ramp Up', 'Early Lead', 'Sea\'s Blessing', 'Earth\'s Blessing', 'Late Surger Corners ○', 'Corner Recovery ○', 'Meticulous Measures', 'Firm Conditions ○'];
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const seen = { add: 0, remove: 0, swap: 0, goal: 0, direct: 0, dialog: 0, chance: 0, deck: 0, more: 0 };
  const blue = (s: Setup): Setup => ({ ...s, input: { ...s.input, goal: { ...s.input.goal, blueStats: ['speed' as const], blueStars: 3 } } });
  const noBlue = (s: Setup): Setup => ({ ...s, input: { ...s.input, goal: { ...s.input.goal, blueStats: [] } } });
  const pick = () => {
    const picked = names.filter(() => rand() < 0.35), targets = picked.filter(() => rand() < 0.6).map((t): TargetSpec => [t, rand() < 0.3 ? 'required' : 'preferred', Math.floor(rand() * 3)]);
    return { targets, extras: picked.filter((t) => !targets.some(([x]) => x === t)) };
  };
  const run = (s: Setup, plan: RunPlan, inv = inventory, page = false) => {
    for (const action of panelActions(plan.priorities)) {
      const { effects, way, dialog } = checkAction(s, plan, action, inv, page);
      seen[action.kind]++;
      seen[way]++;
      if (effects.some((e) => e.kind === 'goal-chance')) seen.chance++;
      if (effects.some((e) => e.kind === 'deck')) seen.deck++;
      if (dialog?.more) seen.more++;
    }
  };
  // On a fixed deck, as when the page keeps the cards it shows.
  for (let n = 0; n < 21; n++) {
    const { targets, extras } = pick(), plain = setup(decks[n % decks.length]!, targets, extras);
    const s = n % 2 ? blue(plain) : plain;
    run(s, planOf(s));
  }
  // As the page plans: the deck it rebuilds from the goal without blue sparks, every card owned at LB4.
  for (let n = 0; n < 2; n++) {
    const { targets, extras } = n ? pick() : { targets: [], extras: [] }, s = noBlue(setup([], [['Maverick ○', 'required'], ...targets.filter(([t]) => t !== 'Maverick ○')], extras.filter((t) => t !== 'Maverick ○')));
    run(s, planRun(s.input, gm, inventory, data, { search: false }), inventory, true);
  }
  // Six pinned cards, two owned at LB0: with blue sparks the page keeps the borrowed card the search picked, without them
  // it picks one again from the goal.
  const mixed: Record<string, number> = { ...inventory, 20023: 0, 30137: 0 };
  for (let n = 0; n < 5; n++) {
    const { targets, extras } = n ? pick() : { targets: [], extras: [] }, plain = setup(SWEEP, [['Maverick ○', 'required'], ...targets.filter(([t]) => t !== 'Maverick ○')], extras.filter((t) => t !== 'Maverick ○'));
    const base = n % 2 ? blue(plain) : noBlue(plain), s = { ...base, input: { ...base.input, pinnedIds: SWEEP } };
    const borrowed = SWEEP[n]!;
    run(s, n % 2 ? planRun(s.input, gm, mixed, data, { selection: SWEEP.map((c) => ({ id: c, lb: c === borrowed ? 4 : mixed[c]!, borrowed: c === borrowed })), search: false })
      : planRun(s.input, gm, mixed, data, { search: false }), mixed, true);
  }
  // Grandmasters with the skill event option never taken.
  const never = { ...gm, scenarioPickRate: 0 };
  for (let n = 0; n < 3; n++) {
    const { targets, extras } = pick(), s = setup(decks[n]!, targets, extras, never);
    run(s, planOf(s));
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

/** Grandmasters, 4★ Seiun Sky, Speed blue goal, the Sweep deck pinned with Sweep Tosho and Progenitors and Guides owned at LB0, Maverick ○ required. */
const MIXED: Record<string, number> = { ...inventory, 20023: 0, 30137: 0 };
function pinnedMixed(borrowed: number) {
  const base = setup(SWEEP, [['Maverick ○', 'required']]);
  const s = { ...base, input: { ...base.input, pinnedIds: SWEEP, goal: { ...base.input.goal, blueStats: ['speed' as const], blueStars: 3 } } };
  return { s, plan: planRun(s.input, gm, MIXED, data, { selection: SWEEP.map((c) => ({ id: c, lb: c === borrowed ? 4 : MIXED[c]!, borrowed: c === borrowed })), search: false }) };
}

test('the deck change names the limit break and the borrowed card, not only which cards', () => {
  const { s, plan } = pinnedMixed(30137), lucky = actionFor(plan.priorities, 'goal', 'Lucky Seven');
  const state = (deck: DeckCard[]) => ({ saved: s.input, list: plan.priorities, sources: new Map(), deck, chance: null });
  const progenitors = { id: 30137, lb: 4, borrowed: true }, sweep = { id: 20023, lb: 0, borrowed: false };
  const effects = editEffects(state([sweep, progenitors]), state([{ id: 20023, lb: 4, borrowed: true }, { id: 30137, lb: 0, borrowed: false }]), lucky, SHOWN);
  assert.equal(effects.length, 1, 'the same six cards, held otherwise, are a change to the deck');
  assert.deepEqual(effectLines(textOf(s, plan.priorities), effects), ['The deck then has Sweep Tosho [Lamplit Training of a Witch-to-Be] borrowed at LB4 instead of owned at LB0 and Progenitors and Guides [Chasing Eternal Glory] owned at LB0 instead of borrowed at LB4.']);
});

test('the dialog quotes the parent goal chance exactly as the headline shows it', () => {
  const { s, plan } = pinnedMixed(30137), { dialog } = checkAction(s, plan, actionFor(plan.priorities, 'goal', 'Lucky Seven'), MIXED, true);
  const edited = planRun({ ...s.input, ...editedInput(s.input, actionFor(plan.priorities, 'goal', 'Lucky Seven').edit) }, gm, MIXED, data, { previous: selectionOf(plan), search: false });
  const headline = (p: RunPlan) => chanceRange(p.goalEstimate.probability!, p.goalEstimate.upperProbability ?? p.goalEstimate.probability!);
  assert.ok(must(dialog).items.includes(`The parent goal chance drops from ${headline(plan)} to ${headline(edited)}.`), must(dialog).items.join('\n'));
  assert.match(headline(edited), /^0\.00\d%$/, 'below 0.1% the headline shows three decimals, and so does the dialog');
});

test('when the deck changes, the dialog counts the other skills and lists each of them in full, naming the card a hint comes from', () => {
  const s = setup([], [['Maverick ○', 'required']]), noBlue = { ...s, input: { ...s.input, goal: { ...s.input.goal, blueStats: [] } } };
  const plan = planRun(noBlue.input, gm, inventory, data, { search: false });
  const dialog = must(checkAction(noBlue, plan, actionFor(plan.priorities, 'goal', 'Meticulous Measures'), inventory, true).dialog);
  const more = must(dialog.more, 'a count of the other skills');
  assert.equal(more.line, `${more.items.length} other skills gain or lose hints or events.`);
  assert.ok(more.items.includes('Firm Conditions ○: loses hints from Winning Ticket [Full-Blown Tantrum] (27.3% chance).'), more.items.join('\n'));
  const own = must(dialog.items.find((x) => x.startsWith('Meticulous Measures: ')));
  for (const card of ['Curren Chan [Cutie Pie with Shining Eyes]', 'Biko Pegasus [Double Carrot Punch!]', 'Hishi Akebono [Who Wants the First Bite?]']) assert.ok(own.includes(`hints from ${card} (`), own);
});

test('when the deck swaps one card of a character for another, the dialog names which card each event is on', () => {
  const s = setup([], [['Maverick ○', 'required'], ['Lone Wolf', 'preferred', 0], ['Playtime\'s Over!', 'preferred', 1], ['Late Surger Corners ○', 'required', 2], ['Firm Conditions ○', 'preferred', 0]], ['Earth\'s Blessing', 'Meticulous Measures']);
  const noBlue = { ...s, input: { ...s.input, goal: { ...s.input.goal, blueStats: [] } } }, plan = planRun(noBlue.input, gm, inventory, data, { search: false });
  const dialog = must(checkAction(noBlue, plan, actionFor(plan.priorities, 'goal', 'Medium Straightaways ○'), inventory, true).dialog);
  const lines = [...dialog.items, ...dialog.more?.items ?? []];
  assert.ok(lines.includes('Lone Wolf: gets Narita Brian [Two Pieces]\'s random event 2 "Lone Wolf", option 2 (50.0% chance); loses Narita Brian [Glad Tidings]\'s random event 2 "Lone Wolf", option 2 (50.0% chance).'), lines.join('\n'));
  for (const line of lines) assert.doesNotMatch(line, /Narita Brian's/, 'every Narita Brian event names its card');
});

test('an event names its card when the other card of its character only gives hints', () => {
  const s = setup(SWEEP, []), list = planOf(s).priorities, lone = id('Lone Wolf');
  const effects: Effect[] = [
    { kind: 'source', source: { skillId: lone, kind: 'random', detail: '', cardName: '[Glad Tidings] Narita Brian', event: { key: 'a', label: "[Glad Tidings] Narita Brian's random event 2 \"Lone Wolf\"", option: 'option 2', optionIndex: 1 } }, before: 0.5, after: 0 },
    { kind: 'source', source: { skillId: lone, kind: 'hint', detail: 'Hint', cardName: '[Two Pieces] Narita Brian' }, before: 0, after: 0.3 },
  ];
  assert.deepEqual(effectLines(textOf(s, list), effects), ['Lone Wolf: gets hints from Narita Brian [Two Pieces] (30.0% chance); loses Narita Brian [Glad Tidings]\'s random event 2 "Lone Wolf", option 2 (50.0% chance).']);
});

test('an add that gets its skill no credited source asks first, though the list takes it', () => {
  const s = setup(SWEEP, [], [], { ...gm, scenarioPickRate: 0 }), plan = planOf(s);
  const { asks, gains, dialog } = checkAction(s, plan, actionFor(plan.priorities, 'add', 'Sea\'s Blessing'));
  assert.equal(gains, false);
  assert.ok(asks, 'with the skill event option never taken, listing Sea\'s Blessing gets it nothing');
  assert.deepEqual(must(dialog).intro, ['This gets Sea\'s Blessing no new source with these cards.', 'It changes:']);
  assert.deepEqual(must(dialog).items, ['Lists Sea\'s Blessing.']);
});

test('a Parent goal edit that changes the cards shows a lost gold form of a target above Show all', () => {
  const s = setup([], [['Maverick ○', 'required'], ['Lucky Seven', 'preferred']]), noBlue = { ...s, input: { ...s.input, goal: { ...s.input.goal, blueStats: [] } } };
  const plan = planRun(noBlue.input, gm, inventory, data, { search: false });
  const dialog = must(checkAction(noBlue, plan, actionFor(plan.priorities, 'goal', 'Countermeasure'), inventory, true).dialog);
  const line = 'Super Lucky Seven: loses Matikanefukukitaru\'s chain event 3 "Finding Miraculous Joy!" (2.0% chance).';
  assert.ok(dialog.items.includes(line), `Super Lucky Seven is the gold form of the Lucky Seven target, so its loss is listed:\n${dialog.items.join('\n')}`);
  assert.ok(!dialog.more?.items.includes(line), 'and not only under Show all');
});

test('a source chance reads in the dialog as Target coverage writes it, so outcomes the page tells apart read apart', () => {
  const s = setup(SWEEP, [['Levelheaded', 'preferred'], ['Lucky Seven', 'preferred'], ['Maverick ○', 'preferred', 3]]), plan = planOf(s);
  const move = click(s, 'goal', 'Maverick ○'), maverick = must(move.after.targets.find((x) => x.familyIds.has(id('Maverick ○'))));
  const covered = must(move.after.deckResult.coverage.get(maverick.id)?.find((src) => isEventSource(src) && src.event.optionIndex === 1), 'the chain event 1 option 2 source in Target coverage');
  assert.ok(move.lines.includes(`Maverick ○: gets Sweep Tosho's chain event 1 "Some Very Green Friends", option 2 (${chanceRange(covered.pObtain, covered.pObtain)} chance).`), move.lines.join('\n'));
  const source = (p: number): SkillSource => ({ ...covered, pObtain: p });
  const base = { saved: s.input, list: plan.priorities, deck: [], chance: null }, t = textOf(s, plan.priorities);
  const text = (p: number) => effectLines(t, editEffects({ ...base, sources: new Map() }, { ...base, sources: new Map([[maverick.id, [source(p)]]]) }, move.action, SHOWN));
  assert.notDeepEqual(text(0.742), text(0.744), 'chances Target coverage writes as 74.2% and 74.4% read apart, so Apply cannot take one for the other');
  assert.deepEqual(text(0.7421), text(0.7424), 'chances it writes alike read alike');
});

test('with five pins and one other card the user can take, the deck search cannot pick other cards', () => {
  const base = setup(SWEEP, [['Maverick ○', 'required']]), pins = SWEEP.filter((c) => c !== 30137);
  const fewCards: Inventory = { ...Object.fromEntries(pins.map((c) => [c, 4])), 30137: null };
  const input = { ...base.input, pinnedIds: pins, goal: { ...base.input.goal, blueStats: ['speed' as const], blueStars: 3 }, ignoredIds: data.cards.map((c) => c.id).filter((c) => !SWEEP.includes(c)) };
  const plan = planRun(input, gm, fewCards, data, { selection: SWEEP.map((c) => ({ id: c, lb: c === 30137 ? 0 : 4, borrowed: c === 30137 })), search: false });
  assert.equal(deckSearchChange(plan, input, gm, fewCards, data), null, 'Progenitors and Guides, unowned, is the only card to borrow beside the five pins, so the deck is the only one');
  assert.equal(deckSearchChange(plan, { ...input, ignoredIds: input.ignoredIds.filter((c) => c !== 30026) }, gm, fewCards, data), 'cards', 'with another card to borrow, the search can pick it');
});

test('with six pins, the deck search can borrow another pinned card only when the pins leave more than one to borrow', () => {
  const base = setup(SWEEP, [['Maverick ○', 'required']]), blue = { ...base.input.goal, blueStats: ['speed' as const], blueStars: 3 };
  const input = { ...base.input, pinnedIds: SWEEP, goal: blue };
  const planned = (inv: Inventory, borrowed: number) => planRun(input, gm, inv, data, { selection: SWEEP.map((c) => ({ id: c, lb: 4, borrowed: c === borrowed })), search: false });
  assert.equal(deckSearchChange(planned(inventory, 30078), input, gm, inventory, data), 'borrow', 'with every pinned card owned, any of them can be the borrowed one');
  const progenitorsUnowned: Inventory = { ...inventory, 30137: null };
  assert.equal(deckSearchChange(planned(progenitorsUnowned, 30137), input, gm, progenitorsUnowned, data), null, 'with Progenitors and Guides the only unowned pin, it is the one borrow');
  assert.equal(deckSearchChange(planned(inventory, 30078), { ...input, pinnedIds: [] }, gm, inventory, data), 'cards', 'without pins the search picks the cards');
  assert.equal(deckSearchChange(planned(inventory, 30078), { ...input, borrowFromAll: true }, gm, inventory, data), 'cards',
    'borrowing the best card overall, a borrowed card the user owns does not hold its pin, so the search can drop a pinned card');
});
