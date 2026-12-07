// The list is what to enter in the game. Targeted skills follow Parent goal; the user adds and removes the extras. While a
// deck search runs the extras are locked, since the deck found may offer different ones.
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { defaultOption } from '../../model/sparks.ts';
import { alternativesTo, CONTESTED_REQUIRED_MAX, type Advice, type ChainLoss, type ExtraStatus, type PriorityList, type RunPlan, type UnlistedReason } from '../../model/run.ts';
import type { WishlistEntry, WishlistEvent } from '../../model/deck.ts';
import { GRANDMASTERS, PRIORITIZED_SKILLS_MAX, SCENARIO_NAME } from '../../model/rules.ts';
import { isGold, type Card } from '../../types.ts';
import { data, plan, renderNow, store, update, view } from '../context.ts';
import { TITLE } from '../copy.ts';
import { isOpen } from '../form.ts';
import { cardImg, cardUrl, charImg, skillIcon } from '../format.ts';
import { panel } from '../panel.ts';
import { registerRichTip, tip } from '../tooltip.ts';

const GOAL_TARGETS_ID = 'goal-white-targets';
const option1 = () => `Independent training takes option 1, the top option, of every event unless a listed skill is on another option${store.settings.scenarioId === GRANDMASTERS ? '' : '; the scenario skill event takes its unaffiliated option instead'}. Guides confirm this for option 1 when nothing is listed; with other skills listed it is assumed.`;
const ROLE_TAGS = {
  required: { label: 'required', tip: `A required target white spark from ${TITLE.goal}. Change targeted skills and their order there.` },
  preferred: { label: 'preferred', tip: `A preferred target white spark from ${TITLE.goal}. Change targeted skills and their order there.` },
  extra: { label: 'extra', tip: 'Not a targeted skill. You added it, and listing it steers the run to the event option that gives it.' },
};
const TARGET_REMOVE = `Targeted skills come from ${TITLE.goal}. Opens it there, where you can remove this skill or change its priority.`;
const SCENARIO_LABEL_STARTS = Object.values(SCENARIO_NAME);

const entryName = (w: WishlistEntry) => w.form ? `${w.name} (for ${w.form})` : w.name;
const nameOf = (list: PriorityList, key: number) => entryName(list.entries.get(key)!);
const AND = new Intl.ListFormat('en', { type: 'conjunction' });
const namesOf = (list: PriorityList, keys: readonly number[]) => AND.format(keys.map((k) => nameOf(list, k)));
/** An event's label without its card's title, such as `Sweep Tosho's chain event 1 "…"`. */
const eventName = (label: string) => label.replace(/^\[[^\]]*\] /, '');
const eventNames = (labels: readonly string[]) => AND.format(labels.map(eventName));
/** The skill a targeted skill's event `at` gives: the entry's own, or another form of it named for the entry. */
function rewardAt(list: PriorityList, key: number, at: WishlistEvent | undefined) {
  const w = list.entries.get(key)!;
  return at?.skillId != null && at.skillId !== w.skillId ? `${data.skillById.get(at.skillId)?.name ?? w.name} (for ${w.form ?? w.name})` : entryName(w);
}
/** `option 1`, or `the default option` where an event names its own. */
const defaultLabel = (w: WishlistEntry) => w.events.some((e) => defaultOption(e) !== 0) ? 'the default option' : 'option 1';

const PLUS = html`<svg class="wl-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" /></svg>`;
const CHECK = html`<svg class="wl-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>`;

/** Replays the highlight on an element outside the panel each time it is shown; lit leaves the class alone. */
function flash(el: HTMLElement) {
  el.classList.remove('goal-flash');
  void el.offsetWidth;
  el.classList.add('goal-flash');
}
/**
 * Shows Parent goal's targeted skills: `targetId`'s editor when given, or the search of `role` filled in with `addName`,
 * so the skill can be added as a target white spark. Scrolls only as far as needed, so repeated clicks stay put.
 */
function showGoal(targetId?: number | null, addName?: string, role: 'required' | 'preferred' = 'preferred') {
  if (store.ui.inputsHidden) update((s) => { s.ui.inputsHidden = false; });
  if (targetId != null) view.targetEditorId = targetId;
  if (addName) { view.targetGroupsOpen = { ...view.targetGroupsOpen, [role]: true }; view[role === 'required' ? 'requiredQuery' : 'preferredQuery'] = addName; }
  renderNow();
  const editor = targetId == null ? null : document.querySelector<HTMLElement>(`[data-target-editor="${targetId}"]`);
  const search = addName ? document.getElementById(`target-search-${role}`) : null;
  const shown = editor ?? search?.closest<HTMLElement>('.target-search') ?? document.getElementById(GOAL_TARGETS_ID);
  if (!shown) return;
  shown.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  flash(shown);
  (editor?.querySelector<HTMLElement>('[data-action="remove-target"]') ?? search)?.focus({ preventScroll: true });
}

const addExtra = (key: number) => update((s) => { s.run.addedExtras = [...s.run.addedExtras.filter((k) => k !== key), key]; });
const removeExtra = (key: number) => update((s) => { s.run.addedExtras = s.run.addedExtras.filter((k) => k !== key); });
const swapExtra = (added: readonly number[]) => update((s) => { s.run.addedExtras = [...added]; });
const dismiss = (key: string) => { view.dismissedWarnings = [...view.dismissedWarnings, key]; };

/* The skill tooltip: each card, trainee or scenario event that offers the skill, its event and option, then the skill. */
let cardsByName: Map<string, Card> | null = null;
type Owner = { name: string; card: Card | null };
/** The card or trainee a source text such as `Owner's chain event 1 "…"` or `Owner: Hint …` names; null for the scenario. */
function ownerOf(text: string): Owner | null {
  if (SCENARIO_LABEL_STARTS.some((name) => text.startsWith(name))) return null;
  cardsByName ??= new Map(data.cards.map((c) => [c.name, c]));
  const names = [...cardsByName.keys(), plan().trainee?.name ?? ''];
  const name = names.find((n) => n && (text === n || text.startsWith(`${n}'s `) || text.startsWith(`${n}: `)));
  return name ? { name, card: cardsByName.get(name) ?? null } : null;
}
function ownerHead(owner: Owner | null, scenario: string) {
  if (!owner) return html`<div class="tt-head"><span class="tt-art tt-scenario" aria-hidden="true">★</span><div><b>Scenario event</b><span class="tt-k">${scenario}</span></div></div>`;
  const { card } = owner, trainee = plan().trainee;
  if (!card) return html`<div class="tt-head">${trainee ? html`<img class="tt-art" src=${charImg(trainee)} alt="" />` : nothing}<div><b>${owner.name}</b><span class="tt-k">Trainee events</span></div></div>`;
  return html`<div class="tt-head"><img class="tt-art" src=${cardImg(card)} alt="" />
    <div><b><img class="type-icon" src="/assets/icons/type_${card.type}.png" alt=${card.type} /> <a class="card-link" href=${cardUrl(card)} target="_blank" rel="noopener">${card.charName}</a></b><span class="tt-k">${card.title}</span></div></div>`;
}
function eventLine(label: string, owner: Owner | null) {
  if (!owner) return 'Lyrics choice';
  const rest = label.startsWith(`${owner.name}'s `) ? label.slice(owner.name.length + 3) : label;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}
function skillTip(key: string) {
  const w = plan().priorities.entries.get(Number(key));
  if (!w) return null;
  const sk = data.skillById.get(w.skillId);
  const places = w.events.length
    ? w.events.map((e) => { const owner = ownerOf(e.label); return html`${ownerHead(owner, e.label)}<div class="tt-ev">${eventLine(e.label, owner)}, <b>option ${e.optionIndex + 1}</b></div>`; })
    : w.reason.split('; ').map((part) => { const owner = ownerOf(part); return html`${owner ? ownerHead(owner, part) : nothing}<div class="tt-ev">${owner ? part.slice(owner.name.length + 2) : part}</div>`; });
  return html`${places.map((p, i) => html`<div class=${i ? 'tt-sec' : ''}>${p}</div>`)}
    <div class="tt-sec"><b>${entryName(w)}</b>${sk && isGold(sk) ? html` <span class="tag gold">gold</span>` : nothing}<div class="tt-k">${sk?.desc ?? ''}</div></div>`;
}
registerRichTip('wl', skillTip);

const icon = (w: WishlistEntry) => { const src = skillIcon(data.skillById.get(w.skillId)); return src ? html`<img class="wl-icon" src=${src} alt="" />` : nothing; };
const nameTip = (w: WishlistEntry, cls = 'wl-name') => html`<span class=${cls} data-rich="wl:${w.key}" tabindex="0" role="button" aria-describedby="tooltip">${entryName(w)}</span>`;
function roleTag(w: WishlistEntry) {
  const role = ROLE_TAGS[w.role];
  return html`<span class="tag ${w.role === 'required' ? 'gold' : w.role === 'preferred' ? 'ok' : ''} wl-kind" data-tip=${role.tip}>${role.label}</span>`;
}
const extrasWhere = (list: PriorityList, test: (s: ExtraStatus) => boolean) => list.extras.filter((x) => test(x.status)).map((x) => x.entry);

/** What adding `w` moves the run off: each event it would steer, what the option taken now gave, the chain events its option cuts off, and any targeted skill it also lists. */
function addTip(list: PriorityList, status: Extract<ExtraStatus, { kind: 'add' }>) {
  const giving = (lost: readonly number[]) => lost.length ? `giving up ${namesOf(list, lost)}` : 'which gives no skill this deck tracks';
  const parts = status.steers.map(({ event, from, lost, ends, cuts }) => {
    const cut = ends ? `, and that option ends the card's chain${cuts.length ? ` before ${AND.format(cuts.map((c) => `${eventName(c.label)}${c.lost.length ? ` (${giving(c.lost)})` : ''}`))}` : ''}` : '';
    return `${event.label}: option ${event.optionIndex + 1} instead of option ${from + 1} (${giving(lost)})${cut}`;
  });
  const kept = status.lists.map((key) => nameOf(list, key));
  return `Add to the list.${parts.length ? ` ${parts.join('. ')}.` : ''}${kept.length ? ` Also lists ${kept.join(', ')} above it, so ${kept.length === 1 ? 'that targeted skill keeps its option' : 'those targeted skills keep their options'}.` : ''}`;
}
/** Whether a swap gets `alternative` by removing the listed extra, on an option the run then takes without a listing. */
function swapRemovesOnly(list: PriorityList, alternative: WishlistEntry, status: Extract<ExtraStatus, { kind: 'swap' }>) {
  if (status.chain === 'ends') return false;
  if (status.chain === 'ended') return alternative.events[0]!.optionIndex === defaultOption(alternative.events[0]!);
  const shared = list.entries.get(status.with)!.events.map((e) => e.key);
  return alternative.events.some((e) => shared.includes(e.key) && e.optionIndex === defaultOption(e));
}
function swapTip(list: PriorityList, alternative: WishlistEntry, status: Extract<ExtraStatus, { kind: 'swap' }>) {
  const listed = status.with, removesOnly = swapRemovesOnly(list, alternative, status);
  const name = entryName(alternative), other = nameOf(list, listed), back = status.removes.filter((k) => !status.taken.includes(k));
  const also = `${back.length ? ` Also removes ${namesOf(list, back)}, which would take it back.` : ''}${status.taken.length ? ` Also removes ${namesOf(list, status.taken)}, which ${name} would take an event from.` : ''}${status.joins.length ? ` ${namesOf(list, status.joins)} ${status.joins.length === 1 ? 'is' : 'are'} then listed too.` : ''}${status.givesUp.length ? ` The run gives up ${namesOf(list, status.givesUp)}, which it gets by default now.` : ''}`;
  if (status.chain === 'ends') return `Lists ${name} instead of ${other}: the option that gives ${name} ends the chain before the event that gives ${rewardAt(list, listed, status.at)}.${also}`;
  if (status.chain === 'ended') return (removesOnly
    ? `Removes ${other}, whose option ends the chain before the event that gives ${name}, so the run gets ${name} there.`
    : `Lists ${name} instead of ${other}, whose option ends the chain before the event that gives ${name}.`) + also;
  return (removesOnly
    ? `Removes ${other}, so the run takes ${defaultLabel(alternative)} of the event they share and gets ${name} there.`
    : `Lists ${name} instead of ${other}: they share an event, and the run takes only one of its options.`) + also;
}

/**
 * What would get `w` the event `holder` keeps from it: raising it in Parent goal, as the model checked, or why no order
 * can. Empty when the model found no change that gets it the event.
 */
function adviceText(list: PriorityList, w: WishlistEntry, holder: number, advice: Advice | undefined) {
  const name = entryName(w), by = nameOf(list, holder);
  switch (advice?.kind) {
    case 'decided': return `${name} and ${by} are both required, and the tool kept ${by}, which gives the better parent goal chance.`;
    case 'tied': return `${name} and ${by} are both required, and keeping ${name} gives the same parent goal chance as keeping ${by}, which the tool kept.`;
    case 'order': return `${name} and ${by} are both required, and with more than ${CONTESTED_REQUIRED_MAX} required targets competing for events the tool keeps them in ${TITLE.goal}'s order.`;
    case 'required': return `${nameOf(list, advice.by)} is required, and required targets keep their events over preferred ones. ${w.isTarget ? `Making ${name} required` : `Adding ${name} as a required target`} ${advice.order
      ? `would leave more than ${CONTESTED_REQUIRED_MAX} required targets competing for events, and the tool then keeps them in ${TITLE.goal}'s order.`
      : 'lets the tool keep whichever of the two gives the better parent goal chance.'}`;
    case 'raise': {
      const verb = advice.then === 'default' ? 'get' : 'list', above = namesOf(list, advice.above);
      const how = w.isTarget ? `raise it above ${above}` : `add it as a target white spark above ${above}`;
      const then = advice.then === 'default' ? '; the run then gets it without a listing' : advice.then === 'full' ? `, and make room: the game takes ${PRIORITIZED_SKILLS_MAX} skills` : '';
      const partly = advice.partly.length ? ` ${namesOf(list, advice.partly)} would lose that event but keep ${advice.partly.length === 1 ? 'its' : 'their'} others.` : '';
      return `To ${verb} ${name}${advice.costs.length ? ` instead of ${namesOf(list, advice.costs)}` : ''}, ${how} in ${TITLE.goal}${then}.${partly}`;
    }
    default: return '';
  }
}
/** Both skills are required, so no change to their priorities in Parent goal would get the lower one its event. */
const amongRequired = (advice: Advice | undefined) => advice?.kind === 'decided' || advice?.kind === 'tied' || advice?.kind === 'order';

/**
 * Options a targeted skill keeps the run from taking, and targeted skills that lose their event to it, where a change in
 * Parent goal would get them it; each + opens Parent goal.
 */
function heldLine(list: PriorityList, holderKey: number) {
  const lost = list.unlisted.filter((u) => u.reason === 'lost' && u.by === holderKey).map((u) => ({ w: u.entry, chain: u.chain, at: u.at, advice: u.advice }));
  const blocked = list.extras.flatMap((x) => x.status.kind === 'blocked' && x.status.by === holderKey ? [{ w: x.entry, chain: x.status.chain, at: x.status.at, advice: x.status.advice }] : []);
  const items = [...lost, ...blocked].filter((i) => i.advice?.kind === 'raise' || i.advice?.kind === 'required');
  if (!items.length) return nothing;
  const holder = nameOf(list, holderKey);
  const why = (w: WishlistEntry, chain: ChainLoss | undefined, at: WishlistEvent | undefined) => {
    const name = entryName(w);
    if (chain === 'ended') return w.isTarget ? `${holder}'s option ends the chain before the event that gives ${name}` : `${holder}, a targeted skill, takes an option that ends the chain before the event that gives ${name}`;
    if (chain === 'ends') return `the option that gives ${name} would end the chain before the event that gives ${rewardAt(list, holderKey, at)}${w.isTarget ? '' : ', a targeted skill'}`;
    return w.isTarget ? 'they share an event that the run takes one option of' : `${name} shares an event with ${holder}, a targeted skill, and the run takes only one option`;
  };
  const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  const tipFor = ({ w, chain, at, advice }: typeof items[number]) => `${w.isTarget ? `${entryName(w)} is a targeted skill below ${holder} in ${TITLE.goal}, and ${why(w, chain, at)}` : sentence(why(w, chain, at))}. ${adviceText(list, w, holderKey, advice)} Opens ${TITLE.goal}.`;
  const chipLabel = ({ w, advice }: typeof items[number]) => advice?.kind === 'required' ? (w.isTarget ? `Make ${entryName(w)} required` : `Add ${entryName(w)} as a required target`)
    : advice?.kind === 'raise' ? `${advice.then === 'default' ? 'Get' : 'List'} ${entryName(w)}${advice.costs.length ? ` instead of ${namesOf(list, advice.costs)}` : ''}` : `List ${entryName(w)}`;
  const open = ({ w, advice }: typeof items[number]) => w.isTarget ? showGoal(w.targetId) : showGoal(null, w.name, advice?.kind === 'required' ? 'required' : 'preferred');
  return html`<div class="wl-alts small" data-wl-held=${holderKey}><span class="muted">or instead:</span>${items.map((item) => html`<span class="wl-chip held">${icon(item.w)}${nameTip(item.w, 'wl-chip-name')}<button class="wl-chip-btn" data-action="wl-goal" data-id=${item.w.key} data-tip=${tipFor(item)} aria-label="${chipLabel(item)}: opens ${TITLE.goal}" @click=${() => open(item)}>${PLUS}</button></span>`)}</div>`;
}
function comesWithLine(list: PriorityList, key: number) {
  const items = extrasWhere(list, (s) => s.kind === 'anyway' && s.with === key);
  if (!items.length) return nothing;
  return html`<div class="wl-alts small" data-wl-comes=${key}><span class="muted">comes with:</span>${items.map((w) => html`<span class="wl-chip">${icon(w)}${nameTip(w, 'wl-chip-name')}${tip(`On the same option as ${nameOf(list, key)}, so the run gets both from that one listing.`)}</span>`)}</div>`;
}
function swapLine(list: PriorityList, key: number, locked: boolean) {
  const items = alternativesTo(list, key);
  if (!items.length) return nothing;
  const statusOf = (w: WishlistEntry) => list.extras.find((x) => x.entry === w)!.status as Extract<ExtraStatus, { kind: 'swap' }>;
  return html`<div class="wl-alts small" data-alternatives=${key}><span class="muted">or instead:</span>${items.map((w) => html`<button class="wl-swap" data-action="wl-swap" data-id=${w.key} data-for=${key} aria-label=${swapRemovesOnly(list, w, statusOf(w)) ? `Remove ${nameOf(list, key)} to get ${entryName(w)}` : `List ${entryName(w)} instead of ${nameOf(list, key)}`} ?disabled=${locked} data-tip=${swapTip(list, w, statusOf(w))} @click=${() => swapExtra(statusOf(w).added)}>${icon(w)}${entryName(w)}</button>`)}</div>`;
}
/** A targeted skill on its event's default option is listed only to keep a lower listed skill from taking that event: say which. */
function keepsTip(list: PriorityList, w: WishlistEntry) {
  if (!w.isTarget || w.events.some((e) => e.optionIndex !== defaultOption(e))) return nothing;
  for (const e of w.events) {
    if (list.holders.get(e.key) !== w.key) continue;
    const rival = list.listed.find((x) => x !== w && x.events.some((o) => o.key === e.key && o.optionIndex !== e.optionIndex));
    if (!rival) continue;
    const at = rival.events.find((o) => o.key === e.key)!.optionIndex + 1;
    return tip(`Listed to keep its event. ${w.name} is ${defaultLabel(w)} of ${e.label}, which the run would take anyway, but ${entryName(rival)} is listed and on option ${at} of that event. Listing ${w.name} above it keeps the run on ${defaultLabel(w)}.`);
  }
  return nothing;
}

function row(list: PriorityList, w: WishlistEntry, i: number, locked: boolean) {
  const extra = w.role === 'extra';
  return html`<li data-wl-key=${w.key} data-wl-role=${w.role} class=${extra ? 'wl-extra' : 'wl-target'}>
    <span class="wl-num">${i + 1}.</span>
    <span class="wl-body">${roleTag(w)}${icon(w)}${nameTip(w)}${keepsTip(list, w)}</span>
    ${extra ? html`<button class="small wl-x" data-action="wl-remove" data-id=${w.key} aria-label="Remove ${entryName(w)}" data-tip="Remove from the list" ?disabled=${locked} @click=${() => removeExtra(w.key)}>✕</button>`
      : html`<button class="small wl-x wl-x-goal" data-action="wl-goal-target" data-id=${w.targetId} aria-label="Edit ${entryName(w)} in ${TITLE.goal}" data-tip=${TARGET_REMOVE} @click=${() => showGoal(w.targetId)}>✕</button>`}
    ${extra ? swapLine(list, w.key, locked) : heldLine(list, w.key)}${comesWithLine(list, w.key)}</li>`;
}

/** A warning the user can dismiss; a different warning, such as one naming other skills, shows again. */
function warning(key: string, body: string) {
  if (view.dismissedWarnings.includes(key)) return nothing;
  return html`<div class="wl-warning small" role="status" data-wl-warning=${key.split(':')[0]}><p>${body}</p><button class="wl-dismiss" data-action="wl-dismiss" aria-label="Dismiss this warning" data-tip="Dismiss" @click=${() => dismiss(key)}>✕</button></div>`;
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
/** Each skill that takes some of a lost target's events, and how: `Sweep Tosho's chain event 1 "…" to Maverick ○`. */
const causeClauses = (list: PriorityList, groups: NonNullable<ReturnType<typeof causes>>) => groups.map((g) => {
  const events = eventNames(g.labels);
  if (g.by === null) return events;
  if (g.chain === 'ended') return `${events}, because ${nameOf(list, g.by)}'s option ends the chain first`;
  if (g.chain === 'ends') return `${events}, because its option would end the chain before the event that gives ${rewardAt(list, g.by, g.at)}`;
  return `${events} to ${nameOf(list, g.by)}`;
}).join('; ');
/** `Lone Wolf and Playtime's Over! keep it from its events`. */
const keptFrom = (list: PriorityList, groups: NonNullable<ReturnType<typeof causes>>) => {
  const by = [...new Set(groups.flatMap((g) => g.by === null ? [] : [g.by]))];
  return `${namesOf(list, by)} ${by.length === 1 ? 'keeps' : 'keep'} it from its events`;
};
/** Why one skill loses to a higher targeted skill, for the warning that lists several. */
const lostItem = (list: PriorityList, u: Lost) => {
  const by = nameOf(list, u.by!), groups = causes(u);
  return `${entryName(u.entry)} (${groups ? keptFrom(list, groups) : u.chain === 'ended' ? `${by} ends the chain first` : u.chain === 'ends' ? `would end the chain before ${rewardAt(list, u.by!, u.at)}` : `${by} takes its event`})`;
};
function lostWarning(list: PriorityList, lost: Lost[]) {
  if (lost.length === 1) {
    const u = lost[0]!, name = entryName(u.entry), by = nameOf(list, u.by!), rank = amongRequired(u.advice) ? 'another required target' : 'a higher targeted skill';
    const advice = adviceText(list, u.entry, u.by!, u.advice), groups = causes(u);
    if (groups) return `${name} loses ${causeClauses(list, groups)}.${u.still ? ` The run still gets ${name} from ${eventNames(u.still)}.` : ' It gets only hints.'}${advice ? ` ${advice}` : ''}`;
    const losing = u.still ? eventNames(u.lost!.map((e) => e.event.label)) : 'its chain event';
    const head = u.chain === 'ended' ? `${name} loses ${losing}, because ${by}, ${rank}, takes an option that ends the chain first.`
      : u.chain === 'ends' ? `${name} is left off the list, because its option would end the chain before the event that gives ${rewardAt(list, u.by!, u.at)}, ${rank}.`
      : u.still ? `${name} loses ${losing} to ${by}, ${rank}.` : `${name} gets only hints, because ${by}, ${rank}, takes every event that gives it.`;
    const still = u.still ? ` The run still gets ${name} from ${eventNames(u.still)}.` : '';
    return `${head}${still}${advice ? ` ${advice}` : ''}`;
  }
  const items = lost.map((x) => lostItem(list, x)).join(', ');
  const kinds = new Set(lost.map((x) => x.advice?.kind));
  const notes = [kinds.has('raise') ? "Consider changing their order if that isn't what you want." : '',
    kinds.has('decided') ? 'Where both are required, the tool kept the skill that gives the better parent goal chance.' : '',
    kinds.has('tied') ? 'Where both are required and give the same parent goal chance, the tool kept one of them.' : '',
    kinds.has('order') ? `Where both are required and more than ${CONTESTED_REQUIRED_MAX} required targets compete for events, the tool keeps ${TITLE.goal}'s order.` : '',
    kinds.has('required') ? 'Required targets keep their events over preferred ones.' : ''].filter(Boolean).join(' ');
  const to = lost.some((x) => amongRequired(x.advice)) ? 'other targeted skills' : 'higher targeted skills';
  return `${lost.some((x) => x.chain || x.still || causes(x)) ? `${lost.length} targeted skills lose their events to ${to}: ${items}.` : `${lost.length} targeted skills get only hints, because ${to === 'other targeted skills' ? 'another' : 'a higher'} targeted skill takes every event that gives them: ${items}.`}${notes ? ` ${notes}` : ''}`;
}
function warnings(list: PriorityList) {
  const lost = list.unlisted.filter((u) => u.reason === 'lost');
  const over = list.overflow, one = over.length === 1;
  return html`${over.length ? warning(`overflow:${over.map((w) => w.key).join(',')}`, `The game takes ${PRIORITIZED_SKILLS_MAX} skills, so ${one ? 'this targeted skill does' : 'these targeted skills do'} not fit and the run does not steer ${one ? 'its' : 'their'} events: ${over.map(entryName).join(', ')}. Consider removing targeted skills or lowering their priority if that isn't what you want.`) : nothing}
    ${lost.length ? warning(`lost:${lost.map((u) => u.entry.key).join(',')}`, lostWarning(list, lost)) : nothing}`;
}

const PARTIAL = " An option the run takes at an earlier chain event can end the card's chain, so the run reaches this one only part of the time.";
/** Why the run gets a `lost` target's event no more, and what would get it back. */
function lostTip(list: PriorityList, u: Lost) {
  const by = nameOf(list, u.by!), higher = amongRequired(u.advice) ? `${by}, another required target,` : `${by}, higher in ${TITLE.goal},`;
  const advice = adviceText(list, u.entry, u.by!, u.advice), groups = causes(u);
  if (groups) return `This skill loses ${causeClauses(list, groups)}.${u.still ? ` The run still gets this skill from ${eventNames(u.still)}.` : ' It gets only hints.'}${advice ? ` ${advice}` : ''}`;
  const why = u.chain === 'ended' ? `${higher} takes an option of an earlier chain event that ends the card's chain, so the run never reaches the chain event that gives this skill.`
    : u.chain === 'ends' ? `The option that gives this skill ends the card's chain before the chain event that gives ${rewardAt(list, u.by!, u.at)}${amongRequired(u.advice) ? '' : `, which is higher in ${TITLE.goal}`}, so the list leaves this skill out.`
    : u.still ? `${higher} takes another option of ${eventNames(u.lost!.map((e) => e.event.label))}.` : `${higher} takes another option of every event that gives this skill, so it gets only hints.`;
  const still = u.still ? ` The run still gets this skill from ${eventNames(u.still)}.` : '';
  return `${why}${still}${advice ? ` ${advice}` : ''}`;
}
const REASONS: Record<UnlistedReason | 'overflow', { label: (list: PriorityList, u: Lost) => string; tip: (list: PriorityList, u: Lost) => string }> = {
  hints: { label: () => 'no event choice', tip: () => 'The run gets this skill from hints and events without choosing an option, so listing it changes nothing.' },
  first: { label: (_, u) => `already ${defaultLabel(u.entry)}`, tip: (_, u) => `${option1()} This skill is on ${defaultLabel(u.entry)}, so the run gets it without a listing.${u.partial ? PARTIAL : ''}` },
  along: { label: (list, u) => `comes with ${nameOf(list, u.by!)}`, tip: (list, u) => `The option ${nameOf(list, u.by!)} takes at this event also gives this skill, so it needs no listing of its own.${u.partial ? PARTIAL : ''}` },
  lost: {
    label: (list, u) => {
      const by = nameOf(list, u.by!), groups = causes(u);
      return groups ? keptFrom(list, groups) : u.chain === 'ended' ? `${by} ends the chain first` : u.chain === 'ends' ? `would end the chain before ${by}` : `${by} takes its event`;
    },
    tip: lostTip,
  },
  overflow: { label: () => 'does not fit', tip: () => `The game takes ${PRIORITIZED_SKILLS_MAX} skills, and higher targeted skills fill the list, so the run does not steer this one's events. Remove targeted skills or lower their priority in ${TITLE.goal} to make room.` },
};
const unlistedNote = (chain: boolean, required: boolean) => `The list leaves these out: listing them would change nothing the run does, a ${required ? 'higher or another required' : 'higher'} targeted skill takes their event${
  chain ? " or ends the chain before it, their option would end the chain before a higher targeted skill's event" : ''}, or the list is full.`;

/** Collapsed unless something here needs attention: a targeted skill that does not fit or gets only hints. */
function unlistedTargets(list: PriorityList) {
  const rows: (Omit<Lost, 'reason'> & { reason: UnlistedReason | 'overflow' })[] = [...list.overflow.map((entry) => ({ entry, reason: 'overflow' as const, by: null })), ...list.unlisted];
  if (!rows.length) return nothing;
  const warned = list.overflow.length > 0 || list.unlisted.some((u) => u.reason === 'lost');
  const open = view.showUnlisted ?? warned;
  return html`<details class="wl-section small" data-wl-unlisted ?open=${open} @toggle=${(e: Event) => { if (isOpen(e) !== open) view.showUnlisted = isOpen(e); }}>
    <summary>Targeted skills not listed (${rows.length})</summary>
    ${open ? html`<p class="muted wl-note">${unlistedNote(list.unlisted.some((u) => u.chain || u.lost?.some((l) => l.chain)), list.unlisted.some((u) => amongRequired(u.advice)))}</p><div class="scroll-x"><table class="wl-unlisted"><thead><tr><th>Targeted skill</th><th>Why it is not listed</th></tr></thead><tbody>
      ${rows.map((row) => {
        const { entry, reason } = row, r = REASONS[reason], u = row as Lost;
        return html`<tr data-wl-unlisted-reason=${reason}><td><span class="wl-body">${roleTag(entry)}${icon(entry)}${nameTip(entry)}</span>${heldLine(list, entry.key)}${comesWithLine(list, entry.key)}</td>
          <td class="wl-reason ${reason === 'lost' || reason === 'overflow' ? 'warn' : ''}"><span class="wl-reason-line">${r.label(list, u)}${tip(r.tip(list, u))}</span></td></tr>`;
      })}</tbody></table></div>` : nothing}
  </details>`;
}

function poolChip(list: PriorityList, w: WishlistEntry, status: ExtraStatus, locked: boolean) {
  if (status.kind !== 'add' && status.kind !== 'full') return html`<span class="wl-chip quiet" data-wl-extra=${status.kind}>${icon(w)}${nameTip(w, 'wl-chip-name')}</span>`;
  const full = status.kind === 'full';
  return html`<span class="wl-chip add" data-wl-extra=${status.kind}>${icon(w)}${nameTip(w, 'wl-chip-name')}<button class="wl-chip-btn" data-action="wl-add" data-id=${w.key} aria-label="Add ${entryName(w)} to the list" data-tip=${status.kind === 'full' ? `The game takes ${PRIORITIZED_SKILLS_MAX} skills and the list is full.` : addTip(list, status)} ?disabled=${locked || full} @click=${() => addExtra(w.key)}>${PLUS}</button></span>`;
}
const POOL_TIP = `Skills this deck's events offer outside the targeted skills. Hover or tap a skill for its card, event and option. The deck search does not consider them; it follows ${TITLE.goal}.`;

function pool(list: PriorityList, locked: boolean) {
  const addable = list.extras.filter((x) => x.status.kind === 'add' || x.status.kind === 'full');
  const byDefault = list.extras.filter((x) => x.status.kind === 'anyway');
  const chips = (items: PriorityList['extras']) => items.length
    ? html`<div class="wl-chips">${repeat(items, (x) => x.entry.key, (x) => poolChip(list, x.entry, x.status, locked))}</div>` : html`<div class="muted">None</div>`;
  return html`<div class="wl-pool small" data-wl-pool>
    <div class="wl-pool-head"><h3>Extra skills <span class="muted">(${list.extras.length})</span></h3>${tip(POOL_TIP)}</div>
    <div class="wl-row"><div class="wl-row-k wl-row-add">${PLUS}Can add <span class="muted">${addable.length}</span></div>${chips(addable)}</div>
    <details class="wl-row" data-wl-default ?open=${view.showDefaultExtras} @toggle=${(e: Event) => { view.showDefaultExtras = isOpen(e); }}>
      <summary class="wl-row-k wl-row-default">${CHECK}Obtained by default <span class="muted">${byDefault.length}</span></summary>${view.showDefaultExtras ? chips(byDefault) : nothing}
    </details>
  </div>`;
}

export function renderPriorities(c: RunPlan) {
  const locked = view.searchPending;
  const list = c.priorities;
  const lost = list.unlisted.some((u) => u.reason === 'lost');
  const subtitle = [`${list.listed.length} of ${PRIORITIZED_SKILLS_MAX}`, ...(locked ? ['updating with the deck search'] : [])].join(', ');
  return panel({ title: 'Prioritized skills', kind: 'result', subtitle, tip: `Enter these in independent training's prioritized skills, in this order. ${option1()} So the list holds the skills that move the run off that option, and a targeted skill on it only when a lower entry would otherwise take its event. Targeted skills come from ${TITLE.goal}, in its order; change them there. Below the list, add other skills from this deck; the deck search does not consider them.` }, html`
    ${warnings(list)}
    <ol class="wishlist ${locked ? 'wl-locked' : ''}" data-wl-locked=${locked ? 'true' : nothing}>${repeat(list.listed, (w) => w.key, (w, i) => row(list, w, i, locked))}</ol>
    ${list.listed.length ? nothing : html`<p class="muted small" data-wl-empty>${lost ? 'Nothing to list.' : 'Nothing needs listing: the run gets every targeted skill without steering an event.'}</p>`}
    ${unlistedTargets(list)}
    ${pool(list, locked)}`);
}
