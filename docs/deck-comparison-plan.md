# Comparing decks and estimating affordable parent goals

The question for a deck swap is whether it helps the parent you want, what you give up and
whether the answer holds under plausible changes in spending. Start with the existing estimates.
A useful comparison does not have to wait for a new rating model.

## Proposed delivery order

| Step | Deliverable | When to move on |
| --- | --- | --- |
| 1 | Matched comparisons in the rating replay | Both decks are scored by the same held-out fit and repeated runs have the right weight. |
| 2 | Compare decks using the current planner | Each side agrees with planning that deck alone and comparison leaves the active plan intact. |
| 3 | Replay purchases for a fixed deck offline | Costs reconcile with the logs and the evaluator passes exact small cases. |
| 4 | Calculate affordable Parent goal chances and test sensitivity | The same purchases explain affordability, rating and spark odds. Differences due to assumptions are distinguishable from simulation noise. |
| 5 | Evaluate finalists with the new model | Search quality, accuracy and performance checks pass before recommendations change. |

Steps 1 and 2 can ship independently. Steps 3 and 4 share one model. If step 5 fails,
ship only the comparison and diagnostics with the current search.

## Proposed experience

These are design recommendations pending confirmation. The main choices are whether to
compare one reference or several alternatives, whether sensitivity should affect selection,
how to spend limited SP and whether affordability should change the headline estimate.

Use one reference deck and the current Suggested deck. Keep the reference for the current
tab, with the card IDs, limit breaks and borrowed slot. Recalculate both with the current
trainee, agenda, focus, legacy, goal, priorities and settings. A saved plan comparison would
answer a different question when several inputs change together.

- Show changed cards, Parent goal chance and any existing range, Required availability,
  Preferred score, SS or better, expected rating with spread and SP. Express probability
  differences in percentage points. Explain which target, event choice or purchase changed.
  A higher rating alone does not establish a better parent.
- Use [fixed selections](../src/model/run.ts) with search disabled. Changing the reference
  must not pin cards, change the user's inventory, launch a second search or change a
  [share code](sharing.md). Check reference eligibility separately from search pins and
  ignores so you can still compare a card you just replaced. Flag the conflict. If the deck
  can no longer be evaluated, retain the selection and explain why. Never substitute another
  deck silently.
- Compare the lists each deck would actually show. Respect the difference between search,
  which excludes user-added extras, and the display, where extras can change event choices.
  Distinguish unavailable targets from targets that were available but could not be bought.
  Keep the existing full-price cost as a conservative planning check.
- Preserve the [Parent goal ordering](../src/model/goal-objective.ts). Test the leading
  alternatives using the same inputs under lower and higher SP and less or more favorable
  hint outcomes. Derive perturbations from training-fold errors or label them as hypothetical.
  Hold the deck fixed. Explain which assumption changes the winner and retain the original
  suggestion. Scenario counts do not measure confidence in the winner.

## Measure decisions before changing predictions

Use the Grandmasters calibration work through `bf11f56` as a prerequisite for the rating replay.
It supplies the recorded runs, grouped refits and `npm run evaluate:rating`. If game data or
the planner has changed since then, replay both versions against the same inputs before
attributing a difference to the new model.

Extend the replay in [calibration tests](../tests/calibration.test.ts). Preserve the existing
forecast checks, including CRPS for the full rating distribution, error of plan averages, bias,
individual misses and sensitivity to dropping one setup. Compare the candidate directly with
the starting model as well as keeping the older fixed regression benchmark.

For deck comparisons, resolve inherited setups with [realSetup](../tests/helpers.ts). Match
trainee and variant, stars, scenario, running style, agenda, parents, focus and event priorities.
Change only the deck, including limit breaks. Predict the whole group with one fit that excluded
the character. This keeps both decks out of the training data used for the comparison.

The recorded runs at `bf11f56` give two such groups. Read the matching version with
`git show bf11f56:docs/umamusume/grandmasters-real-runs.json`. Seiun Sky has runs 1–3
against 5. Kitasan Black [Crane's Ambition] has runs 13–14, 15 and 16–17.
Average repeats within a plan. Report each group separately and weight the groups equally.
The three Kitasan comparisons share runs. They cannot establish a general deck win rate.

- Report predicted and observed rating differences, absolute error in the difference and
  direction agreement. Count ties separately. A small predicted advantage can get the order
  right while missing most of the difference. For example, the character-held-out replay
  at `bf11f56` put runs 13–14 about 16 points above 15. Their recorded mean was 678 points
  higher. One run on the second deck cannot tell us the true gap.
- Measure rating regret once per group as the highest observed mean minus the observed mean
  of the deck with the highest predicted rating. Keep this diagnostic separate from the
  recommendation, which optimizes Parent goal. Observed means include run luck.
- Repeat for agenda, focus and event priority changes in separate groups when only that input
  changes. Never combine these with deck results to inflate the sample.
- For Parent goal, use small pools where every legal deck can be evaluated. Compare the bounded
  search with the exhaustive result under the same scoring rules. This tests search quality.
  The logs do not establish the true success rate of alternative parent goals.

Test matching with reordered cards, different limit breaks, repeated runs and changed agendas.
Use hand-calculated cases for ties, reversed preferences, regret and equal group weighting.
Keep sparse comparisons descriptive. Do not tune the model to the four recorded deck pairs.

## Model what a run can buy

Build a pure evaluator alongside the current [skill spending estimate](stat-model-evaluation.md#skill-purchases-and-rating).
Start with a fixed legal deck, no search and no saved-state changes. Give it the same planned
inputs as [planRun](../src/model/run.ts). No new game runs, screenshots or lineage fields are
needed. Keep recorded results out of the forecast path.

1. **Resolve sources together.** Reuse [event options and chain paths](../src/model/sparks.ts).
   Draw each shared event once per outcome. A reward must grant its skill and its hint level
   together. Preserve mutually exclusive options, interrupted chains and co-awarded skills.
   The [existing distribution](../src/model/goal-skills.ts) of best available forms alone loses
   the prices needed to decide what to buy.
2. **Price legal purchases.** Reuse [hint discounts and prerequisites](../src/model/skill-purchases.ts).
   Track the amount already spent on a family. An upgrade pays only the remaining cost and
   replaces the lower form's rating. Never count the same SP twice. Keep leftover SP, unknown
   prices, unsupported effects and unavailable skills distinct. Do not turn an unknown cost
   into a free purchase or a proven failure.
3. **Score each outcome.** Retain obtainable families, bought forms, SP left and purchased
   rating together. Combine that rating with the unique skill and the [joint stat, blue and rank
   calculation](../src/model/goal.ts). Compute conditional spark probabilities analytically inside
   each outcome. Average the joint probabilities, including the numerator and denominator
   for Preferred sparks on successful parents. Multiplying separate average chances loses
   the connection between spending, rank and spark eligibility.
4. **Check uncertainty.** Start with predicted SP. Test a separate source of SP variation
   only after the fixed-budget calculation works. Fit any purchase correction and remaining
   error spread on training folds alone. The current skill spread already includes purchase
   uncertainty. Adding it unchanged on top of simulated variation can count the same error
   twice. Score the resulting distribution directly, including fractional scores and weights,
   and check that a single fixed purchase outcome reproduces the existing CRPS calculation.

Use the recorded Learn screens to test prices and leftover SP with observed hints and purchases.
Then substitute actual SP or actual hints one at a time in diagnostic replays to locate errors.
Only pre-run information counts toward model selection. The records identify event priorities,
not a complete history of what the player intended to buy. Test spending decisions on controlled
examples as well as logged outcomes. Keep unusual conditions separate where the data cannot
support a rate.

### Proposed spending rule

The [Prioritized skills list](GLOSSARY.md) steers events. It does not specify a shopping
order. For the first experiment, buy the cheapest eligible form of each obtainable Required
family before upgrades. If the budget cannot cover all, maximize the number covered and use
the existing subset rules to resolve alternatives. Do not count a successful subset as a
complete goal. Use the remaining budget to weigh upgrades and Preferred families against
the rank gained by other purchases. Compare the expected Parent goal chance first, then
the existing Preferred score within the tie tolerance, then rating for equivalent purchases.
A purchase decision can use the final stats, prices and skills visible at purchase time.
It must never use the result of a later spark roll.

For small fixtures enumerate affordable baskets as a reference. For realistic lists, start
from the cheapest qualifying basket and compare one upgrade or substitution at a time.
Prune dominated choices within a family only when cost, rating and goal contribution all
justify it. Check the loss against enumeration before using the shortcut for suggestions.
A rank-first policy is a useful sensitivity test when it sacrifices a preferred purchase.

## Keep search responsive

- Keep [population screening and local exploration](../src/model/goal-population.ts) cheap.
  They use 32 and 128 rank samples per evaluation. Running a purchase simulation inside each
  rank draw for thousands of decks would multiply the work. Instead pair each sampled purchase
  outcome with a stat draw and integrate the remaining rank uncertainty analytically.
- Start with a fixed deck. Enumerate small sets of outcomes exactly. For larger ones, try
  128 deterministic purchase draws, then 512 and 2,048 for convergence checks. Reuse the same
  draws for unchanged sources across decks, keyed by source and trial, so a card swap does
  not reshuffle every other event. Stream totals and discard individual trials.
- Compare small cases with exact answers. For rare targets, weight the outcomes where the
  necessary source fires, including its original probability. If no successful outcome was
  sampled, preserve the distinction between a rare chance and an impossible goal. Retain
  the analytical chance of obtaining all Required families as an upper bound on buying
  them all. Report the budget estimate as unresolved if the result remains unstable.
- Run detailed work in the [planner worker](../src/ui/plan-worker.ts). Return deck selections
  and summaries. Avoid running a second search to display a result. A changed input must
  invalidate outstanding work. Keep search results keyed by [planningKey](../src/recommendation.ts)
  and build version. Display calculations also need the actual selection and any extra skills
  excluded from that search key. Never persist simulations or reuse a stale result in a dialog.
  Preserve the existing edit and confirmation rules for Prioritized skills.

Measure the current and candidate versions on the same hardware with the same fixtures, one
job at a time. Include a fixed deck, a small exhaustive pool, a normal inventory, a large goal
with interacting sources, and the [search quality cases](../tests/search-quality.test.ts).
Record time to the first estimate, final answer, number of detailed evaluations and peak memory.
Use low CPU priority and a memory ceiling below 1 GB. Proposed limits are no new simulation
on the main thread and at most 20% additional median search time on the normal cases. If a
limit is missed, keep detailed evaluation on demand until profiling identifies a cheaper path.

### From a fixed deck to recommendations

Keep the existing immediate result while the worker runs. First compare the current winner
with the reference on demand. Then test the detailed scorer offline on the best few distinct
finalists from [deck search](../src/model/goal-deck.ts), including the existing winner, a
strong Required alternative and a cheaper way to cover the targets. Deduplicate with
`goalDeckKey`. Reconsider competing event orders for each finalist. Return the same list
choice and score to the display when there are no added extras.

A deck discarded in screening cannot win later. Compare the shortlist against all legal
decks in small inventories and an expanded shortlist on the existing large fixtures.
Require the same winning deck as exact scoring on small fixtures with a decisive winner.
For close cases, check the set that qualifies under the existing tie rules. Double the sample
count and check whether the winning deck or the displayed odds change at display precision.
If good inexpensive decks disappear early, use a cheap affordability bound in screening
before increasing the number of detailed evaluations. Retain rare or uncertain cases.
Do not claim exhaustive scoring when only the first pass covered every deck. If one contender has unresolved
odds, avoid comparing its old score against another deck's budget-adjusted score. Use the
same model for all contenders and explain any fallback.

Switch Parent goal odds and the search objective together only after validation. Keep the
existing [goal selection and fallback rules](../src/model/goal-objective.ts), and change
their inputs to account for which skills can be bought. Keep manual focus selection and
the user's tie tolerance. An assumption that changes the winner should be visible without
silently changing those preferences.

## What must pass before rollout

1. **Purchases and goal math.** Extend [skill spending](../tests/skill-spending.test.ts)
   and [goal tests](../tests/goal.test.ts). With enough SP and the same bought forms and
   rank distribution, recover the old chances. With one shared event offering two skills
   and SP for only one, both can be available while buying both is impossible. Check a budget
   exactly at the discounted cost and one SP below, a cheaper prerequisite, an unknown price,
   no required whites, a rare shared chain and a zero lower bound for pink.
2. **Prediction quality.** Run matched held-out forecasts with no training leakage. For a
   change to the rating model, require lower setup CRPS, a gain after dropping the most
   favorable setup and no whole-point regression on unseen characters, decks or the error
   of plan means. Inspect bias and individual misses. If gains are marginal or depend on one
   group, keep the current rating model. A correct budget check can still be useful without
   a better rating forecast.
3. **Search and display.** Extend [repeatability](../tests/search-repeatability.test.ts),
   [recommendation caching](../tests/recommendation.test.ts) and [worker checks](../tests/browser-search.mjs).
   Check reordered cards, undo, rapid edits, stale replies, inventory changes, failed workers
   and rejection of a saved recommendation from an older build. The same deck with the same list
   should produce the same result across the worker, preview and saved plan.
4. **Coverage.** Use Grandmasters at 9, 18 and 28 logged races. Check Our Grand Concert
   separately and keep Grandmasters-only fits out of it. Include the existing goal templates
   and a budget-constrained example. Follow the [project checks](../AGENTS.md#working-rules-for-this-repo)
   for each change, including visual inspection on desktop and mobile in both themes when
   the interface changes.
