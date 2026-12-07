// The prioritized skills panel's wording, written from the list and from what an action's edit changes. No DOM.
import { CONTESTED_REQUIRED_MAX, goalChances, REACH_EPSILON, type Advice, type ChainLoss, type ExtraStatus, type HeldItem, type PanelAction, type PriorityList, type StillSource, type TargetEdit, type UnlistedReason } from '../model/run.ts';
import type { DeckCard, Effect, SourceEffect, SourceRef } from '../model/edit-effects.ts';
import type { WhiteTarget } from '../model/goal-input.ts';
import type { WishlistEntry, WishlistEvent } from '../model/deck.ts';
import { defaultOption } from '../model/sparks.ts';
import { PRIORITIZED_SKILLS_MAX } from '../model/rules.ts';
import { chanceRange, probability } from './chance-text.ts';
import { TITLE } from './copy.ts';
import type { ChangeList } from './dialog.ts';

export const AND = new Intl.ListFormat('en', { type: 'conjunction' });
export const entryName = (w: Pick<WishlistEntry, 'name' | 'form'>) => w.form ? `${w.name} (for ${w.form})` : w.name;
/** An event's label without its card's title, such as `Sweep Tosho's chain event 1 "…"`. */
export const eventName = (label: string) => label.replace(/^\[[^\]]*\] /, '');
export const eventNames = (labels: readonly string[]) => AND.format(labels.map(eventName));
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const PART = ' (part of the time)';
export const stillName = (s: StillSource) => `${eventName(s.label)}${s.partly ? PART : ''}`;
/** What a targeted skill with no source left in the deck still gets. */
export const noSource = (w: Pick<WishlistEntry, 'hints'>) => w.hints ? 'only hints' : 'no source in this deck';
/** A share of runs as a percentage, with `digits` more decimals than the default. */
const percent = (p: number, digits = 0) => p <= 0 ? '0%' : `${(p * 100).toFixed(Math.min(3, (p >= 0.1 ? 0 : p >= 0.01 ? 1 : 2) + digits))}%`;
/** Two chances as percentages, with as many decimals as it takes to tell them apart. */
function percents(a: number, b: number): [string, string] {
  let digits = 0;
  while (digits < 3 && percent(a, digits) === percent(b, digits)) digits++;
  return [percent(a, digits), percent(b, digits)];
}

/** Names the panel needs to describe an edit: entries by key, skills, target families and cards by id, and the saved targets. */
export interface Names {
  entry: (key: number) => string;
  skill: (id: number) => string;
  family: (id: number) => string;
  card: (id: number) => string;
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
    family: (id) => { const w = shown(id) ?? list.entries.get(id); return w ? entryName(w) : base.family(id); },
  };
}
/** Why the game leaves `name` out for want of room. */
export function fullText(name: string, lists: readonly string[], free: number): string {
  if (!lists.length) return `The game takes ${PRIORITIZED_SKILLS_MAX} skills and the list is full.`;
  return `The game takes ${PRIORITIZED_SKILLS_MAX} skills, and the list has room for ${free} more. Adding ${name} also lists ${AND.format(lists)}, so it needs ${lists.length + 1}.`;
}

/**
 * Why the tool kept `by` over `name` when both are required. The chances are those the tool compared: each order's list of
 * targeted skills alone, as the deck search scores it and as Parent goal shows a fallback's chance.
 */
export function decidedText(name: string, by: string, advice: Extract<Advice, { kind: 'decided' }>, extrasListed: boolean): string {
  const head = `${name} and ${by} are both required, and the tool kept ${by}`, { kept, other } = advice;
  const alone = extrasListed ? 'for the targeted skills alone, without your extras' : 'for the targeted skills alone';
  if (!kept || !other) return `${head}, which gives the better parent goal chance ${alone}.`;
  if (kept.count !== other.count) return `${head}: ${alone}, it can meet ${kept.count} of ${kept.total} parent goal parts against ${other.count} with ${name} kept instead.`;
  const [k, o] = goalChances(kept, other);
  if (k === o) return kept.preferred > other.preferred ? `${head}: ${alone}, both give a parent goal chance of ${k}, and keeping ${by} gives more preferred sparks.`
    : `${head}: ${alone}, both round to a parent goal chance of ${k}, and keeping ${by} gives the slightly higher one.`;
  if (kept.count === kept.total) return `${head}, which gives a parent goal chance of ${k} ${alone}, against ${o} with ${name} kept instead.`;
  return `${head}: neither can meet the whole parent goal, and ${alone}, keeping ${by} gives a ${k} chance of meeting ${kept.count} of ${kept.total} parent goal parts against ${o} with ${name} kept instead.`;
}

/** What the panel's wording needs besides the list: names, the names after an edit where they differ, and the scenario. */
export interface TextContext {
  list: PriorityList;
  names: Names;
  /** Names entries as the list after an edit shows them, for those the edit lists. */
  namesAfter?: Names;
  grandmasters: boolean;
}
const nameOf = (t: TextContext, key: number) => t.names.entry(key);
const namesOf = (t: TextContext, keys: readonly number[]) => AND.format(keys.map((k) => nameOf(t, k)));
const extrasListed = (t: TextContext) => t.list.listed.some((w) => !w.isTarget);

export const option1 = (grandmasters: boolean) => `Independent training takes option 1, the top option, of every event unless a listed skill is on another option${grandmasters ? '' : '; the scenario skill event takes its unaffiliated option instead'}. Guides confirm this for option 1 when nothing is listed; with other skills listed it is assumed.`;
/** `option 1`, or `the default option` where an event names its own. */
export const defaultLabel = (w: WishlistEntry) => w.events.some((e) => defaultOption(e) !== 0) ? 'the default option' : 'option 1';
/** The skill a targeted skill's event `at` gives: the entry's own, or another form of it named for the entry. */
export function rewardAt(t: TextContext, key: number, at: WishlistEvent | undefined) {
  const w = t.list.entries.get(key)!;
  return at?.skillId != null && at.skillId !== w.skillId ? `${t.names.skill(at.skillId)} (for ${w.form ?? w.name})` : entryName(w);
}

/** Whether a swap gets the incoming extra by removing the listed one, on an option the run then takes without a listing. */
export const removesOnly = (edit: { add?: number }) => edit.add === undefined;
/** A Parent goal edit as the start of a sentence, such as `Moving Maverick ○ to just above Levelheaded in Parent goal`. */
function editClause(t: TextContext, edit: TargetEdit, w: WishlistEntry) {
  const name = t.names.family(edit.id), saved = t.names.target(edit.id);
  if (edit.role === 'required') return saved ? `Making ${name} required` : `Adding ${name} as a required target`;
  const above = edit.before === undefined ? '' : ` just above ${t.names.family(edit.before)}`;
  return saved ? `Moving ${name} to${above} in ${TITLE.goal}` : `Adding ${name} to ${TITLE.goal}${above}${w.isTarget ? '' : ' as a preferred target'}`;
}
/** Where the panel offers the Parent goal edit for a skill whose event `holder` keeps from it. */
function offeredText(t: TextContext, w: WishlistEntry, holder: number, edit: TargetEdit) {
  const where = t.list.listed.some((x) => x.key === holder) ? '' : ` in ${UNLISTED_TITLE}`;
  return `${editClause(t, edit, w)} is offered under ${nameOf(t, holder)}${where}.`;
}
/** Why the event `holder` keeps from `w` stays with it, and which change the panel offers for it. */
export function adviceText(t: TextContext, w: WishlistEntry, holder: number, advice: Advice | undefined) {
  const name = entryName(w), by = nameOf(t, holder);
  switch (advice?.kind) {
    case 'decided': return decidedText(name, by, advice, extrasListed(t));
    case 'tied': return `${name} and ${by} are both required, and ${extrasListed(t) ? 'for the targeted skills alone, without your extras' : 'for the targeted skills alone'}, keeping ${name} gives the same parent goal chance as keeping ${by}, which the tool kept.`;
    case 'order': return `${name} and ${by} are both required, and with more than ${CONTESTED_REQUIRED_MAX} required targets competing for events the tool keeps them in ${TITLE.goal}'s order.`;
    case 'required': {
      const rule = advice.by === holder ? `${by} is required, and required targets keep their events over ${w.isTarget ? 'preferred ones' : 'extras'}.`
        : `Above ${by} in ${TITLE.goal}, ${name} would still lose the event to ${nameOf(t, advice.by)}, which is required: required targets keep their events over preferred ones.`;
      return advice.edit ? `${rule} ${offeredText(t, w, holder, advice.edit)}` : rule;
    }
    case 'raise': return offeredText(t, w, holder, advice.edit);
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
/** How targeted skill `w` ranks against `holder` in Parent goal: by role, then priority, then the order listed there. */
function rankText(t: TextContext, w: WishlistEntry, holderKey: number) {
  const holder = t.list.entries.get(holderKey), by = nameOf(t, holderKey);
  if (holder?.role === 'required' && w.role !== 'required') return `${entryName(w)} is a preferred target and ${by} a required one in ${TITLE.goal}`;
  const mine = w.targetId === null ? undefined : t.names.target(w.targetId)?.priority, theirs = holder?.targetId == null ? undefined : t.names.target(holder.targetId)?.priority;
  if (w.role === 'preferred' && mine !== undefined && theirs !== undefined && mine !== theirs) return `${entryName(w)} ranks below ${by} in ${TITLE.goal}, at priority ${mine} against ${theirs}`;
  return `${entryName(w)} comes after ${by} in ${TITLE.goal}`;
}
export const heldTip = (t: TextContext, w: WishlistEntry, holderKey: number, chain: ChainLoss | undefined, at: WishlistEvent | undefined) =>
  w.isTarget ? `${rankText(t, w, holderKey)}, and ${heldWhy(t, w, holderKey, chain, at)}.` : `${sentence(heldWhy(t, w, holderKey, chain, at))}.`;

/** What an action's button says it does; the confirmation dialog's title asks it. */
export function actionLabel(t: TextContext, action: PanelAction) {
  const name = nameOf(t, action.key);
  switch (action.kind) {
    case 'add': return `Add ${name} to the list`;
    case 'remove': return `Remove ${name} from the list`;
    case 'swap': return removesOnly(action.edit) ? `Remove ${nameOf(t, action.other)} to get ${name}` : `List ${name} instead of ${nameOf(t, action.other)}`;
    case 'goal': {
      const edit = action.edit, family = t.names.family(edit.id), w = t.list.entries.get(action.key);
      if (edit.role === 'required') return w?.isTarget ? `Make ${family} required` : `Add ${family} as a required target`;
      const above = edit.before === undefined ? '' : ` above ${t.names.family(edit.before)}`;
      return t.names.target(edit.id) ? `Move ${family}${above} in ${TITLE.goal}` : `Add ${family} to ${TITLE.goal}${above}`;
    }
  }
}
/** A Parent goal chip's tooltip: what it does, then why the skill is where it is. */
export const heldChipTip = (t: TextContext, holderKey: number, { w, chain, at, edit }: HeldItem) =>
  `${actionLabel(t, { kind: 'goal', key: w.key, other: holderKey, edit, target: w.isTarget })}. ${heldTip(t, w, holderKey, chain, at)}`;
/** Why an extra the run gets beside entry `key` needs no listing. */
export function comesWithText(t: TextContext, key: number) {
  const w = t.list.entries.get(key)!;
  return t.list.listed.includes(w) ? `On the same option as ${entryName(w)}, so the run gets both from that one listing.`
    : `On the same option as ${entryName(w)}, ${defaultLabel(w)} of its event, which the run takes without a listing, so it gets both.`;
}
/** Why an extra competes with listed extra `other` for an event. */
function swapWhy(t: TextContext, w: WishlistEntry, status: Extract<ExtraStatus, { kind: 'swap' }>) {
  const other = nameOf(t, status.with), name = entryName(w);
  return status.chain === 'ended' ? `${other}'s option ends the chain before the event that gives ${name}`
    : status.chain === 'ends' ? `the option that gives ${name} would end the chain before the event that gives ${rewardAt(t, status.with, status.at)}`
    : `it shares an event with ${other}, and the run takes only one of its options`;
}
export const swapLabel = (t: TextContext, w: WishlistEntry, status: Extract<ExtraStatus, { kind: 'swap' }>) =>
  actionLabel(t, { kind: 'swap', key: w.key, other: status.with, edit: status.edit });
/** A swap button's tooltip: what it does, then why the two skills compete. */
export const swapTip = (t: TextContext, w: WishlistEntry, status: Extract<ExtraStatus, { kind: 'swap' }>) => `${swapLabel(t, w, status)}. ${sentence(swapWhy(t, w, status))}.`;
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
    kinds.has('decided') ? `Where both are required, the tool kept the skill that gives the better parent goal chance for the targeted skills alone${extrasListed(t) ? ', without your extras' : ''}.` : '',
    kinds.has('tied') ? `Where both are required and give the same parent goal chance for the targeted skills alone${extrasListed(t) ? ', without your extras' : ''}, the tool kept one of them.` : '',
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
/** Where a targeted skill with no event choice can come from: chain events it gets on every option, as often as the run reaches them, its other sources, and hints. */
function hintsSources(t: TextContext, w: WishlistEntry) {
  const reached = (w.reached ?? []).filter((e) => (t.list.reach.get(e.key) ?? 1) > 0);
  const from = [...reached.map((e) => `${eventName(e.label)}${(t.list.reach.get(e.key) ?? 1) < 1 - REACH_EPSILON ? PART : ''}`), ...(w.others ?? []), ...(w.hints ? ['hints'] : [])];
  return from.length ? `It can come from ${AND.format(from)}.` : 'This deck gives it no source.';
}
/** A row of the unlisted targets table: its reason's short label and tooltip. */
export const REASONS: Record<UnlistedReason | 'overflow', { label: (t: TextContext, u: Lost) => string; tip: (t: TextContext, u: Lost) => string }> = {
  hints: { label: () => 'no event choice', tip: (t, u) => `No event in this deck offers this skill as an option to choose, so listing it changes nothing. ${hintsSources(t, u.entry)}` },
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
    const other = nameOf(t, status.with);
    return `${sentence(swapWhy(t, w, status))}. ${removesOnly(status.edit) ? `Removing ${other}` : `Listing it instead of ${other}`} is offered under ${other}.`;
  }
  if (status.kind === 'blocked') {
    const advice = adviceText(t, w, status.by, status.advice);
    return `${heldTip(t, w, status.by, status.chain, status.at)}${advice ? ` ${advice}` : ''}`;
  }
  return 'Listing it would get it no event with this list: skills listed above it keep every event that gives it.';
}
/** The options that give an extra, and how often the run reaches each when that is not every run. */
function optionsText(t: TextContext, w: WishlistEntry) {
  return AND.format(w.events.map((e) => {
    const reach = t.list.reach.get(e.key) ?? 1;
    return `option ${e.optionIndex + 1} of ${eventName(e.label)}${reach < 1 - REACH_EPSILON ? `, which the run reaches on ${percent(reach)} of runs` : ''}`;
  }));
}
/** An addable extra's button tooltip: what it does, and where the skill is. */
export const addTip = (t: TextContext, w: WishlistEntry, status: Extract<ExtraStatus, { kind: 'add' | 'full' }>) =>
  status.kind === 'full' ? fullText(entryName(w), status.lists.map((k) => nameOf(t, k)), status.free) : `Adds ${entryName(w)} to the list. It is ${optionsText(t, w)}.`;

/** The parent goal chance as its headline shows it, with a range written out. */
const shownChance = (r: { low: number; high: number }) => r.low === r.high ? chanceRange(r.low, r.high) : `between ${probability(r.low)} and ${probability(r.high)}`;
function chanceSentence({ before, after }: Extract<Effect, { kind: 'goal-chance' }>) {
  const way = after.low <= before.low && after.high <= before.high ? 'drops' : after.low >= before.low && after.high >= before.high ? 'rises' : 'changes';
  return `The parent goal chance ${way} from ${shownChance(before)} to ${shownChance(after)}.`;
}
/** How the deck holds a card, as its slot shows it. */
const heldText = (c: Pick<DeckCard, 'lb' | 'borrowed'>) => c.borrowed ? `borrowed at LB${c.lb}` : `owned at LB${c.lb}`;
function deckSentence(t: TextContext, e: Extract<Effect, { kind: 'deck' }>) {
  const cards = (cs: readonly DeckCard[]) => AND.format(cs.map((c) => `${t.names.card(c.id)} (${heldText(c)})`));
  const swapped = !e.removed.length ? `gains ${cards(e.added)}` : !e.added.length ? `loses ${cards(e.removed)}` : `then uses ${cards(e.added)} in place of ${cards(e.removed)}`;
  const held = AND.format(e.held.map((h) => `${t.names.card(h.id)} ${heldText(h.to)} instead of ${heldText(h.from)}`));
  if (!e.added.length && !e.removed.length) return `The deck then has ${held}.`;
  return `The deck ${swapped}${e.held.length ? `, and has ${held}` : ''}.`;
}
/** One effect of an edit as a sentence; sources are worded per skill by `effectLines`. */
function effectSentence(t: TextContext, e: Exclude<Effect, SourceEffect>): string {
  const family = (id: number) => t.names.family(id), then = (key: number) => (t.namesAfter ?? t.names).entry(key);
  const place = (above: number | null, role: WhiteTarget['role']) => above === null ? `at the end of ${TITLE.goal}'s ${role} targets` : `just above ${family(above)}`;
  switch (e.kind) {
    case 'target-added': return e.role === 'required' ? `Adds ${family(e.id)} to ${TITLE.goal} as a required target at ${e.stars}★+, ${place(e.above, 'required')}.`
      : `Adds ${family(e.id)} to ${TITLE.goal} as a preferred target at priority ${e.priority}, ${place(e.above, 'preferred')}.`;
    case 'target-role': return e.to === 'required' ? `Makes ${family(e.id)} a required target at ${e.stars}★+ in ${TITLE.goal}, ${place(e.above, 'required')}.` : `Makes ${family(e.id)} a preferred target in ${TITLE.goal}, ${place(e.above, 'preferred')}.`;
    case 'target-moved': return `Moves ${family(e.id)} to ${place(e.above, t.names.target(e.id)?.role ?? 'preferred')} in ${TITLE.goal}.`;
    case 'target-priority': return `Sets ${family(e.id)}'s priority to ${e.to} instead of ${e.from}.`;
    case 'deck': return deckSentence(t, e);
    case 'goal-chance': return chanceSentence(e);
    case 'extra-dropped': return e.listed ? `Removes ${nameOf(t, e.key)} from the extras you added.` : `Removes ${nameOf(t, e.key)} from the extras you added; the list leaves it out now.`;
    case 'extra-waiting': return `Saves ${then(e.key)} among the extras you added, though the list leaves it out.`;
    case 'listed': return `Lists ${then(e.key)}.`;
    case 'unlisted': return `Takes ${nameOf(t, e.key)} off the list.`;
    case 'list-order': return `The list then reads: ${e.keys.map(then).join(', ')}.`;
    case 'goal-order-kept': return `More than ${CONTESTED_REQUIRED_MAX} required targets then compete for events, so the tool keeps them in ${TITLE.goal}'s order.`;
  }
}
/** A card's name as the deck names it, its character then its title, from a name such as `[Title] Character`. */
const cardTitled = (name: string) => { const m = name.match(/^(\[[^\]]*\]) (.+)$/); return m ? `${m[2]} ${m[1]}` : name; };
/** Where a source is: its event and option, a card's hints, or its description; `titled` names an event's card title too, as in `Character [Title]'s chain event 1`. */
const placeOf = ({ source: s }: SourceEffect, titled = false) => s.event
  ? `${titled && s.cardName && s.event.label.startsWith(`${s.cardName}'s `) ? `${cardTitled(s.cardName)}${s.event.label.slice(s.cardName.length)}` : eventName(s.event.label)}, option ${s.event.optionIndex + 1}`
  : s.cardName ? (s.kind === 'hint' ? `hints from ${cardTitled(s.cardName)}` : `${cardTitled(s.cardName)}: ${s.detail}`) : s.detail;
/** The card title and character a source comes from, if a card's, from a card name such as `[Title] Character`. */
const sourceCard = (s: SourceRef) => s.cardName?.match(/^\[([^\]]*)\] (.+)$/)?.slice(1, 3) as [string, string] | undefined;
/** One line for each skill whose sources change, in the effects' order. Events of a character with two cards among them name the card's title. */
function skillLines(t: TextContext, effects: readonly Effect[]): { skillId: number; line: string }[] {
  const bySkill = new Map<number, SourceEffect[]>(), titles = new Map<string, Set<string>>();
  for (const e of effects) if (e.kind === 'source') {
    bySkill.set(e.source.skillId, [...(bySkill.get(e.source.skillId) ?? []), e]);
    const card = sourceCard(e.source);
    if (card) titles.set(card[1], (titles.get(card[1]) ?? new Set()).add(card[0]));
  }
  const sourcePlace = (c: SourceEffect) => { const card = sourceCard(c.source); return placeOf(c, !!card && titles.get(card[1])!.size > 1); };
  return [...bySkill].map(([skillId, changes]) => {
    const gets = changes.filter((c) => c.before === 0), loses = changes.filter((c) => c.after === 0), shifts = changes.filter((c) => c.before > 0 && c.after > 0);
    const parts = [...(gets.length ? [`gets ${AND.format(gets.map((c) => `${sourcePlace(c)} (${percent(c.after)} chance)`))}`] : []),
      ...(loses.length ? [`loses ${AND.format(loses.map((c) => `${sourcePlace(c)} (${percent(c.before)} chance)`))}`] : []),
      ...shifts.map((c) => { const [from, to] = percents(c.before, c.after); return `${sourcePlace(c)} ${c.after < c.before ? 'drops' : 'rises'} from ${from} to ${to} chance`; })];
    return { skillId, line: `${t.names.skill(skillId)}: ${parts.join('; ')}.` };
  });
}
const otherSentences = (t: TextContext, effects: readonly Effect[]) => effects.filter((e): e is Exclude<Effect, SourceEffect> => e.kind !== 'source').map((e) => effectSentence(t, e));
/** A sentence for each effect other than sources, in order, then one line for each skill whose sources change. */
export const effectLines = (t: TextContext, effects: readonly Effect[]): string[] => [...otherSentences(t, effects), ...skillLines(t, effects).map((l) => l.line)];
/** Whether a deck search runs after an edit, and whether the pins leave it only which card to borrow. */
export type SearchAfter = false | 'cards' | 'borrow';
const SEARCH_NOTE: Record<Exclude<SearchAfter, false>, string> = {
  cards: 'The deck search then runs again for the changed goal and may pick other cards.',
  borrow: 'The deck search then runs again for the changed goal and may borrow a different one of your pinned cards.',
};
/**
 * The confirmation dialog for an action whose edit changes more than its label names. When the cards change, it names the
 * sources of the action's skills `opts.own`, the targets, listed skills and the panel's skills that lose one, and counts the
 * rest, whose lines it holds in `more`.
 */
export function confirmText(t: TextContext, action: PanelAction, effects: readonly Effect[], opts: { own: readonly number[]; gains: boolean; relabeled: boolean; search: SearchAfter }): ChangeList {
  const sameCards = !effects.some((e) => e.kind === 'deck');
  const intro = [...(opts.relabeled ? ['The saved run changed since the panel was drawn, so this is worked out for the run as saved now.'] : []),
    ...(action.kind !== 'remove' && !opts.gains ? [`This gets ${nameOf(t, action.key)} no new source${sameCards ? ' with these cards' : ''}.`] : [])];
  const listed = effects.flatMap((e) => e.kind === 'listed' ? [t.list.entries.get(e.key)?.skillId ?? e.key] : []);
  const inPanel = new Set([...t.list.entries.values()].map((w) => w.skillId));
  const losing = effects.flatMap((e) => e.kind === 'source' && e.after < e.before && inPanel.has(e.source.skillId) ? [e.source.skillId] : []);
  const named = new Set([...opts.own, ...listed, ...losing, ...[...t.list.entries.values()].filter((w) => w.isTarget || t.list.listed.includes(w)).map((w) => w.skillId)]);
  const skills = skillLines(t, effects), shown = skills.filter((l) => sameCards || named.has(l.skillId)), others = skills.filter((l) => !shown.includes(l));
  const items = [...otherSentences(t, effects), ...shown.map((l) => l.line)];
  const more = others.length ? { line: others.length === 1 ? "1 other skill's sources change." : `${others.length} other skills' sources change.`, items: others.map((l) => l.line) } : null;
  return { title: `${actionLabel(t, action)}?`, intro: [...intro, items.length || more ? (action.kind === 'goal' && sameCards ? 'With these cards, it changes:' : 'It changes:') : 'It changes nothing else in the estimate.'],
    items, more, note: opts.search ? SEARCH_NOTE[opts.search] : null };
}

export const EMPTY_LIST = 'Nothing needs listing: no event in this deck needs steering for the targeted skills.';
export const panelTip = (grandmasters: boolean) => `Enter these in independent training's prioritized skills, in this order. ${option1(grandmasters)} So the list holds the skills that move the run off that option, and a targeted skill on it only when a lower entry would otherwise take its event. Targeted skills come from ${TITLE.goal}, in its order, except that where up to ${CONTESTED_REQUIRED_MAX} required targets compete for events, the tool keeps the order that gives the better parent goal chance; change targeted skills there. Below the list, add other skills from this deck; the deck search does not consider them.`;
