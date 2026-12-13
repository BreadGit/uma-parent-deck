# Recommending one deck for the Parent goal

The user enters a trainee and inventory and gets one Suggested deck they can use. They can
refine the goal, add or remove skills and change priorities from the existing controls.
The planner evaluates alternatives internally. Keep the current pin, ignore and borrowing
controls for users who want them. No deck comparison screen, reference deck or new inputs
are needed.

## Delivery order

1. Add checks for how well the planner ranks alternatives using the existing runs. These
   checks are for development only.
2. Replay purchases offline for a fixed deck. Check which skills are bought and how much
   SP remains before judging the resulting rating.
3. Use those same purchases to estimate Parent goal success. Check whether different
   plausible purchases change which deck wins and whether repeated calculations agree.
4. Once validated, use affordability in both deck selection and the displayed Parent goal
   odds. Until then keep the current recommendations and estimates together.

## What the user sees

- Keep Target coverage and the chance that all Required skills are available. A skill can
  be available yet go unbought. Keep the full-price cost as a conservative planning check.
- Calculate Parent goal odds from the forms actually bought in each modeled outcome. If the
  deck makes two Required families available together but the run can afford only one, that
  outcome contributes to availability and contributes zero to the complete goal.
- Preserve the [existing selection rules](../src/model/goal-objective.ts) for close results.
  Use the Required goal first, Preferred sparks within the user's tolerance and the existing
  tie-breaks to return one deck. Test sensitivity internally. A close result never requires
  the user to pick between cards.
- Recalculate after the user edits skills. Respect the [Prioritized skills list](GLOSSARY.md)
  when resolving event choices. User-added extras stay outside deck search. Recalculate
  the displayed estimates with the extras the user will actually enter. Preserve the
  existing edit and confirmation rules.

## Measure decisions before changing predictions

Use the Grandmasters calibration work through `bf11f56` as a prerequisite for the rating replay.
It supplies the recorded runs, grouped refits and `npm run evaluate:rating`. If game data or
the planner has changed since then, replay both versions against the same inputs before
attributing a difference to the new model.

Extend the replay in [calibration tests](../tests/calibration.test.ts). Preserve the existing
forecast checks, including CRPS for the full rating distribution, error of plan averages, bias,
individual misses and sensitivity to dropping one setup. Compare the candidate directly with
the starting model as well as keeping the older fixed regression benchmark.

For the internal replay, resolve inherited setups with [realSetup](../tests/helpers.ts). Match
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
  right while missing most of the difference. For example, holding Kitasan Black out of the fit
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
Start with one legal deck, with search disabled and no saved-state changes. Give it the same planned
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

### Model how players choose skills

Use the [purchase preferences](../AGENTS.md#product-principles) to model the player's choices.
Separate event priorities, purchase choices and the resulting rating. The event list affects
which skills and discounts appear. The purchasing model uses the visible offers, prices,
remaining SP and player goals. Only after the choices are made should the planner apply
[skill rating values](../src/model/rank.ts). Neither those values nor the eventual spark
roll may decide what gets bought.

Apply the spending order separately to each outcome, using its actual hint discounts.

1. **Reserve SP for Required families.** For each obtainable family, cover the cheapest
   eligible form including prerequisites. If the combined cost exceeds the budget, the
   complete goal fails for this outcome. Still model affordable purchases for the rating.
2. **Buy gold skills.** Protect the reserve for every other Required family. A gold
   upgrade can use the reserve for its own family. Charge only the additional cost against
   the remaining SP. If the upgrade does not fit, keep the covered form.
3. **Buy remaining Preferred targets.** Follow [Parent goal priority](../src/model/goal-input.ts),
   highest priority first. Skip families already covered by gold purchases. If a target
   is unaffordable, continue to the next one.
4. **Spend remaining SP on generally useful skills.** Start with straightaway and corner
   families that apply to the planned run. Use stable family IDs and avoid fitting individual
   skill preferences to the recorded purchases.

Allow SP to remain unspent. Keep the existing best-case spending calculation as a benchmark.
Give no rating credit for SP left over in a simulated outcome.

### Check buying behavior independently of rating

At `bf11f56`, all 16 runs with purchases include a gold skill and a straightaway or corner
skill. Ten report SP left. The recorded final lists establish what was bought. They do not
reveal the order of purchases or every alternative the player considered.

Check gold counts, purchased families, upgrades, SP spent and SP left where recorded, as
well as rating. Map evolved skills back to their purchase prerequisites for pricing. Count
each family once. A missing list of declined skills is missing evidence. A skill that was
never offered tells us nothing about willingness to buy it.

Test a 300 SP budget with a Required skill costing 120 SP. An unrelated gold skill costing
200 SP must be skipped. A gold upgrade in the Required family costing 280 SP including
the base skill fits and leaves 20 SP. In a separate case, leave enough SP after gold
purchases for just one of two equally priced Preferred targets or a useful non-target.
Swapping the two priorities should swap the purchase. With neither target available,
the useful non-target should be bought.

Test two equally priced, eligible skills where the preferred choice gives fewer rating
points. Changing only the hidden rating values must leave the purchases unchanged and
update the predicted rating. Also check an expensive gold upgrade, a heavily discounted
white skill, a target with no affordable form and a budget too small for any purchase.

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

Measure the current and candidate versions on the same hardware with the same fixtures, one
job at a time. Include a fixed deck, a small exhaustive pool, a normal inventory, a large goal
with interacting sources, and the [search quality cases](../tests/search-quality.test.ts).
Record time to the first estimate, final answer, number of detailed evaluations and peak memory.
Use low CPU priority and a memory ceiling below 1 GB. Proposed limits are no new simulation
on the main thread and at most 20% additional median search time on the normal cases. If a
limit is missed, keep detailed evaluation offline and profile the slow cases before rollout.

### From a fixed deck to recommendations

Keep the existing immediate result while the worker runs. Test the detailed scorer offline
on a small set of distinct finalists from [deck search](../src/model/goal-deck.ts). Include
the current winner, a strong Required alternative and a cheaper way to cover the targets.
Deduplicate with `goalDeckKey`. Reconsider competing event orders for each finalist. Return
the same list choice and score to the display when there are no added extras.

A deck discarded in screening cannot win later. Compare the shortlist against all legal
decks in small inventories and an expanded shortlist on the existing large fixtures.
Require the same winning deck as exact scoring on small fixtures with a decisive winner.
For close cases, check the set that qualifies under the existing tie rules. Double the sample
count and check whether the winning deck or the displayed odds change at display precision.
If good inexpensive decks disappear early, use a cheap affordability bound in screening
before increasing the number of detailed evaluations. Retain rare or uncertain cases.
Only claim exhaustive scoring when every legal deck received the detailed evaluation.
If a finalist has unresolved odds, use the same fallback model for all finalists and the
display. Explain how this limits the estimate for the suggested deck.

Vary SP and hint outcomes within ranges supported by the training folds. Keep both the
deck and the user's choices fixed when testing an assumption. Record which changes reverse
the order of the finalists. If the winner changes when only sample precision changes, refine
those finalists before applying the existing tie rules. Keep this diagnostic internal.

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
   group, keep the current rating model and investigate the discrepancy offline. Do not
   mix a simulated purchasing decision for Parent goal with an incompatible rank estimate.
3. **Search and display.** Extend [repeatability](../tests/search-repeatability.test.ts),
   [recommendation caching](../tests/recommendation.test.ts) and [worker checks](../tests/browser-search.mjs).
   Check reordered cards, undo, rapid edits, stale replies, inventory changes, failed workers
   and rejection of a saved recommendation from an older build. The same deck with the same list
   should produce the same result across the worker, preview and saved plan. Test a change
   in skill priority that changes the winning deck. The planner must select one legal deck
   without asking the user to choose between alternatives.
4. **Coverage.** Use Grandmasters at 9, 18 and 28 logged races. Check Our Grand Concert
   separately and keep Grandmasters-only fits out of it. Include the existing goal templates
   and a budget-constrained example. Follow the [project checks](../AGENTS.md#working-rules-for-this-repo)
   for each change, including visual inspection on desktop and mobile in both themes when
   the interface changes.
