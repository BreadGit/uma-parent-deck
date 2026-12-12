import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { STATS } from '../../types.ts';
import type { RunPlan } from '../../model/run.ts';
import type { CardScore } from '../../model/deck.ts';
import { cardTargetChances, compareTargetChances, rankingRows, type TargetSparkChance } from '../../model/card-ranking.ts';
import { cardEffectCoverage } from '../../model/support-effects.ts';
import { cardFocusMultipliers, focusedCardStats } from '../../model/stats.ts';
import { data, store, update, view } from '../context.ts';
import { ignoreToggle, pinToggle } from '../card-toggles.ts';
import { LABEL, TITLE } from '../copy.ts';
import { deckOrder } from './deck.ts';
import { basisLabel, basisTip, coverageFlag } from '../effect-coverage.ts';
import { isChecked } from '../form.ts';
import { lbSelect } from '../fields.ts';
import { cardThumb, cardUrl, num, pill, probability, skillName, typeIcon } from '../format.ts';
import { about, panel } from '../panel.ts';
import { tip } from '../tooltip.ts';

const SCORING_ABOUT = 'How cards are scored';
const TARGET_TIP = `Sorted by the sum of Required target chances, then priority-weighted Preferred target chances, then Total stat gain. Each percentage is this card's own chance at rank SS. See "${SCORING_ABOUT}" below.`;
const SCORING_METHOD = [
  'Each percentage uses this card\'s own skill sources and assumes rank SS for star quality. Required sparks use your minimum stars; Preferred sparks count at any star level. Their ranking weights halve with each priority step; individual percentages are unweighted.',
  'Current skill priorities and lineage generation bonuses apply. Trainee, scenario, inherited hints and other cards are excluded. These are individual chances, not the improvement from replacing a card or the chance of completing your parent goal.',
  'Observed and adjusted stat estimates come from recorded runs, so they already include effects the formula cannot separate, and they stay fixed when deck-dependent effects change. Model estimates use only the effects the formula covers. The suggested deck\'s estimate limitations list what is left out for each deck card.',
];

// Per-card facts go in the tooltip so the row stays one line tall.
function basis(x: CardScore) {
  const effects = cardEffectCoverage(x.card, x.lb, data.model);
  const flag = coverageFlag(effects);
  return html`<span class="basis-label" data-basis=${x.card.id}><span data-basis-label>${basisLabel(x.card, x.lb, x.source)}</span>${flag ? html` <span class="tag warn" data-formula-coverage>${flag}</span>` : nothing}${tip(basisTip(x.card, x.lb, x.source, effects))}</span>`;
}

const SORT_KEYS: Record<string, (x: CardScore) => number> = {
  stats: (x) => x.statPower, sp: (x) => x.sp,
  speed: (x) => x.stats[0]!, stamina: (x) => x.stats[1]!, power: (x) => x.stats[2]!, guts: (x) => x.stats[3]!, wit: (x) => x.stats[4]!,
};
const activeSortKey = (key: string) => Object.hasOwn(SORT_KEYS, key) ? key : 'score';
function selectSort(key: string, event: Event) {
  const scroll = (event.currentTarget as HTMLElement).closest<HTMLElement>('.scroll')!;
  const { scrollTop } = scroll;
  update(({ ui }) => {
    ui.sortDirection = activeSortKey(ui.sortKey) === key && ui.sortDirection === 'descending' ? 'ascending' : 'descending';
    ui.sortKey = key;
  });
  scroll.scrollTop = scrollTop;
}
const sortLabel = (key: string) => key === 'score' ? 'Target spark chances' : key === 'stats' ? 'Total' : key === 'sp' ? 'SP' : key;
const SHOWN_TARGETS = 4;
const targetLabel = (x: TargetSparkChance) => `${x.target.name}${x.role === 'required' ? ` ${x.stars}★+` : ''}`;
const sourceDetails = (x: TargetSparkChance) => x.sources.length
  ? x.sources.map((s) => `${skillName(s.skillId)} via ${s.detail}: ${probability(s.pObtain)} skill acquisition`).join('\n')
  : 'No available source on this card under the current skill priorities.';
const targetChance = (x: TargetSparkChance) => html`<div class="target-spark" data-target-spark=${x.target.id}><span>${targetLabel(x)}</span> <span class="target-spark-value">${pill(probability(x.probability))}${tip(sourceDetails(x))}</span></div>`;
function toggleTargets(cardId: number) {
  view.expandedRankingCards = view.expandedRankingCards.includes(cardId)
    ? view.expandedRankingCards.filter((id) => id !== cardId) : [...view.expandedRankingCards, cardId];
}
function targetChancesCell(cardId: number, targets: TargetSparkChance[]) {
  const available = targets.filter((x) => x.probability > 0);
  const hidden = available.slice(SHOWN_TARGETS);
  const expanded = view.expandedRankingCards.includes(cardId), detailsId = `card-targets-${cardId}`;
  return html`<td class="cover target-chances" data-target-chances>
    ${available.slice(0, SHOWN_TARGETS).map(targetChance)}
    ${hidden.length ? html`<button type="button" class="target-more" data-target-more aria-expanded=${expanded} aria-controls=${detailsId} @click=${() => toggleTargets(cardId)}>${expanded ? 'Show fewer' : `+${hidden.length} more`}</button>
      <div id=${detailsId} ?hidden=${!expanded}>${expanded ? hidden.map(targetChance) : nothing}</div>` : nothing}
  </td>`;
}

function row(c: RunPlan, x: CardScore, chances: TargetSparkChance[]) {
  const owned = !c.unowned.has(x.card.id);
  const ignored = store.run.ignoredIds.includes(x.card.id);
  return html`<tr class="${owned ? '' : 'dim'} ${ignored ? 'ignored' : ''}" data-ranking-row=${x.card.id}>
    <td>${cardThumb(x.card)}</td>
    <td><div class="ranking-card"><div class="ranking-card-name">${typeIcon(x.card)}<a class="card-link" href="${cardUrl(x.card)}" target="_blank" rel="noopener">${x.card.charName}</a>${c.trainee && c.trainee.charId === x.card.charId ? html` <span class="tag warn">trainee's card</span>` : nothing}<br/><span class="small muted">${x.card.title}</span></div>
      ${pinToggle(x.card)}${ignoreToggle(x.card)}
    </div></td>
    <td>${lbSelect(c, x.card, x.lb)}</td>
    ${targetChancesCell(x.card.id, chances)}
    ${focusedCardStats(x.stats, store.settings.focus, data.model, store.settings.scenarioId).map((v, i) => html`<td class="num" data-card-stat="${STATS[i]}">${num(v)}</td>`)}
    <td class="num" data-card-stat-total><b>${num(x.statPower)}</b></td><td class="num">${num(x.sp)}</td>
    <td class="basis small">${basis(x)}</td>
  </tr>`;
}

export function renderRanking(c: RunPlan) {
  const sortKey = activeSortKey(store.ui.sortKey);
  const fn = SORT_KEYS[sortKey];
  const { sortDirection } = store.ui;
  const ascending = sortDirection === 'ascending';
  const chances = new Map(c.ranking.map((x) => [x.card.id, cardTargetChances(x, store.run.targets, c.ctx)]));
  const focusMul = cardFocusMultipliers(store.settings.focus, data.model, store.settings.scenarioId);
  const compare = (a: CardScore, b: CardScore) => fn ? fn(b) - fn(a) : compareTargetChances(chances.get(a.card.id)!, chances.get(b.card.id)!);
  const { rows, fixedCount } = rankingRows(c.ranking.filter((x) => store.ui.showUnowned || !c.unowned.has(x.card.id)), store.run.pinnedIds, deckOrder(c),
    (a, b) => ascending ? compare(b, a) : compare(a, b));
  const th = (k: string, help?: string, cls = 'num') => html`<th class=${cls} aria-sort=${sortKey === k ? sortDirection : 'none'}>
    <button type="button" class="sort-button" data-sort=${k} @click=${(e: Event) => selectSort(k, e)}>${sortLabel(k)}${sortKey === k ? html`<span aria-hidden="true"> ${ascending ? '▴' : '▾'}</span>` : nothing}</button>${help ? tip(help) : nothing}
  </th>`;
  const alone = `Each card is estimated on its own, as if the scenario's linked card is in the deck.`;
  const totalTip = `What the card adds to the final stats at ${c.ctx.races} races${focusMul
    ? ` under the ${store.settings.focus} focus: each stat column carries that focus's multiplier (${focusMul.map((m) => m.toFixed(2)).join(' / ')}) and Total is their sum.`
    : ': Total is the sum of the stat columns, which the training focus does not change.'} ${alone} Target spark sorting uses Total when Required and Preferred chances both tie.`;
  const spTip = `What the card adds to the run's SP at ${c.ctx.races} races: its own SP, and the career SP its Race Bonus adds. ${alone}`;
  const basisColumnTip = `Where each card's stat and SP estimates come from: community results at the shown limit break, an observation adjusted from a nearby limit break, or the formula alone. Each label's info icon gives the source and the effects the formula leaves out. The model uses ${data.model.races.reference} races as its reference, then scales card stats and SP to your ${c.ctx.races}-race schedule; ${focusMul ? 'the training focus adjusts stats only' : 'the training focus changes neither'}.`;
  const actions = html`<label class="row"><span class="row-k">Show not owned</span><input type="checkbox" data-setting="showUnowned" .checked=${live(store.ui.showUnowned)} @change=${(e: Event) => update((s) => { s.ui.showUnowned = isChecked(e); })} /></label>`;
  const count = rows.length === 1 ? '1 card' : `${rows.length} cards`;
  const hint = fixedCount ? 'pins and deck first' : 'click a header to sort';
  const subtitle = fixedCount === rows.length ? count : `${count} · ${hint}`;
  const divider = html`<tr data-ranking-divider><td colspan=${7 + STATS.length} class="ranking-divider">
    <span><svg class=${ascending ? 'ascending' : nothing} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2 3h7M2 7h5M2 11h3M12 3v10m-3-3 3 3 3-3"/>
    </svg>Sorted by <b>${sortLabel(sortKey)}</b></span>
  </td></tr>`;
  return panel({ title: TITLE.ranking, kind: 'result', subtitle, tip: 'Every Global support card scored against your targets. Set the limit break of the cards you own here (or mark them not owned); the deck and the predictions follow. Select a header to sort highest first. Select it again to reverse the order. Pinned cards and the suggested deck stay on top. Use the buttons in each row to pin or ignore a card for this run.', actions, cls: 'panel-live' }, html`
    <div class="scroll"><table class="ranking-table"><thead><tr><th></th><th>Card</th><th>LB</th>${th('score', TARGET_TIP, '')}${STATS.map((s) => th(s))}${th('stats', totalTip)}${th('sp', spTip)}<th>${LABEL.basisColumn}${tip(basisColumnTip)}</th></tr></thead><tbody>
      ${repeat(rows, (x) => x.card.id, (x, i) => html`
        ${i > 0 && i === fixedCount ? divider : nothing}
        ${row(c, x, chances.get(x.card.id)!.targets)}`)}
    </tbody></table></div>
    ${about(SCORING_ABOUT, SCORING_METHOD)}`);
}
