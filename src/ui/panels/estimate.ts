import { html, nothing } from 'lit-html';
import { APTITUDE_LABELS } from '../../model/goal-input.ts';
import { chanceOf } from '../../model/edit-effects.ts';
import { attemptsFor, type ChanceBounds } from '../../model/goal.ts';
import { BLUE_GENERATION_BANDS, PRIORITIZED_SKILLS_MAX } from '../../model/rules.ts';
import { hasWhiteSpark } from '../../model/sparks.ts';
import type { RunPlan } from '../../model/run.ts';
import { store } from '../context.ts';
import { openPinkSparks } from '../actions.ts';
import { TITLE } from '../copy.ts';
import { blueStatsLabel, chanceParts, chanceRange as range, estimatedProbability, int, pinkGoalLabel, probability } from '../format.ts';
import { about, panel } from '../panel.ts';
import { tip } from '../tooltip.ts';

/** Why the estimate is what it is: an impossibility if there is one, otherwise the weakest requirement. */
function goalLimits(c: RunPlan): string[] {
  const r = c.goalEstimate, g = store.run.goal;
  if (r.probability === null) return [];
  const pinkName = g.pink.length > 1 ? 'Accepted pink alternatives' : g.pink[0]!.aptitude === 'any' ? 'Any pink aptitude' : `${APTITUDE_LABELS[g.pink[0]!.aptitude]} pink`;
  const limits: string[] = [];
  if (r.blue === 0) limits.push(`Required blue spark has no estimated chance with this deck at ${g.blueStars}★ or better. Check the accepted stats and their predicted values in ${TITLE.prediction}.`);
  if (r.pink.upperProbability === 0) limits.push(`${pinkName} cannot reach final A/S under the entered grades and pink sparks. Empty lineage slots count as zero; check ${TITLE.legacy} if sparks are missing.`);
  for (const w of r.required) {
    const name = w.target.name;
    if (!hasWhiteSpark(w.target)) limits.push(`${name} is impossible as a white spark because it has no released white form.`);
    else if (c.search?.unavailableWhiteIds.includes(w.target.id)) limits.push(`${name} is impossible under the current inputs: no modeled skill source exists in the allowed card pool, trainee, or lineage. Check the source-rate settings.`);
    else if (w.available === 0) limits.push(`${name} has no estimated chance of becoming available with this deck and its current event choices. Check its skill sources and whether it is among the ${PRIORITIZED_SKILLS_MAX} prioritized skills.`);
    else if (w.probability === 0) limits.push(`${name} can become available, but has no estimated chance at the required stars with this deck. Check spark-generation settings and predicted rank.`);
  }
  if (limits.length) return limits;
  if (r.upperProbability === 0) return ['The model found no outcome with every required spark together, even though each has an individual chance. Shared event choices can prevent joint success; large sampled groups can also miss rare outcomes.'];
  if (r.pink.lowerProbability !== r.pink.upperProbability) return ['Pink eligibility is uncertain, so the complete goal is a best estimate. A low end of 0% does not mean the goal is impossible. Review the pink aptitude explanation below.'];
  const candidates = [
    { name: `Blue at ${g.blueStars}★ or better`, p: r.blue, detail: g.blueStars === 3 ? ` A 3★ blue spark needs at least ${BLUE_GENERATION_BANDS[1].min} in the selected stat, with better odds at ${BLUE_GENERATION_BANDS[2].min}.` : ' Both the chosen stat and its stars must match your goal.' },
    { name: g.pink.length === 1 ? `${pinkName} at ${g.pink[0]!.stars}★ or better` : pinkName, p: r.pink.probability, detail: g.pink[0]?.aptitude === 'any' ? ' Any accepts every eligible aptitude; the star requirement still applies.' : ' The aptitude must finish at A/S, then be selected from the eligible aptitudes and roll enough stars.' },
    ...r.required.map((w) => ({ name: w.target.name, p: w.probability, detail: ` Its skill has a ${probability(w.available)} chance of becoming available. The estimate assumes an available skill is bought, without checking the SP budget; the spark must then roll enough stars.` })),
  ];
  const lowest = candidates.reduce((a, b) => a.p <= b.p ? a : b);
  return lowest.p < 1 ? [`Lowest individual chance is ${lowest.name} at ${probability(lowest.p)}.${lowest.detail} Shared events and rank also affect complete success, so this alone does not identify the best deck change.`] : [];
}

/** The search settled for a subset of the requirements. */
const hasFallback = (c: RunPlan) => !!c.search?.score && c.search.score.count < c.search.score.total;
function fallback(c: RunPlan) {
  const result = c.goalEstimate, selected = c.search?.score;
  if (!selected || !hasFallback(c)) return nothing;
  const kept = [...(selected.blue ? ['Blue'] : []), ...(selected.pink ? ['Pink'] : []), ...result.required.filter((w) => selected.whiteIds.includes(w.target.id)).map((w) => w.target.name)];
  return html`<div data-goal-fallback><p class="warn">No complete success found under these estimates. This deck prioritizes ${selected.count} of ${selected.total} required sparks.</p>
    ${selected.count ? html`<p class="small">Remaining goal: ${kept.join(', ')}. Chance per final spark roll for this set: ${range(selected)}.</p>` : html`<p class="small">No required spark was achievable in the search. The fallback favors preferred sparks, then stats.</p>`}
    <p class="small muted">Your original requirements remain selected. ${selected.subsetApproximate ? 'The search also limits how many requirement subsets it checks. ' : ''}The complete-goal estimate and attempts still refer to every requirement.</p></div>`;
}

export function hasGoalWarnings(c: RunPlan) {
  const r = c.goalEstimate;
  return r.issues.length > 0 || r.pink.warnings.length > 0 || r.upperProbability === 0 || hasFallback(c);
}
export function goalWarnings(c: RunPlan) {
  const r = c.goalEstimate;
  return html`
    ${r.issues.length ? html`<ul class="small" data-goal-issues>${r.issues.map((issue) => html`<li>${issue}</li>`)}</ul>` : nothing}
    ${r.pink.warnings.length ? html`<ul class="small warn" data-goal-warnings>${r.pink.warnings.map((warning) => html`<li>${warning}</li>`)}<li><button class="small" data-action="goal-refine-pink" @click=${openPinkSparks}>Edit pink sparks in ${TITLE.legacy}</button></li></ul>` : nothing}
    ${r.upperProbability === 0 ? html`<p class="warn" data-goal-zero>The modeled outcomes give a zero estimate. Check blue spark thresholds, skill availability, and pink eligibility in ${TITLE.details}.</p>` : nothing}
    ${fallback(c)}`;
}

function breakdown(c: RunPlan) {
  const result = c.goalEstimate, g = store.run.goal, required = result.required.length;
  return html`<div class="scroll-x"><table class="goal-breakdown"><thead><tr><th>Required spark</th><th class="num">Available</th><th class="num">Spark chance</th></tr></thead><tbody>
    <tr><td>Blue (${blueStatsLabel(g.blueStats)})</td><td class="num">Always</td><td class="num">${probability(result.blue)}</td></tr>
    <tr><td>Pink (${g.pink.map(pinkGoalLabel).join(' or ')})</td><td class="num">Needs final A/S</td><td class="num">${range(result.pink)}</td></tr>
    ${g.pink.length > 1 ? result.pink.alternatives?.map((p) => html`<tr><td>${pinkGoalLabel(p)} contribution</td><td class="num">Needs final A/S</td><td class="num">${range(p)}</td></tr>`) : nothing}
    ${result.required.map((w) => html`<tr><td>${w.target.name}</td><td class="num">${probability(w.available)}</td><td class="num">${probability(w.probability)}</td></tr>`)}
  </tbody></table></div>
  <p class="small muted">${required ? `All ${required} required white skill${required === 1 ? '' : 's'} available ${probability(result.allAvailable)}` : 'No required white sparks'} · SS or better ${estimatedProbability(result.pSS)}.</p>`;
}

export function goalDetails(c: RunPlan) {
  const result = c.goalEstimate, limits = goalLimits(c), selected = c.search?.score, g = store.run.goal;
  const eligibility = result.pink.eligibility.filter((e) => e.upperProbability > 0 && e.probability < 1);
  return html`
    ${limits.length ? html`<ul class="small" data-goal-limits>${limits.map((limit) => html`<li>${limit}</li>`)}</ul>` : nothing}
    ${breakdown(c)}
    ${result.preferred.length ? html`<p class="small"><b>Preferred white sparks:</b> ${result.preferred.map((w) => `${w.target.name} ${probability(w.probability)} per attempt`).join(' · ')}.</p>` : nothing}
    ${about('How the goal estimate is computed', html`
      <p class="small" data-goal-availability>Available is the chance the run can obtain each required white skill. These chances assume every obtainable target form is bought; they do not check the SP budget. ${TITLE.coverage} compares the full-price cost with the estimated SP. Each spark chance is shown individually; shared events and rank affect the combined result.${result.preferred.length ? ' These individual chances do not require the rest of the goal to succeed.' : ''}</p>
      ${g.pink.length > 1 && result.pink.lowerProbability !== result.pink.upperProbability ? html`<p class="small">Alternative contribution ranges can use different eligibility scenarios. Their ends need not add to the ends of the combined pink range.</p>` : nothing}
      ${selected && result.preferred.length ? html`<p class="small" data-goal-preferred>Preferred score: ${selected.preferred.toFixed(2)} ${!selected.count ? 'per final spark roll' : `on parents meeting ${selected.count === selected.total ? 'every requirement' : 'the remaining goal'}`}, the tie-breaker the search uses between decks with the same required chance.</p>` : nothing}
      <p class="small"><b>Assumptions and aptitude eligibility</b></p>
      <ul class="small">${result.notes.map((note) => html`<li>${note}</li>`)}</ul>
      <p class="small">Stats share the same outcome with rank. Hint pickups and unlinked events are treated as independent. The agenda keeps its starting aptitude estimates.</p>
      ${eligibility.length ? html`<ul class="small">${eligibility.map((e) => html`<li>${APTITUDE_LABELS[e.aptitude]} eligible at the end: ${range(e)}</li>`)}</ul>` : nothing}`)}`;
}

const withRange = (estimate: string, range: string | null) => range ? html`${estimate} <span class="range">${range}</span>` : estimate;

function attempts(chance: ChanceBounds) {
  const text = (confidence: number) => {
    const [most, estimate, fewest] = [chance.lowerProbability, chance.probability, chance.upperProbability].map((p) => attemptsFor(p, confidence)) as [number, number, number];
    if (estimate === Infinity) return 'Not reachable';
    return html`${withRange(int(estimate), fewest === most ? null : most === Infinity ? `(${int(fewest)}+)` : `(${int(fewest)} – ${int(most)})`)} attempts`;
  };
  return html`<div class="goal-attempts">${[0.5, 0.75, 0.95].map((confidence) => html`<div><b>${confidence * 100}% chance${confidence === 0.5 ? tip('Attempts count final spark rolls, including rerolls. The estimate treats them as independent with the same odds.') : nothing}</b><span data-goal-attempts=${confidence}>${text(confidence)}</span></div>`)}</div>`;
}

const RANGE_TIP = ' A range in parentheses covers how many grades pink sparks might add during the run, which is not published. It does not cover model error or luck.';

export function renderGoalResult(c: RunPlan) {
  const chance = chanceOf(c), shown = chance && chanceParts(chance);
  return panel({ title: 'Parent goal estimate', kind: 'result', tip: `The chance that one run's final spark roll gives every required spark, and how many runs that takes at three confidence levels. ${TITLE.details} below explains what limits it.${chance && chance.lowerProbability !== chance.upperProbability ? RANGE_TIP : ''}` }, html`<div data-goal-result>
    ${chance && shown ? html`<div class="goal-total" data-goal-probability><div>${withRange(shown.estimate, shown.range)}</div><span class="small muted">Chance per final spark roll that the parent gets every required spark</span></div>
      ${attempts(chance)}` : html`<p class="muted" data-goal-probability>Complete the goal inputs for a combined estimate.</p>`}
  </div>`);
}
