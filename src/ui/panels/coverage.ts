import { html, nothing } from 'lit-html';
import type { RunPlan } from '../../model/run.ts';
import { combineSources, isEventSource, type SkillSource } from '../../model/sparks.ts';
import { SCENARIO_NAME } from '../../model/rules.ts';
import { num, pill, probability, skillName, skillWithTip } from '../format.ts';
import { sourceChance, sourceOwner, sourcePlace } from '../source-text.ts';
import { tip } from '../tooltip.ts';

const SP_COST_TIP = 'The base cost of every target the deck, trainee or lineage can provide, bought once in its best hinted form, with prerequisites and no hint discounts. Targets nothing can provide are not priced. An upper bound to check against the estimated SP; you choose the purchases at the end of the run.';

/** A source's card or event owner, its skill and chance, then where it is: its event and option with any note, or its description. */
function sourceLine(c: RunPlan, s: SkillSource) {
  const owner = isEventSource(s) ? sourceOwner(s, SCENARIO_NAME[c.ctx.settings.scenarioId] ?? '', c.trainee?.name) : s.cardName;
  const { place, note } = sourcePlace(isEventSource(s) ? s : { detail: s.detail }, owner ?? '');
  const where = isEventSource(s) ? html`${place}${note ? html` <span class="muted">(${note})</span>` : nothing}` : html`<span class="muted">${place}</span>`;
  return html`<div class="src" data-source>${owner ? html`<span class="muted">${owner}</span> ` : nothing}${skillName(s.skillId)} ${pill(sourceChance(s.pObtain))} ${where}</div>`;
}

function spCost(c: RunPlan) {
  if (!c.targets.length) return nothing;
  const p = c.pred, over = c.spCost.total > p.sp;
  const detail = c.spCost.items.map((it) => `${it.skill?.name ?? it.target.name}: ${it.purchases.map((s) => `${s.name} ${s.cost ?? '?'}`).join(' + ')} = ${it.cost ?? '?'}`).join(', ');
  return html`<div class="small ${over ? 'warn' : 'muted'}">Worst-case target SP cost: <b>${num(c.spCost.total)}${c.spCost.incomplete ? '+' : ''}</b> of ${num(p.sp)} estimated SP${over ? ', more than the run is expected to earn' : ''}${tip(`${SP_COST_TIP}${detail ? ` (${detail})` : ''}`)}</div>`;
}

export function coverageTable(c: RunPlan) {
  const d = c.deckResult;
  return html`
    <div class="scroll-x"><table class="coverage"><thead><tr><th>Skill</th><th class="num col-detail">Gold hint</th><th class="num col-detail">◎ or white hint</th><th class="num">Spark chance</th><th>Sources</th></tr></thead><tbody>
      ${c.targets.map((t) => {
        const all = d.coverage.get(t.id) ?? [], srcs = all.filter((s) => s.pObtain > 0);
        const own = combineSources(srcs);
        const spark = d.sparks.get(t.id) ?? 0;
        return html`<tr><td>${skillWithTip(t.white?.id ?? t.id, t.name)}</td><td class="num col-detail">${pill(probability(own.pGold))}</td><td class="num col-detail">${pill(probability(own.pWhite + own.pCircle))}</td><td class="num">${pill(probability(spark))}</td>
          <td class="small wrap src-list">${srcs.length ? srcs.map((s) => sourceLine(c, s)) : html`<span class="warn">${all.length ? 'every source in the deck is at 0%' : 'no source in the deck'}</span>`}</td></tr>`;
      })}
      ${c.targets.length ? nothing : html`<tr><td colspan="5" class="muted">No targets yet. Search a skill above or load a template.</td></tr>`}
    </tbody></table></div>
    ${spCost(c)}`;
}
