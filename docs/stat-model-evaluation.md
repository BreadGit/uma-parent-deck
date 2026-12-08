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
coefficients. Pal/group SP does not receive the new starting-bond or recovery terms. This is
a conservative deployment restriction, not a newly validated hybrid model. The published
all-card comparison remains the exploratory selector's result, not a claimed improvement for
this restricted deployment. Eligible exact observations take priority over either formula.

Specialty Priority, Wit Friendship Recovery and hint attributes did not survive the stat
selector, although they did survive the SP selector. The stat regression has no active
pal/group roles, no ordinary-role observations with Event Recovery or Event Effectiveness,
and just one card with Failure Protection or Energy Cost Reduction. Minigame Effectiveness
has no qualifying examples. Those cases are marked `insufficient-data`, not evidence of no
impact. Coverage is recorded separately for stats and SP.

## Deck effects and observed references

A team-wide starting-bond bonus can change each affected card's effective starting-bond input
where that input is used by the formula.
That applies the relationship learned from ordinary starting bond. It is an approximation;
these observations do not directly test Oguri's team-wide unique. The unique must be unlocked
at the selected limit break. Effects do not change directly observed contributions.

The app continues to prefer a qualifying observation at the selected limit break. Otherwise,
it shifts a nearby observation by the model's predicted limit-break difference, or uses the
formula alone. Stored observations lack complete deck context. They may already contain a
unique's benefit. The app keeps those values as references and does not add guessed bonuses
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

A card row counts only when the card has a reference row at the limit break it was run at.

- Card stats are one factor on the reference rows, averaged over the runs that carried the
  scenario's linked card after dividing out the race scaling. The race scaling itself stays the
  fitted one: the runs at 9, 18 and 28 races follow it within 1%.
- Card skill points do not follow the race scaling, so they are a table by logged race count,
  interpolated between measured counts.
- A deck without the linked card keeps a measured share of every card's stats and skill points,
  from a run that differs from a linked run only in that card. Race counts that only unlinked
  decks reached are divided by that share to extend the skill point table.
- The Events stats are fitted per stat on every logged run of the scenario, the
  [real runs](umamusume/grandmasters-real-runs.json) included (`fit_event_stats` in
  `analysis/scenario_calibration.py`): a straight line in the logged race count, plus an offset
  for each training focus at least two runs used. The calibration and 53-race runs, with Oguri Cap
  and other decks, carry a level of their own, and the prediction is at the real runs' level. So
  they inform the change with race count, which they cover from 9 to 53 races, and the focus
  offsets come from the real runs, where one setup was run under both focuses. Without that term
  the Sprint offset took up the difference between the two groups of runs and gave Sprint 35 more
  speed than Balanced, where the paired real runs show 32 less ([the Events row](#the-events-row)).
  The fitted row is the Events row as the Training Log shows it, focus included, and carries no
  growth term: Kitasan Black's run showed none ([real runs](#real-runs)). A run without a recorded
  focus counts as Balanced; only the 53-race runs did not record theirs. Outside the fitted race
  counts (9 to 53) the row is held at the nearest end. A new run in the records enters at the next
  `npm run fit`.
- A focus logged in fewer than two runs, Stamina through run 11, gets no offset of its own: one run cannot
  separate the focus from run-to-run spread, so such runs stay out of the fit until a second one is
  logged (`npm run fit` lists them). Its Events row is the Balanced line times Our Grand Concert's
  multipliers for that focus. Under Sprint the real runs' offset is several times what Our Grand
  Concert's Sprint multipliers give, with the other sign in speed
  ([the Events row](#the-events-row)), so the Stamina row is a rough estimate, as the page says.
- The Events skill points are averaged per race count over the runs whose agenda has no race below
  G1, with those runs' mean deck Race Bonus
  ([Race Bonus and career skill points](#race-bonus-and-career-skill-points)).
- The linked card has no Our Grand Concert reference. Its rows are the user's runs normalized to
  28 races, and Fujikiseki's per-limit-break medians for the limit breaks the user did not run.

The run-to-run spread is still Our Grand Concert's. The focus does not multiply the card rows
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
skill points, career rewards, final stats and fans with the log. The Grandmasters runs are the
ones the calibration is fitted on, so that comparison guards against regressions; it is not an
accuracy estimate for a new deck or trainee. The same holds for the real runs' Events rows, which
the career stats are fitted on; their errors with each run left out of the fit are in
[the Events row](#the-events-row). The calibration runs' Events rows and final stats are compared
after taking out their own level, since the page predicts at the real runs' level. The Our Grand
Concert run is not used in any fit.

### Real runs

Twelve runs with another trainee (Seiun Sky at 4★, front runner) and 21
logged races, 24 in run 6 ([the record](umamusume/grandmasters-real-runs.json)). Their Events stats
are part of the Grandmasters career stats fit ([scenario calibration](#scenario-calibration)), so
the Events rows below are in-sample; [the Events row](#the-events-row) gives each run's error with
that run, and with its whole setup, left out of the fit. Their card rows, skill points, fans and
ratings are not part of any fit. Runs 1 to 4 share a deck with
two of the calibration deck's cards (Agnes Digital and Progenitors and Guides) and 25% Race Bonus.
Run 5 changed four cards for 63% Race Bonus. Run 6 used the first deck with three more G1 races.
Run 7 repeated the first deck and agenda with Wisdom of the Sea as a second prioritized skill.
Run 8 repeated run 4.
Run 9 used the first deck with the game's default agenda of eight G1 races, 12 logged, and bought no skills.
Run 10 used the first deck with a third trainee (Kitasan Black at 3★, front runner) on 17 G1 races and one G2, 22 logged.
Run 11 repeated run 9 and bought skills.
Run 12 used the first deck with a fourth trainee (El Condor Pasa at 4★, pace chaser) on 22 G1 races, one G2 and one G3, 28 logged.
Runs 1 to 3, 5 to 7 and 9 to 12 used the Sprint focus and runs 4 and 8 the Balanced focus. The Predicted columns are the current model's, which
`tests/calibration.test.ts` reproduces from the record. The prediction made before run 1 had no
Race Bonus rule and gave 1,659 Events skill points and 2,943 skill points. The parents' blue sparks
given to the planner match their screenshots, and the replay enters the skill sparks of both
parents and their legacy origins (35 skill families) as lineage and ranks skills with Wet
Conditions ○ as the one prioritized skill, as the runs did. The planner, given the same lineage,
would also list two lineage families for their events, which the replay leaves out. Race sparks
that hint a skill are left out: the planner has no input for them, and they activate at a third of
a white spark's rate ([base inheritance rates](umamusume/refs/umaguide-parenting.md)).
Values are speed/stamina/power/guts/wit; percentages are the prediction against the log.

| | Predicted | Run 1 | Run 2 | Run 3 |
|---|---|---|---|---|
| Logged races, wins | 21, 20.5 | 21, 21 | 21, 21 | 21, 20 |
| Final stats | 1346/581/1183/681/639 | 1351/579/1183/681/650 (-0.3%) | 1371/565/1203/733/642 (-1.9%) | 1331/618/1198/695/628 (-0.9%) |
| Card rows, summed | 402/274/572/296/202 | 400/272/565/298/198 (+0.8%) | 407/276/576/303/201 (-0.9%) | 407/276/576/303/201 (-0.9%) |
| Events row | 797/163/400/281/343 | 790/175/407/285/348 (-1.0%) | 791/151/409/282/343 (+0.4%) | 776/192/415/291/335 (-1.2%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 204/23/113/6/12 (-3.4%) | 236/29/124/56/6 (-23%) | 171/41/109/9/0 (+4.8%) |
| Stat cap increases | 64/12/42/0/0 | 70/13/46/0/4 | 68/13/46/0/2 | 61/15/41/0/5 |
| Card skill points | 1,284 | 1,204 (+6.6%) | 1,329 (-3.4%) | 1,395 (-8.0%) |
| Events skill points | 1,558 | 1,599 (-2.5%) | 1,545 (+0.9%) | 1,549 (+0.6%) |
| Skill points | 2,842 | 2,803 (+1.4%) | 2,874 (-1.1%) | 2,944 (-3.5%) |
| Fans | 543,309 | 550,238 (-1.3%) | 552,516 (-1.7%) | 536,499 (+1.3%) |
| Rating | 18,616 ± 509 | 18,723 (-0.6%) | 19,034 (-2.2%) | 18,999 (-2.0%) |

| | Predicted, Balanced | Run 4 | Run 8 |
|---|---|---|---|
| Logged races, wins | 21, 20.5 | 21, 21 | 21, 20 |
| Final stats | 1356/631/1171/623/609 | 1365/645/1138/628/612 (0.0%) | 1359/597/1212/621/604 (-0.1%) |
| Card rows, summed | 402/274/572/296/202 | 407/276/576/303/201 (-0.9%) | 407/276/576/303/201 (-0.9%) |
| Events row | 817/213/386/224/314 | 835/243/355/233/317 (-1.5%) | 800/183/417/215/311 (+1.5%) |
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
| Final stats | 1345/599/1097/652/631 | 1336/592/1118/633/642 (+0.1%) |
| Card rows, summed | 402/292/484/267/195 | 406/295/493/268/193 (-0.9%) |
| Events row | 797/163/400/281/343 | 788/159/409/273/356 (-0.1%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 171/29/118/0/1 (+8.5%) |
| Stat cap increases | 64/12/42/0/0 | 64/12/43/0/0 |
| Card skill points | 1,072 | 1,102 (-2.7%) |
| Events skill points | 1,919 | 1,862 (+3.1%) |
| Skill points | 2,991 | 2,964 (+0.9%) |
| Fans | 676,508 | 684,938 (-1.2%) |
| Rating | 18,091 ± 509 | 17,732 (+2.0%) |

| | Predicted, three more races | Run 6 |
|---|---|---|
| Logged races, wins | 24, 23.2 | 24, 23 |
| Final stats | 1320/566/1144/662/618 | 1320/572/1152/720/634 (-2.0%) |
| Card rows, summed | 379/258/538/279/190 | 386/260/545/286/190 (-1.4%) |
| Events row | 769/164/392/281/335 | 799/153/364/342/322 (-2.0%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 147/50/145/0/30 (-7.0%) |
| Stat cap increases | 64/12/42/0/0 | 61/16/42/0/4 |
| Card skill points | 1,240 | 1,265 (-2.0%) |
| Events skill points | 1,728 | 1,701 (+1.6%) |
| Skill points | 2,968 | 2,966 (+0.1%) |
| Fans | 604,300 | 599,698 (+0.8%) |
| Rating | 18,116 ± 509 | 17,857 (+1.5%) |

| | Predicted | Run 7 |
|---|---|---|
| Logged races, wins | 21, 20.5 | 21, 21 |
| Final stats | 1346/581/1183/681/639 | 1337/570/1158/653/643 (+1.6%) |
| Card rows, summed | 402/274/572/296/202 | 407/276/576/303/201 (-0.9%) |
| Events row | 797/163/400/281/343 | 784/165/384/242/350 (+3.1%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 175/20/100/16/0 (+11%) |
| Stat cap increases | 64/12/42/0/0 | 69/14/40/0/3 |
| Card skill points | 1,284 | 1,367 (-6.1%) |
| Events skill points | 1,558 | 1,604 (-2.9%) |
| Skill points | 2,842 | 2,971 (-4.3%) |
| Fans | 543,309 | 552,199 (-1.6%) |
| Rating | 18,616 ± 509 | 18,148 (+2.6%) |

| | Predicted, eight G1 races | Run 9 | Run 11 |
|---|---|---|---|
| Logged races, wins | 12, 12.0 | 12, 12 | 12, 12 |
| Final stats | 1424/626/1254/735/700 | 1427/624/1261/708/692 (+0.6%) | 1429/614/1260/745/687 (+0.1%) |
| Card rows, summed | 474/323/673/349/238 | 475/321/672/353/234 (+0.1%) | 475/321/672/353/234 (+0.1%) |
| Events row | 882/160/422/283/369 | 887/153/426/263/366 (+1.0%) | 907/147/430/300/361 (-1.4%) |
| Stat cap increases | 64/12/42/0/0 | 68/15/44/0/2 | 68/15/42/0/2 |
| Card skill points | 1,527 | 1,604 (-4.8%) | 1,581 (-3.4%) |
| Events skill points | 1,132 | 1,087 (+4.1%) | 1,167 (-3.0%) |
| Skill points | 2,660 | 2,691 (-1.2%) | 2,748 (-3.2%) |
| Fans | 357,667 | 359,071 (-0.4%) | 359,071 (-0.4%) |
| Stat score | 14,478 | 14,437 (+0.3%) | 14,528 (-0.3%) |
| Rating | 20,232 ± 511 | no skills bought | 20,972 (-3.5%) |

| | Predicted, Kitasan Black | Run 10 |
|---|---|---|
| Logged races, wins | 22, 21.5 | 22, 21 |
| Final stats | 1331/567/1152/669/628 | 1331/587/1150/642/656 (-0.4%) |
| Card rows, summed | 395/269/560/290/198 | 400/272/565/298/198 (-1.2%) |
| Events row | 788/163/397/281/341 | 786/165/386/258/350 (+1.3%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 180/50/120/0/20 (-6.5%) |
| Stat cap increases | 64/12/42/0/0 | 69/16/40/0/3 |
| Card skill points | 1,269 | 1,329 (-4.5%) |
| Events skill points | 1,615 | 1,561 (+3.5%) |
| Skill points | 2,884 | 2,890 (-0.2%) |
| Fans | 551,875 | 549,764 (+0.4%) |
| Rating | 18,069 ± 511 | 17,949 (+0.7%) |

| | Predicted, El Condor Pasa | Run 12 |
|---|---|---|
| Logged races, wins | 28, 27.8 | 28, 27 |
| Final stats | 1279/524/1097/655/609 | 1272/517/1184/646/625 (-1.9%) |
| Card rows, summed | 347/236/493/255/175 | 349/237/491/260/173 (-0.3%) |
| Events row | 728/164/394/279/327 | 703/153/472/270/345 (-2.6%) |
| Inspiration line, with the spark allowance | 183/35/116/11/1 | 192/38/127/6/0 (-4.7%) |
| Stat cap increases | 64/12/42/0/0 | 69/16/47/0/8 |
| Card skill points | 1,181 | 1,120 (+5.4%) |
| Events skill points | 1,954 | 1,960 (-0.3%) |
| Skill points | 3,135 | 3,080 (+1.8%) |
| Fans | 576,148 | 570,443 (+1.0%) |
| Rating | 17,221 ± 499 | 17,437 (-1.2%) |

Final stats and fans are inside the marks set before the runs (2.5% on the stat total, 2% on fans)
in all twelve. Skill points are inside the 3% mark in runs 1, 2, 4, 5, 6, 8, 9, 10 and 12, 3.5% low in run 3,
4.3% low in run 7 and 3.2% low in run 11, and 1.1% below the mean of the three Sprint runs with the first deck.

- Run 12 tested the high end of the race count with a fourth trainee: El Condor Pasa as a pace
  chaser on 22 G1 races, six of them on dirt, a G2 and a G3, 28 logged. Before the run entered the
  fit the model gave final stats of 1280/525/1085/656/606, an Events row of 731/165/382/280/324
  and a rating of 17,168 ± 498: speed, stamina and guts within 10 of the log, wit 19 below and
  power 99 below, 4.1 predicted standard deviations. With the run in the fit power is 87 below
  (1,097 ± 24 against 1,184), 3.6 standard deviations, all of it in the Events row: 394 against
  the 472 logged, the most power of the twelve rows, where the card rows are within 5 a stat. The
  test holds this run's power to 4 standard deviations on the final stat and to 95 on the Events
  row.
- Her own events may account for the power, which is not tested: the stat rewards of a trainee's
  events in `data/characters.json`, averaged over each event's choices, hold 111 power for El
  Condor Pasa, 51 for Seiun Sky and 39 for Kitasan Black, and the model does not read them.
- Run 12's skill points are 1.8% high, its Events skill points 0.3% low and its fans 1.0% high.
- Run 12 is rated 17,437 against 17,221 ± 499 predicted, 0.4 standard deviations low. The stat
  score is 506 above the predicted 11,067, and the 21 other skills are worth 5,014 against 5,304
  predicted, 0.91 of the best case for the setup.
- Run 11 repeated run 9. The two Events rows average 897/150/428/282/364; the career stats give
  882/160/422/283/369 at 12 races under Sprint, and 876/163/419/284/371 with both runs left out of
  the fit ([the Events row](#the-events-row)). The test holds a run under 18 races to 5% on Events
  skill points.
- Run 11's Events skill points are 3.0% low where run 9's were 4.1% high; the mean of the two,
  1,127, is 0.4% below the predicted 1,132. Its card rows and fans equal run 9's.
- Run 10 changed the trainee and kept the deck, focus and parents: Kitasan Black, with speed 20%
  and stamina 10% growth where Seiun Sky has stamina 10% and wit 20%. The final stat total, skill
  points and fans are within 0.4% of the prediction. Her card rows, summed, equal run 1's in every
  cell, and her Events row is inside the range of the four Sprint runs with this deck at 21 races in
  every stat ([run 10](umamusume/refs/independent-training-scenarios.md#run-10-another-trainee)).
  The growth factor fitted on Our Grand Concert, 0.31, gave her 45 more speed and 21 less wit than
  Seiun Sky at 22 races; her logged row has 1 more speed and 6 more wit than the mean of those four
  runs, whose standard deviation in the two is 7 and 7. So the Grandmasters career stats have no growth term, and the test checks that both
  trainees get the same Events row.
- Run 10's unique skill reached Lvl 4, the level predicted for a 3★ trainee.
- Run 9 tested the low end of the race count: the first deck and focus with eight G1 races, 12
  logged. The card rows, summed, are within 0.1% of the prediction, and the final stat total and
  fans within 0.8%. Events skill points are 4.1% high, outside their 4% mark. The run bought no
  skills, so its
  rating, 15,287, is its stat score and the unique skill alone.
- Runs 9 and 11 with the six runs of this deck at 21 races give 48.8 Events skill points a race,
  39.0 before the bonus, and run 6 with the runs at 21 gave 38.4; the rule's 45.3 is above both.
  From 12 to 24 races the log rises 47.8 a race and the prediction 49.7. Run 9 alone gave 53.2 a
  race, 42.6 before the bonus.
- Run 8 repeated run 4 and the two Balanced Events rows differ by stat more than the Sprint rows
  do: 835/243/355/233/317 and 800/183/417/215/311, 60 apart in stamina and 62 in power, against a
  Sprint standard deviation of 21 and 4. Run 8's stamina is inside the Sprint runs' range and
  its power 2 above it.
- Run 8's Events row totals 1,926 with the Sun's goddess, so run 7's 1,925 is inside what the
  Sun's runs log.
- The six runs with the first deck and the 17-G1 agenda logged 2,803 to 2,971 skill points, with a
  mean of 2,889 and a standard deviation of 63, or 2.2%. The prediction, 2,842, is 1.6% below the
  mean.
- Run 7 repeated the setup of runs 1 to 3 with one change, Wisdom of the Sea as a second
  prioritized skill, so its prediction is theirs. Its 2,971 skill points are the most of the five
  runs with this deck and agenda, which span 2,803 to 2,971 with a standard deviation of 70, or
  2.4%. The prediction, 2,842, is 1.6% below their mean of 2,887; the test holds one run's skill
  points to 5%.
- Run 7's Events row totals 1,925, the first outside 1,976 to 2,009, with guts 242 against 282 to
  291 in the three Sprint runs it repeats. The prediction's total, 1,984, is 3.1% above it, the
  widest miss in the Events row's total of the eleven. Whether the goddess choice moved guts is
  not known from one run.

- Run 6 tested the race count: the first deck and focus with three more G1 races, 24 logged. The
  prediction was saved before the run. Against the mean of runs 1 to 4 the log moved the way the
  model moves and by a little less: card stats 88 lower where the model takes 103, Events skill
  points 144 higher where it adds 170, fans 52,198 higher where it adds 60,991. The test holds
  each of the three changes to within 25%. The Events skill points give 38.4 a race before the
  bonus, with about 9 either side, the second pair to read near 38 against the 45.3 the rule uses.
- Run 6's card rows are 1.4% above the prediction, each card by 1 to 7 in a stat, against 0.9% in
  runs 2 to 5; the test's mark on the card total for a real run is 1.5%.
- Run 6's Events row did not lose the speed the career stats take for more races. They lower the
  row from 797/163/400/281/343 at 21 races to 769/164/392/281/335 at 24. The log went from the
  Sprint mean of 786/173/410/286/342 to 799/153/364/342/322: speed 13 higher where the fit takes
  28, guts 56 higher where it takes none, power 46 lower where it takes 8. The row's total, 1,980,
  is inside the 1,976 to 2,009 of the five runs at 21 races, where the fit lowers it by 43. Final
  speed equals the prediction and final guts is 1.8 standard deviations above it. This rests
  on one run.

- Run 5 tested the Race Bonus rule on a deck built for it. The prediction was saved before the
  run. With 38 points more Race Bonus on the same agenda, the Events row logged 305 more skill
  points than the mean of runs 1 to 4, where the rule adds 361 and no rule adds none. Its Events
  skill points are 3.1% above the log, outside the 3% mark. Runs 1 to 4, with nothing changed,
  have a standard deviation of 29, or 1.9%, so one run cannot hold a 3% mark with a correct
  model; the test holds each run to 4% and the added skill points to within 25% of the 305. The
  pair gives 38 skill points a race before the bonus, with about 4 either side, against the 45.3
  the rule uses.
- Every card row of run 5 is within 4 of the prediction in each stat, including the four cards
  with no real run before it, and card skill points are 2% to 3% low on each card.
- Run 5's Events row repeats the first deck's Sprint rows by stat, within 13 of the career stats
  in each, so the deck change showed no effect on the Events stats.
- Card skill points are one factor per run. With nothing changed, the six cards together logged
  1,204, 1,329 and 1,395, each card moving by the same share, and the prediction is 1.9% below their
  mean. Run 4 logged 1,308. A single run can therefore miss the 3% skill point mark with a correct model; the test holds
  each run to 4% and the mean of the three to 2%.
- Events skill points are within 2.5% in all four. Before the Race Bonus rule
  ([Race Bonus and career skill points](#race-bonus-and-career-skill-points)) the prediction was
  3.8% to 7.4% high: the deck had 25% Race Bonus against the calibration decks' 35% to 38%.
- The focus moves only the Events row. The card rows of runs 4 and 8 equal those of runs 2 and 3
  in every cell, so the planner leaves the card rows of a Grandmasters run unchanged by the focus.
  Our Grand Concert's Sprint multipliers moved them +3/-21/+16/+15/+7 at 21 races, and the final
  stamina of the four Sprint runs at 21 races with the first deck was 560 predicted against 579,
  565, 618 and 570 logged; it is 581 without them. Over the eleven runs the mean final stat error
  went from 0/-17/+5/+9/+2 to -2/+1/-5/-3/-4, and the widest from 2.1 to 1.8 predicted standard
  deviations, so the test holds each final stat to two. The three Sprint
  Events rows have a standard deviation of 8/21/4/5/7; the three calibration runs at 28 races,
  Balanced with a different fifth card each, logged speed from 618 to 677 and power from 367 to 456.
- The final stats of the three Sprint runs spread less than the predicted standard deviations: 20/27/10/27/11
  logged against 22/40/21/33/23. The Inspiration line itself totalled 358, 451 and 330. Run 2
  activated the Our Grand Concert 2★ scenario spark at both events and logged 56 guts against an
  allowance of 11; its final guts was 1.6 standard deviations above the prediction, with its
  Events row's guts within 1 of the career stats'.
- The rating is 107 low in run 1, 418 and 383 low in runs 2 and 3, and 113 high in run 4. By the
  planner's stat score the logged stats are worth 12,674, 13,120, 12,678 and 12,421 against 12,601
  predicted under Sprint and 12,494 under Balanced, so stats are 73 low, 519 low, 77 low and 73 high. That
  leaves 6,049, 5,914, 6,321 and 5,975 for skills, the unique skill included, against 6,013
  predicted under either focus: off by -36, +99, -308 and +38, -52 on average. The prediction takes
  96% of a best case that spends all its SP on skills its sources supply, none at the reference
  rate ([skill purchases and rating](#skill-purchases-and-rating)). The test holds each of the five
  runs of this setup, run 8 included, to twice the spread of their logged skill parts (199, so 398)
  and their mean to twice its standard error (178); the runs share every input to the skill part, so
  that spread is what the model cannot predict. Priced at full price, the best case is about 570
  lower, and the test fails.
- Run 5, the one run with the other deck, is rated 359 high. Its stats are worth 11,952 against
  11,973 predicted, 21 high, and its skill part is 5,780 against 6,107, 327 high. The run bought 4,930 of rating with 2,920 skill points, 1.69 a point,
  where run 1 bought 5,199 with 2,774, 1.87 a point; the estimate lowers the second deck's rate by
  less than that.
- Run 6, the first deck with three more races, is rated 259 high. Its stats are worth 12,226
  against 11,918 predicted, 308 low, and its skill part is 5,631 against 6,196, 565 high, or 10%.
  It bought 4,781 of rating with 2,924 skill points, 1.64 a point, with Standard Distance, Firm
  Conditions, Spring Runner and Outer Post Proficiency each taken to ◎. The hint prices of what it
  bought add up to the 2,924 exactly, as in runs 1 and 5. The test holds a deck, agenda or
  prioritized list run once to 12% of its logged skill part; run 11 is the widest at 10.7%.
- Run 7, the first deck with Wisdom of the Sea prioritized, is rated 468 high, the highest of the
  ten that bought skills. Its stats are worth 12,227 against 12,601 predicted, 374 high, the widest
  stat-score miss above the log of the eleven, and its skill part is 5,921 against 6,013, 92 high. It
  bought 5,071 of rating with 2,957 skill points, 1.71 a point, and the hint prices of what it
  bought add up to the 2,957 exactly.
- Run 8, run 4's setup again, is rated 514 low, 1.0 predicted standard deviations. Its stats are
  worth 12,681 against 12,494 predicted, 187 low, and its skill part is 6,342 against 6,013, 329
  low. The hint prices of what it bought add up to 2,849 of its 2,898 skill points, for 5,492 of
  rating, 1.93 a point.
- Run 10, the first deck with Kitasan Black at 3★, is rated 120 high. Its stats are worth 12,173
  against 12,134 predicted, 39 low, and its skill part is 5,776 against 5,906, 130 high. The hint
  prices of what it bought add up to the 2,867 skill points it spent exactly, for 5,096 of rating,
  1.78 a point.
- Run 11, run 9's eight G1 races with skills bought, is rated 740 low, 1.4 predicted standard
  deviations. Its stats are worth 14,528 against 14,478 predicted, 50 low, and its skill part is 6,444 against 5,752, 692 low. The hint prices
  of what it bought add up to the 2,747 skill points it spent exactly, for 5,594 of rating, 2.04 a
  point, the highest rate of the runs priced. It holds Divine Speed and Breakaway Scheme.
- Over the ten runs that bought skills the skill part is predicted 11 low on average, above the log
  in six, with a standard deviation of 357 between runs, and the stat score 78 low on average, above
  the log in three, so the rating is between 740 low and 468 high, 84 low on average, with a standard
  deviation of 410. Eight of the ten are within one predicted standard deviation of the rating; run
  8 is at 1.0 and run 11 at 1.4. Before the career stats were fitted on these runs the stat score was 223
  low on average and offset most of the skill part's excess; before the share of the best case the
  skill part was 204 high and the rating 131 high on average, with a standard deviation of 414.
- What the skill part gets wrong is the choice of skills, not their ratings: every skill the runs
  bought has a rating, and each logged rating is exactly its stat score, unique skill and bought
  skills' ratings
  ([unique skill level and the rating](umamusume/refs/independent-training-scenarios.md#unique-skill-level-and-the-rating)).
  The estimate does not buy Divine Speed, the evolved skill runs 3, 4 and 11 hold (Breakaway Scheme), or
  anything Fast Learner made affordable in run 3
  ([Fast Learner](umamusume/refs/skill-evaluation.md#hint-levels-in-completed-runs)), and its best
  case still rates its purchases 166 above those of runs 1 to 4 on average. Run 3, the only one of the four it falls
  short of, is the one with all three; it also falls short of runs 8 and 11.
  Before the rank estimate expected the April unique-skill check, priced skills at their hint
  levels ([hint discounts in the rank estimate](#hint-discounts-in-the-rank-estimate)) and the
  replay entered the lineage, it predicted 17,826, with 5,325 for skills. The lineage and prioritized
  skill add 156 to the skill part.

### The Events row

`npm run fit` fits the Grandmasters career stats on the logged runs
([scenario calibration](#scenario-calibration)) and prints the fitted rows at 9, 18, 28 and 53
races for each focus, the calibration runs' level and any run left out. Through run 11 that is 17
runs: 8 Balanced (calibration runs 1, 2, 3 and 5, the two 53-race runs, and real runs 4 and 8) and
9 Sprint (the other real runs). Each stat has four numbers: the real runs' level, the change a
race, the Sprint offset and the calibration runs' level. Leaving one run out moves its own
prediction by at most 31 in a stat, in runs 4 and 8, the only real Balanced runs: without one of
them the other alone sets the Balanced level.

The table gives each real run's Events row error, predicted minus logged, by stat, with the total's
error in brackets. Before is the model this fit replaced: rows interpolated by race count between
the calibration runs' means, the trainee's growth applied at 0.31, and Our Grand Concert's focus
multipliers; it used none of the real runs. Run left out refits without that run; setup left out
refits without every run of its setup and focus (runs 1 to 3, runs 4 and 8, runs 9 and 11; the
others are alone in theirs).

| Run | Races, focus | Logged | Before | After, in sample | After, run left out | After, setup left out |
|---|---|---|---|---|---|---|
| 1 | 21, Sprint | 790/175/407/285/348 | -49/+34/-3/-56/+16 (-2.9%) | +7/-12/-7/-4/-5 (-1.0%) | +8/-14/-8/-4/-5 (-1.1%) | +13/-17/-13/-6/-4 (-1.3%) |
| 2 | 21, Sprint | 791/151/409/282/343 | -50/+58/-5/-53/+21 (-1.5%) | +6/+12/-9/-1/0 (+0.4%) | +7/+13/-11/-1/+1 (+0.5%) | +12/+7/-15/-3/+1 (+0.1%) |
| 3 | 21, Sprint | 776/192/415/291/335 | -35/+17/-11/-62/+29 (-3.1%) | +21/-29/-15/-10/+8 (-1.2%) | +24/-33/-17/-11/+10 (-1.4%) | +27/-34/-21/-12/+9 (-1.5%) |
| 4 | 21, Balanced | 835/243/355/233/317 | -100/-16/+38/-15/+35 (-2.9%) | -18/-30/+31/-9/-3 (-1.4%) | -35/-60/+62/-18/-6 (-2.9%) | -100/-16/+52/-1/-1 (-3.3%) |
| 5 | 21, Sprint | 788/159/409/273/356 | -47/+50/-5/-44/+8 (-1.9%) | +9/+4/-9/+8/-13 (0.0%) | +11/+4/-11/+10/-14 (0.0%) | +11/+4/-11/+10/-14 (0.0%) |
| 6 | 24, Sprint | 799/153/364/342/322 | -112/+63/+36/-86/+23 (-3.9%) | -30/+11/+28/-61/+13 (-2.0%) | -34/+12/+32/-70/+15 (-2.2%) | -34/+12/+32/-70/+15 (-2.2%) |
| 7 | 21, Sprint | 784/165/384/242/350 | -43/+44/+20/-13/+14 (+1.1%) | +13/-2/+16/+39/-7 (+3.1%) | +15/-3/+17/+44/-7 (+3.5%) | +15/-3/+17/+44/-7 (+3.5%) |
| 8 | 21, Balanced | 800/183/417/215/311 | -65/+44/-24/+3/+41 (-0.1%) | +17/+30/-31/+9/+3 (+1.5%) | +35/+60/-62/+18/+6 (+3.0%) | -65/+44/-10/+17/+5 (-0.5%) |
| 9 | 12, Sprint | 887/153/426/263/366 | -109/+59/-5/-43/+8 (-4.3%) | -5/+7/-4/+20/+3 (+1.0%) | -6/+8/-5/+24/+3 (+1.1%) | -11/+10/-7/+21/+5 (+0.9%) |
| 10 | 22, Sprint | 786/165/386/258/350 | -18/+47/+16/-20/-13 (+0.6%) | +2/-2/+11/+23/-9 (+1.3%) | +2/-2/+13/+26/-11 (+1.5%) | +2/-2/+13/+26/-11 (+1.5%) |
| 11 | 12, Sprint | 907/147/430/300/361 | -129/+65/-9/-80/+13 (-6.5%) | -25/+13/-8/-17/+8 (-1.4%) | -29/+15/-10/-19/+9 (-1.6%) | -31/+16/-11/-16/+10 (-1.5%) |

Over the eleven runs the root mean square error by stat and of the total is:

| | Speed/stamina/power/guts/wit | Total |
|---|---|---|
| Before | 78/48/20/51/23 | 65 |
| After, in sample | 16/17/18/25/8 | 30 |
| After, run left out | 22/29/30/29/9 | 39 |
| After, setup left out | 40/20/22/28/9 | 37 |

- Before, every Sprint run had too little speed and guts and too much stamina; over the eleven
  runs the mean error was -69/+42/+4/-43/+18. After, it is 0 in every stat in sample, the real runs
  setting the level, and -15/+2/+2/+1/+1 with each setup left out.
- With both 12-race runs left out, the row at 12 races misses run 9 by -11/+10/-7/+21/+5. The
  change with race count comes mostly from the calibration runs at 9 to 53 races, and the 12-race
  runs agree with it.
- The two 53-race runs set the far end of the line, though their agendas had G2 and G3 races and
  their focus was not recorded. Without them the fitted range would end at 28 races, so the row
  would stop changing there, and guts would rise 2.7 a race instead of falling 0.2, 35 lower at 9
  races.
- The calibration runs, with Oguri Cap and other decks, sit -82/+14/+21/+8/+2 from the real runs'
  level at the same race count and focus. Without that term the two groups shared one level, the
  Sprint offset took up their difference, and Sprint got 35 more speed than Balanced.
- With both Balanced real runs left out, no real run separates the real runs' level from the
  Sprint offset, so the fit falls back to one level for every run, and misses run 4's speed by 100
  and run 8's by 65. Runs 4 and 8 differ from each other more than the Sprint runs do
  ([real runs](#real-runs)), so a third Balanced run would firm up that level.
- The Sprint offset the runs fit is -20/-50/+14/+57/+29 on the Balanced line. The real runs with
  one trainee at 21 races differ by -32/-45/+19/+51/+32, Sprint against Balanced. Our Grand
  Concert's Sprint multipliers move the Balanced row at 21 races by +7/-17/+11/+11/+11. The fitted
  offset is 3.0 times that in stamina, 5.1 in guts, 2.8 in wit and 1.3 in power, and has the other
  sign in speed.
- The growth rates: Our Grand Concert's workbook runs favour a factor above zero
  ([workbook run calibration](#workbook-run-calibration)), and the
  [umaguide independent training page](umamusume/refs/umaguide-independent-training.md) says event
  stats depend on the trainee's growth bonuses. Run 10 shows no such effect in Grandmasters (above).

The stat score of the final stats (`statScore`, as the rating counts it) against the logged one, before
and after; the after column uses this fit, so it is in sample for the Events row. The last column
also leaves the card rows without the focus multipliers ([real runs](#real-runs)), as the planner
now does; it differs from After only under Sprint:

| Run | Logged stat score | Before | After | After, card rows without focus |
|---|---|---|---|---|
| 1 | 12,674 | 12,501 (-173) | 12,714 (+40) | 12,601 (-73) |
| 2 | 13,120 | 12,501 (-619) | 12,714 (-406) | 12,601 (-519) |
| 3 | 12,678 | 12,501 (-177) | 12,714 (+36) | 12,601 (-77) |
| 4 | 12,421 | 12,285 (-136) | 12,494 (+73) | 12,494 (+73) |
| 5 | 11,952 | 11,865 (-87) | 12,067 (+115) | 11,973 (+21) |
| 6 | 12,226 | 11,817 (-409) | 12,037 (-189) | 11,918 (-308) |
| 7 | 12,227 | 12,501 (+274) | 12,714 (+487) | 12,601 (+374) |
| 8 | 12,681 | 12,285 (-396) | 12,494 (-187) | 12,494 (-187) |
| 9 | 14,437 | 14,010 (-427) | 14,589 (+152) | 14,478 (+41) |
| 10 | 12,173 | 12,189 (+16) | 12,259 (+86) | 12,134 (-39) |
| 11 | 14,528 | 14,010 (-518) | 14,589 (+61) | 14,478 (-50) |

Over the eleven runs the stat score was 241 low on average, with a standard deviation of 261 between
runs; after this fit it was 24 high, with 228, and with the card rows left without the focus it is
68 low, with 226.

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
for its setup and prioritized list (`replayReal` in `tests/calibration.test.ts`). Through run 11
that is 0.967, 0.942, 1.017, 0.953, 0.900, 0.859, 0.943, 1.021, 0.936 and 1.096 for runs 1 to 8, 10
and 11, mean 0.963, so 0.96; run 9 bought no skills. The test recomputes the count, mean and range
from the record and fails when the setting's source figures differ. The runs bought skills for their
races as well as for rating, and the estimate misses skills they held
([real runs](#real-runs)), so the share holds both on average. It does not change which skills the
estimate buys. After it the logged skill parts miss the prediction by 11 on average, with a
standard deviation of 357 over the ten runs and a root mean square of 339, against the 400 the
skill-score spread setting assumes, so that setting stays.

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
