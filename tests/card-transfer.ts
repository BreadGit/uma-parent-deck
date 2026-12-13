import type { ScenarioModel, StatValues } from '../src/types.ts';
import { perStat } from '../src/types.ts';
import type { RunPlan } from '../src/model/run.ts';
import { cardStatRates, raceScale, scenarioModel, type runContribution } from '../src/model/stats.ts';
import { rankSamples } from '../src/model/goal.ts';
import { statScore } from '../src/model/rank.ts';
import { ratingCrps } from './rating-metrics.ts';
import { must } from './helpers.ts';

type Variance = [...StatValues, number];
type Mask = { formula: StatValues; retained: StatValues; scale: number; unusual: boolean; spDelta: number };
export interface Experiment {
  report: Record<string, unknown>;
  conditionalDecks: number;
  folds: { group: string; held: string[]; fit: Pick<ScenarioModel, 'cardTurns' | 'cardStatRates' | 'eventStats'>;
    offsets: Record<string, StatValues>; bounded: Record<string, StatValues> }[];
  variance: Record<'direct' | 'transfer' | 'level' | 'familiar' | 'unusual', Variance>;
  maskedVariance: Experiment['variance'];
  masked: Record<string, Mask>;
  maskedSp: Record<string, Record<number, number>>;
}

export function adjustments(experiment: Experiment, id: string, plan: RunPlan,
  cards: { logged: { id: number }; predicted: ReturnType<typeof runContribution> }[]) {
  const { settings, races, data } = plan.ctx;
  const scenario = scenarioModel(data.model, settings.scenarioId);
  const scale = raceScale(races, data.model, settings);
  const formula = perStat(() => 0), retained = perStat(() => 0);
  const variance: Variance = [0, 0, 0, 0, 0, 0], maskedVariance: Variance = [...variance];
  const v = experiment.variance, hiddenModel = experiment.maskedVariance;
  let sp = 0, maskedSp = 0;
  for (const { logged, predicted } of cards) {
    const { card, lb } = must(plan.deckResult.deck.find((d) => d.card.id === logged.id));
    const direct = cardStatRates(card, lb, scenario);
    const mask = experiment.masked[`${card.id}:${lb}`];
    const source = predicted.reference.source;
    const extra = source === 'observed+model' ? v.level : source === 'model' ? v.familiar : undefined;
    for (const [i, value] of variance.entries()) {
      const observed = direct && i < 5;
      const error = observed ? v.direct[i]! : v.transfer[i]! + (extra?.[i] ?? 0);
      const hidden = mask ? hiddenModel.transfer[i]! + (mask.unusual ? hiddenModel.unusual : hiddenModel.familiar)[i]! : error;
      variance[i] = value + error * scale ** 2;
      maskedVariance[i] = maskedVariance[i]! + hidden * scale ** 2;
    }
    if (!mask) continue;
    sp += mask.spDelta;
    maskedSp += must(experiment.maskedSp[id]?.[card.id]) - predicted.sp;
    for (const [i, stat] of predicted.stats.entries()) {
      formula[i] = formula[i]! + mask.formula[i]! * mask.scale * scale - stat;
      retained[i] = retained[i]! + mask.retained[i]! * mask.scale * scale - stat;
    }
  }
  return { sp, maskedSp, formula, retained, variance, maskedVariance };
}

export function forecast(plan: RunPlan, rating: number, purchased: number, shift?: StatValues, variance?: Variance) {
  const skillMean = purchased + plan.rank.uniquePts;
  const skillSd = Math.sqrt(plan.ctx.settings.skillScoreSd ** 2 + (variance?.[5] ?? 0) * (purchased / plan.pred.sp) ** 2);
  const rawMean = perStat((_, i) => plan.rawFinalMean[i] + (shift?.[i] ?? 0));
  const sd = perStat((_, i) => Math.sqrt(plan.rawFinalSd[i] ** 2 + (variance?.[i] ?? 0)));
  const { scores, masses } = rankSamples({ rawMean, sd, caps: plan.statCaps?.cap, rawUnits: true, skillPoints: 0, skillSd });
  const statMean = masses.reduce((sum, mass) => sum + mass.reduce((a, x) => a + statScore(x.value) * x.probability, 0), 0);
  return { error: statMean + skillMean - rating, crps: ratingCrps(scores, skillMean, skillSd, rating) };
}
