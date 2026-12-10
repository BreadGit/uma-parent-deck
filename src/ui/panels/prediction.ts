import { html, nothing, type TemplateResult } from 'lit-html';
import { FOCUSES, perStat, STATS, type Character, type EventStatFit, type Focus, type StatValues } from '../../types.ts';
import type { RunPlan } from '../../model/run.ts';
import { GRANDMASTERS, SCENARIO_NAME } from '../../model/rules.ts';
import { BLUE_STAR_BANDS, cardFocusMultipliers, deckRaceBonus, eventSp, fittedTraineeEvents, focusedCardStats, hasLinkedCard, raceScale, runContribution, scenarioModel } from '../../model/stats.ts';
import { data, store } from '../context.ts';
import { SKILL_SCORE_SD_RECORD } from '../../settings.ts';
import { LABEL, TITLE } from '../copy.ts';
import { basisLabel } from '../effect-coverage.ts';
import { capitalize, cardLink, cardThumb, estimatedProbability, num, pct, pill } from '../format.ts';
import { about, panel } from '../panel.ts';
import { tip } from '../tooltip.ts';

export function statBreakdown(c: RunPlan) {
  const d = c.deckResult, p = c.pred;
  const scale = raceScale(c.ctx.races, data.model, store.settings);
  const focus = store.settings.focus, cardFocus = cardFocusMultipliers(focus, data.model, store.settings.scenarioId);
  const scenario = scenarioModel(data.model, store.settings.scenarioId), scenarioName = SCENARIO_NAME[store.settings.scenarioId] ?? 'this scenario';
  const events = scenario ?? data.model;
  const multipliers = data.model.focus[focus].map((m) => m.toFixed(2)).join(' / ');
  const multipliersUsed = !!cardFocus || !scenario?.eventStats.focus[focus];
  const spRaces = Object.keys(events.eventSp).map(Number).sort((a, b) => a - b).join(', ');
  const row = (label: TemplateResult | string, vals: StatValues, cls = '') => html`<tr class="${cls}"><td>${label}</td>${vals.map((v) => html`<td class="num">${num(v)}</td>`)}<td class="num">${num(vals.reduce((a, b) => a + b, 0))}</td></tr>`;
  const cardRows = d.deck.map((cs) => {
    const cc = runContribution(cs.card, cs.lb, d.deck, c.ctx.races, data.model, store.settings, c.ctx.fansBefore);
    return row(html`${cardThumb(cs.card, 'thumb thumb-sm')} ${cardLink(cs.card)} <span class="muted small">(${basisLabel(cs.card, cs.lb, cc.reference.source)})</span>`, focusedCardStats(cc.stats, focus, data.model, store.settings.scenarioId));
  });
  const base: StatValues = c.trainee?.baseStats ?? [0, 0, 0, 0, 0];
  const penalty = store.settings.lossPenalty * c.sum.expectedLosses;
  const raceBonus = deckRaceBonus(d.deck);
  const perPoint = eventSp(raceBonus + 1, c.ctx.races, data.model, store.settings.scenarioId) - eventSp(raceBonus, c.ctx.races, data.model, store.settings.scenarioId);
  const measuredBonus = [...new Set(Object.values(events.eventSpRaceBonus.reference).map((v) => Number(v.toFixed(1))))].sort((a, b) => a - b);
  const measuredText = measuredBonus.length > 1 ? `${measuredBonus[0]}% to ${measuredBonus.at(-1)}%` : `${measuredBonus[0]}%`;
  const outsideMeasured = raceBonus < measuredBonus[0]! || raceBonus > measuredBonus.at(-1)!;
  const capped = !!c.statCaps && c.statCaps.capped.some(Boolean);
  const rating = c.skillRating, unverified = rating.unverified.length, share = c.rank.purchasedShare;
  const spreadRuns = store.settings.scenarioId === GRANDMASTERS ? 'the logged Grandmasters runs' : 'logged runs in another scenario';
  const raceCalibration = store.settings.scenarioId === GRANDMASTERS ? ` The share is adjusted for ${c.ctx.races} total races using logged Grandmasters purchases.` : '';
  const fittedUnlinked = scenario ? undefined : data.model.unlinked;
  const method = [
    ...(fittedUnlinked ? [`A deck without the scenario's linked card is estimated at ×${fittedUnlinked.stats.toFixed(2)} of the card stats and ×${fittedUnlinked.sp.toFixed(2)} of the card SP${hasLinkedCard(d.deck, store.settings) ? '' : ', which applies to this deck'}. These shares come from ${fittedUnlinked.runs} published ${scenarioName} runs with no pal card in the deck, all by one player at ${fittedUnlinked.races} races, so they are a rough estimate: they are applied at every race count, and whether another pal in the linked card's place changes them is not measured.`] : []),
    ...(scenario ? [`The ${scenarioName} card stats and SP are measured from ${scenario.runs.events} logged runs with one trainee. Card stats are ×${scenario.cardStats.toFixed(2)} of the card references, which were measured in another scenario, and card SP follows the scenario's own measurements by race count.${scenario.unlinked ? ` A deck without the scenario's linked card logged ×${scenario.unlinked.stats.toFixed(2)} of the card stats and ×${scenario.unlinked.sp.toFixed(2)} of the card SP${hasLinkedCard(d.deck, store.settings) ? '' : ', which applies to this deck'}.` : ''} The run-to-run spread${cardFocus ? " and the card stats' focus multipliers come" : ' comes'} from those references, not from ${scenarioName} runs.`] : []),
    `Card stats${scenario ? '' : ' and SP'} use a race scaling of ×${scale.toFixed(2)} for ${c.ctx.races} races against the model's ${data.model.races.reference}-race reference. ${cardFocus ? `Card stats also take the ${focus} focus multiplier (${multipliers}).` : 'The training focus does not change card stats; the career stats carry it.'}`,
    scenario ? careerStatsMethod(scenario.eventStats, c.trainee, focus, multipliers, scenarioName) : `Career stats are the measurements at ${Object.keys(data.model.eventBase).map(Number).sort((a, b) => a - b).join(' and ')} races, read along the line through them. Each stat rises by ${data.model.growthEffect} times the trainee's growth rate in it (20% growth adds ${(20 * data.model.growthEffect).toFixed(1)}%), and the ${focus} focus multiplier applies.`,
    `Career SP uses measurements at ${spRaces} races${scenario ? ', whose agendas had no G2 or G3 races' : ''}; the focus does not change it.`,
    `Purchased skills count at ${pct(share)} of the modeled rating from spending all estimated SP, averaging ${rating.pointsPerSp.toFixed(2)} rating points per SP before scaling.${raceCalibration} ${rating.fallback ? 'No obtainable skill has a known positive price.' : 'Obtainable skills contribute when their value per SP beats the reference rate. Each is priced at the hint discount its sources are expected to give, counting the inherited sparks of a skill as one level in total and an innate skill as none. Availability limits their contribution, and inefficient optional skills or upgrades can be skipped.'} About ${Math.round(rating.referenceSp).toLocaleString()} SP uses a reference rate of ${rating.referenceRate.toFixed(2)} points per SP, derived from released white skills at full price and the trainee's aptitudes independently of the deck. This rate is a planning assumption, not calibrated spending data. Fractional expected purchases approximate availability; shared outcomes and actual purchase budgets can differ. The full-price cost of the targets is checked separately, using each family's highest obtainable form with prerequisites, and the listed extras are priced apart from it. Goal spark chances assume the target forms are bought even when their cost exceeds estimated SP. Fast Learner and SP variation are not modeled. ${unverified ? `${unverified} skill forms lack a verified individual rating and use rarity estimates. ` : ''}The default skill-score spread makes the rating misses of ${spreadRuns} average one predicted standard deviation; with ${SKILL_SCORE_SD_RECORD.runs} runs, mostly with one deck, it is a rough calibration.`,
    `The spread uses raw gains between logged runs, with a sample-variance correction and estimated inspiration variance. The full total is converted above 1,200 before caps and rating. Correlated stats and errors in the predicted mean are not measured by this spread. The card formula's fitting error is ${data.model.fit.rmse.toFixed(1)} per stat over ${data.model.fit.n} observations; this is not an accuracy guarantee for new cards. Race scaling comes from the measured 23-race and 28-race schedules${multipliersUsed ? ', and focus multipliers come from one measured deck' : ''}.`,
    `Career SP follows this deck's ${raceBonus}% Race Bonus, against ${measuredText} on average in the runs it was measured from${outsideMeasured ? ', so this deck\'s adjustment is extrapolated' : ''}: each point of Race Bonus adds about ${perPoint.toFixed(1)} SP to this run, on the reading that Race Bonus multiplies every race's SP. Career stats are not adjusted for Race Bonus, so comparisons between decks may miss that difference in stats.${capped ? ' A stat is clamped to the scenario cap plus the blue sparks\' uncaps: fixed at the start, and expected from their rolls at the two inspiration events. Green sparks that activate at an inspiration event also raise caps; they are left out because the tool has no field for them and the amount per star is unmeasured.' : ''}`,
  ];
  return html`<div class="scroll-x" data-stat-breakdown><table class="small"><thead><tr><th>Source</th>${STATS.map((st) => html`<th class="num">${st}</th>`)}<th class="num">total</th></tr></thead><tbody>
      ${cardRows}
      ${row(`Career events and ${c.ctx.races} total races`, p.eventStats)}
      ${row('Inheritance at the start', perStat((_, i) => c.inherited[i].start))}
      ${row('Two inspiration events', perStat((_, i) => c.inherited[i].inspiration))}
      ${row('Race and scenario sparks (assumed average)', perStat((_, i) => store.settings.raceScenarioSparkStats[i]!))}
      ${row(`Base stats${c.trainee ? ` (${c.trainee.name})` : ''}`, base)}
      ${penalty ? row('Expected race losses', perStat(() => -penalty / STATS.length)) : nothing}
      ${capped ? row('Scenario cap (base cap + blue spark uncaps)', c.statCaps!.cap) : nothing}
      ${row('Conversion above 1,200 and caps', perStat((_, i) => c.finalMean[i] - c.rawFinalMean[i]))}
      ${row(html`<b>Final</b>`, c.finalMean, 'total')}
      ${row('Estimated spread (±1 sd)', c.finalSd)}
    </tbody></table></div>
    <p class="small ${c.spCost.total > p.sp ? 'warn' : 'muted'}">${LABEL.rankScore}: stats ${num(c.rank.statPts)}, unique skill Lv ${num(c.rank.uniqueLevel, 1)} for ${num(c.rank.uniquePts)}, purchased skills ${num(c.rank.skillPts - c.rank.uniquePts)}${share === 1 ? '' : ` (${pct(share)} of ${num(rating.score)})`}. Buying every target at full price costs ${num(c.spCost.total)}${c.spCost.incomplete ? '+' : ''} of ${num(p.sp)} estimated SP${c.spCost.total > p.sp ? ', more than the run is expected to earn' : ''} (the worst case in ${TITLE.coverage}). The listed extras would add ${num(c.purchases.extrasCost.total)}${c.purchases.extrasCost.incomplete ? '+' : ''} SP; the run does not need them.</p>
    ${about('How the stats are estimated', method)}`;
}

function careerStatsMethod(fit: EventStatFit, trainee: Character | null, focus: Focus, multipliers: string, scenarioName: string): string {
  const used = FOCUSES.filter((f) => fit.runs[f]).map((f) => `${fit.runs[f]} ${capitalize(f)}`).join(', ');
  const total = Object.values(fit.runs).reduce((a, b) => a + b, 0), calibration = total - fit.realRuns;
  const level = calibration && fit.calibrationLevel.some((v) => v !== 0) ? ` The ${calibration} runs the card stats are measured from, with one trainee and deck, logged ${fit.calibrationLevel.map((v) => Math.round(v)).map((v) => `${v > 0 ? '+' : ''}${v}`).join(' / ')} in speed / stamina / power / guts / wit against the other ${fit.realRuns}, so the estimate follows those ${fit.realRuns} and takes only the change with race count from all of them.` : '';
  const own = fit.focus[focus] ? '' : ` Fewer than ${fit.minFocusRuns} logged runs used the ${capitalize(focus)} focus, so its career stats are a rough estimate: the Balanced line${fit.trainee.stats.length ? ", before the trainee's own events," : ''} times that focus's multipliers (${multipliers}), which were measured in another scenario.`;
  const stats = fit.trainee.stats, ownEvents = fittedTraineeEvents(fit, trainee), trainees = Object.keys(fit.trainee.events).length;
  const amounts = stats.map((s) => `${num(ownEvents[STATS.indexOf(s)]!)} ${s}`).join(' and ');
  const events = stats.length ? ` ${capitalize(stats.join(' and '))} also counts the trainee's own story and choice events, taking each event's top option: ${trainee ? `${amounts} for ${trainee.name}` : `with no trainee chosen, ${amounts}, the average of the logged runs`}. The other stats those events give are left out: with them, stamina and wit came out worse when each trainee's runs were left out of the fit. The trainee's growth rates do not change the career stats: the logged runs with ${trainees} trainees showed no sign of them.` : " The trainee's growth rates do not change them: a run with another trainee showed no sign of them.";
  return `Career stats are fitted on ${total} logged ${scenarioName} runs (${used}) at ${fit.races[0]} to ${fit.races[1]} races: a straight line in the race count for each stat, with an offset for each focus that at least ${fit.minFocusRuns} runs used.${level} Outside that range of race counts they are held at the nearest end.${events}${own}`;
}

export function renderPrediction(c: RunPlan) {
  const p = c.pred;
  const subtitle = `${c.sum.count} calendar + ${c.ctx.races - c.sum.count} finale races · ${capitalize(store.settings.focus)} focus${c.trainee ? ` · ${c.trainee.name}` : ''}`;
  const raceCalibration = store.settings.scenarioId === GRANDMASTERS ? ' The share includes an adjustment for total races.' : '';
  return panel({ title: TITLE.prediction, kind: 'result', subtitle, tip: `Means with the run-to-run spread (±1 sd) from an empirical fit of logged independent-training runs. ≥${BLUE_STAR_BANDS.mid} and ≥${BLUE_STAR_BANDS.high} are the chances of the stat reaching the 2★ and 3★ blue spark bands.` }, html`
    <div class="stats">
      <div class="stat outcome">
        <div class="outcome-item"><div class="stat-k">SS or better${tip("Chance the final rank is SS or above, which improves white spark star odds. The estimate combines the fitted stat spread with the skill-score spread, whose default comes from how far logged runs missed their predicted rating.")}</div><div class="stat-v">${pill(estimatedProbability(c.rank.pSS))}</div></div>
        <div class="outcome-item"><div class="stat-k">${LABEL.rankScore}${tip(`Bought skills count at ${pct(c.rank.purchasedShare)} of the modeled rating from spending all estimated SP.${raceCalibration} Change the base share in ${TITLE.advanced} under ${LABEL.rankScore}, ${LABEL.skillRatingShare}.`)}</div><div class="stat-v">${num(c.rank.score)} <span class="sd">±${num(c.rank.sd)}</span></div></div>
        <div class="outcome-item"><div class="stat-k">Estimated SP</div><div class="stat-v">${num(p.sp)}</div></div>
      </div>
      ${perStat((s, i) => html`
      <div class="stat"><div class="stat-k">${s}</div><div class="stat-v">${num(c.finalMean[i])} <span class="sd">±${num(c.finalSd[i])}</span></div>
        <div class="stat-s"><span class="band">≥${BLUE_STAR_BANDS.mid} ${pill(estimatedProbability(c.statChances[i].mid))}</span> <span class="band">≥${BLUE_STAR_BANDS.high} ${pill(estimatedProbability(c.statChances[i].high))}</span></div></div>`)}
    </div>`);
}
