import assert from 'node:assert/strict';
import { defaultState, type AppState } from '../src/state.ts';
import type { Data } from '../src/types.ts';
import { goalWithTargets } from '../src/model/goal-input.ts';
import { chooseDeck, chooseGoal, goalChanceTied } from '../src/model/goal-objective.ts';
import { projectForms, whiteGenerationMoments } from '../src/model/goal-skills.ts';
import { GOAL_TEMPLATES } from '../src/model/goal-templates.ts';
import { goalDeckKey } from '../src/model/goal-deck.ts';
import { GRANDMASTERS, OUR_GRAND_CONCERT } from '../src/model/rules.ts';
import { creditedSources, creditedTargets } from '../src/model/skill-purchases.ts';
import { lineageCount } from '../src/model/sparks.ts';
import { isLegalRunSelection, planRun, type DeckSelection, type RunPlan, type SearchFinalist } from '../src/model/run.ts';
import { chanceRange } from '../src/ui/chance-text.ts';
import { searchCases } from './search-fixtures.ts';
import { purchaseGoal, type PurchaseGoal } from './purchase-goal.ts';
import type { fitPurchaseResidual } from './purchase-fit.ts';

type Setup = Pick<AppState, 'run' | 'inventory' | 'settings'>;
type Fit = ReturnType<typeof fitPurchaseResidual>;
type Log = (line: string) => void;
type Finalist = Pick<SearchFinalist, 'key' | 'score' | 'statPower'> & { orders: PurchaseGoal[] };
const timed = <T>(fn: () => T) => {
  const start = performance.now(), result = fn();
  return { result, ms: performance.now() - start };
};

function inputs(setup: Setup, plan: RunPlan, fit: Fit) {
  const { settings, run } = setup;
  const goal = goalWithTargets(run.goal, run.targets);
  const calibration = settings.scenarioId === GRANDMASTERS ? fit : null;
  const stats = (points: number) => ({ skillPoints: points + (calibration?.correction(plan.ctx.races) ?? 0), skillSd: calibration?.sd ?? 0 });
  const base = { settings, goal, apt: plan.apt, pink: plan.goalEstimate.pink, ssMin: plan.rank.ssMin };
  function fixed(): PurchaseGoal {
    const ctx = plan.ctx, deck = plan.deckResult.deck;
    return { ...base, budget: plan.pred.sp, coverage: creditedSources(deck, ctx, plan.targets), targets: [...creditedTargets(deck, ctx), ...plan.targets],
      available: plan.goalEstimate.allAvailable, copies: [...goal.required, ...goal.preferred].map((r) => lineageCount(ctx.lineage.get(r.id) ?? [])),
      stats: { rawMean: plan.rawFinalMean, sd: plan.rawFinalSd, caps: plan.statCaps?.cap, rawUnits: true, ...stats(plan.rank.uniquePts) } };
  }
  function prepare({ key, score, statPower, entries, value }: SearchFinalist): Finalist {
    const orders = value.orders.map(({ ctx, sources, goalStats, prediction }) => {
      const forms = projectForms(sources.forms, goal.required.map((_, i) => i));
      const available = whiteGenerationMoments(forms, sources.copies, settings);
      const unique = Math.round(prediction.skillPoints - prediction.skillRating.score * prediction.skillRatingShare);
      return { ...base, budget: prediction.pred.sp, targets: [...creditedTargets(entries, ctx), ...plan.targets], coverage: creditedSources(entries, ctx, plan.targets),
        copies: sources.copies, available: available.allAvailable, approximateAvailability: available.approximate,
        stats: { ...goalStats, ...stats(unique) } };
    });
    return { key, score, statPower, orders };
  }
  return { fixed, prepare };
}

function shortlist(pool: SearchFinalist[], tolerance: number) {
  const winner = chooseDeck(pool, tolerance);
  const others = pool.filter((c) => c !== winner);
  const strongest = others.length ? chooseGoal(others, 0) : winner;
  const price = (c: SearchFinalist) => Math.min(...c.value.orders.map(({ prediction: p }) =>
    p.purchases.goalCost.incomplete ? Infinity : p.purchases.goalCost.total / Math.max(1, p.pred.sp)));
  const cheap = pool.filter((c) => c.score.count === winner.score.count && c !== winner && c !== strongest)
    .sort((a, b) => price(a) - price(b) || b.score.comparison - a.score.comparison)[0];
  return [...new Set([winner, strongest, ...(cheap ? [cheap] : [])])];
}

export function rerank(finalists: Finalist[], tolerance: number, draws: number, sp = 0) {
  const candidates = [];
  let evaluations = 0;
  for (const f of finalists) {
    const orders = [];
    for (const [index, input] of f.orders.entries()) {
      const result = purchaseGoal({ ...input, budget: input.budget + sp }, draws);
      evaluations++;
      if (!result.score) return { best: chooseDeck(finalists, tolerance), fallback: true, evaluations, order: null };
      orders.push({ key: String(index), statPower: f.statPower, score: result.score, index });
    }
    const selected = chooseGoal(orders, 0);
    candidates.push({ ...f, score: selected.score, index: selected.index });
  }
  const best = chooseDeck(candidates, tolerance);
  return { best, fallback: false, evaluations, order: best.index };
}

function runSearch(data: Data, setup: Setup, fit: Fit, spError: number, name: string, log: Log, small = false) {
  const { run, settings, inventory } = setup, tolerance = settings.goalTieTolerance;
  const first = timed(() => planRun(run, settings, inventory, data, { search: false, panel: false }));
  let pool: SearchFinalist[] = [];
  const search = timed(() => planRun(run, settings, inventory, data, { panel: false, inspectFinalists: (all) => { pool = all; } }));
  const plan = search.result;
  assert.ok(plan.search && pool.length && plan.search.evaluated === pool.length);
  assert.equal(plan.search.exhaustive, small);
  assert.equal(new Set(pool.map((c) => goalDeckKey(c.entries))).size, pool.length);
  const baseline = goalDeckKey(plan.deckResult.deck);
  const { prepare } = inputs(setup, plan, fit);
  const prepareShort = timed(() => shortlist(pool, tolerance).map(prepare));
  const short = prepareShort.result;
  assert.equal(short[0]!.key, baseline);
  const brief = (r: ReturnType<typeof rerank>) => {
    const index = pool.findIndex((c) => c.key === r.best.key);
    return r.fallback ? 'fallback' : `#${index + 1}/${r.order} ${chanceRange(r.best.score.probability, r.best.score.upperProbability)}`;
  };
  const summary = [], estimates = new Map<number, ReturnType<typeof rerank>>();
  let overhead = 0;
  for (const draws of [128, 512, 1024, 2048, 4096]) {
    const { result, ms } = timed(() => rerank(short, tolerance, draws));
    estimates.set(draws, result);
    if (draws === 128) overhead = (ms + prepareShort.ms) / search.ms;
    summary.push(`${draws} draws ${brief(result)} ${ms.toFixed()}ms`);
  }
  const all = timed(() => pool.map(prepare));
  const screen = timed(() => rerank(all.result, tolerance, 128));
  const promoted = all.result.filter((c) => c.key === screen.result.best.key || short.some((f) => f.key === c.key));
  const extra = timed(() => rerank(promoted, tolerance, 2048));
  const detailed = timed(() => rerank(all.result, tolerance, 2048));
  const cost = (all.ms + screen.ms + extra.ms) / search.ms;
  const recovered = !screen.result.fallback && !extra.result.fallback && !detailed.result.fallback && extra.result.best.key === detailed.result.best.key;
  const normal = estimates.get(2048)!, refined = estimates.get(4096)!;
  const stable = !normal.fallback && !refined.fallback && brief(normal) === brief(refined);
  const same = normal.best.key === detailed.result.best.key;
  const tied = goalChanceTied(normal.best.score, detailed.result.best.score);
  if (small) assert.ok(!detailed.result.fallback && !normal.fallback && (same || tied));
  if (!same && !detailed.result.fallback) {
    const expanded = rerank(all.result, tolerance, 4096);
    log(`Expanded at 4096 draws ${brief(expanded)} · shortlist ${brief(refined)} · tied ${goalChanceTied(expanded.best.score, refined.best.score)} · conditional Preferred ${expanded.best.score.preferred.toFixed(5)} vs ${refined.best.score.preferred.toFixed(5)}`);
  }
  const selected = pool.find((c) => c.key === normal.best.key)!;
  assert.ok(isLegalRunSelection(selected.entries.map(({ card, lb, borrowed }) => ({ id: card.id, lb, borrowed })), run, settings, inventory, data));
  const reversed = rerank([...short].reverse(), tolerance, 2048);
  assert.deepEqual([reversed.best.key, reversed.best.score], [normal.best.key, normal.best.score]);
  const delta = (amount: number) => brief(rerank(short, tolerance, 2048, amount));
  log(`${name} · first ${first.ms.toFixed()}ms · search ${search.ms.toFixed()}ms · ${short.length}/${pool.length} decks · 128 overhead ${(100 * overhead).toFixed(1)}% · current #${pool.findIndex((c) => c.key === baseline) + 1}`);
  log(summary.join(' · ') + (stable ? ' · stable at display precision' : ' · unresolved'));
  log(`${small ? 'All legal decks' : 'Expanded set'} ${brief(detailed.result)} · ${detailed.result.evaluations} orders in ${detailed.ms.toFixed()}ms · ${same ? 'same deck' : tied ? 'tied' : 'different deck'}`);
  log(`Screen all and refine ${promoted.length} decks · ${brief(extra.result)} · ${recovered ? 'matched' : 'missed'} · added ${(cost * 100).toFixed(1)}%`);
  if (settings.scenarioId === GRANDMASTERS) log(`SP ±${spError.toFixed()} · lower ${delta(-spError)} · central ${brief(normal)} · higher ${delta(spError)}`);
  return cost;
}

export async function benchmarkSearch(data: Data, plans: (Setup & { selection: DeckSelection; plan: RunPlan })[], fit: Fit, spError: number, log: Log) {
  const typical = plans[1]!, lite = GOAL_TEMPLATES[0]!;
  for (const template of GOAL_TEMPLATES) {
    const setup = { ...typical, run: { ...typical.run, targets: template.targets, goal: template.goal, targetLineage: template.targetLineage ?? {} } };
    const fixed = timed(() => planRun(setup.run, setup.settings, setup.inventory, data, { selection: typical.selection, search: false, panel: false }));
    const detailed = timed(() => purchaseGoal(inputs(setup, fixed.result, fit).fixed(), 2048));
    const { available, affordable, probability } = detailed.result;
    assert.ok(affordable === null || affordable <= available && probability! <= affordable + 1e-10);
    log(`${template.id} · fixed ${fixed.ms.toFixed()}ms + ${detailed.ms.toFixed()}ms · availability ${available.toPrecision(4)} · affordable ${affordable?.toPrecision(4) ?? 'unresolved'}`);
  }
  for (const p of plans) {
    const allowed = new Set([...p.selection.map((e) => e.id), 30078, 30074, 20009, 30107, 30117]);
    const run = { ...p.run, targets: lite.targets, goal: lite.goal, ignoredIds: data.cards.filter((c) => !allowed.has(c.id)).map((c) => c.id) };
    const settings = { ...p.settings, inventoryOverrides: { R: null, SR: null, SSR: null } };
    runSearch(data, { ...p, run, settings }, fit, spError, `Small GM ${p.plan.ctx.races}`, log, true);
  }
  const normal = [];
  for (const template of [lite, GOAL_TEMPLATES[2]!]) {
    const run = { ...typical.run, pinnedIds: [30137], targets: template.targets, goal: template.goal, targetLineage: template.targetLineage ?? {} };
    const settings = { ...typical.settings, inventoryOverrides: { R: 4, SR: 3, SSR: 1 } };
    const overhead = runSearch(data, { ...typical, run, settings }, fit, spError, template.id, log);
    if (template === lite) normal.push(overhead);
  }
  for (const fixture of searchCases(data)) {
    const saved = defaultState(data, OUR_GRAND_CONCERT);
    saved.run.traineeCardId = 100501;
    saved.inventory['30017'] = null;
    await fixture.setup(saved);
    normal.push(runSearch(data, saved, fit, spError, fixture.name, log));
  }
  normal.sort((a, b) => a - b);
  log(`Median added time to screen all and refine ${(50 * (normal[1]! + normal[2]!)).toFixed(1)}% · peak RSS ${(process.resourceUsage().maxRSS / 1024).toFixed()} MiB`);
}
