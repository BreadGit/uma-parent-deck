// The list is what to enter in the game. Targeted skills follow Parent goal; the user adds and removes the extras. While a
// deck search runs the extras are locked, since the deck found may offer different ones.
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { resolveTarget } from '../../model/sparks.ts';
import { actionId, alternativesTo, applyEdit, deckFixed, heldItems, panelActions, type ExtraStatus, type PanelAction, type PriorityList, type RunPlan, type UnlistedReason } from '../../model/run.ts';
import { actionOutcome } from '../../model/edit-effects.ts';
import type { WishlistEntry } from '../../model/deck.ts';
import { GRANDMASTERS, PRIORITIZED_SKILLS_MAX, SCENARIO_NAME } from '../../model/rules.ts';
import { isGold, type Card } from '../../types.ts';
import { data, latestPlan, plan, planFor, renderNow, searches, store, update, view } from '../context.ts';
import { confirmChanges, notice } from '../dialog.ts';
import { TITLE } from '../copy.ts';
import { isOpen } from '../form.ts';
import { cardImg, cardUrl, charImg, probability, skillIcon } from '../format.ts';
import { panel } from '../panel.ts';
import { registerRichTip, tip } from '../tooltip.ts';
import { actionLabel, addTip, comesWithText, confirmText, EMPTY_LIST, entryName, panelNames, UNLISTED_TITLE, heldChipTip, keepsText, keptOffTip, lostWarning, overflowWarning, panelTip, REASONS, swapLabel, swapTip, unlistedNote, type TextContext } from '../priority-text.ts';

const GOAL_TARGETS_ID = 'goal-white-targets';
const ROLE_TAGS = {
  required: { label: 'required', tip: `A required target white spark from ${TITLE.goal}. Change targeted skills and their order there.` },
  preferred: { label: 'preferred', tip: `A preferred target white spark from ${TITLE.goal}. Change targeted skills and their order there.` },
  extra: { label: 'extra', tip: 'Not a targeted skill. You added it, and listing it steers the run to the event option that gives it.' },
};
const TARGET_REMOVE = `Targeted skills come from ${TITLE.goal}. Opens it there, where you can remove this skill or change its priority.`;
const SCENARIO_LABEL_STARTS = Object.values(SCENARIO_NAME);

/** The panel's wording context for `list`; `also` names entries another plan's list has. */
const textOf = (list: PriorityList, also?: PriorityList): TextContext => ({
  list,
  names: panelNames(also ? { ...list, entries: new Map([...also.entries, ...list.entries]) } : list, {
    skill: (id) => data.skillById.get(id)?.name ?? String(id),
    family: (id) => resolveTarget(id, data)?.name ?? data.skillById.get(id)?.name ?? String(id),
    target: (id) => store.run.targets.find((t) => t.id === id),
    card: (id) => { const c = data.cardById.get(id); return c ? `${c.charName} ${c.title}` : String(id); },
  }),
  grandmasters: store.settings.scenarioId === GRANDMASTERS,
});

const PLUS = html`<svg class="wl-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" /></svg>`;
const CHECK = html`<svg class="wl-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" /></svg>`;

/** Replays the highlight on an element outside the panel each time it is shown; lit leaves the class alone. */
function flash(el: HTMLElement) {
  el.classList.remove('goal-flash');
  void el.offsetWidth;
  el.classList.add('goal-flash');
}
/** Shows `targetId`'s editor in Parent goal, scrolling only as far as needed, so repeated clicks stay put. */
function showGoal(targetId: number | null) {
  if (store.ui.inputsHidden) update((s) => { s.ui.inputsHidden = false; });
  if (targetId != null) view.targetEditorId = targetId;
  renderNow();
  const editor = targetId == null ? null : document.querySelector<HTMLElement>(`[data-target-editor="${targetId}"]`);
  const shown = editor ?? document.getElementById(GOAL_TARGETS_ID);
  if (!shown) return;
  shown.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  flash(shown);
  editor?.querySelector<HTMLElement>('[data-action="remove-target"]')?.focus({ preventScroll: true });
}

/**
 * After an action, keep the panel where it was on screen and focus the action's skill: its row in the list or its chip,
 * which open no tooltip, or the panel's heading when the skill is not shown. The skill is scrolled into view only when
 * it is off screen.
 */
function settle(section: Element | null, top: number, key: number) {
  const now = section?.isConnected ? section : document.querySelector('[data-wl-pool]')?.closest('section') ?? null;
  if (now) window.scrollBy({ top: now.getBoundingClientRect().top - top, behavior: 'instant' });
  const chip = now?.querySelector(`[data-action="wl-add"][data-id="${key}"], [data-wl-extra] [data-rich="wl:${key}"]`)?.closest<HTMLElement>('.wl-chip');
  const target = now?.querySelector<HTMLElement>(`li[data-wl-key="${key}"]`) ?? chip ?? now?.querySelector<HTMLElement>('.panel-head h2');
  if (!target) return;
  if (!target.matches('button, [tabindex]')) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  const box = target.getBoundingClientRect();
  if (box.top < 0 || box.bottom > innerHeight) target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}
let choosing = false;
/** The saved inputs an action's changes are worked out from. */
const savedInputs = () => JSON.stringify([store.run, store.settings, store.inventory]);
/**
 * Makes an action's edit to the latest save. It works out, for that save and the deck the page would then show,
 * everything the edit changes in the estimate, and asks first when that is more than the label `shown` names, when the
 * edit gets its skill nothing, when the deck search would run again, or when the label no longer fits.
 */
async function choose(action: PanelAction, shown: string, from: HTMLElement) {
  if (choosing) return;
  choosing = true;
  const section = from.closest('section'), top = section?.getBoundingClientRect().top ?? 0;
  try {
    const before = latestPlan();
    if (view.searchPending) {
      await notice('The saved run changed since the panel was drawn, and the deck search is running for it. Nothing was changed; try again when the search finishes.');
      settle(section, top, action.key);
      return;
    }
    const fresh = panelActions(before.priorities).find((a) => actionId(a) === actionId(action));
    if (!fresh) {
      await notice('This change no longer applies: the saved run changed since the panel was drawn. Nothing was changed.');
      settle(section, top, action.key);
      return;
    }
    const label = actionLabel(textOf(before.priorities), fresh);
    const { after, effects, asks, gains } = actionOutcome(before, store.run, fresh, planFor, (a, b) => probability(a) === probability(b));
    const search = fresh.edit.kind === 'target' && searches(before) && !deckFixed(before);
    if (asks || search || label !== shown) {
      const inputs = savedInputs();
      const text = confirmText(textOf(before.priorities, after.priorities), fresh, effects, { gains, relabeled: label !== shown, search });
      if (!await confirmChanges(text)) return;
      latestPlan();
      if (savedInputs() !== inputs) {
        await notice('The saved run changed while this was open, so nothing was changed. The panel now shows the run as saved.');
        settle(section, top, fresh.key);
        return;
      }
    }
    update((s) => applyEdit(s.run, fresh.edit));
    settle(section, top, fresh.key);
  } finally {
    choosing = false;
  }
}
const button = (action: PanelAction, label: string) => (e: Event) => { void choose(action, label, e.currentTarget as HTMLElement); };
const act = (t: TextContext, action: PanelAction) => button(action, actionLabel(t, action));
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

/**
 * Options a targeted skill keeps the run from taking, and targeted skills that lose their event to it, where a change in
 * Parent goal would get them it; each + makes that change.
 */
function heldLine(t: TextContext, holderKey: number, locked: boolean) {
  const items = heldItems(t.list, holderKey);
  if (!items.length) return nothing;
  return html`<div class="wl-alts small" data-wl-held=${holderKey}><span class="muted">or instead:</span>${items.map((item) => {
    const action: PanelAction = { kind: 'goal', key: item.w.key, other: holderKey, edit: item.edit, target: item.w.isTarget }, label = actionLabel(t, action);
    return html`<span class="wl-chip held">${icon(item.w)}${nameTip(item.w, 'wl-chip-name')}<button class="wl-chip-btn" data-action="wl-goal" data-id=${item.w.key} data-tip=${heldChipTip(t, holderKey, item)} aria-label=${label} ?disabled=${locked} @click=${button(action, label)}>${PLUS}</button></span>`;
  })}</div>`;
}
function comesWithLine(t: TextContext, key: number) {
  const items = extrasWhere(t.list, (s) => s.kind === 'anyway' && s.with === key);
  if (!items.length) return nothing;
  const why = comesWithText(t, key);
  return html`<div class="wl-alts small" data-wl-comes=${key}><span class="muted">comes with:</span>${items.map((x) => html`<span class="wl-chip">${icon(x)}${nameTip(x, 'wl-chip-name')}${tip(why)}</span>`)}</div>`;
}
function swapLine(t: TextContext, key: number, locked: boolean) {
  const items = alternativesTo(t.list, key);
  if (!items.length) return nothing;
  const statusOf = (w: WishlistEntry) => t.list.extras.find((x) => x.entry === w)!.status as Extract<ExtraStatus, { kind: 'swap' }>;
  return html`<div class="wl-alts small" data-alternatives=${key}><span class="muted">or instead:</span>${items.map((w) => {
    const status = statusOf(w), label = swapLabel(t, w, status);
    return html`<button class="wl-swap" data-action="wl-swap" data-id=${w.key} data-for=${key} aria-label=${label} ?disabled=${locked} data-tip=${swapTip(t, w, status)} @click=${button({ kind: 'swap', key: w.key, other: key, edit: status.edit }, label)}>${icon(w)}${entryName(w)}</button>`;
  })}</div>`;
}
const keepsTip = (t: TextContext, w: WishlistEntry) => { const text = keepsText(t, w); return text ? tip(text) : nothing; };

function row(t: TextContext, w: WishlistEntry, i: number, locked: boolean) {
  const extra = w.role === 'extra', remove: PanelAction = { kind: 'remove', key: w.key, edit: { kind: 'extras', remove: [w.key] } };
  return html`<li data-wl-key=${w.key} data-wl-role=${w.role} class=${extra ? 'wl-extra' : 'wl-target'}>
    <span class="wl-num">${i + 1}.</span>
    <span class="wl-body">${roleTag(w)}${icon(w)}${nameTip(w)}${keepsTip(t, w)}</span>
    ${extra ? html`<button class="small wl-x" data-action="wl-remove" data-id=${w.key} aria-label=${actionLabel(t, remove)} data-tip="Remove from the list" ?disabled=${locked} @click=${act(t, remove)}>✕</button>`
      : html`<button class="small wl-x wl-x-goal" data-action="wl-goal-target" data-id=${w.targetId} aria-label="Edit ${entryName(w)} in ${TITLE.goal}" data-tip=${TARGET_REMOVE} @click=${() => showGoal(w.targetId)}>✕</button>`}
    ${extra ? swapLine(t, w.key, locked) : heldLine(t, w.key, locked)}${comesWithLine(t, w.key)}</li>`;
}

/** A warning the user can dismiss; a different warning, such as one naming other skills, shows again. */
function warning(key: string, body: string) {
  if (view.dismissedWarnings.includes(key)) return nothing;
  return html`<div class="wl-warning small" role="status" data-wl-warning=${key.split(':')[0]}><p>${body}</p><button class="wl-dismiss" data-action="wl-dismiss" aria-label="Dismiss this warning" data-tip="Dismiss" @click=${() => dismiss(key)}>✕</button></div>`;
}
type Lost = PriorityList['unlisted'][number];
function warnings(t: TextContext) {
  const { list } = t, lost = list.unlisted.filter((u) => u.reason === 'lost'), over = list.overflow;
  return html`${over.length ? warning(`overflow:${over.map((w) => w.key).join(',')}`, overflowWarning(over)) : nothing}
    ${lost.length ? warning(`lost:${lost.map((u) => u.entry.key).join(',')}`, lostWarning(t, lost)) : nothing}`;
}

/** Collapsed unless something here needs attention: a targeted skill that does not fit or loses its events. */
function unlistedTargets(t: TextContext, locked: boolean) {
  const { list } = t;
  const rows: (Omit<Lost, 'reason'> & { reason: UnlistedReason | 'overflow' })[] = [...list.overflow.map((entry) => ({ entry, reason: 'overflow' as const, by: null })), ...list.unlisted];
  if (!rows.length) return nothing;
  const warned = list.overflow.length > 0 || list.unlisted.some((u) => u.reason === 'lost');
  const open = view.showUnlisted ?? warned;
  return html`<details class="wl-section small" data-wl-unlisted ?open=${open} @toggle=${(e: Event) => { if (isOpen(e) !== open) view.showUnlisted = isOpen(e); }}>
    <summary>${UNLISTED_TITLE} (${rows.length})</summary>
    ${open ? html`<p class="muted wl-note">${unlistedNote(list)}</p><div class="scroll-x"><table class="wl-unlisted"><thead><tr><th>Targeted skill</th><th>Why it is not listed</th></tr></thead><tbody>
      ${rows.map((row) => {
        const { entry, reason } = row, r = REASONS[reason], u = row as Lost;
        return html`<tr data-wl-unlisted-reason=${reason}><td><span class="wl-body">${roleTag(entry)}${icon(entry)}${nameTip(entry)}</span>${heldLine(t, entry.key, locked)}${comesWithLine(t, entry.key)}</td>
          <td class="wl-reason ${reason === 'lost' || reason === 'overflow' ? 'warn' : ''}"><span class="wl-reason-line">${r.label(t, u)}${tip(r.tip(t, u))}</span></td></tr>`;
      })}</tbody></table></div>` : nothing}
  </details>`;
}

function poolChip(t: TextContext, w: WishlistEntry, status: ExtraStatus, locked: boolean) {
  if (status.kind === 'anyway') return html`<span class="wl-chip quiet" data-wl-extra=${status.kind}>${icon(w)}${nameTip(w, 'wl-chip-name')}</span>`;
  if (status.kind !== 'add' && status.kind !== 'full') return html`<span class="wl-chip quiet" data-wl-extra=${status.kind}>${icon(w)}${nameTip(w, 'wl-chip-name')}${tip(keptOffTip(t, w, status))}</span>`;
  const add: PanelAction = { kind: 'add', key: w.key, edit: status.kind === 'add' ? status.edit : { kind: 'extras', remove: [], add: w.key } };
  return html`<span class="wl-chip add" data-wl-extra=${status.kind}>${icon(w)}${nameTip(w, 'wl-chip-name')}<button class="wl-chip-btn" data-action="wl-add" data-id=${w.key} aria-label=${actionLabel(t, add)} data-tip=${addTip(t, w, status)} ?disabled=${locked || status.kind === 'full'} @click=${status.kind === 'add' ? act(t, add) : nothing}>${PLUS}</button></span>`;
}
const POOL_TIP = `Skills this deck's events offer outside the targeted skills. Hover or tap a skill for its card, event and option. The deck search does not consider them; it follows ${TITLE.goal}.`;
const MINUS = html`<svg class="wl-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9" /></svg>`;

function pool(t: TextContext, locked: boolean) {
  const { list } = t;
  const addable = list.extras.filter((x) => x.status.kind === 'add' || x.status.kind === 'full');
  const byDefault = list.extras.filter((x) => x.status.kind === 'anyway');
  const keptOff = list.extras.filter((x) => !addable.includes(x) && !byDefault.includes(x));
  const chips = (items: PriorityList['extras']) => items.length
    ? html`<div class="wl-chips">${repeat(items, (x) => x.entry.key, (x) => poolChip(t, x.entry, x.status, locked))}</div>` : html`<div class="muted">None</div>`;
  return html`<div class="wl-pool small" data-wl-pool>
    <div class="wl-pool-head"><h3>Extra skills <span class="muted">(${list.extras.length})</span></h3>${tip(POOL_TIP)}</div>
    <div class="wl-row"><div class="wl-row-k wl-row-add">${PLUS}Can add <span class="muted">${addable.length}</span></div>${chips(addable)}</div>
    <details class="wl-row" data-wl-default ?open=${view.showDefaultExtras} @toggle=${(e: Event) => { view.showDefaultExtras = isOpen(e); }}>
      <summary class="wl-row-k wl-row-default">${CHECK}Obtained by default <span class="muted">${byDefault.length}</span></summary>${view.showDefaultExtras ? chips(byDefault) : nothing}
    </details>
    <details class="wl-row" data-wl-kept ?open=${view.showKeptExtras} @toggle=${(e: Event) => { view.showKeptExtras = isOpen(e); }}>
      <summary class="wl-row-k wl-row-kept">${MINUS}Kept off by the list <span class="muted">${keptOff.length}</span></summary>${view.showKeptExtras ? chips(keptOff) : nothing}
    </details>
  </div>`;
}

export function renderPriorities(c: RunPlan) {
  const locked = view.searchPending;
  const list = c.priorities, t = textOf(list);
  const lost = list.unlisted.some((u) => u.reason === 'lost');
  const subtitle = [`${list.listed.length} of ${PRIORITIZED_SKILLS_MAX}`, ...(locked ? ['updating with the deck search'] : [])].join(', ');
  return panel({ title: 'Prioritized skills', kind: 'result', subtitle, tip: panelTip(t.grandmasters) }, html`
    ${warnings(t)}
    <ol class="wishlist ${locked ? 'wl-locked' : ''}" data-wl-locked=${locked ? 'true' : nothing}>${repeat(list.listed, (w) => w.key, (w, i) => row(t, w, i, locked))}</ol>
    ${list.listed.length ? nothing : html`<p class="muted small" data-wl-empty>${lost ? 'Nothing to list.' : EMPTY_LIST}</p>`}
    ${unlistedTargets(t, locked)}
    ${pool(t, locked)}`);
}
