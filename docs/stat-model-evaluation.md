# Evaluating card model inputs

`npm run fit` fits the card formulas and compares additional support attributes against the
previous formulas. It writes the retained coefficients and evaluation results to
`data/stat-model.json`. It requires Python with NumPy and openpyxl. The evaluation tests run
with `python3 -m unittest discover -s analysis -p test_card_regression.py` and as part of `npm test`,
where they skip with a notice when Python or those packages are missing.

The formulas estimate contributions at the reference 28 races. Existing race-count and focus
scaling applies afterward. This change does not simulate turns or change the race-count scaling.

## Measurement extraction and eligibility

`analysis/measurement_sources.py` reads the original workbook and saved HTML. `npm run fit`
regenerates their CSV/JSON extracts before fitting. Running the extractor without `--write`
checks that the saved extracts still match those sources. `npm test` includes these source
checks, independent cell-value examples, malformed-input cases and fitted-input SHA-256 checks.

The workbook has 172 main-table measurements and six measurements in a second table,
including five Light Hello SSR limit breaks. Three formatted rows contain images and formulas
but no measurements; the audit records them as empty templates. A qualifying observation
must have a source card ID, a known limit break, numeric contributions, a well-tested run
marker of at least 10 runs, and `Updated Stats = Yes`. The header states that older values
were affected by conditions. Twenty-two well-tested rows still have `Updated Stats = No`,
including Light Hello SSR at LB0, so they are not eligible. Sparse rows and Light Hello R's
different reference-deck condition are excluded too. All 178 measurements remain in the CSV
with source coordinates and explicit eligibility reasons. The model contains only the 120
eligible rows. Light Hello SSR at LB2 comes from cells W9:AA9 and AC9, with stats
21/21/21/47/21 and 360 SP. LB0 uses an adjustment from the qualifying LB1 observation.

The saved Fujikiseki table has 136 aggregate cards. Numeric `data-v` fields are medians;
tooltip text provides decimal means, ranges and sample counts. For example, Light Hello's
aggregate SP median is 371 and its mean is 358.5. Marvelous Sunday's SP median is 141 and its
mean is 137.1. Level 50 as a median does not establish that every run used MLB; that row's
level range is 20 to 50. These aggregates also mix race counts and unspecified scenario
conditions. The HTML's 261 limit-break rows, one unknown-limit-break row and 136 detail rows
are empty in the saved file. None supply calibrated per-LB observations. Source card IDs,
all aggregate values and the empty-row scopes are preserved without guessing card identity.

`sourceAudit` records measured/eligible counts, empty templates, source hashes and hashes of
all fitting inputs. A changed card dataset, measurement source or fitting implementation
requires a refit. Unexpected populated rows, missing source IDs, changed headers and newly
populated HTML detail rows fail explicitly instead of disappearing during extraction.

## What the comparison measures

Only qualifying Loopacord observations fit the formulas. The current data has 120 rows for
97 cards, including 91 cards with primary or secondary stat contributions. The source
conditions are Grand Concert, approximately 28 races, and Light Hello SSR in the deck.
Fujikiseki's saved aggregate rows are preserved for inspection but are not eligible as
known-limit-break observations or fitting targets.

Five outer folds hold out complete cards. Every limit break and stat observation for a card
stays in the same fold. Each card is tested once. Inside each outer training fold, four more
card groups select between the existing inputs, each additional input on its own, and the
complete additional input set. Those inner groups also select ridge strength from
0, 0.1, 1, 10, and 100.

The floor, attribute scaling and coefficients use training rows only. The existing stat fit
selects the shared unique ramp share on training rows, from 0 to 1 in steps of 0.05. Each inner
fold repeats that fit; SP uses the same share as stats. Numerical attributes are centered
within card-type roles and scaled using training values. Ridge shrinks the attribute
coefficients, not role intercepts. An attribute constant within a role cannot obtain a
separate coefficient from that role.

Regression rows retain the existing treatment of each observed stat or SP contribution.
Validation averages squared error within each card before averaging across cards, so a card
with more logged limit breaks does not dominate the comparison. Stat validation covers
primary and secondary contributions; off-role observations supply the floor.

A candidate procedure must reduce outer-fold RMSE by at least 2% and improve a majority of
outer folds before replacing the existing formula. After that decision, the same inner
selection procedure fits all qualifying data. The fixed split seed is 2718 for outer folds and
3141 for inner folds. The JSON records card membership, selected inputs, ridge strength,
ramp share and error in every outer fold.

This is evidence about predicting other cards from these datasets. It does not prove each
coefficient is a game rule, validate every support type equally, or measure full-deck accuracy.
Future data offers the next independent check. Do not repeatedly change the candidate sets
to optimize these same outer folds and still call them unseen test data.

## Retained inputs

With the current data, the stat selector retains Initial Friendship Gauge alongside
Friendship Bonus, Mood Effect, Training Effectiveness and the matching stat bonus.
Held-out stat RMSE falls from 2.613 to 2.511 points, a 3.91% reduction. Four of five outer folds
improve. The starting-bond coefficient is about 0.09429 points per bond point for each primary
or secondary contribution. This is a small improvement.

For SP, the selector retains the broader model with Skill Point Bonus and these additional inputs:

- Initial Friendship Gauge and Specialty Priority.
- Event Recovery, Event Effectiveness, Failure Protection and Energy Cost Reduction.
- Wit Friendship Recovery, Hint Levels and Hint Frequency.
- Friendship Bonus, Mood Effect and Training Effectiveness.

Across all cards, exploratory held-out SP RMSE falls from 24.348 to 17.777 points, a 26.99%
reduction. Four of five outer folds improve. The final selection uses no ridge penalty. Deployment uses
that formula only for Speed, Stamina, Power, Guts and Wit supports. Both formulas retain the shared ramp share of
0.75. `effectSlopes` stores the extra stat coefficients; `sp.effectSlopes` stores extra SP
coefficients. The runtime sums each coefficient times its support-effect value and clamps
negative predicted gains to zero.

These attributes correlate with each other. A negative fitted coefficient, such as Event
Effectiveness in the SP equation, is not evidence that improving that attribute harms a run.
The model evaluates the card's combined attributes. Only six qualifying pal/group cards
supply most recovery and event attributes, so new combinations on those types have weak
support. The JSON includes errors by support type so aggregate improvements do not hide
that limitation. Pal-card SP error increases from 57.30 to 70.89 points across only five
held-out cards, despite the overall improvement. The single group card improves from 67.74 to
33.74 points of error; one card cannot establish reliability for that type.

The app therefore keeps the simpler SP formula for pal/group cards, refitted on eligible data. `sp.fittedTypes` lists
the support types that use the expanded formula; `sp.fallback` contains its
coefficients. Pal/group SP does not receive the new starting-bond or recovery terms.
The [unmeasured card checks](#unmeasured-cards-and-unfamiliar-decks) evaluate the restricted
formula separately. Eligible exact observations take priority over either formula.

Specialty Priority, Wit Friendship Recovery and hint attributes did not survive the stat
selector, although they did survive the SP selector. The stat regression has no active
pal/group roles, no ordinary-role observations with Event Recovery or Event Effectiveness,
and just one card with Failure Protection or Energy Cost Reduction. Minigame Effectiveness
has no qualifying examples. Those cases are marked `insufficient-data`, not evidence of no
impact. Coverage is recorded separately for stats and SP.

## Unmeasured cards and unfamiliar decks

Run `npm run evaluate:cards` with the fit dependencies. The [card experiments](../analysis/card_transfer.py)
refit the formulas inside each training split. The [rating replay](../tests/card-transfer.ts) uses
the [same held-out groups and skill purchase heuristic](#rating-checks-with-runs-held-out) for
each candidate. When an SP forecast changes, the purchase correction also refits on training runs.
The comparisons reuse existing records, so the results include the effect of selecting which
changes to keep.

### Similar cards

For an unmeasured Speed or Wit support, the planner adds a small correction to each primary
and secondary stat. At fit time, find the five closest distinct measured cards of the same
type and stat role. Use the nearest limit break of each by squared distance in support effects,
scaled by their training standard deviations. The inputs are the fitted stat attributes plus
Specialty Priority and starting bond, counting each once. Add the sum of the neighbors' measured
minus fitted contributions divided by the number of neighbors plus five. With five cards this
adds half the average error. `neighborOffsets` stores the corrections by card and limit break.
Deck search uses a lookup. Exact observations, limit-break shifts, direct Grandmasters stat
rates and SP predictions stay unchanged.

| Held-out primary and secondary stat RMSE | Cards | Additive formula | With Speed and Wit correction |
| --- | ---: | ---: | ---: |
| Our Grand Concert, Speed | 22 | 2.414 | 2.094 |
| Our Grand Concert, Wit | 17 | 3.741 | 3.447 |
| Our Grand Concert, all stat supports | 91 | 2.511 | 2.359 |
| Grandmasters, matching cards | 12 | 4.171 | 3.956 |
| Grandmasters, all matching real-deck cards hidden together | 9 | 3.231 | 3.080 |

Both retained types improved in all five workbook folds and after dropping any one card.
Power missed the 2% threshold. Stamina and Guts got worse. The Grandmasters check has just
one matching Wit card. Multiplying friendship by specialty or starting bond, training by the
matching stat bonus and SP bonus by specialty did not meet the threshold. The SP comparison
includes the deployed pal/group fallback.

The usual purchasing runs have a measurement or a stat rate for every card, so the correction
leaves their rating scorecard unchanged. For a separate check, exclude all real-deck card IDs
from the workbook fit and the scenario conversion fit. Substitute predictions for each matching
card and limit break in the recorded decks, keeping unmatched slots as in the ordinary replay.
With this partial masking, setup-held-out CRPS moved from 250.15 to 250.42 and plan mean absolute
error from 337.91 to 336.32. The card results support better stat estimates. The rating results
show no clear gain.

### Other candidates kept out of the planner

- **Limit breaks.** Hide each measured level in turn. Fit without the entire card, then reveal
  only its other levels for the adjustment. Interpolating the errors above and below the hidden
  level lowered stat RMSE from 3.60 to 3.57 and SP RMSE from 24.20 to 24.04. Only three stat
  supports had a measured level on both sides. The report also isolates changes across unlocks.
- **Scenario conversion.** Withhold each card from the linked calibration rows. Check copying
  initial stats separately, rounding a per-turn estimate and fitting adjustments from type,
  training, initial stats and SP bonus. The last adjustment lowered per-card SP RMSE from
  9.01 to 8.76, improving at 9 and 18 races but worsening at 28. The SP adjustment moved total
  SP RMSE from 67.98 to 67.44 and reduced setup CRPS by 0.51. Only five distinct cards
  informed the conversion fit.
- **Deck composition.** Fit residual Events stats by same-type pairs, starting bond, training
  and deck-dependent uniques, weighting each distinct feature combination equally. Setup CRPS
  improved to 231.74 and deck CRPS to 288.07. Character-held-out rating RMSE rose from 398.1
  to 408.2 and the CRPS gain reversed after omitting one setup. Restricting features to their
  training ranges still raised that RMSE to 408.0. The four real deck compositions include
  no examples of the tested deck-dependent uniques.
- **Uncertainty.** Estimate squared errors for direct rates, transferred rows, shifted levels
  and formulas inside or outside the training range of same-role inputs. Add the corresponding
  variances to the stat and skill spreads, treating errors as independent and converting SP at
  the plan's predicted purchased rating per SP. This can double-count variation already present
  in the shared spreads. Setup CRPS rose to 244.65 and the masked check worsened too.

## Deck effects and observed references

A team-wide starting-bond bonus can change each affected card's effective starting-bond input
where that input is used by the formula.
That applies the relationship learned from ordinary starting bond. It is an approximation;
these observations do not directly test Oguri's team-wide unique. The unique must be unlocked
at the selected limit break. Effects do not change directly observed contributions.

The app continues to prefer a qualifying observation at the selected limit break. Otherwise,
it shifts a nearby observation by the model's predicted limit-break difference, or uses the
[formula with any applicable correction](#similar-cards). Stored observations lack complete deck
context. They may already contain a unique's benefit. The app keeps those values as references and does not add guessed bonuses
to reconstruct the original deck. More inputs do not change this priority.

The event baseline comes from the workbook's `Race Schedule` sheet, which uses one sample
deck, with 60% Race Bonus, at 23 and 28 races. Those observations measure a race-count
relationship but cannot separate the deck's Race Bonus from the rest of the baseline, so the
Events stats take no Race Bonus adjustment. The Events skill points do, as
[Race Bonus and career skill points](#race-bonus-and-career-skill-points) describes.

## Workbook run calibration

Header-based parsers join 11 runs at each of 23 and 28 races by run number. Each schedule has
six per-card tables. Every run must have matching IDs, complete values, matching sums of the
six card contributions, and a total equal to event plus card gains after the workbook's
above-1200 adjustment. Missing blocks and unmatched run IDs stop fitting.

The 23 and 28 counts include the three finale races. The app adds the scenario finales to
the selected calendar count before calling the fitted stat, SP and hint models. Calendar
placement, fan timing and career goals still use the calendar alone.

Card and event measurements are raw gains. The final-stat calculation adds those gains,
base stats and inheritance before converting a raw total above 1200 to
`floor(1200 + (raw - 1200) / 2)`. Scenario caps apply to the displayed result. This reproduces
18 of the workbook's 22 final stat lines exactly. The remaining four differ by at most one
point per stat. The parser checks that tolerance. Applying this conversion to the gain
subtotal before adding base stats and inheritance would use the wrong threshold.

Run spread uses raw card plus event gains, grouped by schedule and trainee. There are 21
runs in six repeated groups. The variance denominator is 15, after estimating six means,
rather than 21. Blue inspiration adds independent proc variance and an estimated integer
roll variance. The default gain means use uniform rolls over the published ranges. A
user-edited mean scales the roll variance toward zero at either endpoint. That adjustment
is an assumption; the actual roll distribution has not been measured.

The prediction and goal evaluator use the same discrete stat distribution. They round raw
normal outcomes, convert above 1200, then fold tails into zero and the scenario cap. Displayed
means and spreads describe those transformed outcomes. Threshold probabilities integrate
them directly. Rank uses the exact stat-rating table for each outcome, with fixed sampling
for its joint distribution. The displayed SS probability comes from that same goal evaluator.
Estimated probabilities above 99.9% display as `>99.9%`, including floating-point tail values
that have rounded to one.

These spreads do not include an independently measured prediction bias or errors from
transferring the reference deck to different conditions. Stat correlations are still omitted.
Adding arbitrary error bars or scaling success rates to a handful of outcomes would not
establish calibration. The reference deck's race rewards also remain inside its event
baseline. Manual-training reward formulas in umasim do not establish how to split those
Independent Training measurements without counting rewards twice.

Growth uses explicit outfit IDs. Oguri maps to 100601, Biwa to 102301, XBiwa to 102302,
Ines Fujin to 103101, and NYOpera to 101502. This keeps ordinary and Christmas Biwa's growth
separate and includes all three NYOpera runs. Unknown labels stop fitting. All 22 runs enter
the growth fit; the current fitted growth factor is 0.31. `npm run fit` prints how firmly the runs
hold it: 95% of resamples of the runs within each race count give 0.06 to 0.58, and leaving out any
one trainee gives 0.28 to 0.36. Five trainees carry the estimate, so a trait of one trainee other
than her growth rates could produce part of it; resampling whole trainees gives -0.05 to 0.72. The
runs favour a factor above zero, so Our Grand Concert keeps it. Grandmasters has no growth term
([scenario calibration](#scenario-calibration)).

The `Race Mode` sheet has total, event and card summaries of the same runs. Only its total
summary determines the overall focus multiplier. For example, Stamina focus uses 1070/1083
for Speed and 543/501 for Stamina; Sprint focus uses 545/519 for Guts. Averaging the ratios
of totals and their component subtotals would count the same measurements more than once.
These remain small-sample calibration estimates, not exact game formulas.

## Scenario calibration

The card model is fitted on Our Grand Concert. Another scenario is measured against it from
logged runs whose deck, agenda and trainee are known: `analysis/scenario_calibration.py` reads the
[calibration runs](umamusume/grandmasters-calibration-runs.json) and the
[53-race runs](umamusume/grandmasters-independent-training-runs.json), and `npm run fit` writes
the result to `scenarios` in `data/stat-model.json`. The evidence and the per-run tables are in
[independent training across scenarios](umamusume/refs/independent-training-scenarios.md).

- Grandmasters uses the [observed turn pattern](umamusume/refs/independent-training-scenarios.md#grandmasters-training-turns-and-trainee-events)
  for card stats. For a logged gain `v` over `n` training turns, a rate rounded down after
  multiplication lies in `[v/n, (v+1)/n)`. Intersect these intervals separately for each stat of
  a card at a given limit break in linked decks. Use the midpoint only if all five intersections
  exist and at least two different turn counts contributed. Twelve card and limit-break pairs
  qualify. The forecast assumes no turns lost to conditions. An override changes the slope while
  preserving the 28-race reference. Skill points and hints retain their separate estimates.
- Other cards use the linked card's own rows or a common multiplier on Our Grand Concert
  references. Only exact limit-break matches enter the multiplier, averaged over linked
  calibration decks after dividing out the Grandmasters race scaling.
- Card skill points do not follow the race scaling, so they are a table by logged race count,
  interpolated between measured counts.
- A deck without the linked card keeps a measured share of every card's stats and skill points,
  from a run that differs from a linked run only in that card. Race counts that only unlinked
  decks reached are divided by that share to extend the skill point table.
- The Events stats are fitted per stat on every logged run of the scenario, the
  [real runs](umamusume/grandmasters-real-runs.json) included (`fit_event_stats` in
  `analysis/scenario_calibration.py`): a straight line in the logged race count, plus an offset
  for each training focus at least two runs used, plus the trainee's story rewards, choice-event
  power and projected rewards for winning a required set of races ([the Events row](#the-events-row)). The calibration
  and 53-race runs, with Oguri Cap and other decks, carry a level of their own, and the prediction
  is at the real runs' level. So they inform the change with race count, which they cover from 9
  to 53 races, and the focus offsets come from the real runs, where one setup was run under both
  focuses. Without that term the Sprint offset took up the difference between the two groups of
  runs and gave Sprint 32 more speed than Balanced, where the paired real runs show 32 less
  ([the Events row](#the-events-row)). The fitted row is the Events row as the Training Log shows
  it, focus included, and carries no growth term: Kitasan Black's run showed none
  ([real runs](#real-runs)). A run without a recorded
  focus counts as Balanced; only the 53-race runs did not record theirs. Outside the fitted race
  counts (9 to 53) the row is held at the nearest end. A new run in the records enters at the next
  `npm run fit`.
- A focus logged in fewer than two runs gets no offset of its own, Stamina among them, which no run
  has used: one run cannot separate the focus from run-to-run spread, so such runs stay out of the fit until a second one is
  logged (`npm run fit` lists them). Its Events row is the Balanced line times Our Grand Concert's
  multipliers for that focus. Under Sprint the real runs' offset is several times what Our Grand
  Concert's Sprint multipliers give, with the other sign in speed
  ([the Events row](#the-events-row)), so the Stamina row is a rough estimate, as the page says.
- The Events skill points are averaged per race count over the runs whose agenda has no race below
  G1, with those runs' mean deck Race Bonus
  ([Race Bonus and career skill points](#race-bonus-and-career-skill-points)).
- The linked card has no Our Grand Concert reference. Its rows are the user's runs normalized to
  28 races, and Fujikiseki's per-limit-break medians for the limit breaks the user did not run.

The run-to-run spread is still Our Grand Concert's, within one trainee, so it holds nothing for the
difference between trainees; [the Events row](#the-events-row) gives the errors with each trainee
left out of the fit. The focus does not multiply the card rows
(`cardFocusMultipliers` in `src/model/stats.ts`): the real runs logged the same card rows under
Sprint and Balanced ([real runs](#real-runs)), so in Grandmasters the focus moves only the Events
row, whose fit carries it. Our Grand Concert's card rows keep its focus multipliers. Under Stamina,
which has no offset, the Events row is the Balanced line times Our Grand Concert's Stamina
multipliers and the card rows stay unchanged, so the multipliers reach the Events row alone: with
the real runs' first deck at 21 races the final stamina is 649, 18 above Balanced, where multiplying
the card rows as well gave 672. No Stamina run is logged to say which is closer. A partial deck is
scored as if the linked card joins it, so the card ranking shows what a card adds to a normal deck;
a complete deck without the linked card takes the measured share and says so in the deck notes.

Our Grand Concert, the fitted scenario, has no logged run without Light Hello. Its share comes from
Fujikiseki's Our Grand Concert runs with no pal card instead. `fitted_unlinked` in
`analysis/scenario_calibration.py` sums the mean card rows of every card in those runs that has a
reference row and divides by those references times the race scaling at the runs' race count.
`npm run fit` writes the result to `unlinked` in `data/stat-model.json`, and `tests/scenario.test.ts`
recomputes it from the saved rows. The evidence and its limits are in
[Our Grand Concert without a pal](umamusume/refs/independent-training-scenarios.md#our-grand-concert-without-a-pal-the-whole-deck).
The tool applies this share the same way as Grandmasters' and assumes the following where the
evidence is silent:

- The share holds at every race count, though it was measured at 43 races only.
- Another pal in Light Hello's place does not change it.
- The Events row does not change, apart from the career SP that follows the deck's Race Bonus.
- Light Hello's R card counts as the linked card, as does every card of a scenario's linked
  character.

Ikuno Dictus is the one card with runs both with and without a pal at the same race count. Her runs
give 0.67 for stats and 0.68 for skill points, against the share's 0.69. If the race scaling
understates cards at 43 races, the share is a few percent too high; one card cannot settle that.

`tests/calibration.test.ts` replays every recorded run through `planRun` and compares card rows,
skill points, career rewards, final stats and fans with the log. These comparisons check the fitted records for regressions.
The [held-out comparisons](#rating-checks-with-runs-held-out) estimate accuracy on other setups.
The calibration runs' Events rows and final stats are compared
after taking out their own level, since the page predicts at the real runs' level. The Our Grand
Concert run is not used in any fit.

### Rating checks with runs held out

Run `npm run evaluate:rating` for the Grandmasters scorecard. It also runs as part of `npm test`.
The primary measure is the continuous ranked probability score (CRPS) with each setup held out.
Lower scores reward a forecast that gets both the location and the spread of the ratings right.
A forecast with only one possible rating scores its absolute error. For a distribution, CRPS is
the average distance from a draw to the actual rating minus half the average distance between
two independent draws. The calculation uses the same capped stat samples as the planner's SS
probability and integrates the normal skill spread for each sample. CRPS and RMSE both use
rating points but have different scales.

`tests/calibration.test.ts` uses `analysis/held_out_runs.py` to exclude one group at a time from
the card rates and Events fit. It excludes the same runs from the purchase correction and replays
the planner with the recorded agenda, blue sparks and prioritized skills, leaving white lineage
blank. The calibration decks and workbook stay fixed. Run 9 contributes no purchase result.
Both versions of Kitasan Black belong to one character. Deck groups use card IDs regardless of
limit break.

Each purchasing run gets one forecast per comparison. Average CRPS within each setup and
training focus, then weight the plans equally. Use the same weights for the absolute error of
plan averages and signed bias (forecast minus actual). The stat and total rating RMSEs count
each run equally so large misses on individual runs stay visible.

The scorecard runs twice. The [original reference](../tests/fixtures/grandmasters-rating.json)
covers 16 purchasing runs across 11 plans under `97b0936`. The replay excludes the six newer
runs from every fit and still scores 244.51 for setup CRPS. The
[expanded reference](../tests/fixtures/grandmasters-rating-expanded.json) applies the method at
`a66fc1e` to 22 purchasing runs across 13 plans, fitting each fold on its own training data.
Compare methods within a sample. The change in sample alone changes the difficulty of the test.

Percentage improvement is 100 times the decrease in setup-held-out CRPS divided by
the benchmark CRPS. The scorecard also drops each setup in turn, including all its focuses,
from both sets of results and reports the smallest remaining improvement. This checks whether
one setup accounts for the entire gain.

The tests compare all three CRPS values and the absolute error of plan averages to the benchmark
at whole-point precision. They also check that the smallest remaining gain rounds to zero or
better. The original sample keeps the [earlier RMSE limits](#earlier-comparison-of-card-and-events-fits).
The expanded sample caps stat and total RMSE at the next whole point above each reference
result. A setup-held-out CRPS below 225 is a milestone. Reusing the same runs to select changes
limits what these scores can establish about future runs.

#### Six new careers and their frozen forecasts

The forecasts below use the planner at `a66fc1e`, before fitting anything to runs 18–23.
They use the same inputs as the scorecard. Each ± value is one predicted standard deviation.
Averaging CRPS across the three plans gives 275.98. This checks six new outcomes, including
a repeat of run 15's plan. It does not measure how well a refit predicts an unfamiliar trainee.

| Run | Trainee | Races | Forecast | Rating | SS or better | SP forecast | SP earned |
|---|---|---:|---:|---:|---:|---:|---:|
| 18 | Kitasan Black | 23 | 18,241 ± 502 | 18,081 | 93% | 3,032 | 3,013 |
| 19 | Kitasan Black | 23 | 18,241 ± 502 | 19,164 | 93% | 3,032 | 2,986 |
| 20 | Kitasan Black | 23 | 18,217 ± 512 | 18,536 | 92% | 2,926 | 3,030 |
| 21 | El Condor Pasa | 28 | 17,492 ± 499 | 17,472 | 49% | 3,152 | 3,026 |
| 22 | El Condor Pasa | 28 | 17,492 ± 499 | 16,775 | 49% | 3,152 | 2,899 |
| 23 | El Condor Pasa | 28 | 17,492 ± 499 | 17,468 | 49% | 3,152 | 3,122 |

Run 19 had Fast Learner. Pricing each prerequisite separately with an extra ten percentage
points off gives 2,935 SP spent and 51 left. Hint discounts alone give 3,345. Keep all Fast
Learner runs in the pre-run estimate because the condition is unknown when choosing a plan.

On runs 21–23 the model overpredicted stat rating by 441 points on average and underpredicted
skill rating by 187, leaving a 254-point overprediction overall. Run 22 alone missed by 717.
It had Skin Outbreak removed and its card stats fit one fewer training turn. All 28 races
were wins. The evidence does not identify the cause of the full shortfall.

The forecast overestimated card SP by 67 and Events SP by 70 on average, or 137 SP in total.
Run 12 used the same trainee and agenda at a different Progenitors and Guides level. Its
forecast was 61 high for card SP and 6 low for Events SP. All four 28-race runs with
purchases share this trainee and agenda, so they cannot isolate an effect of race count.

#### Checks on the expanded sample

Each column below holds out whole groups. The first line uses the existing method, with all
real-run fits rebuilt on each training subset. The other lines test alternative fits on the same splits.
The SP correction fits a line to actual minus predicted SP by race count on training runs,
holds it at the training endpoints, then recalculates purchases and refits the skill adjustment.

| Method | Setup CRPS | Character CRPS | Deck CRPS |
|---|---:|---:|---:|
| Existing method | 249.22 | 269.70 | 326.14 |
| Fit total SP correction | 249.20 | 270.64 | 326.50 |
| Divide Events weights by runs per plan | 250.10 | 265.61 | 323.35 |
| Weight Events by inverse squared training turns | 248.11 | 269.43 | 323.98 |
| Divide inverse squared weights by the square root of runs per plan | 248.58 | 267.19 | 322.56 |
| Extrapolate skill rating beyond training counts | 230.83 | 234.57 | 555.18 |
| Leave Fast Learner out of the skill fit | 252.07 | 267.11 | 293.96 |
| Reduce skill spread from 400 to 350 | 248.33 | 269.72 | 329.02 |

The SP correction lowered setup-held-out SP RMSE from 87 to 78 but raised deck-held-out SP
RMSE to 93. Fitting Events SP and card SP separately also failed to improve rating across
all three checks. The inverse squared weight saved about one setup CRPS point and raised
character-held-out stat RMSE from 341 to 343. Discounting repeat plans as well improved all
three CRPS scores, but the setup gain was 0.64 points (0.26%) and fell to 0.13 when omitting
one setup. That gives little reason to adopt a more complex weight.

The refit keeps the existing weights, SP formulas, skill spread and race bounds. It adds
measurements for Progenitors and Guides at level 40 across 47 and 48 training turns.
Holding the trainee and race bonuses fixed gives the following changes. The skill share
includes the default buying efficiency. The 9-race forecast uses the 12-race endpoint.

| Races | Change in total Sprint Events stats | Previous skill share | Refit skill share |
|---:|---:|---:|---:|
| 9 | −4 | 111.2% | 109.6% |
| 18 | −11 | 103.7% | 103.4% |
| 28 | −17 | 91.1% | 93.1% |

The [replay tests](../tests/calibration.test.ts) also check the full fit. They bound both RMSE
and the worst miss across the 23 real runs. Run 22 exceeds the earlier single-run limits for
stats and SP. The three new Kitasan Black runs miss fans by 2.6–2.8%. Run 13's Events total now
misses by 4.47%. Oguri Cap's run 2 misses speed by 2.04 standard deviations and run 5
misses total Events stats by 4.84%. Her fitted power offset against the real runs is 8.2 points. These checks describe
the recorded sample. Use the held-out comparisons above to evaluate forecast changes.

The SS Brier score averages the squared difference between the predicted probability and
the observed result (1 for SS or better, 0 otherwise) across individual runs. Lower is better.
The scores are 0.0526 by setup, 0.1004 by character and 0.1387 by deck. Only four runs with
purchases missed SS and all four were El Condor Pasa. A separate adjustment to SS odds
would depend on one trainee.

#### Budgeted purchases and deck decisions

The [recommendation plan](deck-recommendation-plan.md) sets the checks for using purchases
in Parent goal. The budget model runs offline. The planner still uses the
[existing spending estimate](#skill-purchases-and-rating) and assumes obtainable target
forms are purchased when calculating spark odds.

`npm run evaluate:rating` also reports matched decisions and a second, simulated forecast.
Each matched group changes only one input, compares the average of repeated runs and uses
a fit that excluded the trainee. On the original sample the two deck groups had equal weight
and all four pairs agreed in direction. On the expanded sample six of eight agreed across three
groups. The two reversals were run 12 against 21–23 and runs 13–14 against 18–19. These
comparisons share runs and the observed gaps include run luck.

The [purchase replay](../tests/calibration.test.ts) draws offers and discounts together and
uses the [purchase policy](../tests/purchase-policy.ts). The logs contain event priorities,
so the replay assumes no Required or Preferred targets. Within a purchase tier it favors
lower incremental prices, with stable family IDs breaking ties. After Preferred targets
it buys applicable straightaway and corner skills, then other basic forms and remaining ◎
upgrades. It treats B or better in each relevant aptitude group as applicable. The game
ratings enter only after purchases. It prices evolved skills through the prerequisites
on the Learn screen but does not forecast evolutions or Fast Learner.

In the original sample of 14 purchases without Fast Learner, the model bought 6.1 gold skills per run
against 3.4 observed. With the recorded hints and the projected SP it bought 6.3. Those
hints include inspiration, which the blank-lineage forecast lacks. Using them reduced
raw purchase rating MAE from 328 to 252 points. Substituting only the actual budget
reduced it to 303. Neither substitution enters model selection. The ten recorded final
balances match exactly when replaying the observed purchases at their logged discounts.

For the forecast, each training fold fits an additive correction against race count,
bounded to the training range. The [remaining variance](../tests/purchase-fit.ts) excludes
the variance already simulated. Pair each purchased rating with a stat draw and integrate
the residual spread in [CRPS](../tests/rating-metrics.ts). The 16-run replay produced the
following scores. The expanded replay also favored the planner in each comparison.

| Measure | Planner | Simulated purchases |
| --- | ---: | ---: |
| Setup held out, CRPS | 244.51 | 280.68 |
| Character held out, CRPS | 238.87 | 306.29 |
| Deck held out, CRPS | 302.15 | 397.47 |
| Setup held out, MAE of plan means | 355.8 | 393.6 |

`npm run evaluate:purchases` runs the [search experiment](../tests/purchase-search.ts).
It estimates the cost of scoring finalists in the same process as the search. Times exclude
browser rendering and worker messaging. It uses the full Grandmasters fit for sensitivity
checks only. Our Grand Concert uses raw simulated purchases without a fitted correction
or residual spread. Its results test the search procedure and do not validate accuracy.
The experiment keeps a complete goal's probability separate from any fallback score used
to rank partial goals. An unresolved cost or missed rare success sends the whole shortlist
back to the planner's scores.

The five-deck Grandmasters pools returned the same winner after shortlisting at 9, 18
and 28 races. Screening all finalists with 128 purchase draws before refining up to four
decks at 2,048 draws also recovered the expanded winner on the Front Runner lite fixture.
The ordinary shortlist missed it because both decks showed 5.1% but earned different
Preferred scores. Screening and refining added a median 3.4% across that fixture and the
three [Our Grand Concert cases](../tests/search-fixtures.ts) in one low-priority laptop
run. The five-deck searches were much shorter and took roughly twice as long with that
extra work.

The expanded Maruzensky fixture changed winners and displayed odds when going from
2,048 to 4,096 draws. On the Grandmasters Front Runner godly shortlist, varying the
budget by the observed SP RMSE of 68 changed the winning deck in both directions.
These are sensitivity checks, not observed success rates. The forecast errors and
instability both rule out switching the live estimates and search.

#### Earlier comparison of card and Events fits

The following comparison covers `c2beaed` through `97b0936`.

| Held out | Previous stat rating RMSE | Revised stat rating RMSE | Previous total rating RMSE | Revised total rating RMSE |
| --- | ---: | ---: | ---: | ---: |
| Setup | 344 | 246 | 495 | 410 |
| Character | 382 | 238 | 537 | 401 |
| Deck | 397 | 273 | 585 | 508 |

The comparison uses the same purchase correction on both sides. The previous fit (`c2beaed`)
used the common card scaling and only the trainee's own power. Changing just the card estimates
gave 472 points of total rating error by setup. The Events change lowered that to 410. When
each race count was withheld, the 530 card stat entries with qualifying rates missed by 0.31
points on average in absolute value, at most 4. This check includes the 9, 18 and 28 race agendas.

Fitting only on runs 1 to 12 and the calibration records, then predicting runs 13 to 17 together,
reduced mean absolute rating error from 654 to 327 points. This replay used the recorded agendas
and blank white lineage. The five runs still influenced which formulas were tested.

Three characters and four decks
give little evidence about unfamiliar setups. Eleven purchasing runs share the most common deck.
With that deck excluded the purchase fit has only five runs at two race counts. Purchased rating
error across the deck groups is 405 points, compared with 290 across setup groups. A correction
for card SP by race count, bounded to the training range, improved total rating error by only
one or two points. Adjustments for counts of speed or power cards failed to improve predictions
consistently across groups.

### Real runs

Twenty-three runs by the user with trainees other than the calibration runs' Oguri Cap
([the record](umamusume/grandmasters-real-runs.json)): Seiun Sky at 4★, front runner, in ten of
them, Kitasan Black in run 10, El Condor Pasa in runs 12 and 21–23 and Kitasan Black [Crane's Ambition]
in runs 13–20. Both card and Events rows inform the [scenario fit](#scenario-calibration).
See [rating checks with runs held out](#rating-checks-with-runs-held-out) for the current comparison.
The purchases inform the [skill calibration](#skill-purchases-and-rating).
Runs 1 to 4 share a deck with two of the calibration deck's cards (Agnes Digital
and Progenitors and Guides) and 25% Race Bonus.
Run 5 changed four cards for 63% Race Bonus. Run 6 used the first deck with three more G1 races.
Run 7 repeated the first deck and agenda with Wisdom of the Sea as a second prioritized skill.
Run 8 repeated run 4.
Run 9 used the first deck with the game's default agenda of eight G1 races, 12 logged, and bought no skills.
Run 10 used the first deck with a third trainee (Kitasan Black at 3★, front runner) on 17 G1 races and one G2, 22 logged.
Run 11 repeated run 9 and bought skills.
Run 12 used the first deck with a fourth trainee (El Condor Pasa at 4★, pace chaser) on 22 G1 races, one G2 and one G3, 28 logged.
Runs 13 and 14 used a third deck, four power cards, one speed card and Progenitors and Guides with no guts card, for a fifth trainee (Kitasan Black [Crane's Ambition] at 3★, front runner) on 18 G1 races and one G2, 23 logged.
Run 15 repeated runs 13 and 14 on the first deck, with Progenitors and Guides at limit break 1.
Runs 16 and 17 repeated runs 13 and 14 with Shinko Windy, a guts card, for Hishi Amazon, a power card.
Runs 18–19 replaced Marvelous Sunday in run 13 with Maruzensky. Run 19's confirmation screen
is missing, so its focus and priorities are assumed to match run 18. Run 20 repeated run 15's
deck. Its individual race entries are assumed from the scheduled count and career record.
Career Info and the owned card show level 35 for Progenitors and Guides with the cap raised
to 40. The replay uses level 35 despite the Training Log showing 40. Runs 21–23 repeated
run 12 with Progenitors and Guides at level 40. See the [forecasts before refitting](#six-new-careers-and-their-frozen-forecasts).
Runs 1 to 3, 5 to 7 and 9 to 23 used the Sprint focus and runs 4 and 8 the Balanced focus.
The tables below are snapshots at the time each batch was logged. The earlier tables use the
base share. Runs 13–17 include the race adjustment and the planner's full list of priorities.
The separate race adjustment fit leaves white-spark lineage blank from the start.
The full-lineage replay uses the parents' blue sparks from their screenshots and enters the skill sparks of both parents and their legacy origins (35 skill families) as lineage
and ranks skills with each setup's prioritized list (Wet Conditions ○, Wisdom of the Sea as well in
run 7, and Medium Corners ○ and Corner Adept ○ as well in runs 13–20), as the runs did. The base-share check leaves out two lineage families the planner would add for their events. Race sparks that hint a skill are left out: the
planner has no input for them, and they activate at a third of a white spark's rate
([base inheritance rates](umamusume/refs/umaguide-parenting.md)).
Values are speed/stamina/power/guts/wit; percentages are the prediction against the log.

| | Predicted | Run 1 | Run 2 | Run 3 |
|---|---|---|---|---|
| Logged races, wins | 21, 20.5 | 21, 21 | 21, 21 | 21, 20 |
| Final stats | 1344/580/1185/680/641 | 1351/579/1183/681/650 (-0.3%) | 1371/565/1203/733/642 (-1.9%) | 1331/618/1198/695/628 (-0.9%) |
| Card rows, summed | 402/274/572/296/202 | 400/272/565/298/198 (+0.8%) | 407/276/576/303/201 (-0.9%) | 407/276/576/303/201 (-0.9%) |
| Events row | 794/162/401/280/346 | 790/175/407/285/348 (-1.1%) | 791/151/409/282/343 (+0.4%) | 776/192/415/291/335 (-1.3%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 204/23/113/6/12 (-3.4%) | 236/29/124/56/6 (-23%) | 171/41/109/9/0 (+4.8%) |
| Stat cap increases | 64/12/42/0/0 | 70/13/46/0/4 | 68/13/46/0/2 | 61/15/41/0/5 |
| Card skill points | 1,284 | 1,204 (+6.6%) | 1,329 (-3.4%) | 1,395 (-8.0%) |
| Events skill points | 1,558 | 1,599 (-2.5%) | 1,545 (+0.9%) | 1,549 (+0.6%) |
| Skill points | 2,842 | 2,803 (+1.4%) | 2,874 (-1.1%) | 2,944 (-3.5%) |
| Fans | 543,309 | 550,238 (-1.3%) | 552,516 (-1.7%) | 536,499 (+1.3%) |
| Rating | 18,613 ± 509 | 18,723 (-0.6%) | 19,034 (-2.2%) | 18,999 (-2.0%) |

| | Predicted, Balanced | Run 4 | Run 8 |
|---|---|---|---|
| Logged races, wins | 21, 20.5 | 21, 21 | 21, 20 |
| Final stats | 1356/631/1171/623/609 | 1365/645/1138/628/612 (+0.1%) | 1359/597/1212/621/604 (-0.1%) |
| Card rows, summed | 402/274/572/296/202 | 407/276/576/303/201 (-0.9%) | 407/276/576/303/201 (-0.9%) |
| Events row | 817/213/386/224/314 | 835/243/355/233/317 (-1.4%) | 800/183/417/215/311 (+1.5%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 180/17/109/0/2 (+12%) | 202/29/133/11/0 (-7.7%) |
| Stat cap increases | 64/12/42/0/0 | 68/13/42/0/2 | 71/15/48/0/4 |
| Card skill points | 1,284 | 1,308 (-1.8%) | 1,335 (-3.8%) |
| Events skill points | 1,558 | 1,535 (+1.5%) | 1,563 (-0.3%) |
| Skill points | 2,842 | 2,843 (0.0%) | 2,898 (-1.9%) |
| Fans | 543,309 | 550,745 (-1.4%) | 539,463 (+0.7%) |
| Rating | 18,509 ± 513 | 18,396 (+0.6%) | 19,023 (-2.7%) |

| | Predicted, 63% Race Bonus deck | Run 5 |
|---|---|---|
| Logged races, wins | 21, 20.5 | 21, 21 |
| Final stats | 1344/597/1099/651/633 | 1336/592/1118/633/642 (+0.1%) |
| Card rows, summed | 402/292/484/267/195 | 406/295/493/268/193 (-0.9%) |
| Events row | 794/162/401/280/346 | 788/159/409/273/356 (-0.1%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 171/29/118/0/1 (+8.5%) |
| Stat cap increases | 64/12/42/0/0 | 64/12/43/0/0 |
| Card skill points | 1,072 | 1,102 (-2.7%) |
| Events skill points | 1,919 | 1,862 (+3.1%) |
| Skill points | 2,991 | 2,964 (+0.9%) |
| Fans | 676,508 | 684,938 (-1.2%) |
| Rating | 18,087 ± 509 | 17,732 (+2.0%) |

| | Predicted, three more races | Run 6 |
|---|---|---|
| Logged races, wins | 24, 23.2 | 24, 23 |
| Final stats | 1318/564/1146/661/621 | 1320/572/1152/720/634 (-2.0%) |
| Card rows, summed | 379/258/538/279/190 | 386/260/545/286/190 (-1.4%) |
| Events row | 766/162/394/280/337 | 799/153/364/342/322 (-2.0%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 147/50/145/0/30 (-7.0%) |
| Stat cap increases | 64/12/42/0/0 | 61/16/42/0/4 |
| Card skill points | 1,240 | 1,265 (-2.0%) |
| Events skill points | 1,728 | 1,701 (+1.6%) |
| Skill points | 2,968 | 2,966 (+0.1%) |
| Fans | 604,300 | 599,698 (+0.8%) |
| Rating | 18,113 ± 509 | 17,857 (+1.4%) |

| | Predicted | Run 7 |
|---|---|---|
| Logged races, wins | 21, 20.5 | 21, 21 |
| Final stats | 1344/580/1185/680/641 | 1337/570/1158/653/643 (+1.6%) |
| Card rows, summed | 402/274/572/296/202 | 407/276/576/303/201 (-0.9%) |
| Events row | 794/162/401/280/346 | 784/165/384/242/350 (+3.0%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 175/20/100/16/0 (+11%) |
| Stat cap increases | 64/12/42/0/0 | 69/14/40/0/3 |
| Card skill points | 1,284 | 1,367 (-6.1%) |
| Events skill points | 1,558 | 1,604 (-2.9%) |
| Skill points | 2,842 | 2,971 (-4.3%) |
| Fans | 543,309 | 552,199 (-1.6%) |
| Rating | 18,613 ± 509 | 18,148 (+2.6%) |

| | Predicted, eight G1 races | Run 9 | Run 11 |
|---|---|---|---|
| Logged races, wins | 12, 12.0 | 12, 12 | 12, 12 |
| Final stats | 1423/625/1255/734/702 | 1427/624/1261/708/692 (+0.6%) | 1429/614/1260/745/687 (+0.1%) |
| Card rows, summed | 474/323/673/349/238 | 475/321/672/353/234 (+0.1%) | 475/321/672/353/234 (+0.1%) |
| Events row | 880/159/423/283/370 | 887/153/426/263/366 (+1.0%) | 907/147/430/300/361 (-1.4%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 183/41/127/0/0 (-1.4%) | 168/37/120/0/0 (+6.5%) |
| Stat cap increases | 64/12/42/0/0 | 68/15/44/0/2 | 68/15/42/0/2 |
| Card skill points | 1,527 | 1,604 (-4.8%) | 1,581 (-3.4%) |
| Events skill points | 1,132 | 1,087 (+4.2%) | 1,167 (-3.0%) |
| Skill points | 2,660 | 2,691 (-1.2%) | 2,748 (-3.2%) |
| Fans | 357,667 | 359,071 (-0.4%) | 359,071 (-0.4%) |
| Stat score | 14,475 | 14,437 (+0.3%) | 14,528 (-0.4%) |
| Rating | 20,229 ± 511 | no skills bought | 20,972 (-3.5%) |

| | Predicted, Kitasan Black | Run 10 |
|---|---|---|
| Logged races, wins | 22, 21.5 | 22, 21 |
| Final stats | 1329/565/1137/667/630 | 1331/587/1150/642/656 (-0.8%) |
| Card rows, summed | 395/269/560/290/198 | 400/272/565/298/198 (-1.2%) |
| Events row | 785/162/382/280/343 | 786/165/386/258/350 (+0.3%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 180/50/120/0/20 (-6.5%) |
| Stat cap increases | 64/12/42/0/0 | 69/16/40/0/3 |
| Card skill points | 1,269 | 1,329 (-4.5%) |
| Events skill points | 1,615 | 1,561 (+3.4%) |
| Skill points | 2,884 | 2,890 (-0.2%) |
| Fans | 551,875 | 549,764 (+0.4%) |
| Rating | 17,954 ± 511 | 17,949 (0.0%) |

| | Predicted, El Condor Pasa | Run 12 |
|---|---|---|
| Logged races, wins | 28, 27.8 | 28, 27 |
| Final stats | 1279/524/1174/655/609 | 1272/517/1184/646/625 (-0.1%) |
| Card rows, summed | 347/236/493/255/175 | 349/237/491/260/173 (-0.3%) |
| Events row | 728/164/472/279/327 | 703/153/472/270/345 (+1.3%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 192/38/127/6/0 (-4.7%) |
| Stat cap increases | 64/12/42/0/0 | 69/16/47/0/8 |
| Card skill points | 1,181 | 1,120 (+5.5%) |
| Events skill points | 1,954 | 1,960 (-0.3%) |
| Skill points | 3,135 | 3,080 (+1.8%) |
| Fans | 576,148 | 570,443 (+1.0%) |
| Rating | 17,725 ± 502 | 17,437 (+1.7%) |

Final stats and fans are inside the marks set before the runs (2.5% on the stat total, 2% on fans)
in runs 1 to 12 and 15 to 17; runs 13 and 14 are inside on fans and 3.2% and 3.0% low on the stat total. Skill points are inside the 3% mark in runs 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 15 and 17, 3.5% low in run 3,
4.3% low in run 7, 3.2% low in run 11, 3.8% low in run 14 and 3.1% high in run 16, and 1.1% below the mean of runs 1 to 3.

| | Predicted, Kitasan Black [Crane's Ambition] | Run 13 | Run 14 |
|---|---|---|---|
| Logged races, wins | 23, 22.2 | 23, 22 | 23, 22 |
| Final stats | 1253/664/1204/567/631 | 1259/716/1229/602/654 (-3.2%) | 1249/710/1211/618/664 (-3.0%) |
| Card rows, summed | 252/377/626/187/187 | 256/391/638/189/189 (-2.0%) | 256/391/638/189/189 (-2.0%) |
| Events row | 773/167/383/287/347 | 799/202/402/325/369 (-6.6%) | 764/186/385/324/379 (-3.9%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 165/38/130/6/0 (+2.1%) | 179/48/112/23/0 (-4.4%) |
| Stat cap increases | 64/12/42/0/0 | 65/14/44/0/1 | 64/15/47/0/4 |
| Card skill points | 1,190 | 1,247 (-4.6%) | 1,312 (-9.3%) |
| Events skill points | 1,880 | 1,838 (+2.3%) | 1,879 (+0.1%) |
| Skill points | 3,070 | 3,085 (-0.5%) | 3,191 (-3.8%) |
| Fans | 660,654 | 660,313 (+0.1%) | 663,801 (-0.5%) |
| Rating | 18,080 ± 459 | 18,903 (-4.4%) | 18,487 (-2.2%) |

- Runs 13 and 14 are the one setup the model underpredicts throughout. Their stats are worth
  12,375 and 12,207 against 11,795 predicted, 580 and 412 low, and their skill parts 6,528 and
  6,280 against 6,285, 243 low and 5 high. Run 13 had Fast Learner, which the planner does not
  model. The ratings are 1.8 and 0.9 predicted standard deviations above the prediction, and the
  user's two earlier runs of this trainee with the same parents, which lack card rows and are not in
  the record, rated 18,012 and 18,452.
- The card rows are 2.0% low, mostly stamina and power: each card's power is 1 to 3 low, and its
  stamina 1 to 2 low except Progenitors and Guides', 8 low. The card skill points are 4.6% and 9.3%
  low, against a mark of 9% for the other setups.
- The Events row is 6.6% and 3.9% low, and with the setup left out of the fit 7.6% and 4.9% low:
  772/162/382/280/342, 40 and 24 below in stamina, 45 and 44 in guts and 27 and 37 in wit. The
  deck's card events give 43/0/12/20/7 less than the first deck's, so they do not explain the excess.
- Run 15 is the only control. It used the same trainee, agenda and parents on the first deck. Against run 15 the Crane deck's Events rows
  have 45 more speed, 36 more stamina, 40 more guts and 10 more wit, where it has one speed card
  fewer, no guts card and two power cards more. Stats from training with no card present may be
  logged in the Events row, and a deck with its cards on fewer stats leaves more of them; stamina
  does not fit that, since neither deck has a stamina card. Two deck compositions cannot fix the form
  of a deck term, and the career stats fit has none.
- With each trainee left out of the career stats fit, the trainee's own power misses Kitasan Black
  [Crane's Ambition]'s runs by 18 in power by root mean square, against 12 without the term, the one
  trainee it does not help; over the five trainees' runs it is 26 against 34.
- Adding runs 13 and 14 to the career stats fit raised the Sprint row by about 18 stats in total,
  mostly stamina, guts and wit, and runs 16 and 17 raised it by 6 more, which puts run 7's Events
  row 4.7% above its log in that fit. The revised fit meets the same career stat limits for all
  real runs, including the Crane decks.
- The hint prices of what runs 14 and 15 bought add up to the 3,173 skill points run 14 spent
  exactly and to 2,930 of run 15's 2,937, with the evolved skills priced as the skills they evolve
  from: Introducing the Victor! from Taking the Lead and Leap Ahead to the Future from Escape Artist.

| | Predicted with run 15 left out | Predicted | Run 15 |
|---|---|---|---|
| Logged races, wins | 23, 22.2 | 23, 22.2 | 23, 22 |
| Final stats | 1322/551/1137/665/638 | 1321/550/1139/665/639 | 1301/554/1159/663/651 (-0.3%) |
| Card rows, summed | 387/263/551/284/194 | 387/263/551/284/194 | 386/267/547/286/190 (+0.2%) |
| Events row | 776/168/382/288/346 | 773/167/383/287/347 | 736/158/401/285/364 (+0.7%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 183/35/116/11/1 | 182/44/123/10/1 (-3.9%) |
| Stat cap increases | 64/12/42/0/0 | 64/12/42/0/0 | 63/13/43/0/2 |
| Card skill points | 1,255 | 1,255 | 1,228 (+2.2%) |
| Events skill points | 1,671 | 1,671 | 1,709 (-2.2%) |
| Skill points | 2,926 | 2,926 | 2,937 (-0.4%) |
| Fans | 568,897 | 568,897 | 565,726 (+0.6%) |
| Rating | 18,016 ± 494 | 18,027 ± 479 | 18,017 (+0.1%) |

- Run 15 was logged after the fit through run 14 was made, so its first column is a prediction the
  run did not inform. Its stats are worth 11,907 against 11,922 predicted, and its skill part 6,110
  against 6,094.
- Its card rows are within 5 of the prediction in every stat, where the same cards on the Crane deck
  logged 1 to 3 more each. With the run left out, its Events row is within 40 of the prediction in
  every stat and 16 in total.

| | Predicted | Run 16 | Run 17 |
|---|---|---|---|
| Logged races, wins | 23, 22.2 | 23, 23 | 23, 22 |
| Final stats | 1281/616/1176/660/636 | 1301/635/1194/700/648 (-2.4%) | 1312/599/1175/678/676 (-1.6%) |
| Card rows, summed | 301/331/588/278/188 | 305/343/594/287/189 (-1.9%) | 305/343/594/287/189 (-1.9%) |
| Events row | 779/165/386/289/351 | 807/166/407/325/359 (-4.6%) | 825/145/392/270/391 (-2.6%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 192/41/105/6/4 (-0.6%) | 195/26/101/39/0 (-4.2%) |
| Stat cap increases | 64/12/42/0/0 | 68/17/48/0/8 | 66/15/44/0/5 |
| Card skill points | 1,188 | 1,168 (+1.7%) | 1,154 (+2.9%) |
| Events skill points | 1,775 | 1,706 (+4.0%) | 1,730 (+2.6%) |
| Skill points | 2,964 | 2,874 (+3.1%) | 2,884 (+2.8%) |
| Fans | 605,600 | 616,863 (-1.8%) | 606,337 (-0.1%) |
| Rating | 18,093 ± 450 | 18,355 (-1.4%) | 18,210 (-0.6%) |

- Runs 16 and 17 tested whether the Crane deck's excess comes from where its cards train: the guts
  card puts one card on guts and takes one off power. Logged before they joined any fit, they were
  predicted at 18,061 ± 473 with full lineage. The shared inputs and recorded agenda gave 17,908,
  447 and 302 below their ratings. Their stats are worth 12,503 and
  12,383 against 11,930 predicted, and their skill parts 5,852 and 5,827 against 6,131: both took
  front runner to S rather than medium distance.
- Their card rows are 1.9% low, the Crane deck's pattern, and Events guts fell by 27 on average: the two runs' mean Events row is 816/156/400/298/375, total 2,043, against
  782/194/394/325/374, total 2,067, on the Crane deck. Guts ranged from 270 to 325 on the new deck. The effect of the swap is uncertain.
- Runs 16 and 17's deck differs from run 15's only in Marvelous Sunday for Maruzensky, and their
  Events rows hold about 100 more stats than run 15's 736/158/401/285/364, 80 of them speed. Run 15 also logged Migraine. The comparison cannot isolate a card effect. Marvelous
  Sunday's effects carry no event effectiveness, and run 5, at 63% Race Bonus, logged no more, so
  Race Bonus does not explain it.
- The hint prices of what they bought add up to 2,866 of run 16's 2,874 skill points and 2,873 of
  run 17's 2,884, the rest being left unspent.

- Run 12 tested the high end of the race count with a fourth trainee: El Condor Pasa as a pace
  chaser on 22 G1 races, six of them on dirt, a G2 and a G3, 28 logged. With the run left out of
  the fit the model gives final stats of 1280/525/1174/656/606 and an Events row of
  731/165/472/280/324: speed, stamina and guts within 10 of the log, wit 19 below and power 10
  below, 0.4 predicted standard deviations. The same fit without the trainee's own events gives
  power 1,085 ± 24, 99 below, 4.1 standard deviations, all of it in the Events row: 382 against the
  472 logged, the most power of the twelve rows, where the card rows are within 5 a stat.
- Her own story and choice events give 115 power, against 27 for Seiun Sky, 10 for Kitasan Black
  and 48 for Oguri Cap, the calibration runs' trainee ([the Events row](#the-events-row)).
- Run 12's skill points are 1.8% high, its Events skill points 0.3% low and its fans 1.0% high.
- Run 12 is rated 17,437 against 17,725 ± 502 predicted, 0.6 standard deviations high. The stat
  score is 2 above the predicted 11,571, and the 21 other skills are worth 5,014 against 5,298
  predicted, 0.91 of the best case for the setup. The hint prices of what it bought add up to the
  3,049 skill points it spent, for 5,014 of rating, 1.64 a point. With the run left out of the fit
  the rating is 17,743 ± 502, and without the trainee's own events 17,168 ± 498.
- Run 11 repeated run 9. The two Events rows average 897/150/428/282/364; the career stats give
  880/159/423/283/370 at 12 races under Sprint for Seiun Sky, and 874/162/421/283/373 with both
  runs left out of the fit ([the Events row](#the-events-row)). The test holds a run under 18 races
  to 5% on Events skill points.
- Run 11's Events skill points are 3.0% low where run 9's are 4.2% high; the mean of the two,
  1,127, is 0.5% below the predicted 1,132. Its card stat rows and fans equal run 9's.
- Run 10 changed the trainee and kept the deck, focus and parents: Kitasan Black, with speed 20%
  and stamina 10% growth where Seiun Sky has stamina 10% and wit 20%. The final stat total, skill
  points and fans are within 0.8% of the prediction. Her card stat rows equal run 1's in every
  cell, and her Events row is inside the range of the four Sprint runs with this deck at 21 races
  (runs 1, 2, 3 and 7) in every stat
  ([run 10](umamusume/refs/independent-training-scenarios.md#run-10-another-trainee)). Our Grand
  Concert's growth factor, 0.31, applied to the fitted row at 22 races, would give her 49 more speed
  and 21 less wit than Seiun Sky; her logged row has 1 more speed and 6 more wit than the mean of
  those four runs, whose standard deviation in the two is 7 and 7. So the Grandmasters career stats
  have no growth term, and the test checks that growth rates alone leave the Events row unchanged.
- Her own story and choice events give 17 less power than Seiun Sky's, and her logged row has 18
  less power than the mean of those four runs, whose standard deviation in power is 14.
- Run 10's unique skill reached Lvl 4, the level predicted for a 3★ trainee.
- Run 9 tested the low end of the race count: the first deck and focus with eight G1 races, 12
  logged. The card rows, summed, are within 0.1% of the prediction, and the final stat total and
  fans within 0.6%. Events skill points are 4.2% high, inside the 5% mark for a run under 18
  races. The run bought no skills, so its rating, 15,287, is its stat score and the unique skill
  alone.
- Runs 9 and 11 with the six runs of this deck at 21 races (runs 1 to 4, 7 and 8) give 48.8 Events
  skill points a race, 39.0 before the bonus, and run 6 against runs 1 to 4 gives 38.4; the rule's
  45.3 is above both. From 12 to 24 races the log rises 47.8 a race and the prediction 49.6. Run 9
  alone gives 53.2 a race, 42.6 before the bonus.
- Run 8 repeated run 4 and the two Balanced Events rows differ by stat more than the Sprint rows
  of runs 1 to 3 do: 835/243/355/233/317 and 800/183/417/215/311, 60 apart in stamina and 62 in
  power, against a standard deviation of 21 and 4 in runs 1 to 3. Run 8's stamina is inside their
  range and its power 2 above it.
- Run 8's Events row totals 1,926 with the Sun's goddess, so run 7's 1,925 with the Sea's is inside
  what the Sun's runs log.
- The six runs with the first deck and the 17-G1 agenda (runs 1 to 4, 7 and 8) logged 2,803 to
  2,971 skill points, with a mean of 2,889 and a standard deviation of 63, or 2.2%. The prediction,
  2,842, is 1.6% below the mean; the test holds one run's skill points to 5% and the mean of runs 1
  to 3 to 2%.
- Run 7 repeated the setup of runs 1 to 3 with one change, Wisdom of the Sea as a second
  prioritized skill, so its prediction is theirs. Its 2,971 skill points are the most of the six
  runs with this deck and agenda.
- Run 7's Events row totals 1,925, below the 1,976 to 2,009 of runs 1 to 3, with guts 242 against
  282 to 291 in those runs. The prediction's total is 3.0% above it, the widest miss in the Events
  row's total of the twelve. Whether the goddess choice moved guts is not known from one run.

- Run 6 tested the race count: the first deck and focus with three more G1 races, 24 logged.
  Against the mean of runs 1 to 4 the log moved the way the model moves and by a little less: card
  stats 88 lower where the model takes 103, Events skill points 144 higher where it adds 170, fans
  52,199 higher where it adds 60,991. The test holds each of the three changes to within 25%. The
  Events skill points give 38.4 a race before the bonus, with about 8.5 either side, against the
  45.3 the rule uses.
- Run 6's card rows are 1.4% above the prediction, each card by at most 7 in a stat, against 0.9%
  in runs 2 to 5; the test's mark on the card total for a real run is 1.5%.
- Run 6's Events row did not lose the speed the career stats take for more races. They lower Seiun
  Sky's Sprint row from 794/162/401/280/346 at 21 races to 766/162/394/280/337 at 24. The log went
  from the mean of the five Sprint runs at 21 races (runs 1, 2, 3, 5 and 7), 786/168/405/275/346,
  to 799/153/364/342/322: speed 13 higher where the fit lowers it 29, guts 67 higher where the fit
  lowers it 1, power 41 lower where the fit lowers it 7. The row's total, 1,980, is inside the
  1,925 to 2,009 of those five runs, where the fit lowers it by 44. Final speed is within 2 of the
  prediction and final guts 1.8 standard deviations above it. This rests on one run.

- Run 5 tested the Race Bonus rule on a deck built for it. With 38 points more Race Bonus on the
  same agenda, the Events row logged 305 more skill points than the mean of runs 1 to 4, where the
  rule adds 361. Its Events skill points are 3.1% above the log, outside the 3% mark. Runs 1 to 4,
  with nothing changed, have a standard deviation of 29, or 1.8%, so one run cannot hold a 3% mark
  with a correct model; the test holds each run to 4% and the added skill points to within 25% of
  the 305. The pair gives 38.2 skill points a race before the bonus, with about 4 either side,
  against the 45.3 the rule uses.
- Every card row of run 5 is within 3 of the prediction in each stat, and card skill points are
  2.3% to 3.4% low on each card.
- Run 5's Events row repeats the first deck's Sprint rows by stat, within 10 of the career stats
  in each, so the deck change showed no effect on the Events stats.
- Card skill points are one factor per run. With nothing changed, the six cards together logged
  1,204, 1,329 and 1,395 in runs 1 to 3, each card within 1% of the same share of run 1's, and the
  prediction is 1.9% below their mean. Run 4 logged 1,308. A single run can therefore miss the 3%
  skill point mark with a correct model; the test holds each run's card skill points to 9% and the
  mean of runs 1 to 3 to 3%.
- Events skill points are within 2.5% in runs 1 to 4.
- The focus moves only the Events row. The card rows of runs 4 and 8 equal those of runs 2 and 3
  in every cell, so the planner leaves the card rows of a Grandmasters run unchanged by the focus.
  Our Grand Concert's Sprint multipliers would move them +3/-21/+16/+15/+7 at 21 races, and the
  final stamina of the four Sprint runs with the first deck at 21 races would be 558 predicted
  against 579, 565, 618 and 570 logged; it is 580 without them. Over the twelve runs the mean final
  stat error is -1/-18/+6/+9/+3 with those multipliers and -2/0/-6/-3/-3 without, and the widest
  2.1 and 1.8 predicted standard deviations, so the test holds each final stat to two. The three
  Sprint Events rows of runs 1 to 3 have a standard deviation of 8/21/4/5/7; the two Grandmasters
  calibration runs at 28 races, Balanced with a different fifth card each, logged speed 677 and
  618 and power 367 and 424.
- The final stats of runs 1 to 3 spread less than the predicted standard deviations: 20/27/10/27/11
  logged against 22/40/21/33/23. The Inspiration line itself totalled 358, 451 and 330. Run 2
  activated the Our Grand Concert 2★ scenario spark at both events and logged 56 guts against an
  allowance of 11; its final guts was 1.6 standard deviations above the prediction, with its
  Events row's guts within 2 of the career stats'.
- The rating is 110 low in run 1, 421 and 386 low in runs 2 and 3, and 113 high in run 4. By the
  planner's stat score the logged stats are worth 12,674, 13,120, 12,678 and 12,421 against 12,597
  predicted under Sprint and 12,494 under Balanced, so stats are 77 low, 523 low, 81 low and 73
  high. That leaves 6,049, 5,914, 6,321 and 5,975 for skills, the unique skill included, against
  6,013 predicted under either focus: off by -36, +99, -308 and +38, -52 on average. The
  prediction takes 96% of a best case that spends all its SP on skills its sources supply, none at
  the reference rate ([skill purchases and rating](#skill-purchases-and-rating)). The test holds
  each of the five runs of this setup, run 8 included, to twice the spread of their logged skill
  parts (199, so 398) and their mean to twice its standard error (178); the runs share every input
  to the skill part, so that spread is what the model cannot predict.
- Run 5, the one run with the other deck, is rated 355 high. Its stats are worth 11,952 against
  11,970 predicted, 18 high, and its skill part is 5,780 against 6,107, 327 high. The run bought
  4,930 of rating with 2,920 skill points, 1.69 a point, where run 1 bought 5,199 with 2,774, 1.87
  a point; the estimate's rate for the second deck, 1.83 rating points per SP, is 0.06 below the
  first deck's 1.89, a third of that drop.
- Run 6, the first deck with three more races, is rated 256 high. Its stats are worth 12,226
  against 11,915 predicted, 311 low, and its skill part is 5,631 against 6,196, 565 high, or 10%.
  It bought 4,781 of rating with 2,924 skill points, 1.64 a point, with Standard Distance, Firm
  Conditions, Spring Runner and Outer Post Proficiency each taken to ◎. The hint prices of what it
  bought add up to the 2,924 exactly, as in runs 1 and 5. The test holds a deck, agenda or
  prioritized list run once to 12% of its logged skill part; run 11 is the widest at 10.7%.
- Run 7, the first deck with Wisdom of the Sea prioritized, is rated 465 high, the highest of the
  eleven that bought skills. Its stats are worth 12,227 against 12,597 predicted, 370 high, the
  widest stat-score miss above the log of the twelve, and its skill part is 5,921 against 6,013,
  92 high. It bought 5,071 of rating with 2,957 skill points, 1.71 a point, and the hint prices of
  what it bought add up to the 2,957 exactly.
- Run 8, run 4's setup again, is rated 514 low, 1.0 predicted standard deviations. Its stats are
  worth 12,681 against 12,494 predicted, 187 low, and its skill part is 6,342 against 6,013, 329
  low. The hint prices of what it bought add up to 2,849 of its 2,898 skill points, for 5,492 of
  rating, 1.93 a point.
- Run 10, the first deck with Kitasan Black at 3★, is rated 5 high. Its stats are worth 12,173
  against 12,019 predicted, 154 low, and its skill part is 5,776 against 5,906, 130 high. The hint
  prices of what it bought add up to the 2,867 skill points it spent exactly, for 5,096 of rating,
  1.78 a point.
- Run 11, run 9's eight G1 races with skills bought, is rated 743 low, 1.5 predicted standard
  deviations. Its stats are worth 14,528 against 14,475 predicted, 53 low, and its skill part is
  6,444 against 5,752, 692 low. The hint prices of what it bought add up to the 2,747 skill points
  it spent exactly, for 5,594 of rating, 2.04 a point, the highest rate of the runs priced. It
  holds Divine Speed and Breakaway Scheme.
- Over the eleven runs that bought skills the skill part is predicted 16 high on average, above the
  log in seven, with a standard deviation of 350 between runs, and the stat score 84 low on
  average, above the log in three, so the rating is between 743 low and 465 high, 63 low on
  average, with a standard deviation of 402. Nine of the eleven are within one predicted standard
  deviation of the rating; run 8 is at 1.0 and run 11 at 1.5.
- What the skill part gets wrong is the choice of skills, not their ratings: every skill the runs
  bought has a rating, and each logged rating is exactly its stat score, unique skill and bought
  skills' ratings
  ([unique skill level and the rating](umamusume/refs/independent-training-scenarios.md#unique-skill-level-and-the-rating)).
  The estimate does not buy Divine Speed, the evolved skill runs 3, 4 and 11 hold (Breakaway Scheme), or
  anything Fast Learner made affordable in run 3
  ([Fast Learner](umamusume/refs/skill-evaluation.md#hint-levels-in-completed-runs)), and its best
  case still rates its purchases 164 above those of runs 1 to 4 on average. Run 3, the only one of the four it falls
  short of, is the one with all three; it also falls short of runs 8 and 11.

### The Events row

`npm run fit` fits the Grandmasters career stats on the logged runs
([scenario calibration](#scenario-calibration)) and prints the fitted rows at 9, 18, 28 and 53
races for each focus, with the real runs' mean trainee term, the trainees' own events it takes,
the calibration runs' level and any run left out. The fit includes 29 runs, with 8 Balanced (calibration runs 1,
2, 3 and 5, the two 53-race runs, and real runs 4 and 8) and 21 Sprint (the other real runs). Each
stat has four fitted numbers: the real runs' level, the change a race, the Sprint offset and the
calibration runs' level.

The weighted fit assumes that random gains accumulate across non-racing turns and that their
variance grows in proportion to the number of those turns. A run with R logged races therefore
gets weight `1 / (76 − R)`. This gives the two 53-race records more influence on the slope.
The data are too sparse to verify the variance assumption directly.

Against the unweighted fit in the [original rating benchmark](#rating-checks-with-runs-held-out), this
improved setup-held-out CRPS for 9 of 11 plans. The eight plans from runs 1 to 12 improved
from 260.8 to 257.1. The three from runs 13 to 17 worsened from 210.2 to 210.8. Both groups
influenced the choice of weights.

The fit removes the listed stat rewards of story events, power from choice events, and the
[bonuses for winning a set of races](umamusume/refs/independent-training-scenarios.md#grandmasters-training-turns-and-trainee-events)
from the logged Events row before regression. It counts the first option and averages its
outcomes and alternative reward amounts equally. For secret events the estimate covers sets of
at least two distinct races, counting different years separately. The requirements must all be
`win` or `win_all`. It skips conditional or placement branches within the listed rewards
(`sc` or `pl`) because the alternatives can appear together in one outcome.
Fitting uses recorded wins, excluding lost races. Prediction adds back
the same rewards using the product of the required races' projected win probabilities. An
unscheduled race gives zero. With no trainee selected the planner uses the mean contribution
across real runs. The estimate assumes those events award the listed stats in independent
training. Taking every choice reward on all five stats raised setup-held-out rating RMSE from
410 to 426.

#### Earlier power-only fit

The following analysis and tables describe the power-only fit before runs 13 to 17 joined it.
The [real runs](#real-runs) section covers the next five runs and their effect on that fit. Leaving one run out moves its own prediction by at most 31 in a stat, in
runs 4 and 8, the only real Balanced runs: without one of them the other alone sets the Balanced
level.

Power also carries the trainee's own events. The fit takes from each run's power what its
trainee's story and choice events give (`trainee_event_stats` in
`analysis/scenario_calibration.py`), and the planner adds back the chosen trainee's
(`traineeEventStats` in `src/model/stats.ts`), so the term has no fitted coefficient. Each event
counts at its top option, the one an independent training run takes unless a prioritized skill is
on another ([event choices](umamusume/refs/independent-training-prioritized-skills.md#event-choices)),
with the option's outcomes, and the amounts of a reward such as "+5/+20", counted as equally
likely. That gives 115 power for El Condor Pasa, 27 for Seiun Sky, 10 for Kitasan Black and 48 for
Oguri Cap [Starlight Beat], the calibration runs' trainee. With no trainee chosen the planner takes
the real runs' mean, 33. The term rests on these assumptions:

- Story events play in every career ([glossary](umamusume/GLOSSARY.md)); every choice event is
  taken to fire as well, which no record shows.
- The game does not publish outcome odds, so each outcome of an option counts equally.
- The planner keeps the top option's power when the prioritized list names a skill on a lower
  option, because its stat prediction does not depend on the list. No logged run's list named a
  skill on a lower option of its trainee's events.
- Outings, which need the run to take her out, and secret events, which need agenda wins, are left
  out.

Only power takes the term. Applied to every stat, the same events predict the left-out trainees'
runs better in speed, guts and the total, but worse in stamina and wit (the last rows of the second
table), and the term is kept only on stats it predicts no worse: Kitasan Black's give 18 more
speed and 18 more stamina than Seiun Sky's, where run 10 logged 1 more speed and 6 less stamina
than the four Sprint runs with Seiun Sky it repeats, and El Condor Pasa's give 22 less wit, where
run 12 logged the 345 wit of the five Sprint rows with this deck at 21 and 22 races. So a trainee
whose events give much more speed, stamina, guts or wit than the logged trainees' is predicted at
their level in those stats.

The table gives each real run's Events row error, predicted minus logged, by stat, with the total's
error in brackets. Run left out refits without that run; setup left out refits without every run of
its setup and focus (runs 1 to 3, runs 4 and 8, runs 9 and 11; the others are alone in theirs);
trainee left out refits without every run of its trainee (runs 1 to 9 and 11 for Seiun Sky).

| Run | Races, focus | Logged | In sample | Run left out | Setup left out | Trainee left out |
|---|---|---|---|---|---|---|
| 1 | 21, Sprint | 790/175/407/285/348 | +4/-13/-6/-5/-2 (-1.1%) | +5/-15/-6/-5/-3 (-1.2%) | +8/-18/-9/-7/-1 (-1.4%) | -8/-17/-4/-20/+11 (-1.9%) |
| 2 | 21, Sprint | 791/151/409/282/343 | +3/+11/-8/-2/+3 (+0.4%) | +4/+12/-8/-2/+3 (+0.4%) | +7/+6/-11/-4/+4 (+0.1%) | -9/+7/-6/-17/+16 (-0.5%) |
| 3 | 21, Sprint | 776/192/415/291/335 | +18/-30/-14/-11/+11 (-1.3%) | +20/-34/-15/-12/+12 (-1.4%) | +22/-35/-17/-13/+12 (-1.6%) | +6/-34/-12/-26/+24 (-2.1%) |
| 4 | 21, Balanced | 835/243/355/233/317 | -18/-30/+31/-9/-3 (-1.4%) | -35/-60/+62/-18/-6 (-2.9%) | -99/-15/+31/0/-2 (-4.3%) | -101/-15/+30/0/-1 (-4.3%) |
| 5 | 21, Sprint | 788/159/409/273/356 | +6/+3/-8/+7/-10 (-0.1%) | +7/+3/-8/+8/-11 (-0.1%) | +7/+3/-8/+8/-11 (-0.1%) | -6/-1/-6/-8/+3 (-0.9%) |
| 6 | 24, Sprint | 799/153/364/342/322 | -33/+9/+30/-62/+15 (-2.0%) | -37/+11/+34/-70/+17 (-2.3%) | -37/+11/+34/-70/+17 (-2.3%) | -45/+6/+32/-78/+28 (-2.9%) |
| 7 | 21, Sprint | 784/165/384/242/350 | +10/-3/+17/+38/-4 (+3.0%) | +12/-4/+19/+43/-5 (+3.4%) | +12/-4/+19/+43/-5 (+3.4%) | -2/-7/+19/+23/+9 (+2.2%) |
| 8 | 21, Balanced | 800/183/417/215/311 | +17/+30/-31/+9/+3 (+1.5%) | +35/+60/-62/+18/+6 (+3.0%) | -64/+45/-31/+18/+4 (-1.5%) | -66/+45/-32/+18/+5 (-1.5%) |
| 9 | 12, Sprint | 887/153/426/263/366 | -7/+6/-3/+20/+4 (+1.0%) | -8/+7/-3/+23/+5 (+1.1%) | -13/+9/-5/+20/+7 (+0.9%) | -21/+3/-2/+5/+19 (+0.1%) |
| 10 | 22, Sprint | 786/165/386/258/350 | -1/-3/-4/+22/-7 (+0.3%) | -1/-4/-4/+25/-8 (+0.4%) | -1/-4/-4/+25/-8 (+0.4%) | -1/-4/-4/+25/-8 (+0.4%) |
| 11 | 12, Sprint | 907/147/430/300/361 | -27/+12/-7/-17/+9 (-1.4%) | -31/+14/-8/-20/+11 (-1.6%) | -33/+15/-9/-17/+12 (-1.5%) | -41/+9/-6/-32/+24 (-2.2%) |
| 12 | 28, Sprint | 703/153/472/270/345 | +25/+11/0/+9/-18 (+1.3%) | +28/+12/0/+10/-21 (+1.5%) | +28/+12/0/+10/-21 (+1.5%) | +28/+12/0/+10/-21 (+1.5%) |

Over the twelve runs the root mean square error, of the Events row by stat and in total and of the
final stats by stat, with and without the trainee term and with the term on every stat:

| | Events row, by stat | Events row total | Final stats, by stat |
|---|---|---|---|
| Without the trainee term, in sample | 17/17/30/24/9 | 33 | 10/18/32/28/12 |
| Without the trainee term, run left out | 23/28/40/28/11 | 41 | 12/27/41/30/13 |
| Without the trainee term, setup left out | 39/19/34/27/11 | 39 | 22/21/35/30/13 |
| Without the trainee term, trainee left out | 40/18/44/29/17 | 39 | 23/21/39/33/17 |
| With it, on power, in sample | 17/17/17/24/9 | 29 | 10/18/20/28/12 |
| With it, on power, run left out | 23/28/28/28/11 | 38 | 12/27/30/30/13 |
| With it, on power, setup left out | 39/19/19/27/11 | 39 | 22/21/21/30/13 |
| With it, on power, trainee left out | 40/18/17/29/17 | 41 | 23/21/20/33/17 |
| With it, on every stat, in sample | 17/17/17/23/13 | 32 | 10/17/20/26/14 |
| With it, on every stat, run left out | 23/28/28/27/16 | 40 | 12/27/30/29/16 |
| With it, on every stat, setup left out | 34/24/19/26/18 | 35 | 19/26/21/29/19 |
| With it, on every stat, trainee left out | 37/23/17/24/27 | 33 | 21/25/20/27/27 |

- With the trainee term, power's error with each trainee left out falls from 44 to 17 in the
  Events row and from 39 to 20 in the final stats, and with each run left out from 40 to 28 and 41
  to 30; the other stats do not move. Left out, run 12 misses power by 0 in the Events row and 10
  in the final stat, against 90 and 99 without the term, and run 10 by 4 and 13, against 23 and 14.
  Oguri Cap's calibration runs, left out, cannot carry their own level, and miss power by 37 in
  the Events row against 41.
- With each trainee left out, the Events row total's error rises from 39 to 41: Seiun Sky's runs,
  left out, are predicted with too little speed, and without the term the excess power predicted
  for them offset part of that in the total.
- By race count, with each run left out, power's error in the Events row is 6 at 12 races (runs 9
  and 11), against 2 without the term, and 6 against 4 in the final stat, the one race count where
  it is worse; 33 at 21 and 22 races, against 34; 34 at 24 races, against
  43; and 0 at 28 races, against 90. In sample the term lowers Seiun Sky's Sprint power by 4 at 12
  races, 7 at 21 and 8 at 24, and leaves the Balanced runs' unchanged: without it, El Condor Pasa's
  run at 28 races pulled the Sprint line up, which the 12-race runs happened to match.
- The widest final stat error with a run left out is run 4's power, 3.3 predicted standard
  deviations, when run 8 alone sets the Balanced level; with each trainee left out it is run 4's
  speed, 2.3, when no Balanced real run is in the fit.
- The mean error is 0 in every stat in sample, the real runs setting the level, -14/+2/-1/+1/+1 with
  each setup left out and -22/0/+1/-8/+9 with each trainee left out.
- With both 12-race runs left out, the row at 12 races misses run 9 by -13/+9/-5/+20/+7. The
  change with race count comes mostly from the calibration runs at 9 to 53 races, and the 12-race
  runs agree with it.
- The two 53-race runs set the far end of the line, though their agendas had G2 and G3 races and
  their focus was not recorded. Without them the fitted range would end at 28 races, so the row
  would stop changing there, and guts would rise 2.1 a race instead of falling 0.2, 29 lower at 9
  races.
- The calibration runs, with Oguri Cap and other decks, sit -81/+15/0/+9/+1 from the real runs'
  level at the same race count, focus and trainee term; without the term their power sat 17
  above. Without their own level the two groups shared one, the Sprint offset took up their
  difference, and Sprint got 32 more speed than Balanced.
- With both Balanced real runs left out, no real run separates the real runs' level from the
  Sprint offset, so the fit falls back to one level for every run, and misses run 4's speed by 99
  and run 8's by 64. Runs 4 and 8 differ from each other more than the Sprint runs do
  ([real runs](#real-runs)), so a third Balanced run would firm up that level.
- The Sprint offset the runs fit is -23/-51/+15/+56/+32 on the Balanced line. The real runs with
  Seiun Sky at 21 races differ by -32/-45/+19/+51/+32, Sprint against Balanced. Our Grand
  Concert's Sprint multipliers move the Balanced row at 21 races by +7/-17/+11/+11/+11. The fitted
  offset is 3.1 times that in stamina, 5.0 in guts, 3.0 in wit and 1.4 in power, and has the other
  sign in speed.
- The growth rates: Our Grand Concert's workbook runs favour a factor above zero
  ([workbook run calibration](#workbook-run-calibration)), and the
  [umaguide independent training page](umamusume/refs/umaguide-independent-training.md) says event
  stats depend on the trainee's growth bonuses. Run 10 shows no such effect in Grandmasters
  ([real runs](#real-runs)).
- The predicted spread of a final stat (`finalSd` in `src/model/run.ts`) is the run-to-run spread
  within one trainee and stays so: with the trainee term, each trainee's runs left out are within
  2.3 predicted standard deviations in every final stat, against 4.1 without it.

The stat score of the final stats (`statScore`, as the rating counts it) against the logged one,
with and without the trainee term, both in sample for the Events row:

| Run | Logged stat score | Without the trainee term | With it |
|---|---|---|---|
| 1 | 12,674 | 12,640 (-34) | 12,597 (-77) |
| 2 | 13,120 | 12,640 (-480) | 12,597 (-523) |
| 3 | 12,678 | 12,640 (-38) | 12,597 (-81) |
| 4 | 12,421 | 12,494 (+73) | 12,494 (+73) |
| 5 | 11,952 | 12,015 (+63) | 11,970 (+18) |
| 6 | 12,226 | 11,970 (-256) | 11,915 (-311) |
| 7 | 12,227 | 12,640 (+413) | 12,597 (+370) |
| 8 | 12,681 | 12,494 (-187) | 12,494 (-187) |
| 9 | 14,437 | 14,493 (+56) | 14,475 (+38) |
| 10 | 12,173 | 12,182 (+9) | 12,019 (-154) |
| 11 | 14,528 | 14,493 (-35) | 14,475 (-53) |
| 12 | 11,573 | 11,067 (-506) | 11,571 (-2) |

Over the twelve runs the stat score is 74 low on average with the trainee term, with a standard
deviation of 218 between runs, and 77 low with 253 without it. With each trainee left out it is 175
low on average with 239, against 68 low with 285 without the term: the fit without Seiun Sky's runs
gives her too little speed, and without the term too much power made up for it.

## Race Bonus and career skill points

The planner moves each scenario's Events skill points to the planned deck's Race Bonus, on the
reading that Race Bonus multiplies every race's skill points. The evidence and its limits are in
[Race Bonus and the Events skill points](umamusume/refs/independent-training-scenarios.md#race-bonus-and-the-events-skill-points).

Each measured row moves by races × the amount a race gives before the bonus × (the deck's Race Bonus
− the row's Race Bonus) / 100, and the moved rows are interpolated by race count as before
(`eventSp()` in `src/model/stats.ts`). A deck at a row's own Race Bonus gets the measured value. The
amount and each row's Race Bonus are `eventSpRaceBonus` in `data/stat-model.json`, written by
`npm run fit` (`event_sp_race_bonus()` in `analysis/scenario_calibration.py`), and
`tests/calibration.test.ts` recomputes them from the recorded runs and the workbook's sample deck.

- **Amount a race gives.** The rise between the two highest measured race counts, divided by the
  difference of races × (1 + Race Bonus): 44.0 in Our Grand Concert (23 and 28 races at 60%) and
  45.3 in Grandmasters (18 races at 35%; 28 races at 36.5%, the mean of calibration runs 1 and 2).
  Each scenario keeps its own amount, measured the same way from its own baseline. A shared value
  would move career SP by under 10 for a 20-point difference in Race Bonus at 28 races.
- **Races it applies to.** Every logged race, including the debut and the three scenario races,
  since the baseline's rise is measured against that count. Applying it to the agenda's G1 races only
  would put run 6 4.0% high instead of 2.3%; the real runs fit either.
- **Rows with lower-grade races.** The 53-race Grandmasters runs had G2 and G3 races and 65% Race
  Bonus, and the records cannot separate the two. They give no career SP row, so above 28 races the
  18-to-28 rise continues. Moving their row from 65% with the G1 amount would cut that rise to about
  36 a race, below anything measured for G1 agendas. Their Events stats still enter the career stats fit.
- **Card ranking and deck search.** A card's SP in the ranking includes the career SP its Race Bonus
  adds, its Race Bonus × the amount × the races / 100. The deck search scores rank through the
  plan's SP, which includes it.
- **Race counts outside the rows.** The race count is first held to 8 to 40, then read on the line
  through the two nearest rows, or the outermost two beyond them. Our Grand Concert at 43 races and
  60% is read at 40 races: 3,421, not the 28-race row's 2,577.
- **Events stats** take no Race Bonus adjustment. That they do not depend on the deck is a modelling
  assumption; the records do not test it.

Career skill points, predicted against logged. Calibration runs 1, 2, 3 and 5 are in the fit; run 6 and the
real runs are not, and the amounts come from the baselines alone, not from these residuals.

| Run | Scenario | Races | Race Bonus | Logged | Without Race Bonus | With Race Bonus |
|---|---|---:|---:|---:|---:|---:|
| Calibration run 5 | Grandmasters | 9 | 35% | 1,045 | 1,045 (0%) | 1,045 (0%) |
| Calibration run 3 | Grandmasters | 18 | 35% | 1,470 | 1,470 (0%) | 1,470 (0%) |
| Calibration run 1 | Grandmasters | 28 | 35% | 2,086 | 2,100 (+0.7%) | 2,081 (-0.2%) |
| Calibration run 2 | Grandmasters | 28 | 38% | 2,114 | 2,100 (-0.7%) | 2,119 (+0.2%) |
| Calibration run 6 | Our Grand Concert | 28 | 38% | 2,255 | 2,577 (+14.3%) | 2,306 (+2.3%) |
| Real run 1 | Grandmasters | 21 | 25% | 1,599 | 1,659 (+3.8%) | 1,558 (-2.5%) |
| Real run 2 | Grandmasters | 21 | 25% | 1,545 | 1,659 (+7.4%) | 1,558 (+0.9%) |
| Real run 3 | Grandmasters | 21 | 25% | 1,549 | 1,659 (+7.1%) | 1,558 (+0.6%) |

Whole-run skill points move from 3,947 (+4.6%) to 3,676 (-2.6%) for run 6, and from 2,943 to
2,842 for the real runs (+1.4%, -1.1% and -3.5%).

Limits:

- The rise from 9 to 18 races is 35.0 a race before the bonus, so at low race counts the rule may
  overstate a deck's difference by about a quarter: 41 SP for 10 points at 9 races against 32.
- The amount is the whole rise between race counts, which also includes what the replaced training
  turns would have given; if those turns gave skill points, the true amount a race gives is larger.
- No logged run has a G1 agenda above 28 races in Grandmasters.

## Hint availability and calibration

The expected number of training-hint pickups still uses non-racing turns, the assumed facility
share, base hint rate, Hint Frequency and hint scale. Pickups follow a Poisson count approximation
with that mean, and each pickup selects uniformly from the card's hint pool. For mean `lambda`
and pool size `n`, a skill's availability is `1 - exp(-lambda / n)`. The implementation uses
`expm1` to retain very small positive probabilities. A one-skill pool can still yield no hints.
This replaces treating the mean pickup count as a fixed number of draws, which overstated
availability when pickup counts vary. It also makes independent per-skill hint counts consistent
with the uniform-pool Poisson assumption.

This is a probability-model correction, not a fit to new independent-training measurements.
The existing rates remain assumptions. Facility selection, competition between cards, stat
rewards in place of skills, and whether priorities affect training-hint pickup need measurement.
Hint availability affects target acquisition and Rank; it does not change a fixed deck's earned
SP prediction. The rank estimate prices skills at the hint levels their sources give
([hint discounts in the rank estimate](#hint-discounts-in-the-rank-estimate)); the displayed cost
stays full price.

To check how those assumptions affect a recommendation, use the same share code, exported
inventory and settings that the app uses. In Inventory & settings, open Advanced settings and
choose **Export settings** to download the complete `settings.json` snapshot:

```sh
node scripts/hint-sensitivity.ts --run '<share URL or code>' --inventory /path/to/inventory.json --settings /path/to/settings.json
```

Share codes include the scenario, training focus and win threshold, but no advanced settings. The script requires
either `--settings` or an explicit `--default-settings`; it never silently assumes defaults. A settings
file must contain every current setting with a valid value; missing, unknown or invalid fields are
rejected. Export it again after settings change. The share's scenario, focus and win threshold
override those fields in the snapshot (codes before share format 7 carry no scenario), matching a share import in the app. The JSON report includes the effective
`baselineSettings` and whether they came from a file or defaults.

The default multipliers are `0.5,1,2` relative to that baseline's hint scale. They are stress-test
scenarios, not measured confidence bounds. The JSON compares fresh recommendations and also
rescores the unchanged baseline deck, separating changed card selection from changed estimates.
It reports the search objective separately from the displayed chance, which follows the added extras.
Use `--multipliers 0.75,1,1.25` for a narrower comparison. A changed winner indicates sensitivity;
an unchanged winner over these scenarios does not prove robustness to every source of uncertainty.

For calibration, record every completed run in a batch, including runs with no desired hints.
Keep the shared setup and inventory, scenario, card limit breaks, training focus, agenda and
prioritized list with the batch. Per run, retain the acquired-hint log, final hint levels, earned
SP before purchases, bought skills and final Rank. Record a source only when the log identifies
it; event, training and inheritance hints must not be attributed to a card by guesswork.
Mark missing logs explicitly rather than treating them as zero pickups.

First repeat an unchanged setup to measure variability. To test whether priorities change
pickup, alternate matched setups that differ only in the priority of the skill being measured.
Compare observed acquisition frequencies and hint-level distributions with predictions, reserving
separate runs to validate fitted rates. No completed-run hint dataset is currently used to fit these rates.

## Skill purchases and rating

`data/skill-ratings.json` contains the game's own evaluation values for released skills, from
umamusu.wiki ([what its pages show](umamusume/refs/skill-evaluation.md#umamusuwikis-skill-values)).
`npm run fetch` refreshes it ([umamusu.wiki skill ratings](data-quality.md#umamusuwiki-skill-ratings)).
Unmatched purchased skills retain the older rarity estimate and the prediction discloses them.

The rank estimate's best case spends the entire estimated SP budget. It values optional purchases from obtainable
skills, including unlisted support hints, innate and awakening skills, and automatic rewards.
Each family contributes a spending curve over its available forms, including buying nothing.
Prices include prerequisites; ratings count only the final form and use the trainee's aptitudes.
The upper concave envelope allows inefficient upgrades to be skipped and includes prerequisite
costs when an upgrade is worth buying. Each availability outcome scales the curve's spending
capacity by its probability. The estimator spends on the highest marginal rating per SP first.

The rating counts the bought skills at a share of that best case, the Skill buying efficiency
setting (`skillRatingShare` in `src/settings.ts`); the unique skill is not scaled. Its
default is the mean, as a whole percentage, of what the user's real runs that bought skills got:
each run's logged rating less its stat score and unique skill, over the best case the estimate buys
for its setup and prioritized list (`replayReal` in `tests/calibration.test.ts`). The 22 runs average
0.958, giving a default of 0.96. Run 9 bought no skills. The test recomputes the count, mean
and range from the record and fails when the setting's source figures differ. The runs bought skills for their
races as well as for rating, and the estimate misses skills they held
([real runs](#real-runs)), so the share holds both on average. It does not change which skills the
estimate buys. At 0.96, the mean of runs 1 to 12, the prediction was 16 above their logged skill
parts on average, with a standard deviation of 350 over those eleven runs and a root mean square of
334.

Grandmasters also adjusts the share by total races, including the finales. The fit uses the same
22 purchasing runs with their recorded prioritized skills and blue sparks and with white-spark lineage
left blank. Fit a line to the logged purchased rating divided by the modeled purchased rating at the
base share. Apply that multiplier to the base share, using the nearest measured race count outside
the fitted range. `GRANDMASTERS_SKILL_RATING_BY_RACES` defines the fit in `src/settings.ts`, and
`tests/calibration.test.ts` recomputes it. Leaving out each setup in turn reduces purchased-rating
root mean square error from 326 to 286 points. One run at 12 races and four at 28 include purchases.
The fit measures the combined effect of hints, prices, and buying choices on the mean.
Repeated runs with the same setup are needed to estimate the spread separately.

The skill-score spread (`skillScoreSd` in `src/settings.ts`) allows for both purchase variation
and error in the predicted mean. The planner adds its variance to the stat rating variance.
Fitting that allowance to rating errors while excluding each setup only from the purchase
fit lets each setup influence its own Events prediction. Before the card scaling change this
gave 330 points, compared with 392 when excluding each setup from both fits. With all five
Crane runs excluded together for their predictions, the estimate rose to 441. The default
stays at 400. See the [expanded checks](#checks-on-the-expanded-sample) for the spread and SS results.

Remaining SP uses a reference rate: total rating divided by total cost across released, priced,
purchasable white skills, adjusted for the trainee's aptitudes. ◎ forms are excluded, and so are
debuffs: × forms and the negative event skills (Gatekept, Wallflower, Running Idle and the like),
which GameTora marks with an icon id ending in 4 and which the game never sells. A debuff a card or
trainee event gives the run is neither bought nor rated; the negative rating it carries until removed
(UmaTools converts the removal cost to −129, −174 or −262) is not modeled. GameTora lists a debuff among
the versions of its positive counterpart, so the tool treats each debuff as its own one-member family
rather than letting Gatekept borrow Concentration as an upgrade. Negative skills are excluded from
white-spark goals, inheritance and prioritized extras. Previously saved negative targets and lineage
stay in the save as unavailable choices, without contributing to estimates.
This reference is independent of the deck. Optional purchases below that rate are skipped, so adding an optional
skill or upgrade cannot lower Rank when other inputs and source probabilities stay the same.
Known skills have finite expected capacity and cannot be bought repeatedly to exhaust the budget.
The prediction explains how much SP uses the reference rate, including when all of it does.
Forms with unknown prices are omitted. The unique skill adds its level-based rating separately.

The curves use fractional expected capacities, not realized shopping lists. This approximation
can overestimate feasible spending, especially with rare or mutually exclusive sources and tight
budgets. The reference rate comes from the skill dataset, not measured player purchases; completed
runs with recorded SP and bought skills are needed to calibrate it. Adding reference-rate spending
preserves the full-SP assumption even when modeled skills cannot exhaust the budget.

The full-price cost lines share one rule. Each family costs the full price of its highest obtainable
form plus prerequisites, without probability weighting or a budget cap, read from the resolved sources
directly so gold-only families and rare outcomes omitted by joint sampling still count. Target coverage
applies it to every target (a target without a source still costs its white form) and warns when the
total exceeds estimated SP. Prediction details repeats that target figure with the same warning and
adds, separately, what the listed extras would cost at full price. Extras are optional purchases,
so they never trigger the warning. Unknown prices make both figures lower bounds. Unlisted hints
outside those families affect Rank's spending efficiency but do not contribute to either cost.

Both calculations use the same modeled trainee, deck, scenario and lineage sources. An event no
listed skill steers gives its top option, including when every extra is hidden and the list is
empty. Shared event outcomes stay correlated. Contested required-target orders use the same joint required-goal scorer as deck search, including required
star thresholds and fallback subsets, with no near-tie tolerance. Only the contested targets change
places; an uncontested required target keeps the position the goal gives it. Stats and SP are
predicted once per deck and reused for every order tried, since the list changes only skill sources.

Small joint source distributions are enumerated exactly. Large ones use deterministic samples,
and the UI notes that rare joint outcomes can be missed. Parent-goal estimates assume the obtainable
target forms are bought, even if their full-price cost exceeds estimated SP. Rank treats that
ownership independently of stat outcomes and spending efficiency. The skill-score spread setting
represents uncertainty in spending efficiency; target-form rating variance is not added to it.

Skill-point variation, unknown sources and correlations between hint pickup and training
remain calibration limits. The old points-per-SP and innate-share settings no longer apply;
state migration preserves other choices and clears cached recommendations.

The deck suggester evaluates these corrections for each candidate, during both screening
and final comparison. Its objective is the chance of completing the selected parent goal.
It integrates blue outcomes jointly with rating-dependent white-star quality, then combines
that with purchased white forms and the selected pink requirement. SS raises the conditional
chance of a white spark having at least two stars from 50% to 80%, and three stars from 5%
to 10%. It does not raise the base chance that a bought skill generates a white spark.
Consequently, a goal accepting any white-star level gives no extra weight to SS.

Pink eligibility depends on the fixed trainee, aptitudes and lineage. That common positive
factor affects the displayed complete-goal probability but cancels when comparing candidate
decks for the same inputs. Preferred extras break near ties after required-goal success.
The card-ranking table remains a separate view of each card's own sources at assumed SS;
its standalone percentages are not the deck search objective.

### Hint discounts in the rank estimate

Rank prices each form at the hint levels its modeled sources give (`ratingFromCoverage()` in
`src/model/skill-purchases.ts`). The evidence for each rule is in
[hint levels in completed runs](umamusume/refs/skill-evaluation.md#hint-levels-in-completed-runs).

- **Game rules.** The discount table (0, 10, 20, 30, 35 and 40% at levels 0 to 5) and rounding down;
  levels from several sources add up to 5; the ◎ form takes the white form's level; a gold form has
  its own, and its white and ◎ prerequisites are bought first at theirs. Run 1's Learn screen and its
  whole spend (2,774 of 2,803) reproduce these exactly (`tests/calibration.test.ts`).
- **Levels from data.** A training pickup adds one level plus the card's Hint Levels effect, and the
  pickups follow the Poisson count the availability already uses; a card or trainee event gives the
  level GameTora lists ("+1/+3" counts each half the time). 48 of the 51 card hints in the real runs
  fit these two rules; the pickup rule is an approximation, and three of Maruzensky's level-1 hints
  remain unexplained.
- **Levels from records.** The Grandmasters goddess choice gives its gold skill at 3 and its white
  skill at 1 together, as every logged Grandmasters run shows. Our Grand Concert's completion gives
  the gold skill at 3, as calibration run 6 shows, and otherwise the white skill at 1. GameTora lists
  +3 only at 22 songs and +1 at 18 to 21, so a run that stops short of 22 gets less discount than
  modeled; the one logged run does not show how often runs reach 22. The code takes
  GameTora's two finale events as exclusive by songs learned, although run 6 logged both hints and
  the records do not show where its white hint came from
  ([Our Grand Concert's completion hints](umamusume/refs/skill-evaluation.md#hint-levels-in-completed-runs)).
  Innate and awakening skills have none. Other scenario hints give 1, as GameTora lists.
- **Approximations.** Separate sources are independent; an event's or a chain's sources count once,
  at a level mixed by their chances. A gold form's white prerequisites are priced in the runs where
  the gold comes: hints that one event outcome gives together, such as the goddess choice's, come
  together, and a hint exclusive with the gold, such as the completion's white hint or a chain
  stage's white outcome, never comes with it. A family in the lineage gives one level 1 hint if
  any of its sparks activates at either inspiration event, however many activate. Level 1 is the
  lowest a hint gives, and the real runs' single 2★ activations gave 1 to max, so this understates
  discounts on skills the lineage supplies. SP valued at the reference rate stays at full price.
  That is an assumption, not a bound: any skill bought with it needs a hint, but the reference also
  values SP a run might leave unspent, and it stands for skills no modeled source supplies and buys
  without limit, so a level-1 price would displace modeled hinted skills worth between the two
  rates. No record tests it. Fast Learner is left out: its chance and size are not measured.
- **Shared outcomes decide whether, not at what level.** A shared outcome sets whether the white
  hint comes with the gold, but the white level in both states is the event's mix over all its
  white rewards. Example: an event gives the gold and the white +1 in one of two outcomes and the
  white +3 in the other, and a training pickup gives the white +4 half the time. With the gold, the
  200 SP white form costs 180 or, with the pickup, 120 (level 5): 150 on average. In the white-only
  outcome it costs 140 or 120: 130. The code mixes +1 and +3 in both states and prices both at 140
  (half 120, a quarter 180, a quarter 140), 10 SP off each way on one skill.
- **Chain finales that depend on earlier stages.** Matikanetannhauser [Machitan☆Adventure]'s stage
  3 gives It's On! +3 when both earlier stages went well, +2 when one did and +1 when neither did.
  With equally likely outcomes that is 1/4, 1/2 and 1/4; the code weights the three levels 1/3
  each, and does not tie stage 1's Ramp Up +1 (its white form, in stage 1's good outcome) to the
  +2 and +3 paths. Here neither changes the expected price: levels 1 to 3 cost 153, 136 and 119 SP,
  136 on average both ways, and the gold with its prerequisite averages 297.5 SP either way
  (272, 289, 306 and 323 over the four paths). The level spread differs, which matters only when
  other hints push the total past level 3, where the steps shrink to 5%.

Effect on the predicted rank score, as best-case skill rating: the rank score now counts these
gains at the share of the best case ([skill purchases and rating](#skill-purchases-and-rating)),
0.96 by default. With the real runs' deck and trainee and no lineage, the agendas give 14, 20,
21 and 28 races because of Seiun Sky's own goal races; the Oguri Cap calibration replays give 9, 18
and 28. Each figure is the change from discounts alone; the April unique-skill check adds 85 to each
for these trainees.

| Plan | Races | Grandmasters | Our Grand Concert |
|---|---:|---:|---:|
| Real-run deck, Seiun Sky | 14 | +436 | +462 |
| Real-run deck, Seiun Sky | 20 | +442 | +474 |
| Real-run deck, Seiun Sky | 21 | +446 | +476 |
| Real-run deck, Seiun Sky | 28 | +477 | +492 |
| Calibration deck, Oguri Cap | 9 | +417 | |
| Calibration deck, Oguri Cap | 18 | +410 | |
| Calibration deck, Oguri Cap | 28 | +426 (run 1), +370 (run 2) | +345 (run 6) |

The gain stays at 350 to 500 across race counts. At 21 races the real runs' points per SP rise from
1.60 to 1.76, about 10%. The Oguri Cap runs bought no skills, so their logged
ratings do not test the skill part.

### Repeatable deck selection

Completed searches depend on current run inputs, settings, inventory and game data. A previous
recommendation can stay visible while a worker runs, but does not seed that worker's search.
Default extra-skill ties use skill IDs; explicit user ordering is preserved. Candidate evaluation
uses a canonical card order so reversing identical deck entries cannot change event choices,
stat accumulation or sampling. Search evaluates its derived skill list; the displayed prediction
uses the user's extra-skill choices, which can change the displayed estimate after selection.

The default search explores up to 384 local candidates and screens a population of up to 3,072,
then checks promising neighbors. Only finalists receive the full evaluation. These limits improve
coverage without promising the global best. Required goals still come first; the configured
relative tolerance allows preferred skills to decide among near-ties.
Among fully evaluated decks whose chance counts as equal to the chosen one's, the deck with the
most focus-weighted stats is shown. Chances count as equal when they meet as many goal parts with
the same preferred score and differ by at most 0.1 percentage points and 0.2% of the larger chance
(`goalChanceTied()` in `src/model/goal-objective.ts`). The search steers by chance alone and applies
the rule only to the deck it returns, so stats do not change which decks it evaluates. A deck below
the preferred-skill window of the best chance qualifies only by tying with that best chance. The
same rule picks between the builder's decks with and without each linked card.
Exploration retains its strongest required-goal candidate alongside candidates favored by the
preferred-skill tradeoff, so preferred skills do not steer every path away from a promising deck.
The final comparison still uses the configured tolerance.
