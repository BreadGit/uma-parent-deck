import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { FOCUSES, type Card } from '../../types.ts';
import type { RunPlan } from '../../model/run.ts';
import { effectiveLb } from '../../model/run.ts';
import { data, store, update, view } from '../context.ts';
import { ignoreCard, pinCard, setScenario, setSetting, unignoreCard, unpinCard } from '../actions.ts';
import { LABEL, TITLE } from '../copy.ts';
import { inputValue, isChecked, matchesWords, options, queryWords, selectValue } from '../form.ts';
import { searchBox, SUGGESTION_LIMIT } from '../fields.ts';
import { capitalize, cardImg, cardThumb, cardUrl, pct, typeIcon } from '../format.ts';
import { panel, sub } from '../panel.ts';
import { tip } from '../tooltip.ts';
import { BORROWED_LB, BORROWED_SLOTS, DECK_SIZE, GRANDMASTERS, SCENARIO_NAME, SUPPORTED_SCENARIOS } from '../../model/rules.ts';
import { scenarioLinkCardIds } from '../../state.ts';

const OWNED_SLOTS = DECK_SIZE - BORROWED_SLOTS;

const SCENARIO_CHOICES = SUPPORTED_SCENARIOS.map((id) => ({ value: String(id), label: SCENARIO_NAME[id]! }));
const PROVISIONAL_SCENARIO = 'Grandmasters estimates are provisional. Card stats are the Our Grand Concert measurements and card skill points are 0.9 of them, from 8 public runs that all carried the scenario card. Career rewards reuse Our Grand Concert\'s.';
const FOCUS_CHOICES = FOCUSES.map((f) => ({ value: f, label: capitalize(f) }));

function matches(query: string, listed: number[]): Card[] {
  const words = queryWords(query);
  if (!words.length) return [];
  return data.cards.filter((card) => !listed.includes(card.id) && matchesWords(words, `${card.name} ${card.rarity} ${card.type}`))
    .sort((a, b) => b.rarity.length - a.rarity.length || a.charName.localeCompare(b.charName) || a.id - b.id).slice(0, SUGGESTION_LIMIT);
}
const lbOf = (card: Card) => effectiveLb(store.inventory, card, store.settings.inventoryOverrides);
const searchRow = (card: Card) => { const lb = lbOf(card); return html`<img src="${cardImg(card)}" alt="" /><span class="two-line"><span>${card.charName} <span class="muted">(${card.rarity} ${capitalize(card.type)})</span></span><span class="muted small">${card.title}</span></span><span class="suggest-r">${lb == null ? 'not owned · borrow' : `LB${lb}`}</span>`; };

function cardRow(id: number, action: 'unpin-card' | 'unignore-card') {
  const card = data.cardById.get(id); if (!card) return nothing;
  const lb = lbOf(card);
  const label = action === 'unpin-card' ? LABEL.unpin(card.charName) : LABEL.unignore(card.charName);
  const remove = action === 'unpin-card' ? unpinCard : unignoreCard;
  return html`<span class="chip pin-row">${cardThumb(card, 'chip-art')}${typeIcon(card)}<a class="card-link" href="${cardUrl(card)}" target="_blank" rel="noopener">${card.charName} <span class="muted">${card.title}</span></a><span class="pin-lb">${lb == null ? html`<span class="tag borrow">borrow</span>${action === 'unpin-card' ? tip(`Not in your inventory, so it takes the friend's slot at LB${BORROWED_LB}.`) : nothing}` : `LB${lb}`}</span><button data-action=${action} data-id="${id}" aria-label=${label} @click=${() => remove(id)}>✕</button></span>`;
}

/** The range input stays mounted while dragged, so its live value is written to the output directly. */
function threshold() {
  return html`<label class="row threshold"><span class="row-k">Race win chance at least${tip('A G1 is scheduled automatically when its win chance is at least this. Lower it for more races and more fans; raise it for fewer expected losses.')}</span>
    <span class="threshold-field"><input type="range" min="0" max="1" step="0.05" .value=${live(String(store.settings.winThreshold))} data-setting="winThreshold"
      @input=${(e: Event) => { const out = (e.target as HTMLElement).parentElement?.querySelector('output'); if (out) out.value = pct(Number(inputValue(e))); }}
      @change=${(e: Event) => setSetting('winThreshold', inputValue(e))} /><output data-setting-output="winThreshold" .value=${live(pct(store.settings.winThreshold))}></output></span></label>`;
}

export function renderRun(c: RunPlan) {
  const scenarioId = store.settings.scenarioId, scenario = SCENARIO_NAME[scenarioId] ?? 'This scenario';
  const linkIds = scenarioLinkCardIds(data, scenarioId), linkName = data.cardById.get(linkIds[0] ?? -1)?.charName ?? 'scenario';
  const linkOptions = c.pool.filter((p) => linkIds.includes(p.card.id) && !c.unowned.has(p.card.id));
  const pins = store.run.pinnedIds.length ? store.run.pinnedIds.map((id) => cardRow(id, 'unpin-card')) : html`<span class="muted small">Nothing pinned. ${scenario} needs a ${linkName} card, so pin one.</span>`;
  const ignored = store.run.ignoredIds.length ? store.run.ignoredIds.map((id) => cardRow(id, 'unignore-card')) : html`<span class="muted small">Nothing ignored.</span>`;
  return panel({ title: TITLE.run, step: 4 }, html`
    <label class="row"><span class="row-k">${LABEL.scenario}${scenarioId === GRANDMASTERS ? tip(PROVISIONAL_SCENARIO) : nothing}</span>
      <select data-setting="scenarioId" .value=${live(String(scenarioId))} @change=${(e: Event) => setScenario(selectValue(e))}>${options(SCENARIO_CHOICES, String(scenarioId))}</select></label>
    <label class="row"><span class="row-k">Training focus${tip('The training focus you will set in independent training. It shifts how the run splits its stat gains.')}</span>
      <select data-setting="focus" .value=${live(store.settings.focus)} @change=${(e: Event) => setSetting('focus', selectValue(e))}>${options(FOCUS_CHOICES, store.settings.focus)}</select></label>
    ${threshold()}
    ${sub('Pinned cards', `Cards the deck must include. An owned pin takes one of the ${OWNED_SLOTS} owned slots; a pin you do not own is borrowed at LB${BORROWED_LB} and takes the friend's slot.`)}
    ${searchBox<Card>({
      id: 'card-search', label: 'Search support cards to pin', placeholder: 'Search a support card to pin…', field: 'cardQuery', items: matches(view.cardQuery, store.run.pinnedIds), key: (card) => card.id, action: 'pin-card',
      row: searchRow, pick: (card) => pinCard(card.id),
    })}
    <div class="chips pin-list">${pins}</div>
    ${c.ownedPinIds.length > OWNED_SLOTS ? html`<div class="small muted">${c.ownedPinIds.length} owned cards pinned: the ${OWNED_SLOTS} with the best added spark chance stay.</div>
      <label class="row"><span class="row-k">Borrow the best card overall, not the best leftover pin</span><input type="checkbox" data-run="borrowFromAll" .checked=${live(store.run.borrowFromAll)} @change=${(e: Event) => update((s) => { s.run.borrowFromAll = isChecked(e); })} /></label>` : nothing}
    ${!linkOptions.length ? html`<div class="small warn">No ${linkName} card is marked owned. ${scenario} needs one.</div>` : nothing}
    ${sub('Ignored cards', `Cards this run never suggests for an owned slot, nor for the friend's slot unless allowed below. Ignore a card here or with the button beside it in ${TITLE.deck} or ${TITLE.ranking}.`)}
    ${searchBox<Card>({
      id: 'ignore-search', label: 'Search support cards to ignore', placeholder: 'Search a support card to ignore…', field: 'ignoreQuery', items: matches(view.ignoreQuery, store.run.ignoredIds), key: (card) => card.id, action: 'ignore-card',
      row: searchRow, pick: (card) => ignoreCard(card.id),
    })}
    <div class="chips pin-list" data-ignore-list>${ignored}</div>
    <label class="row"><span class="row-k">Allow ignored cards in the friend borrow slot</span><input type="checkbox" data-run="borrowIgnored" .checked=${live(store.run.borrowIgnored)} @change=${(e: Event) => update((s) => { s.run.borrowIgnored = isChecked(e); })} /></label>`);
}
