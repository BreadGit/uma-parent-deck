// The prioritized skills panel's wording, written from the list and from what each action's edit changes. No DOM.
import { CONTESTED_REQUIRED_MAX, goalChances, REACH_EPSILON, type Action, type Advice, type ChainLoss, type ExtraStatus, type Got, type ListChange, type PriorityList, type RunEdit, type SourceChange, type StillSource, type UnlistedReason } from '../model/run.ts';
import { preferredWeight, type WhiteTarget } from '../model/goal-input.ts';
import type { WishlistEntry, WishlistEvent } from '../model/deck.ts';
import { defaultOption } from '../model/sparks.ts';
import { PRIORITIZED_SKILLS_MAX } from '../model/rules.ts';
import { TITLE } from './copy.ts';

export const AND = new Intl.ListFormat('en', { type: 'conjunction' });
export const entryName = (w: Pick<WishlistEntry, 'name' | 'form'>) => w.form ? `${w.name} (for ${w.form})` : w.name;
/** An event's label without its card's title, such as `Sweep Tosho's chain event 1 "…"`. */
export const eventName = (label: string) => label.replace(/^\[[^\]]*\] /, '');
export const eventNames = (labels: readonly string[]) => AND.format(labels.map(eventName));
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const PART = ' (part of the time)';
export const stillName = (s: StillSource) => `${eventName(s.label)}${s.partly ? PART : ''}`;
/** An event in a skill's change line, naming the form it gives when that is not the entry's own skill, and whether the run reaches it only part of the time. */
function eventNote(e: WishlistEvent, w: WishlistEntry, names: Names, partly = false) {
  const notes = [...(e.skillId != null && e.skillId !== w.skillId ? [`gives ${names.skill(e.skillId)}`] : []), ...(partly ? ['part of the time'] : [])];
  return `${eventName(e.label)}${notes.length ? ` (${notes.join(', ')})` : ''}`;
}
/** What a targeted skill with no source left in the deck still gets. */
export const noSource = (w: Pick<WishlistEntry, 'hints'>) => w.hints ? 'only hints' : 'no source in this deck';

/** `, which ends the card's chain` when the option the run takes after the edit at a chain event can end that chain. */
function endsChain(e: WishlistEvent, change: ListChange) {
  const to = change.steered.find((x) => x.key === e.key)?.to ?? e.optionIndex, go = e.chain?.continues?.[to];
  if (go === undefined || go >= 1) return '';
  return go === 0 ? ", which ends the card's chain" : ", which can end the card's chain";
}
/** One line per skill whose sources the edit changes, the action's own skill first. */
function sourceLines(change: ListChange, subject: number | null, names: Names): string[] {
  const option = (key: string) => { const s = change.steered.find((x) => x.key === key); return s ? `, option ${s.to + 1} instead of option ${s.from + 1}` : ''; };
  const line = (c: SourceChange) => {
    const parts: string[] = [], named = (e: WishlistEvent) => eventNote(e, c.entry, names);
    const gotName = (g: Got) => eventNote(g.event, c.entry, names, g.reach < 1 - REACH_EPSILON);
    if (c.lost.length) parts.push(`loses ${AND.format(c.lost.map(named))}`);
    if (c.less.length) parts.push(`gets ${AND.format(c.less.map((g) => named(g.event)))} less often`);
    if (c.gained.length) parts.push(`gets ${AND.format(c.gained.map((e) => `${named(e)}${option(e.key)}${endsChain(e, change)}`))}`);
    if (c.more.length) parts.push(`gets ${AND.format(c.more.map((g) => named(g.event)))} more often`);
    if (c.lost.length) {
      const still = [...c.still.map(gotName), ...(c.entry.isTarget ? c.entry.others ?? [] : [])];
      if (still.length) parts.push(`still gets it from ${AND.format(still)}`);
      else if (c.entry.isTarget) parts.push(`then gets ${noSource(c.entry)}`);
    }
    return `${entryName(c.entry)}: ${parts.join('; ')}.`;
  };
  const own = change.sources.filter((c) => c.entry.key === subject), rest = change.sources.filter((c) => c.entry.key !== subject);
  return [...own, ...rest].map(line);
}
/**
 * What an edit changes besides what its lead sentence says: entries it lists or that leave the list, the action's own
 * skill first, and every source change. `said` holds the entries the lead sentence names, and `added` marks a lead
 * sentence that lists one.
 */
export function changeLines(change: ListChange, subject: number | null, names: Names, said: ReadonlySet<number> = new Set(), added = false): string[] {
  const listed = change.listed.filter((w) => !said.has(w.key)).sort((a, b) => Number(b.key === subject) - Number(a.key === subject));
  const removed = new Set(change.removed.map((w) => w.key));
  const left = change.unlisted.filter((w) => !removed.has(w.key) && !said.has(w.key));
  return [...(listed.length ? [`${added ? 'Also lists' : 'Lists'} ${AND.format(listed.map(entryName))}.`] : []),
    ...(left.length ? [`${AND.format(left.map(entryName))} ${left.length === 1 ? 'leaves' : 'leave'} the list.`] : []), ...sourceLines(change, subject, names)];
}

/** Names the panel needs to describe an edit: entries by key, skills and target families by id, and the saved targets. */
export interface Names {
  entry: (key: number) => string;
  skill: (id: number) => string;
  family: (id: number) => string;
  target: (id: number) => WhiteTarget | undefined;
}
/**
 * The panel's names: entries by their name in the list, and a target family by its targeted skill's name there, so one
 * tooltip names a skill one way; `base` names skills, families the list does not show and the saved targets.
 */
export function panelNames(list: PriorityList, base: Omit<Names, 'entry'>): Names {
  const shown = (id: number) => [...list.entries.values()].find((w) => w.isTarget && w.targetId === id && !w.form);
  return {
    ...base,
    entry: (key) => { const w = list.entries.get(key); return w ? entryName(w) : base.skill(key); },
    family: (id) => { const w = shown(id); return w ? entryName(w) : base.family(id); },
  };
}
const weight = (priority: number) => String(preferredWeight(priority));
/** The edit itself, as one sentence. */
export function editText(edit: RunEdit, names: Names): string {
  if (edit.kind === 'extras') {
    const { add, at } = edit, others = edit.remove.filter((k) => k !== at).map(names.entry);
    const also = others.length ? ` and removes ${AND.format(others)}` : '';
    if (add !== undefined && at !== undefined) return `Replaces ${names.entry(at)} with ${names.entry(add)} in the list${also}.`;
    if (add !== undefined) return `Adds ${names.entry(add)} to the list${also}.`;
    return `Removes ${AND.format(edit.remove.map(names.entry))} from the list.`;
  }
  const name = names.family(edit.id), saved = names.target(edit.id), above = edit.before === undefined ? '' : names.family(edit.before);
  if (edit.role === 'required') return saved ? `Makes ${name} a required target at ${saved.stars}★+ in ${TITLE.goal}.` : `Adds ${name} to ${TITLE.goal} as a required target at 2★+.`;
  const priority = (edit.before === undefined ? undefined : names.target(edit.before)?.priority) ?? saved?.priority ?? 0;
  if (!saved) return `Adds ${name} to ${TITLE.goal} as a preferred target at priority ${priority}${above ? `, just above ${above}` : ''}.`;
  const change = priority !== saved.priority ? `, and sets its priority to ${priority} instead of ${saved.priority} (weight ${weight(priority)} instead of ${weight(saved.priority)})` : '';
  return `Moves ${name} to just above ${above} in ${TITLE.goal}'s preferred targets${change}.`;
}
/** An action's full tooltip: the edit, then everything it changes; for an edit to Parent goal, on these cards. */
export function actionText(action: Action, subject: WishlistEntry, names: Names, opts: { rival?: string; order?: boolean; searches?: boolean } = {}): string {
  const { edit, change } = action, goal = edit.kind === 'target';
  const said = new Set(edit.kind === 'extras' ? [...edit.remove, ...(edit.add === undefined ? [] : [edit.add])] : []);
  const lines = [editText(edit, names)];
  if (opts.order) lines.push(`More than ${CONTESTED_REQUIRED_MAX} required targets would then compete for events, so the tool keeps ${TITLE.goal}'s order.`);
  if (!change) lines.push(`${entryName(subject)} and ${opts.rival} would both be required, and the tool then keeps the order of the competing required targets that gives the better parent goal chance.`);
  else {
    const outcome = changeLines(change, subject.key, names, said, edit.kind === 'extras' && edit.add !== undefined);
    lines.push(...(goal ? ['With these cards:', ...outcome] : outcome));
  }
  if (goal && opts.searches) lines.push('The deck search then runs again for the changed goal and may pick other cards.');
  return lines.join('\n');
}

/** Why the game leaves `name` out for want of room. */
export function fullText(name: string, lists: readonly string[], free: number): string {
  if (!lists.length) return `The game takes ${PRIORITIZED_SKILLS_MAX} skills and the list is full.`;
  return `The game takes ${PRIORITIZED_SKILLS_MAX} skills, and the list has room for ${free} more. Adding ${name} also lists ${AND.format(lists)}, so it needs ${lists.length + 1}.`;
}

/** Why the tool kept `by` over `name` when both are required. */
export function decidedText(name: string, by: string, advice: Extract<Advice, { kind: 'decided' }>): string {
  const head = `${name} and ${by} are both required, and the tool kept ${by}`, { kept, other } = advice;
  if (!kept || !other) return `${head}, which gives the better parent goal chance.`;
  if (kept.count !== other.count) return `${head}, which can meet ${kept.count} of ${kept.total} parent goal parts against ${other.count} with ${name} kept instead.`;
  const [k, o] = goalChances(kept, other);
  if (k === o) return kept.preferred > other.preferred ? `${head}: both give a parent goal chance of ${k}, and keeping ${by} gives more preferred sparks.`
    : `${head}: both round to a parent goal chance of ${k}, and keeping ${by} gives the slightly higher one.`;
  if (kept.count === kept.total) return `${head}, which gives a parent goal chance of ${k} against ${o} with ${name} kept instead.`;
  return `${head}: neither can meet the whole parent goal, and keeping ${by} gives a ${k} chance of meeting ${kept.count} of ${kept.total} parent goal parts against ${o} with ${name} kept instead.`;
}

/** What the panel's wording needs besides the list: names, whether a Parent goal edit starts a deck search, and the scenario. */
export interface TextContext {
  list: PriorityList;
  names: Names;
  searches: boolean;
  grandmasters: boolean;
}
const nameOf = (t: TextContext, key: number) => t.names.entry(key);
const namesOf = (t: TextContext, keys: readonly number[]) => AND.format(keys.map((k) => nameOf(t, k)));

export const option1 = (grandmasters: boolean) => `Independent training takes option 1, the top option, of every event unless a listed skill is on another option${grandmasters ? '' : '; the scenario skill event takes its unaffiliated option instead'}. Guides confirm this for option 1 when nothing is listed; with other skills listed it is assumed.`;
/** `option 1`, or `the default option` where an event names its own. */
export const defaultLabel = (w: WishlistEntry) => w.events.some((e) => defaultOption(e) !== 0) ? 'the default option' : 'option 1';
/** The skill a targeted skill's event `at` gives: the entry's own, or another form of it named for the entry. */
export function rewardAt(t: TextContext, key: number, at: WishlistEvent | undefined) {
  const w = t.list.entries.get(key)!;
  return at?.skillId != null && at.skillId !== w.skillId ? `${t.names.skill(at.skillId)} (for ${w.form ?? w.name})` : entryName(w);
}
export const describe = (t: TextContext, action: Action, subject: WishlistEntry, opts: { rival?: string; order?: boolean } = {}) =>
  actionText(action, subject, t.names, { ...opts, searches: t.searches });

/** Whether a swap gets the incoming extra by removing the listed one, on an option the run then takes without a listing. */
export const removesOnly = (action: Action) => action.edit.kind === 'extras' && action.edit.add === undefined;

/** The skills an action costs an event, or leaves off the list, besides `w` itself. */
function costNames(action: Action, w: WishlistEntry) {
  const change = action.change;
  if (!change) return [];
  return [...new Set([...change.unlisted, ...change.sources.filter((c) => c.entry.key !== w.key && (c.lost.length || c.less.length)).map((c) => c.entry)].map(entryName))];
}
const atCost = (action: Action, w: WishlistEntry) => { const lost = costNames(action, w); return lost.length ? `, at a cost to ${AND.format(lost)}` : ''; };
/** Where an action moves a target family in Parent goal, for the sentence that sums it up. */
function moveClause(t: TextContext, edit: RunEdit) {
  if (edit.kind !== 'target') return '';
  const name = t.names.family(edit.id), above = edit.before === undefined ? '' : ` just above ${t.names.family(edit.before)}`;
  return t.names.target(edit.id) ? `Moving ${name} to${above} in ${TITLE.goal}` : `Adding ${name} to ${TITLE.goal}${above}`;
}
/**
 * What would get `w` the event `holder` keeps from it, summed up, or why no change in Parent goal can. Empty when the
 * model found no change that gets it the event. The action's own tooltip names every change it makes.
 */
export function adviceText(t: TextContext, w: WishlistEntry, holder: number, advice: Advice | undefined) {
  const name = entryName(w), by = nameOf(t, holder);
  switch (advice?.kind) {
    case 'decided': return decidedText(name, by, advice);
    case 'tied': return `${name} and ${by} are both required, and keeping ${name} gives the same parent goal chance as keeping ${by}, which the tool kept.`;
    case 'order': return `${name} and ${by} are both required, and with more than ${CONTESTED_REQUIRED_MAX} required targets competing for events the tool keeps them in ${TITLE.goal}'s order.`;
    case 'required': {
      const rival = nameOf(t, advice.by), rule = `${rival} is required, and required targets keep their events over ${w.isTarget ? 'preferred ones' : 'extras'}.`;
      const family = advice.action?.edit.kind === 'target' ? t.names.family(advice.action.edit.id) : name;
      const making = w.isTarget ? `Making ${family} required` : `Adding ${family} as a required target`;
      const order = `${making} would leave more than ${CONTESTED_REQUIRED_MAX} required targets competing for events, and the tool then keeps ${TITLE.goal}'s order`;
      if (!advice.action) return advice.order ? `${rule} ${order}, where ${rival} comes first.` : rule;
      if (!advice.action.change) return `${rule} ${making} lets the tool keep the order of the competing required targets that gives the better parent goal chance.`;
      return `${rule} ${advice.order ? `${order}, which` : making} would get it the event${atCost(advice.action, w)}.`;
    }
    case 'raise': {
      const edit = advice.action.edit, it = edit.kind === 'target' && t.names.family(edit.id) !== name ? name : 'it';
      if (advice.then === 'full') return `${moveClause(t, edit)} would still leave ${it} off the list: the game takes ${PRIORITIZED_SKILLS_MAX} skills and the list is full.`;
      return `${moveClause(t, edit)} would ${advice.then === 'listed' ? 'list' : 'get'} ${it}${advice.then === 'default' ? ' without a listing' : ''}${atCost(advice.action, w)}.`;
    }
    default: return '';
  }
}
/** Both skills are required, so no change to their priorities in Parent goal would get the lower one its event. */
export const amongRequired = (advice: Advice | undefined) => advice?.kind === 'decided' || advice?.kind === 'tied' || advice?.kind === 'order';

/** Why `w` cannot have the event `holder`, a targeted skill, takes or keeps from it. */
function heldWhy(t: TextContext, w: WishlistEntry, holderKey: number, chain: ChainLoss | undefined, at: WishlistEvent | undefined) {
  const name = entryName(w), holder = nameOf(t, holderKey);
  if (chain === 'ended') return w.isTarget ? `${holder}'s option ends the chain before the event that gives ${name}` : `${holder}, a targeted skill, takes an option that ends the chain before the event that gives ${name}`;
  if (chain === 'ends') return `the option that gives ${name} would end the chain before the event that gives ${rewardAt(t, holderKey, at)}${w.isTarget ? '' : ', a targeted skill'}`;
  return w.isTarget ? 'they share an event that the run takes one option of' : `${name} shares an event with ${holder}, a targeted skill, and the run takes only one option`;
}
export const heldTip = (t: TextContext, w: WishlistEntry, holderKey: number, chain: ChainLoss | undefined, at: WishlistEvent | undefined) =>
  w.isTarget ? `${entryName(w)} is a targeted skill below ${nameOf(t, holderKey)} in ${TITLE.goal}, and ${heldWhy(t, w, holderKey, chain, at)}.` : `${sentence(heldWhy(t, w, holderKey, chain, at))}.`;
/** The action an advice offers, if it gets the skill its event or leaves the outcome to the tool's comparison. */
export const adviceAction = (advice: Advice | undefined) => advice?.kind === 'raise' && advice.then !== 'full' || advice?.kind === 'required' ? advice.action : null;

/** A skill a targeted skill keeps from its event, where a change in Parent goal would get it that event; one per edit, so a family's two forms share a chip. */
export interface HeldItem { w: WishlistEntry; chain?: ChainLoss; at?: WishlistEvent; advice?: Advice; action: Action }
export function heldItems(list: PriorityList, holderKey: number): HeldItem[] {
  const lost = list.unlisted.filter((u) => u.reason === 'lost' && u.by === holderKey).map((u) => ({ w: u.entry, chain: u.chain, at: u.at, advice: u.advice }));
  const blocked = list.extras.flatMap((x) => x.status.kind === 'blocked' && x.status.by === holderKey ? [{ w: x.entry, chain: x.status.chain, at: x.status.at, advice: x.status.advice }] : []);
  const seen = new Set<string>();
  return [...lost, ...blocked].flatMap((i) => {
    const action = adviceAction(i.advice), edit = JSON.stringify(action?.edit);
    if (!action || seen.has(edit)) return [];
    seen.add(edit);
    return [{ ...i, action }];
  });
}
export const heldChipTip = (t: TextContext, holderKey: number, { w, chain, at, advice, action }: HeldItem) => `${heldTip(t, w, holderKey, chain, at)}\n${describe(t, action, w,
  advice?.kind === 'required' ? { rival: nameOf(t, advice.by), order: !!advice.order } : {})}`;
export function heldChipLabel(t: TextContext, { w, action }: HeldItem) {
  const edit = action.edit;
  if (edit.kind !== 'target') return entryName(w);
  const name = t.names.family(edit.id);
  if (edit.role === 'required') return w.isTarget ? `Make ${name} required` : `Add ${name} as a required target`;
  const above = edit.before === undefined ? '' : ` above ${t.names.family(edit.before)}`;
  return t.names.target(edit.id) ? `Move ${name}${above} in ${TITLE.goal}` : `Add ${name} to ${TITLE.goal}${above}`;
}
/** Why an extra the run gets beside entry `key` needs no listing. */
export function comesWithText(t: TextContext, key: number) {
  const w = t.list.entries.get(key)!;
  return t.list.listed.includes(w) ? `On the same option as ${entryName(w)}, so the run gets both from that one listing.`
    : `On the same option as ${entryName(w)}, ${defaultLabel(w)} of its event, which the run takes without a listing, so it gets both.`;
}
export const swapLabel = (t: TextContext, key: number, w: WishlistEntry, action: Action) =>
  removesOnly(action) ? `Remove ${nameOf(t, key)} to get ${entryName(w)}` : `List ${entryName(w)} instead of ${nameOf(t, key)}`;
/** Why a targeted skill on its event's default option is listed: to keep a lower listed skill from taking that event. */
export function keepsText(t: TextContext, w: WishlistEntry): string | null {
  if (!w.isTarget || w.events.some((e) => e.optionIndex !== defaultOption(e))) return null;
  for (const e of w.events) {
    if (t.list.holders.get(e.key) !== w.key) continue;
    const rival = t.list.listed.find((x) => x !== w && x.events.some((o) => o.key === e.key && o.optionIndex !== e.optionIndex));
    if (!rival) continue;
    const at = rival.events.find((o) => o.key === e.key)!.optionIndex + 1;
    return `Listed to keep its event. ${w.name} is ${defaultLabel(w)} of ${e.label}, which the run would take anyway, but ${entryName(rival)} is listed and on option ${at} of that event. Listing ${w.name} above it keeps the run on ${defaultLabel(w)}.`;
  }
  return null;
}

type Lost = PriorityList['unlisted'][number];
/** A lost target's events grouped by the skill that takes them and how, when more than one skill does. */
function causes(u: Lost) {
  const groups = new Map<string, { by: number | null; chain?: ChainLoss; at?: WishlistEvent; labels: string[] }>();
  for (const l of u.lost ?? []) {
    const id = `${l.by}:${l.chain ?? ''}`;
    const g = groups.get(id) ?? { by: l.by, chain: l.chain, at: l.at, labels: [] };
    g.labels.push(l.event.label);
    groups.set(id, g);
  }
  return groups.size > 1 ? [...groups.values()] : null;
}
type Groups = NonNullable<ReturnType<typeof causes>>;
/** Each skill that takes some of a lost target's events, and how: `Sweep Tosho's chain event 1 "…" to Maverick ○`. */
const causeClauses = (t: TextContext, groups: Groups) => groups.map((g) => {
  const events = eventNames(g.labels);
  if (g.by === null) return events;
  if (g.chain === 'ended') return `${events}, because ${nameOf(t, g.by)}'s option ends the chain first`;
  if (g.chain === 'ends') return `${events}, because its option would end the chain before the event that gives ${rewardAt(t, g.by, g.at)}`;
  return `${events} to ${nameOf(t, g.by)}`;
}).join('; ');
/** `Lone Wolf and Playtime's Over! keep it from its events`. */
const keptFrom = (t: TextContext, groups: Groups) => {
  const by = [...new Set(groups.flatMap((g) => g.by === null ? [] : [g.by]))];
  return `${namesOf(t, by)} ${by.length === 1 ? 'keeps' : 'keep'} it from its events`;
};
/** The sources a lost target still gets, or what it is left with. */
const stillSentence = (subject: string, u: Lost) => u.still ? ` The run still gets ${subject} from ${AND.format(u.still.map(stillName))}.` : ` It gets ${noSource(u.entry)}.`;
const lostLabel = (t: TextContext, u: Lost) => {
  const by = nameOf(t, u.by!), groups = causes(u);
  return groups ? keptFrom(t, groups) : u.chain === 'ended' ? `${by} ends the chain first` : u.chain === 'ends' ? `would end the chain before ${rewardAt(t, u.by!, u.at)}` : `${by} takes its event`;
};
/** The warning above the list when targeted skills lose their events to other targeted skills. */
export function lostWarning(t: TextContext, lost: Lost[]) {
  if (lost.length === 1) {
    const u = lost[0]!, name = entryName(u.entry), by = nameOf(t, u.by!), rank = amongRequired(u.advice) ? 'another required target' : 'a higher targeted skill';
    const advice = adviceText(t, u.entry, u.by!, u.advice), groups = causes(u);
    if (groups) return `${name} loses ${causeClauses(t, groups)}.${stillSentence(name, u)}${advice ? ` ${advice}` : ''}`;
    const losing = u.still ? eventNames(u.lost!.map((e) => e.event.label)) : 'its chain event';
    const head = u.chain === 'ended' ? `${name} loses ${losing}, because ${by}, ${rank}, takes an option that ends the chain first.`
      : u.chain === 'ends' ? `${name} is left off the list, because its option would end the chain before the event that gives ${rewardAt(t, u.by!, u.at)}, ${rank}.`
      : u.still ? `${name} loses ${losing} to ${by}, ${rank}.` : `${name} gets ${noSource(u.entry)}, because ${by}, ${rank}, takes every event that gives it.`;
    const still = u.still ? ` The run still gets ${name} from ${AND.format(u.still.map(stillName))}.` : '';
    return `${head}${still}${advice ? ` ${advice}` : ''}`;
  }
  const items = lost.map((u) => `${entryName(u.entry)} (${lostLabel(t, u)})`).join(', ');
  const kinds = new Set(lost.map((x) => x.advice?.kind));
  const notes = [kinds.has('raise') ? "Consider changing their order if that isn't what you want." : '',
    kinds.has('decided') ? 'Where both are required, the tool kept the skill that gives the better parent goal chance.' : '',
    kinds.has('tied') ? 'Where both are required and give the same parent goal chance, the tool kept one of them.' : '',
    kinds.has('order') ? `Where both are required and more than ${CONTESTED_REQUIRED_MAX} required targets compete for events, the tool keeps ${TITLE.goal}'s order.` : '',
    kinds.has('required') ? 'Required targets keep their events over preferred ones.' : ''].filter(Boolean).join(' ');
  const to = lost.some((x) => amongRequired(x.advice)) ? 'other targeted skills' : 'higher targeted skills';
  return `${lost.length} targeted skills lose their events to ${to}: ${items}.${notes ? ` ${notes}` : ''}`;
}
export function overflowWarning(over: readonly WishlistEntry[]) {
  const one = over.length === 1;
  return `The game takes ${PRIORITIZED_SKILLS_MAX} skills, so ${one ? 'this targeted skill does' : 'these targeted skills do'} not fit and the run does not steer ${one ? 'its' : 'their'} events: ${over.map(entryName).join(', ')}. Consider removing targeted skills or lowering their priority if that isn't what you want.`;
}

const PARTIAL = " An option the run takes at an earlier chain event can end the card's chain, so the run reaches this one only part of the time.";
/** Why the run gets a `lost` target's event no more, and what would get it back. */
function lostTip(t: TextContext, u: Lost) {
  const by = nameOf(t, u.by!), higher = amongRequired(u.advice) ? `${by}, another required target,` : `${by}, higher in ${TITLE.goal},`;
  const advice = adviceText(t, u.entry, u.by!, u.advice), groups = causes(u);
  if (groups) return `This skill loses ${causeClauses(t, groups)}.${stillSentence('this skill', u)}${advice ? ` ${advice}` : ''}`;
  const why = u.chain === 'ended' ? `${higher} takes an option of an earlier chain event that ends the card's chain, so the run never reaches the chain event that gives this skill.`
    : u.chain === 'ends' ? `The option that gives this skill ends the card's chain before the chain event that gives ${rewardAt(t, u.by!, u.at)}${amongRequired(u.advice) ? '' : `, which is higher in ${TITLE.goal}`}, so the list leaves this skill out.`
    : u.still ? `${higher} takes another option of ${eventNames(u.lost!.map((e) => e.event.label))}.` : `${higher} takes another option of every event that gives this skill, so it gets ${noSource(u.entry)}.`;
  const still = u.still ? ` The run still gets this skill from ${AND.format(u.still.map(stillName))}.` : '';
  return `${why}${still}${advice ? ` ${advice}` : ''}`;
}
/** Where a targeted skill with no event choice can come from. */
function hintsSources(w: WishlistEntry) {
  const from = [...(w.others ?? []), ...(w.hints ? ['hints'] : [])];
  return from.length ? `It can come from ${AND.format(from)}.` : 'This deck gives it no source.';
}
/** A row of the unlisted targets table: its reason's short label and tooltip. */
export const REASONS: Record<UnlistedReason | 'overflow', { label: (t: TextContext, u: Lost) => string; tip: (t: TextContext, u: Lost) => string }> = {
  hints: { label: () => 'no event choice', tip: (_, u) => `No event in this deck offers this skill as an option to choose, so listing it changes nothing. ${hintsSources(u.entry)}` },
  first: { label: (_, u) => `already ${defaultLabel(u.entry)}`, tip: (t, u) => `${option1(t.grandmasters)} This skill is on ${defaultLabel(u.entry)}, so the run gets it without a listing.${u.partial ? PARTIAL : ''}` },
  along: { label: (t, u) => `comes with ${nameOf(t, u.by!)}`, tip: (t, u) => `The option ${nameOf(t, u.by!)} takes at this event also gives this skill, so it needs no listing of its own.${u.partial ? PARTIAL : ''}` },
  lost: { label: lostLabel, tip: lostTip },
  overflow: { label: () => 'does not fit', tip: () => `The game takes ${PRIORITIZED_SKILLS_MAX} skills, and higher targeted skills fill the list, so the run does not steer this one's events. Remove targeted skills or lower their priority in ${TITLE.goal} to make room.` },
};
export const unlistedNote = (list: PriorityList) => {
  const chain = list.unlisted.some((u) => u.chain || u.lost?.some((l) => l.chain)), required = list.unlisted.some((u) => amongRequired(u.advice));
  return `The list leaves these out: listing them would change nothing the run does, a ${required ? 'higher or another required' : 'higher'} targeted skill takes their event${
    chain ? " or ends the chain before it, their option would end the chain before a higher targeted skill's event" : ''}, or the list is full.`;
};

export const UNLISTED_TITLE = 'Targeted skills not listed';
/** Why an extra the list keeps from its events is not offered to add, and where its action is. */
export function keptOffTip(t: TextContext, w: WishlistEntry, status: ExtraStatus) {
  if (status.kind === 'swap') {
    const other = nameOf(t, status.with), name = entryName(w);
    const why = status.chain === 'ended' ? `${other}'s option ends the chain before the event that gives ${name}`
      : status.chain === 'ends' ? `the option that gives ${name} would end the chain before the event that gives ${rewardAt(t, status.with, status.at)}`
      : `it shares an event with ${other}, and the run takes only one of its options`;
    return `${sentence(why)}. ${removesOnly(status.action) ? `Removing ${other}` : `Listing it instead of ${other}`} is offered under ${other}.`;
  }
  if (status.kind === 'blocked') {
    const advice = adviceText(t, w, status.by, status.advice), action = adviceAction(status.advice);
    const where = t.list.listed.some((x) => x.key === status.by) ? '' : ` in ${UNLISTED_TITLE}`;
    return `${heldTip(t, w, status.by, status.chain, status.at)}${advice ? ` ${advice}` : ''}${action ? ` That change is offered under ${nameOf(t, status.by)}${where}.` : ''}`;
  }
  return 'Listing it would get it no event with this list: skills listed above it keep every event that gives it.';
}
/** An addable extra's button tooltip. */
export const addTip = (t: TextContext, w: WishlistEntry, status: Extract<ExtraStatus, { kind: 'add' | 'full' }>) =>
  status.kind === 'full' ? fullText(entryName(w), status.lists.map((k) => nameOf(t, k)), status.free) : describe(t, status.action, w);

export const panelTip = (grandmasters: boolean) => `Enter these in independent training's prioritized skills, in this order. ${option1(grandmasters)} So the list holds the skills that move the run off that option, and a targeted skill on it only when a lower entry would otherwise take its event. Targeted skills come from ${TITLE.goal}, in its order, except that where required targets compete for an event, the tool keeps the order that gives the better parent goal chance; change targeted skills there. Below the list, add other skills from this deck; the deck search does not consider them.`;
