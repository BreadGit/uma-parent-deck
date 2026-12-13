# Independent training across scenarios

How a support card's logged contribution in independent training differs between scenarios, and
with or without the scenario-link card. Retrieved 2026-12-03, two days after Grandmasters: Legacies
Immortal reached Global ([content period](global-content-period.md)).

## Sources

- Fujikiseki's [independent-training insights](https://fujikiseki.app/training-data/insights)
  (formerly fujikiseki.xyz): 1,150 submitted runs collected 2026-07-25 to 2026-12-02, filterable by
  scenario, pal count and race count. The page says "Collection has wound down, so this is the
  finished set rather than a running total" and "84% of the runs here are Our Grand Concert, so
  everything else is thin." The filtered pages are saved compressed in
  [fujikiseki-scenarios-2026-12-03](../fujikiseki-scenarios-2026-12-03/), with every card row
  extracted to `cards.json` there. A row is one card at one limit break: run count, then the median
  and mean of each stat contribution, skill points, card level and races run.
- Two user runs in Grandmasters at 53 races without the scenario card:
  [grandmasters-independent-training-runs.json](../grandmasters-independent-training-runs.json).
- JP guides to 自主トレ育成. [神ゲー攻略](https://kamigame.jp/umamusume/page/429951462450165905.html)
  (updated 2026-07-20): 「自主トレ中は各シナリオのシナリオリンク枠が無いと仕上がりが悪化する可能性が高い」.
  [ウィングオブハート](https://wingofheart.hatenablog.com/entry/2026/07/01/210701) (2026-07-01): the run
  follows 「シナリオとはあまり関係ない独自の方式」 while 「一応、育成シナリオ毎のギミックを使用してはいる」.
  uma.guide's [saved guide](umaguide-independent-training.md) calls the scenario-linked card mandatory.

The older-scenario runs were submitted in the same months as the Grand Concert runs, so they use the
same card pool. Fujikiseki does not say which server a run comes from; the dates imply Global.

## Same card, same limit break, other scenario

Each ratio compares a card row in the scenario view with the same card and limit break in the Our
Grand Concert view, where both rows have the same card level and median race counts within one
race, and the Grand Concert row has at least 10 runs. "Card stats" is the sum of the five stat
contributions.

| Scenario | Pairs | Card stats, median ratio (range) | Skill points, median ratio (range) | Runs in scenario |
|---|---:|---|---|---:|
| URA Finals | 17 | 0.80 (0.74 to 1.00) | 0.64 (0.59 to 0.71) | 50 |
| Trackblazer | 15 | 0.82 (0.75 to 0.97) | 0.61 (0.59 to 0.64) | 21 |
| Unity Cup | 26 | 0.94 (0.64 to 0.98) | 0.78 (0.55 to 0.90) | 103 |
| Grand Masters | 11 | 0.98 (0.92 to 1.01) | 0.90 (0.88 to 0.93) | 8 |

Grand Masters rows, as speed/stamina/power/guts/wit and skill points:

| Card, limit break | Grand Masters (runs) | Our Grand Concert (runs) |
|---|---|---|
| Agnes Tachyon [Q≠0], LB4 | 116/20/44/20/20, 264 (1) | 114/20/43/20/20, 297 (350) |
| Tamamo Cross [Split the Sky, White Lightning!], LB4 | 24/139/24/53/24, 171 (1) | 25/140/25/53/25, 193 (87) |
| Winning Ticket [Dreams Do Come True!], LB4 | 22/50/89/22/22, 171 (1) | 22/50/89/22/22, 191.5 (30) |
| Marvelous Sunday [Dazzling Day in the Snow], LB4 | 19/88/97/19/19, 129 (6) | 20/89/99/20/20, 143 (612) |

In every scenario the off-stat value stays near the Grand Concert value and the primary and
secondary stats carry most of the difference.

Which cards the compared runs carried:

- Grand Masters: all 8 runs had Progenitors and Guides, and 7 had Light Hello SSR.
- Our Grand Concert: 943 of 958 runs had Light Hello SSR.
- Unity Cup: 65 of 103 runs had Riko Kashimoto SSR, its linked card, and 35 had Light Hello SSR.
- Trackblazer has no linked card. 12 of its 21 runs had Light Hello SSR.
- URA Finals: 6 of 50 runs had Aoi Kiryuin, its linked card, and 21 had Riko Kashimoto SSR.

Whole-run medians from the page's scenario table (decks differ between scenarios):

| Scenario | Runs | Skill hints | Skill points | Stat total | Sparks | Races |
|---|---:|---:|---:|---:|---:|---:|
| Our Grand Concert | 958 | 35 | 3,750 | 4,160 | 8 | 28 |
| Unity Cup | 103 | 46 | 3,234 | 3,652 | 8 | 28 |
| URA Finals | 50 | 31 | 2,358 | 3,338 | 11 | 28 |
| Trackblazer | 21 | 30 | 2,723 | 3,524 | 6 | 29 |
| Grand Masters | 8 | 50 | 3,397 | 4,031 | 18 | 28 |

## Without a pal or scenario card

The "No Pal" filter leaves 3 Our Grand Concert runs and 7 Unity Cup runs. The user's two
Grandmasters runs had no pal, group or scenario card.

| Card, LB4 | Condition | Races | Contribution, skill points (runs) |
|---|---|---:|---|
| Admire Vega [Aim for the Brightest] | Our Grand Concert, all runs | 42.5 | 37.5/15.5/35.5/60.5/15.5, 106 (18) |
| Admire Vega [Aim for the Brightest] | Our Grand Concert, no pal | 43 | 25/10/24/40/10, 71 (3) |
| Admire Vega [Aim for the Brightest] | Grandmasters, no pal (user) | 53 | 16/7/15/26/7, 40 and 41 (2) |
| Shinko Windy [///WARNING GATE///] | Unity Cup, no pal | 44 | 49/10/21/10/10, 59 (5) |
| Shinko Windy [///WARNING GATE///] | Grandmasters, no pal (user) | 53 | 35/7/15/7/7, 45 and 47 (2) |
| Super Creek [Piece of Mind] | Unity Cup, no pal | 44 | 10/56/10/25/10, 68 (6) |
| Super Creek [Piece of Mind] | Grandmasters, no pal (user) | 53 | 7/40/7/17/7, 52 and 54 (2) |

Admire Vega's no-pal row is about two thirds of its all-runs row, and the no-pal values in Our
Grand Concert and Unity Cup agree with each other (off-stat 10 in both). The all-runs row's median
of 42.5 races does not make the two rows race-matched, though: the all-runs view includes the 3
no-pal runs, and the 15 other runs average 34.4 races (next section). The Grandmasters values at
53 races are lower again by about the share of training turns nine more races remove.

### Our Grand Concert without a pal: the whole deck

The saved [no-pal page](../fujikiseki-scenarios-2026-12-03/our-grand-concert-no-pal.html.gz) says
its 3 runs come from 1 trainer and 1 trainee outfit, all submitted 2026-07-30. All three ran the
same six cards at limit break 4 with 43 races, lost one race each, and had 60% Race Bonus. None of
the six is a pal or group card, so none is Light Hello, the scenario's linked card.

The table gives the mean of the 3 runs for each card, then that value divided by the card's Our
Grand Concert reference row in `data/stat-model.json` (28 races, Light Hello in the deck, 10 to 50
runs each) times the stat model's race scaling at 43 races, (71.7 − 43) / (71.7 − 28) = 0.657.

| Card, LB4 | No pal, 43 races (3 runs) | Reference row at 28 races | Card stats ratio | Skill points ratio |
|---|---|---|---:|---:|
| Admire Vega [Aim for the Brightest] | 24.7/10/23.7/39.7/10, 68.3 | 54/22/51/87/22, 150 | 0.697 | 0.693 |
| Marvelous Sunday [Dazzling Day in the Snow] | 9/40.7/44.7/9/9, 63.7 | 20/89/99/20/20, 140 | 0.690 | 0.693 |
| Nishino Flower [Lifting Your Spirits] | 10.7/20/43.7/10.7/10.7, 68.3 | 23/44/96/23/23, 150 | 0.698 | 0.693 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪] | 48.7/24.7/34.7/24.7/24.7, 86.7 | 108/54/77/54/54, 190 | 0.691 | 0.695 |
| Fine Motion [Wave of Gratitude] | 19/11.7/11.7/11.7/64.3, 102.3 | 42/25/25/25/142, 230 | 0.696 | 0.677 |
| Ikuno Dictus [Warm Heart, Soft Steps] | 20.7/10/19.7/39.3/10, 77.3 | none | | |

Summed over the five referenced cards, the ratios are 0.694 for card stats and 0.689 for skill
points. The medians give 0.701 and 0.715.

Two further comparisons:

- **Ikuno Dictus**, who has no reference row. The Our Grand Concert view, which has no pal filter,
  has 6 runs of her at limit break 4 with a median and mean of 43 races, 3 of them the no-pal runs. Taking those out of the view's means leaves 3 runs with a pal at
  43.0 races, averaging 148.9 card stats and 113.1 skill points against the no-pal runs' 99.7 and
  77.3: ratios of 0.670 and 0.683 at the same race count. The saved pages do not show which pal
  those 3 runs had or who submitted them.
- **Admire Vega.** Taking the 3 no-pal runs out of the 18-run view leaves 15 runs averaging 34.4
  races, 203.4 card stats and 131.4 skill points: 1.009 and 1.025 times the reference row at that
  race scaling. So Admire Vega's runs with a pal follow the race scaling up to about 34 races.

The other four referenced cards' runs with a pal, taken out of the view the same way, match their
reference rows at about 28 races: card stats 0.99 and skill points 1.00 to 1.01 times the
reference (Marvelous Sunday 609 runs, Nishino Flower 298, Matikanefukukitaru 446, Fine Motion 94).
So the shares above do not come from comparing Fujikiseki rows with rows from another source; the
step from 28 to 43 races is the larger uncertainty.

The skill points from outside the card rows show no sign of a drop without Light Hello. The page gives the 3 runs'
whole-run skill points as 4,381 (median and mean), and the six card rows sum to 466.6, which leaves
3,914 if the whole-run figure is the card rows plus the Events row. The stat model's Our Grand
Concert Events skill points, measured with a 60% Race Bonus deck at 23 and 28 races (2,225 and
2,577), give 3,632 when extended by line to 43 races. The whole-run stat total, 4,009, cannot be
split the same way, because the page does not give the trainee's base stats or the inherited stats.

## Calibration run 1: the scenario card at 28 races

The first [calibration run](../grandmasters-calibration-runs.json) used Progenitors and Guides at
limit break 0 and logged 28 races from an agenda of 25, so the three scenario races count. Against
the Our Grand Concert reference rows for the same card and limit break
(`data/stat-model.json`, 10 to 50 runs each):

| Card, LB4 | Grandmasters run 1 | Our Grand Concert reference | Card stats ratio | Skill points ratio |
|---|---|---|---:|---:|
| Shinko Windy [///WARNING GATE///] | 113/22/48/22/22, 161 | 116/23/49/23/23, 170 | 0.97 | 0.95 |
| Silence Suzuka [Winning Dream] | 22/132/22/46/22, 157 | 23/136/23/48/23, 160 | 0.96 | 0.98 |
| Agnes Digital [Digital's Recharge Station] | 23/54/119/23/23, 246 | 24/55/123/24/24, 250 | 0.97 | 0.98 |
| Fine Motion [Wave of Gratitude] | 40/23/23/23/138, 213 | 42/25/25/25/142, 230 | 0.95 | 0.93 |
| Kitasan Black [Fire at My Heels] | 83/23/61/23/23, 190 | 85/25/63/25/25, 200 | 0.96 | 0.95 |

Progenitors and Guides at limit break 0 logged 37/31/61/31/31 and 220 skill points. The Events row
was 677/228/367/247/301 with 2,086 skill points; the Our Grand Concert baseline at 28 races, with
Oguri Cap's growth rates, is 674/251/405/335/453 with 2,577. The run earned 697,548 fans.

## Calibration run 2: Light Hello in place of the scenario card

Run 2 changed only the fifth card, to Light Hello [From the Ground Up] at limit break 2, a pal card
that is not linked to Grandmasters. Same agenda, 28 races logged.

| Card, LB4 | Run 1, with Progenitors and Guides | Run 2, with Light Hello | Card stats ratio | Skill points ratio |
|---|---|---|---:|---:|
| Shinko Windy [///WARNING GATE///] | 113/22/48/22/22, 161 | 75/15/32/15/15, 107 | 0.67 | 0.66 |
| Silence Suzuka [Winning Dream] | 22/132/22/46/22, 157 | 15/88/15/31/15, 104 | 0.67 | 0.66 |
| Agnes Digital [Digital's Recharge Station] | 23/54/119/23/23, 246 | 15/36/80/15/15, 163 | 0.67 | 0.66 |
| Fine Motion [Wave of Gratitude] | 40/23/23/23/138, 213 | 27/16/16/16/92, 141 | 0.68 | 0.66 |
| Kitasan Black [Fire at My Heels] | 83/23/61/23/23, 190 | 55/16/41/16/16, 125 | 0.68 | 0.66 |

Every card logged two thirds of its run 1 row, so the scenario-linked card gives the boost and a
pal card that is not linked does not. Light Hello itself logged 13/13/13/31/13 and 221 skill
points; its Our Grand Concert reference at the same limit break is 21/21/21/47/21 and 360. The
Events row was 618/246/424/307/281 with 2,114 skill points, close to run 1's, so it does not depend
on the scenario card; the 28 more skill points go with the deck's 3 points more Race Bonus
([Race Bonus and the Events skill points](#race-bonus-and-the-events-skill-points)). The run earned
740,627 fans with 28 wins.

## Calibration run 3: the scenario card at 18 races

Run 3 repeated run 1 with an agenda of 15 races, 18 logged. Every card logged 1.23 to 1.25 times
its run 1 stats and 1.12 to 1.13 times its skill points; Progenitors and Guides logged
46/38/76/38/38 and 248. The stat model's race scaling, (71.7 − races) / (71.7 − 28), gives 1.23
at 18 races, so card stats follow it and card skill points rise more slowly.

The run earned 550,985 fans with 18 wins.

## Calibration run 5: the scenario card at 9 races

Run 5 repeated run 1 with the six career-goal races only, 9 logged. Every card logged 1.42 to 1.44
times its run 1 stats and 1.37 to 1.38 times its skill points; Progenitors and Guides logged
53/44/88/44/44 and 304. The race scaling gives 1.43 at 9 races. The Events row was
810/228/429/218/337 with 1,045 skill points. The run earned 314,086 fans with 9 wins.

## Grandmasters by race count

Runs 1, 3 and 5 share the deck, trainee and parents. The six card rows summed, against run 1:

| Races logged | Card stats | Ratio to 28 races | Race scaling, (71.7 − races) / (71.7 − 28) | Card skill points | Ratio to 28 races |
|---:|---:|---:|---:|---:|---:|
| 9 | 1,951 | 1.43 | 1.43 | 1,636 | 1.38 |
| 18 | 1,690 | 1.24 | 1.23 | 1,335 | 1.12 |
| 28 | 1,364 | 1 | 1 | 1,187 | 1 |

Card stats follow the Our Grand Concert race scaling down to 9 races. Card skill points rise more
slowly than card stats, and faster from 18 to 9 races than from 28 to 18.

The Events row. Its skill points move with the deck's Race Bonus
([Race Bonus and the Events skill points](#race-bonus-and-the-events-skill-points)). Whether its
stats depend on the deck is not tested: the two 28-race runs differ in both the fifth card and the
Race Bonus, and their stat totals are 1,820 and 1,876.

| Races logged | Run | Events row | Stat total | Skill points |
|---:|---|---|---:|---:|
| 9 | Calibration run 5 | 810/228/429/218/337 | 2,022 | 1,045 |
| 18 | Calibration run 3 | 837/213/409/193/349 | 2,001 | 1,470 |
| 28 | Calibration run 1 | 677/228/367/247/301 | 1,820 | 2,086 |
| 28 | Calibration run 2 | 618/246/424/307/281 | 1,876 | 2,114 |
| 53 | Fan run 1 | 519/177/333/145/286 | 1,460 | 3,654 |
| 53 | Fan run 2 | 356/293/325/270/162 | 1,406 | 3,700 |

Events skill points rise by 47 per race from 9 to 18 races and by 63 per race from 18 to 28 and
from 28 to 53. The Events stat total is level from 9 to 18 races and falls by about 15 per race
above 18. The 53-race agendas included G2 and G3 races, and their decks had 65% Race Bonus against
35% in runs 1, 3 and 5 and 38% in run 2.

Fans against the agenda's first-place fans in `data/races.json`, which has no debut race, at the
fan bonus the tool computes for the deck (80%, or 88% with Light Hello):

| Races logged | Run | Fans logged | Agenda races at the fan bonus | Remainder |
|---:|---|---:|---:|---:|
| 9 | Calibration run 5 | 314,086 | 173,700 | 140,386 |
| 18 | Calibration run 3 | 550,985 | 390,600 | 160,385 |
| 28 | Calibration run 1, one loss | 697,548 | 533,880 | 163,668 |
| 28 | Calibration run 2 | 740,627 | 557,608 | 183,019 |

The remainder covers the debut, the three scenario races and any other source of fans.

## Calibration run 6: the same setup in Our Grand Concert

Run 6 repeated run 2's deck, with Light Hello at limit break 2, in Our Grand Concert, where Light
Hello is the linked card. Same agenda, 28 races logged, 28 wins.

| Card | Run 6 | Reference in `data/stat-model.json` | Fujikiseki Our Grand Concert median (runs) | Grandmasters run 1 |
|---|---|---|---|---|
| Shinko Windy [///WARNING GATE///], LB4 | 116/23/49/23/23, 188 | 116/23/49/23/23, 170 | 118/23/50/23/23, 176 (149) | 113/22/48/22/22, 161 |
| Silence Suzuka [Winning Dream], LB4 | 23/136/23/48/23, 183 | 23/136/23/48/23, 160 | 23/136/23/48/23, 168 (102) | 22/132/22/46/22, 157 |
| Agnes Digital [Digital's Recharge Station], LB4 | 24/55/123/24/24, 288 | 24/55/123/24/24, 250 | 24/55/123/24/24, 271 (79) | 23/54/119/23/23, 246 |
| Fine Motion [Wave of Gratitude], LB4 | 42/25/25/25/142, 249 | 42/25/25/25/142, 230 | 41/24/24/24/139, 225 (97) | 40/23/23/23/138, 213 |
| Kitasan Black [Fire at My Heels], LB4 | 85/25/63/25/25, 221 | 85/25/63/25/25, 200 | 85/25/63/25/25, 209.5 (38) | 83/23/61/23/23, 190 |
| Light Hello [From the Ground Up], LB2 | 21/21/21/47/21, 390 | 21/21/21/47/21, 360 | 21/21/21/47/21, 359 (135) | not in the deck |

Every stat value equals the reference, so this trainee, deck and agenda reproduce the Our Grand
Concert model's card stats, and the 0.96 in run 1 belongs to Grandmasters. Card skill points are 8%
to 15% above the reference and 6% to 11% above the Fujikiseki medians. On the five shared cards
Grandmasters run 1 logged 0.96 times run 6's stats and 0.85 to 0.86 times its skill points.

The Events row was 660/200/456/309/406 with 2,255 skill points. The model's Our Grand Concert
baseline at 28 races with Oguri Cap's growth rates is 674/251/405/335/453 with 2,577. The two
Grandmasters runs at 28 races average 648/237/396/277/291 with 2,100.

Race Bonus differs between run 6's deck and the deck behind that baseline. Run 6's deck has 38%
(Shinko Windy 10, Fine Motion 10, Silence Suzuka 5, Agnes Digital 5, Kitasan Black 5, Light Hello
at limit break 2, 3). The Loopacord workbook's sample deck has 60%
([its cards](#race-bonus-and-the-events-skill-points)). Both totals are sums of the cards' Race Bonus
in `data/cards.json`.

Run 6 logged 322 fewer Events skill points than the workbook's 28-race schedule with 22 points less
Race Bonus, which fits Race Bonus multiplying each race's skill points
([Race Bonus and the Events skill points](#race-bonus-and-the-events-skill-points)). The same check
is not possible for the Events stats, which were 87 below the baseline in total: the workbook's two
schedules cannot separate a race's stat reward from what the turn would otherwise have given.

The run earned 720,816 fans; the agenda's races at the 88% fan bonus give 557,608, leaving 163,208
for the debut and the three scenario races, against 183,019 for the same deck in Grandmasters run 2.

## Grandmasters training turns and trainee events

The [calibration logs](../grandmasters-calibration-runs.json) and
[real runs](../grandmasters-real-runs.json) contain 26 Grandmasters runs with Progenitors and
Guides. Their integer card stats are consistent with a fixed rate per stat, card and limit break
multiplied by 76 minus logged races and rounded down. Calibration run 1 and real runs 1, 12,
15 and 22 fit with one additional turn removed. They record Skin Outbreak or Migraine removed. Among integer
totals from 65 to 89, only 76 works across the repeated measurements, including when using
just real runs 1 to 12. The condition may coincide with a lost turn for another reason.

The [trainee event data](../../../data/characters.json) list a bonus for winning Satsuki Sho,
the Japanese Derby and Kikuka Sho in the Classic year. Kitasan Black's “Three Cheers for the
Triple Crown Festival!” lists 10 of each stat and two levels of Keeping the Lead. All nine
Kitasan runs record those wins and a level 2 hint for Keeping the Lead. Seiun Sky's “Landed
That Triple Crown!” lists 5 speed and 5 power. The logs combine event stats into a single row
and cannot establish the size of an individual reward in independent training.

[UmaLadder's Grandmasters study](https://training.umaladder.moe/quests) compares the same
players with and without Progenitors and Guides. Its roughly 49% increase in the other cards'
contributions is consistent with unlinked decks retaining about two thirds. The study compares
ratings before skill purchases. The [runs dashboard](https://training.umaladder.moe/runs#decks)
and these aggregate results do not establish final purchased ratings for comparable setups.

## Real runs: another trainee and deck at 21 races

Twelve runs made to train a parent, recorded in
[grandmasters-real-runs.json](../grandmasters-real-runs.json): Seiun Sky [Reeling in the Big One] at
4★ as a front runner in runs 1 to 9 and 11, with the same parents in each. Runs 1 to 4 used a deck with
Progenitors and Guides at limit break 0 and 25% Race Bonus; run 5 kept that card and the borrowed
card and changed the other four, for 63% Race Bonus ([run 5](#run-5-a-deck-with-63-race-bonus)).
Run 6 used the first deck and added three G1 races ([run 6](#run-6-three-more-races)).
Run 7 used the first deck and agenda and listed Wisdom of the Sea as a second prioritized skill
([run 7](#run-7-wisdom-of-the-sea-prioritized)).
Run 8 repeated run 4 ([run 8](#run-8-the-balanced-focus-repeated)).
Run 9 used the first deck with the game's default agenda of eight G1 races and bought no skills
([run 9](#run-9-the-default-agenda-of-eight-g1-races)).
Run 10 used the first deck with Kitasan Black [Gilded Shrine to Glory] at 3★ as a front runner, on
17 G1 races and one G2 ([run 10](#run-10-another-trainee)).
Run 11 repeated run 9 and bought skills ([run 11](#run-11-the-default-agenda-repeated-with-skills-bought)).
Run 12 used the first deck with El Condor Pasa [El☆Número 1] at 4★ as a pace chaser, on 22 G1
races, one G2 and one G3 ([run 12](#run-12-a-pace-chaser-on-28-races)).
Runs 1 to 3, 5 to 7 and 9 to 12 used the Sprint focus and runs 4 and 8 the Balanced focus. Runs 1 to 5, 7
and 8 entered 17 G1 races and logged 21 races each. Runs 1, 2, 4, 5 and 7 won all 21; run 3 was
second in the Yasuda Kinen and run 8 in the Mile Championship. Runs 9 and 11 logged 12 races each and won all.
Run 10 logged 22 races and was second in the Classic Mile Championship. Run 12 logged 28 races and
was second in the same race.

| | Run 1 | Run 2 | Run 3 | Run 4 |
|---|---|---|---|---|
| Final stats | 1351/579/1183/681/650 | 1371/565/1203/733/642 | 1331/618/1198/695/628 | 1365/645/1138/628/612 |
| Skill points | 2,803 | 2,874 | 2,944 | 2,843 |
| Fans | 550,238 | 552,516 | 536,499 | 550,745 |
| Rank, rating | SS, 18,723 | SS, 19,034 | SS, 18,999 | SS, 18,396 |
| Shinko Windy [Onwards, Demon Queen Lackeys!], LB4 | 75/24/70/124/24, 174 | 76/24/72/126/24, 192 | 76/24/72/126/24, 202 | 76/24/72/126/24, 189 |
| Mihono Bourbon [Pal-Assisted Training], LB4 | 24/62/129/24/24, 174 | 24/63/131/24/24, 192 | 24/63/131/24/24, 202 | 24/63/131/24/24, 189 |
| Agnes Digital [Digital's Recharge Station], LB4 | 26/62/137/26/26, 251 | 27/63/140/27/27, 278 | 27/63/140/27/27, 291 | 27/63/140/27/27, 273 |
| Maruzensky [Sentimental Flare ♪], LB4 | 112/28/73/28/28, 196 | 114/29/74/29/29, 216 | 114/29/74/29/29, 227 | 114/29/74/29/29, 213 |
| Progenitors and Guides [Chasing Eternal Glory], LB0 | 42/36/70/36/36, 225 | 43/36/72/36/36, 248 | 43/36/72/36/36, 260 | 43/36/72/36/36, 244 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪], LB4, borrowed | 121/60/86/60/60, 184 | 123/61/87/61/61, 203 | 123/61/87/61/61, 213 | 123/61/87/61/61, 200 |
| Card rows, summed | 400/272/565/298/198, 1,204 | 407/276/576/303/201, 1,329 | 407/276/576/303/201, 1,395 | 407/276/576/303/201, 1,308 |
| Events row | 790/175/407/285/348, 1,599 | 791/151/409/282/343, 1,545 | 776/192/415/291/335, 1,549 | 835/243/355/233/317, 1,535 |
| Inspiration line | 204/23/113/6/12 | 236/29/124/56/6 | 171/41/109/9/0 | 180/17/109/0/2 |
| Stat cap increases | 70/13/46/0/4 | 68/13/46/0/2 | 61/15/41/0/5 | 68/13/42/0/2 |
| Conditions | Skin Outbreak (removed) | none | Fast Learner | none shown |

- With nothing changed between the runs, the card rows move as one factor for the whole run, not
  card by card. Card stats are the same in every cell in runs 2 and 3 and 1.7% lower in run 1.
  Card skill points are 10.2% to 10.8% higher in run 2 than in run 1 on each of the six cards, and
  4.7% to 5.2% higher again in run 3. Run 1 had the Skin Outbreak condition and run 3 Fast Learner;
  the records do not show what sets either factor.
- The focus does not change the card rows. Run 4, under Balanced, logged the card stats of runs 2
  and 3 in every cell, and card skill points 1.4% to 1.8% below run 2 on each card. Its Events row
  differs from the Sprint runs by more than they differ from each other: 835/243/355/233/317 against
  a Sprint mean of 786/173/410/286/342, with nearly the same total (1,983 against 1,997). Run 8
  repeated it and logged a different row ([run 8](#run-8-the-balanced-focus-repeated)).
- Under Sprint the Events row repeated closely by stat (speed within 15, power, guts and wit within
  13, stamina within 41) and its skill points stayed within 54. Run 3's lost race left its Events
  skill points between those of the other two.
- The Inspiration line totalled 358, 451, 330 and 308. Run 2 activated the Our Grand Concert 2★
  spark at both events and logged 56 guts where runs 1, 3 and 4, without it, logged 6, 9 and 0.
- The Training Log has five pages: Overview, Career, Aptitudes / Attributes, Skill Hints and
  Inspiration. The Career page (runs 3, 6 and 8) lists each race with its place and the items obtained; the
  scenario races are WBC in Classic Year Late Dec, SWBC in Senior Year Late Dec and Grandmasters in
  Late Jan. Run 3 ran them at Kyoto 2200m, Hanshin 2000m and Nakayama 2200m, run 6 at Nakayama
  2000m, Hanshin 2000m and Kyoto 2200m, and run 8 at Kyoto 2400m, Hanshin 2200m and Kyoto 2000m,
  all on turf.
- Progenitors and Guides logged between its rows at 18 and 28 races in the calibration runs.
- The Event hints of runs 1 to 6, 8 and 9 hold Wisdom of the Sun at level 3, Sun's Blessing, In Body and Mind
  and Firm Course Menace at level 1, and every hint of the Progenitors and Guides outings with Divine
  Speed at level 3. Its own card row lists no hints. Run 7 holds Wisdom of the Sea at level 3 and
  Sea's Blessing at level 1 in place of the Sun's two, and the rest the same.
- The Learn screen (run 1) shows one hint level per skill: the sum of the levels the Skill Hints
  pages list by source, capped at max. Leader's Pride had level 3 from inspiration and 1 from an
  event and shows 4; Early Lead had 1 and 3 from two cards and 1 from an event and shows max.
- Gold skills bought leave sparks named for their white forms. Run 1 bought Escape Artist, Divine
  Speed and Wisdom of the Sun and got Fast-Paced, High Speed and Sun's Blessing sparks, and its Learn
  screen marks both forms Obtained. Run 2 got Sun's Blessing from Wisdom of the Sun. Run 4 got a
  Fast-Paced spark with neither Fast-Paced nor Escape Artist in its skill list, which holds the
  evolved skill Breakaway Scheme.

### Run 5: a deck with 63% Race Bonus

| | Run 5 |
|---|---|
| Final stats | 1336/592/1118/633/642 |
| Skill points | 2,964 |
| Fans | 684,938 |
| Rank, rating | SS, 17,732 |
| Admire Vega [Aim for the Brightest], LB4 | 61/24/58/99/24, 160 |
| Nishino Flower [Lifting Your Spirits], LB4 | 25/50/110/25/25, 160 |
| Marvelous Sunday [Dazzling Day in the Snow], LB3 | 22/99/110/22/22, 150 |
| Shinko Windy [///WARNING GATE///], LB4 | 132/25/56/25/25, 181 |
| Progenitors and Guides [Chasing Eternal Glory], LB0 | 43/36/72/36/36, 248 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪], LB4, borrowed | 123/61/87/61/61, 203 |
| Card rows, summed | 406/295/493/268/193, 1,102 |
| Events row | 788/159/409/273/356, 1,862 |
| Inspiration line | 171/29/118/0/1 |
| Stat cap increases | 64/12/43/0/0 |
| Conditions | Pure Passion: Progenitors and Guides (removed) |

- The two cards kept from the other deck logged their run 2 rows: the same stats in every cell and
  the same skill points (248 and 203), with the four other cards changed.
- The Events row's stats match the Sprint runs of the other deck, 788/159/409/273/356 against their
  mean of 786/173/410/286/342, so the deck's Race Bonus did not move them: 38 points more Race
  Bonus came with 12 fewer Events stats in total.
- The Events row's skill points were 1,862 against 1,599, 1,545, 1,549 and 1,535 with the other deck
  ([Race Bonus and the Events skill points](#race-bonus-and-the-events-skill-points)).
- Fans were 684,938 against a mean of 547,500 with the other deck, 1.25 times as many. The decks'
  fan bonus is 93% and 55%, a ratio of 1.93 to 1.55, or 1.25.
- The rows add up to 1,474 speed, which displays as 1,337; the log shows 1,336. The other four
  stats and the four earlier runs add up exactly.
- The Skills tab lists 19 skills and the Learn screen 44 skill points left. The four changed cards
  gave 11 hints, 7 of them at level 1; the four cards they replaced gave 13 in run 4, 2 of them at
  level 1. The rating was 17,732 against 18,396 to 19,034 with the other deck.

### Run 6: three more races

The first deck and the Sprint focus, with Yasuda Kinen and Takarazuka Kinen added in the Classic
year and Queen Elizabeth II Cup in the Senior year: 20 G1 races and 24 logged. The run was second
in the Classic Takarazuka Kinen, on soft ground, and won the other 23.

| | Run 6 |
|---|---|
| Final stats | 1320/572/1152/720/634 |
| Skill points | 2,966 |
| Fans | 599,698 |
| Rank, rating | SS, 17,857 |
| Shinko Windy [Onwards, Demon Queen Lackeys!], LB4 | 72/23/68/119/23, 183 |
| Mihono Bourbon [Pal-Assisted Training], LB4 | 23/59/124/23/23, 183 |
| Agnes Digital [Digital's Recharge Station], LB4 | 25/59/132/25/25, 264 |
| Maruzensky [Sentimental Flare ♪], LB4 | 108/27/70/27/27, 206 |
| Progenitors and Guides [Chasing Eternal Glory], LB0 | 41/34/68/34/34, 236 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪], LB4, borrowed | 117/58/83/58/58, 193 |
| Card rows, summed | 386/260/545/286/190, 1,265 |
| Events row | 799/153/364/342/322, 1,701 |
| Inspiration line | 147/50/145/0/30 |
| Stat cap increases | 61/16/42/0/4 |
| Conditions | Pure Passion: Progenitors and Guides (removed) |

- Every card logged fewer stats than in runs 2 to 4, by 4.8% to 6.3% of its row and 5.4% in total
  (1,667 against 1,763). Card skill points, 1,265, are inside the 1,204 to 1,395 the 21-race runs
  logged.
- The Events row kept its total and changed by stat. It totals 1,980 against 1,976 to 2,009 in the
  five 21-race runs. Against the first deck's Sprint mean of 786/173/410/286/342 it is
  +13/-20/-46/+56/-20: guts 342 where the four Sprint runs at 21 races logged 273 to 291, and
  power 364 where they logged 407 to 415.
- The Events row's skill points were 1,701 against a mean of 1,557 in runs 1 to 4, 144 more
  ([Race Bonus and the Events skill points](#race-bonus-and-the-events-skill-points)).
- Fans were 599,698 against a mean of 547,500 in runs 1 to 4, 52,198 more.
- The Inspiration line totalled 372. Its stamina, 50, and wit, 30, are the highest of the six
  runs, whose others logged 17 to 41 and 0 to 12. The run activated a Unity Cup 2★ spark and a
  Queen Elizabeth II Cup 2★ spark in the Senior year.
- The Skills tab lists 18 skills with Escape Artist as a gold skill, as in runs 1, 2 and 5; runs 3
  and 4 hold the evolved skill Breakaway Scheme instead. The Learn screen showed 42 skill points
  left.
- The items list holds four trophies for each race won twice (Yasuda Kinen, Queen Elizabeth II Cup
  and Arima Kinen) and two for Takarazuka Kinen, entered twice and won once.

### Run 7: Wisdom of the Sea prioritized

The first deck, agenda and Sprint focus, with Wisdom of the Sea listed as a second prioritized skill
after Wet Conditions ○. The run won all 21 races.

| | Run 7 |
|---|---|
| Final stats | 1337/570/1158/653/643 |
| Skill points | 2,971 |
| Fans | 552,199 |
| Rank, rating | SS, 18,148 |
| Shinko Windy [Onwards, Demon Queen Lackeys!], LB4 | 76/24/72/126/24, 198 |
| Mihono Bourbon [Pal-Assisted Training], LB4 | 24/63/131/24/24, 198 |
| Agnes Digital [Digital's Recharge Station], LB4 | 27/63/140/27/27, 285 |
| Maruzensky [Sentimental Flare ♪], LB4 | 114/29/74/29/29, 222 |
| Progenitors and Guides [Chasing Eternal Glory], LB0 | 43/36/72/36/36, 255 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪], LB4, borrowed | 123/61/87/61/61, 209 |
| Card rows, summed | 407/276/576/303/201, 1,367 |
| Events row | 784/165/384/242/350, 1,604 |
| Inspiration line | 175/20/100/16/0 |
| Stat cap increases | 69/14/40/0/3 |
| Conditions | Pure Passion: Progenitors and Guides (removed) |

- The goddess choice followed the prioritized skill. The Event hints hold Wisdom of the Sea at
  level 3 and Sea's Blessing at level 1, and neither of the Sun's skills, where the runs
  without a goddess skill listed hold the Sun's at the same two levels. The run bought Wisdom of
  the Sea ([Grandmasters skill hints](#grandmasters-skill-hints)).
- Every card row equals runs 2 to 4, stat for stat. Card skill points, 1,367, are inside the
  1,204 to 1,395 of runs 1 to 4.
- The Events row totals 1,925, below the 1,976 to 2,009 of the six earlier runs. Against the first
  deck's Sprint mean of 786/173/410/286/342 it is -2/-8/-26/-44/+8: guts 242 where runs 1 to 3
  logged 282 to 291, and power 384 where they logged 407 to 415. One run does not show whether the
  goddess choice or chance caused that.
- The Events row's skill points were 1,604 against 1,535 to 1,599 in runs 1 to 4, and the run's
  2,971 skill points are the most of the five runs with this deck and agenda.
- Wet Conditions ○, listed first, got a level 4 hint from Shinko Windy's row, against none from
  that row in run 6, and was not bought. The Learn screen showed 14 skill points left.
- The Skills tab lists 19 skills with Escape Artist as a gold skill.

### Run 8: the Balanced focus repeated

Run 4 again: the first deck and agenda, the Balanced focus and Wet Conditions ○ the only
prioritized skill. The run won 20 of 21 races and was second in the Mile Championship. Medium
stayed at A, as in run 2, where the other six runs ended at S; no Aptitude Sparks activated.

| | Run 8 |
|---|---|
| Final stats | 1359/597/1212/621/604 |
| Skill points | 2,898 |
| Fans | 539,463 |
| Rank, rating | SS, 19,023 |
| Shinko Windy [Onwards, Demon Queen Lackeys!], LB4 | 76/24/72/126/24, 193 |
| Mihono Bourbon [Pal-Assisted Training], LB4 | 24/63/131/24/24, 193 |
| Agnes Digital [Digital's Recharge Station], LB4 | 27/63/140/27/27, 279 |
| Maruzensky [Sentimental Flare ♪], LB4 | 114/29/74/29/29, 217 |
| Progenitors and Guides [Chasing Eternal Glory], LB0 | 43/36/72/36/36, 249 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪], LB4, borrowed | 123/61/87/61/61, 204 |
| Card rows, summed | 407/276/576/303/201, 1,335 |
| Events row | 800/183/417/215/311, 1,563 |
| Inspiration line | 202/29/133/11/0 |
| Stat cap increases | 71/15/48/0/4 |
| Conditions | Pure Passion: Progenitors and Guides (removed) |

- Every card row equals runs 2 to 4 and 7, stat for stat.
- The two Balanced Events rows differ by more than the Sprint rows do: 835/243/355/233/317 in
  run 4 and 800/183/417/215/311 here, 60 apart in stamina and 62 in power, where the three Sprint
  rows of runs 1 to 3 stay within 41 and 8. Run 8's stamina is inside the Sprint runs' range (151
  to 192) and its power 2 above theirs (407 to 415).
- Guts, wit and speed held between the two: guts 233 and 215 against 282 to 291 under Sprint, wit
  317 and 311 against 335 to 348, speed 835 and 800 against 776 to 791. The mean Balanced row is
  818/213/386/224/314 against the Sprint mean of 786/173/410/286/342.
- The Events row totals 1,926, with the Sun's goddess. Run 7's 1,925 with the Sea's is therefore
  not outside what the Sun's runs log.
- The Learn screen before buying lists a gold skill at its own price plus the unbought white skill
  below it: Divine Speed 340 with High Speed at 200, Wisdom of the Sun 320 with Sun's Blessing at
  180, Escape Artist 324 with Fast-Paced at 144, In Body and Mind 323 with Homestretch Haste at
  170. Firm Course Menace, 277, adds Firm Conditions ○ at 72 and ◎ at 88 to its own 117.
- Wet Conditions ○ got a level 4 hint from Shinko Windy's row again and was not bought.
- The Skills tab lists 21 skills with Escape Artist as a gold skill; the Learn screen marks Escape
  Artist and Vanguard Spirit Evo.

### Run 9: the default agenda of eight G1 races

The first deck and the Sprint focus with the agenda the game schedules when none is entered: the
trainee's career goals, eight G1 races from Satsuki Sho to the Senior Arima Kinen, 12 races logged
with the debut and the three scenario races. The run won all 12 and bought no skills.

| | Run 9 |
|---|---|
| Final stats | 1427/624/1261/708/692 |
| Skill points | 2,691 |
| Fans | 359,071 |
| Rank, rating | S, 15,287 |
| Shinko Windy [Onwards, Demon Queen Lackeys!], LB4 | 89/28/84/147/28, 232 |
| Mihono Bourbon [Pal-Assisted Training], LB4 | 28/73/153/28/28, 232 |
| Agnes Digital [Digital's Recharge Station], LB4 | 31/73/163/31/31, 335 |
| Maruzensky [Sentimental Flare ♪], LB4 | 133/34/86/34/34, 261 |
| Progenitors and Guides [Chasing Eternal Glory], LB0 | 50/42/84/42/42, 299 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪], LB4, borrowed | 144/71/102/71/71, 245 |
| Card rows, summed | 475/321/672/353/234, 1,604 |
| Events row | 887/153/426/263/366, 1,087 |
| Inspiration line | 183/41/127/0/0 |
| Stat cap increases | 68/15/44/0/2 |
| Conditions | Pure Passion: Progenitors and Guides (removed) |

- With nine fewer races the card rows are 16.6% above those of runs 2 to 4 (2,055 against 1,763),
  each card by 16% to 17%, and card skill points are 1,604 against 1,204 to 1,395.
- The Events row totals 2,095, above the 1,925 to 2,009 of the eight runs at 21 and 24 races.
  Speed is 887 against 776 to 835 in those runs. The calibration runs, with another trainee under
  Balanced, logged 2,022 at 9 races and 2,001 at 18.
- The Events row's skill points, 1,087, are 479 below the mean of the six runs with this deck at
  21 races ([Race Bonus and the Events skill points](#race-bonus-and-the-events-skill-points)).
- The rating is the stat score of the final stats, 14,437, plus 850 for the unique skill at
  Lvl 5, with nothing bought.
- The Event hints hold Top Runner, a gold skill, and Right-Handed ○, both at level 1; no other
  real run's Event hints hold either. Wet Conditions ○ got no hint.

### Run 10: another trainee

The first deck, the Sprint focus and the same parents with Kitasan Black [Gilded Shrine to Glory]
at 3★, a front runner whose growth rates are speed 20% and stamina 10% where Seiun Sky's are
stamina 10% and wit 20%. The agenda is the 17 G1 races of runs 1 to 4 with the Japan Cup and
Mile Championship trading years, and St. Lite Kinen, a G2 among her career goals: 22 races logged.
The run was second in the Classic Mile Championship and won the other 21.

| | Run 10 |
|---|---|
| Final stats | 1331/587/1150/642/656 |
| Skill points | 2,890 |
| Fans | 549,764 |
| Rank, rating | SS, 17,949 |
| Shinko Windy [Onwards, Demon Queen Lackeys!], LB4 | 75/24/70/124/24, 192 |
| Mihono Bourbon [Pal-Assisted Training], LB4 | 24/62/129/24/24, 192 |
| Agnes Digital [Digital's Recharge Station], LB4 | 26/62/137/26/26, 278 |
| Maruzensky [Sentimental Flare ♪], LB4 | 112/28/73/28/28, 216 |
| Progenitors and Guides [Chasing Eternal Glory], LB0 | 42/36/70/36/36, 248 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪], LB4, borrowed | 121/60/86/60/60, 203 |
| Card rows, summed | 400/272/565/298/198, 1,329 |
| Events row | 786/165/386/258/350, 1,561 |
| Inspiration line | 180/50/120/0/20 |
| Stat cap increases | 69/16/40/0/3 |
| Conditions | Pure Passion: Progenitors and Guides (removed) |

- The card rows, summed, equal run 1's in every cell and are 7/4/11/5/3 below those of runs 2 to
  4. Card skill points equal run 2's 1,329.
- The Events row is inside the range of the four Sprint runs with this deck at 21 races in every
  stat (runs 1, 2, 3 and 7: speed 776 to 791, stamina 151 to 192, power 384 to 415, guts 242 to
  291, wit 335 to 350), and within 2 of run 7's 784/165/384/242/350 in every stat but guts.
- So the trainee's growth rates do not show in the log. With 20% speed growth her card rows and
  Events row hold the speed of a trainee with none, and with no wit growth they hold the wit of a
  trainee with 20%. The final stats differ from Seiun Sky's by the base stats, 97/100/79/86/88
  against 109/109/98/92/92, and by the Inspiration line.
- The Events row's skill points, 1,561, are inside the 1,535 to 1,604 of the six runs with this
  deck at 21 races, and the fans inside their 536,499 to 552,516.
- The unique skill reached Lvl 4 at 3★, where the 4★ trainee's reached Lvl 5. The rating is the
  stat score of the final stats, 12,173, plus 680 for the unique skill and 5,096 for the 19
  other skills on the Skills tab.
- Wet Conditions ○ had a max hint from Shinko Windy and was bought to ◎. The Learn screen showed
  2,890 skill points before buying and 23 after.

### Run 11: the default agenda repeated, with skills bought

Run 9 again: the first deck, the Sprint focus and the default agenda of eight G1 races, 12 races
logged and all won. This run bought skills.

| | Run 11 |
|---|---|
| Final stats | 1429/614/1260/745/687 |
| Skill points | 2,748 |
| Fans | 359,071 |
| Rank, rating | UG3, 20,972 |
| Shinko Windy [Onwards, Demon Queen Lackeys!], LB4 | 89/28/84/147/28, 229 |
| Mihono Bourbon [Pal-Assisted Training], LB4 | 28/73/153/28/28, 229 |
| Agnes Digital [Digital's Recharge Station], LB4 | 31/73/163/31/31, 330 |
| Maruzensky [Sentimental Flare ♪], LB4 | 133/34/86/34/34, 257 |
| Progenitors and Guides [Chasing Eternal Glory], LB0 | 50/42/84/42/42, 295 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪], LB4, borrowed | 144/71/102/71/71, 241 |
| Card rows, summed | 475/321/672/353/234, 1,581 |
| Events row | 907/147/430/300/361, 1,167 |
| Inspiration line | 168/37/120/0/0 |
| Stat cap increases | 68/15/42/0/2 |
| Conditions | Pure Passion: Progenitors and Guides (removed) |

- The card rows equal run 9's in every cell of every card, and the fans equal run 9's 359,071.
  Each card's skill points are 3 to 5 below run 9's, 1,581 against 1,604 in all.
- The Events row totals 2,145, 50 above run 9's, with speed 907 against 887 and guts 300 against
  263. The two rows at 12 races average 897/150/428/282/364, where the five Sprint rows with this
  deck at 21 and 22 races (runs 1, 2, 3, 7 and 10) average 785/170/400/272/345: 112 more speed
  with nine or ten fewer races, and 148 more in all.
- The Events row's skill points, 1,167, are 80 above run 9's; the two average 1,127
  ([Race Bonus and the Events skill points](#race-bonus-and-the-events-skill-points)).
- The Inspiration line is 15, 4 and 7 below run 9's in speed, stamina and power. Medium stayed A
  and no Aptitude Sparks activated, where run 9's rose to S.
- The rating is the stat score of the final stats, 14,528, plus 850 for the unique skill at Lvl 5
  and 5,594 for the 21 other skills on the Skills tab. It is the highest of the twelve runs: the
  stat score is 91 above run 9's, and the runs at 21 to 24 races rated 17,732 to 19,034.
- The Learn screen showed 1 skill point left after buying, with Lights of Vaudeville at 160,
  Victory Cheer! at 160 and Barcarole of Blessings at 130 not bought.
- Wet Conditions ○ got no hint, as in run 9. Winter Runner ○, hinted by the Inspiration at level
  2 and bought, is in no other real run's hints.

### Run 12: a pace chaser on 28 races

The first deck, the Sprint focus and the same parents with El Condor Pasa [El☆Número 1] at 4★,
run as a pace chaser; her growth rates are speed 20% and wit 10%. The agenda is 22 G1 races, six
of them on dirt, with Kyodo News Hai, a G3, and Mainichi Okan, a G2, among her career goals: 28
races logged. The run was second in the Classic Mile Championship, on heavy ground, and won the
other 27.

| | Run 12 |
|---|---|
| Final stats | 1272/517/1184/646/625 |
| Skill points | 3,080 |
| Fans | 570,443 |
| Rank, rating | S+, 17,437 |
| Shinko Windy [Onwards, Demon Queen Lackeys!], LB4 | 65/21/61/108/21, 162 |
| Mihono Bourbon [Pal-Assisted Training], LB4 | 21/54/112/21/21, 162 |
| Agnes Digital [Digital's Recharge Station], LB4 | 23/54/119/23/23, 234 |
| Maruzensky [Sentimental Flare ♪], LB4 | 98/25/63/25/25, 182 |
| Progenitors and Guides [Chasing Eternal Glory], LB0 | 37/31/61/31/31, 209 |
| Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪], LB4, borrowed | 105/52/75/52/52, 171 |
| Card rows, summed | 349/237/491/260/173, 1,120 |
| Events row | 703/153/472/270/345, 1,960 |
| Inspiration line | 192/38/127/6/0 |
| Stat cap increases | 69/16/47/0/8 |
| Conditions | Pure Passion: Progenitors and Guides (removed), Skin Outbreak (removed), Practice Perfect ○ |

- The card rows, summed, are 37/23/54/26/17 below run 6's at 24 races and 51/35/74/38/25 below
  run 1's at 21, and the card skill points, 1,120, are 145 below run 6's.
- The Events row totals 1,943, inside the 1,925 to 2,009 of the runs at 21 to 24 races. Its
  speed, 703, is the lowest of the twelve runs (776 to 907 in the others) and its power, 472, the
  highest (355 to 430); guts and wit are within 2 of the mean of the five Sprint rows with this
  deck at 21 and 22 races, 785/170/400/272/345.
- The Events row's skill points, 1,960, are 259 above run 6's at 24 races
  ([Race Bonus and the Events skill points](#race-bonus-and-the-events-skill-points)).
- The fans, 570,443, are below run 6's 599,698 with four more races logged: the agenda holds a G3,
  a G2 and six dirt G1 races, and the run lost one G1.
- Long rose from B to A and Front from E to D, and Aptitude Sparks activated in the Junior Year.
  The guts Inspiration gain of 6 came with no cap increase.
- The rating is the stat score of the final stats, 11,573, plus 850 for the unique skill at Lvl 5
  and 5,014 for the 21 other skills on the Skills tab. S+ ends at 17,499, 62 above it.
- The Learn screen showed 3,080 skill points before buying and 31 after, and its list was
  captured to the end before buying: 57 skills below the unique skill. The 21 bought skills cost
  the 3,049 spent at the listed prices. Seven were bought on to ◎, and the ◎ step cost the ◎
  skill's price in `data/skills.json` at the hint level of the ○: 99 for Standard Distance and
  Competitive Spirit at level 1, 77 for Firm Conditions and Medium Straightaways at level 3, 66
  for Wet Conditions and 84 each for Front Runner Straightaways and Front Runner Corners at max.
- The Learn screen shows the sum of a skill's hint levels, capped at max: Wet Conditions ○ at max
  from levels 4 and 1, Front Runner Straightaways ○ at max from 3, 1 and 1, and Front Runner
  Corners ○ at max from 4 and 1.
- A gold skill's listed price holds its lower skill at that skill's own hint level: Divine Speed
  at 340 is 140, its 200 at a level 3 hint, plus High Speed at 200 with no hint, and Wisdom of the
  Sun at 320 is 140 plus Sun's Blessing at 180 with a level 1 hint.
- Calm and Collected and Clairvoyance, two of the skills from the trainee's potential levels,
  carry an Evo mark on the Learn screen, Clairvoyance with a "Ready to evolve!" label; neither was bought.

## Unique skill level and the rating

The rating is the stat score, the bought skills' ratings and the unique skill's level-based
rating ([UmaTools' tables](umatools-rating-tables.md)). The logged runs fit that split as follows.

- The real runs show the unique skill at Lvl 5 for a 4★ trainee: the initial level 2 and all
  three fan checks, including the April check that needs the chairperson bond. Run 10 shows Lvl 4
  for a 3★ trainee: the initial level 1 and the same three checks.
- Calibration runs 1, 2, 3, 5 and 6 (9 to 28 races, both scenarios) bought no skills
  (`skillsBought` is false in [their records](../grandmasters-calibration-runs.json)). Each logs a
  rating exactly 680 above the stat score of its final stats, 4 × 170: unique level 4 for a 3★
  trainee, the initial level 1 and all three checks. Fan run 2 (53 races,
  [records](../grandmasters-independent-training-runs.json)) records no skills and its rating is
  also 680 above its stat score, which leaves nothing for bought skills; fan run 1 logs no rating.
  The fan runs record Oguri Cap at 3★; the calibration runs do not record her stars.
- With the unique skill at its logged level and each bought skill's top form rated for the logged
  aptitudes ([the game's values](skill-evaluation.md#umamusuwikis-skill-values)), every real run's
  logged rating is exactly the stat score, the unique skill and the bought skills' ratings. Run 9
  bought none and its rating is the first two alone. The other eleven all
  bought Divine Speed and a goddess's gold skill (Wisdom of the Sun, or Wisdom of the Sea in run 7),
  633 each, and runs 3, 4 and 11 hold the evolved skill
  Breakaway Scheme in place of Escape Artist: 633, or 696 with Seiun Sky's front runner A. Run 10
  holds the evolved Get the Festival Going! in place of Taking the Lead. Counted
  at the tool's fallbacks instead (508 for a gold skill, 200 for an evolved one), runs 1, 2 and 5
  to 8 come out 250 below their logs and runs 3 and 4 726 below.

## Race Bonus and the Events skill points

The Events row's skill points against the deck's Race Bonus, the sum of the cards' Race Bonus at
their limit breaks in `data/cards.json`. The fan runs' borrowed cards show level 50, read as limit
break 4. Race counts are as logged and include the three scenario races.

| Runs | Scenario | Races logged | Race Bonus | Events skill points |
|---|---|---:|---:|---:|
| Loopacord workbook sample deck, 11 runs | Our Grand Concert | 23 | 60% | 2,225 (mean) |
| Loopacord workbook sample deck, 11 runs | Our Grand Concert | 28 | 60% | 2,577 (mean) |
| Calibration run 6 | Our Grand Concert | 28 | 38% | 2,255 |
| Calibration run 5 | Grandmasters | 9 | 35% | 1,045 |
| Calibration run 3 | Grandmasters | 18 | 35% | 1,470 |
| Calibration run 1 | Grandmasters | 28 | 35% | 2,086 |
| Calibration run 2 | Grandmasters | 28 | 38% | 2,114 |
| Real runs 1 to 4 | Grandmasters | 21 | 25% | 1,599, 1,545, 1,549 and 1,535 |
| Real run 5 | Grandmasters | 21 | 63% | 1,862 |
| Real run 6 | Grandmasters | 24 | 25% | 1,701 |
| Real run 7 | Grandmasters | 21 | 25% | 1,604 |
| Real run 8 | Grandmasters | 21 | 25% | 1,563 |
| Real run 9 | Grandmasters | 12 | 25% | 1,087 |
| Real run 10, another trainee | Grandmasters | 22 | 25% | 1,561 |
| Real run 11 | Grandmasters | 12 | 25% | 1,167 |
| Real run 12, another trainee, with a G2 and a G3 | Grandmasters | 28 | 25% | 1,960 |
| Fan runs 1 and 2, with G2 and G3 races | Grandmasters | 53 | 65% | 3,654 and 3,700 |

The workbook's sample deck is pictured on its Race Schedule sheet: Matikanefukukitaru [Touching
Sleeves Is Good Luck! ♪] 10, Marvelous Sunday [Dazzling Day in the Snow] 15, Shinko Windy
[///WARNING GATE///] 10, Nishino Flower [Lifting Your Spirits] 15, Tosen Jordan [My Way] 5 and Light
Hello [From the Ground Up] 5, all at limit break 4.

The [game overview](../GAMEPLAY.md#supports-and-skills) says Race Bonus raises a race's stat and
skill point rewards in a manual career. If it multiplies each race's skill points, a deck's Events
skill points change by the races logged × the skill points a race gives before the bonus × the
difference in Race Bonus. Reading the rise between two race counts at one Race Bonus as race rewards
alone gives the amount a race gives before the bonus:

- Our Grand Concert, 23 to 28 races at 60%: 70.4 a race, 44.0 before the bonus.
- Grandmasters, calibration runs 3 and 1, 18 to 28 races at 35%: 61.6 a race, 45.6 before the bonus.
- Grandmasters, calibration runs 5 and 3, 9 to 18 races at 35%: 47.2 a race, 35.0 before the bonus.
  The rise per race is not constant, so the reading is approximate, more so at low race counts.
- Grandmasters, real runs 1 to 4 and real run 6, 21 to 24 races at 25%: 48.0 a race, 38.4 before
  the bonus. The trainee, deck, parents and player are the same, and one of the three added races
  was a second place. The four runs at 21 races have a standard deviation of 29, which puts about
  9 either side of the 38.4.
- Grandmasters, real runs 9 and 11 and real runs 1 to 4, 7 and 8, 12 to 21 races at 25%: 48.8 a
  race, 39.0 before the bonus. The trainee, deck, parents and player are the same. The two runs at
  12 races, 80 apart, and a standard deviation of 29 among the six at 21 put about 4 either side
  of the 39.0. From 12 to 24 races the real runs give 47.8 a race, 38.3 before the bonus. Run 9
  alone gave 53.2 a race, 42.6 before the bonus.
- Grandmasters, real run 12 and real runs 1 to 4, 7 and 8, 21 to 28 races at 25%: 56.3 a race,
  45.0 before the bonus. The deck, parents and player are the same; the trainee differs, and the
  seven added races include a G3 and a G2. From the two runs at 12 races to run 12 the log gives
  52.1 a race, 41.7 before the bonus.

Pairs at one race count with different Race Bonus, against what 44 to 46 a race predicts:

- Calibration runs 1 and 2: 3 points more, 28 more logged; the reading gives 38.
- Calibration run 6 against the workbook's 28-race schedule: 22 points less, 322 fewer; the reading
  gives 271.
- Calibration run 1 against real run 12, both at 28 races: 10 points less, 126 fewer; the reading
  gives 123 to 129. The trainee, deck, agenda and player differ.
- The real runs against the Grandmasters baseline at 21 races, 1,659, interpolated between run 3
  (35%) and the mean of runs 1 and 2 (36.5%): 10 to 11.5 points less, 60, 114 and 110 fewer; the reading
  gives 101.
- Real run 5 against the mean of real runs 1 to 4, 1,557: 38 points more, 305 more logged; the
  reading gives 351 to 367. This is the one pair with the same trainee, agenda, parents and player.
  It gives 38.2 a race before the bonus. The four runs at 25% have a standard deviation of 29, which
  puts about 4 either side of that.

The fan runs do not test it. Their Events skill points rise by 63 a race from 28 to 53 races, where
the reading expects about 89 for G1 races given their 65% Race Bonus against 36.5% at 28 races, and
their agendas' G2 and G3 races, whose rewards the records do not give, could account for the
difference.

Fujikiseki's [report](../fujikiseki-insights-2026-09-04.html) lists 0.538 for "Race bonus vs skill
points from events" and 0.378 for "Race bonus vs stats from events" over 1,127 runs, and 0.085 for
"Race bonus vs races run" over 1,126. The page does not say which correlation it is, and the figures
are unadjusted over runs that mix scenarios, trainees and agendas, so they do not show what causes
either link.

## Grandmasters skill hints

GameTora's event data, cached in `data/raw/training_events__scenario.json` with its reward
dictionary `data/raw/dict__evrew.json` (fetched 2026-12-02), lists these Grandmasters events.
Wisdom level is a goddess's level in the scenario.

| Event | Condition | Skill hint |
|-------|-----------|------------|
| 6840, goddess choice (one option per goddess) | Her wisdom level is 3 or lower | Her white skill, +1 |
| | Her wisdom level is 4 | Her gold skill, +1 |
| | Her wisdom level is 5 | Her gold skill and her white skill, +1 each |
| | `wl_c 12`, a condition GameTora does not explain | Her gold skill, +3 |
| 6845, winning the third scenario race | The run won all three scenario races (`gur`, `wbc`, `swbc`) | In Body and Mind, +1 |
| 6847 | Every goddess at wisdom level 3 or higher | Firm Course Menace, +1 |

The options are Darley Arabian (Wisdom of the Sun, Sun's Blessing), Godolphin Barb (Wisdom of the
Sea, Sea's Blessing) and Byerley Turk (Wisdom of the Earth, Earth's Blessing), in that order. A race
win also gives a goddess-dependent reward: skill points for Darley Arabian, strategy hints for
Godolphin Barb (1, 2 and 3 over the three races) and an `rs +10` reward for Byerley Turk, each
when her wisdom level is at least the race's number.

Real run 7 listed Wisdom of the Sea as a prioritized skill and logged Godolphin Barb's option:
Wisdom of the Sea at hint level 3 and Sea's Blessing at level 1, with In Body and Mind and Firm
Course Menace at level 1 and no hint for the Sun's skills. A prioritized goddess skill therefore
picks that goddess's option, and her option gives the same two levels as Darley Arabian's.

The six logged Grandmasters calibration and fan runs, at 9 to 53 races and with or without Progenitors and Guides, list
the same four Event hints: Sun's Blessing at hint level 1, Wisdom of the Sun at level 3, In Body and
Mind at level 1 and Firm Course Menace at level 1. The four calibration runs listed three
prioritized skills, none of them a goddess skill. The levels match the top option with Darley
Arabian at wisdom level 3 or lower plus the `wl_c 12` row; her level 4 or 5 would have left the gold
hint at level 4. Three of the six runs lost one or two races, which the logs do not identify, and
still list In Body and Mind.

The [Umamusume Wiki page](https://umamusu.wiki/Game:Grandmasters:_Legacies_Immortal) for the
scenario (a stub, revision of 2026-11-27, read 2026-12-04 through an automated reader that lost
several tables, so the quotes are unchecked) gives the same goddess rule ("Choose
Darley Arabian the turn before the Grandmasters", the gold skill with "at least Level 4", and
"Level 5 gives a hint for both the rare Skill and its normal version"), but assigns the two other
hints the other way round: In Body and Mind for "Reaching at least Insight Level 3 with each
goddess and completing the career" and Firm Course Menace for "Winning the Growth Race, World
Breeders' Cup and Super World Breeders' Cup". It also lists a fourth race, the Grandmasters, after
five extra turns; the user's logs count three races beyond the agenda. The logs cannot tell the two
assignments apart, because every run got both hints.

Progenitors and Guides gave every hint of its outings in each of the three runs that carried it
(at limit break 0, with 9, 18 and 28 races): Straightaway Adept and Uma Stan, Productive Plan and
Countermeasure, Deep Breaths and All I've Got at level 1, and Divine Speed at level 3 from the last
outing. None of the hints from its random events appeared, nor Triple 7s or High Speed from "The
Goddesses' Day Off". Light Hello's See Ya Later! at level 3 appeared in both runs that carried her,
one in each scenario.

## Inherited stats in the user's runs

The two parents and their legacy origins in the user's runs carry blue sparks of Speed 3★, 2★, 2★,
2★, Stamina 2★ and Guts 3★, and six 2★ Sprint sparks
([runs file](../grandmasters-independent-training-runs.json)). Their career-start gains are 57
speed, 12 stamina and 21 guts.

GameTora's spark data, cached in `data/raw/factors.json`, lists what each spark gives. A blue spark
has ten levels worth 1, 4, 7 and so on up to 28. A race spark gives 3, 6 or 9 by its stars in one or
two stats, and some give one stat and a skill hint. A scenario spark gives 10, 20 or 30 by its stars
in two stats: speed and guts for Our Grand Concert, speed and power for Grandmasters.

The log's Inspiration line (speed/stamina/guts/wit; power is 0 in every run), the race and scenario
sparks its spark list shows activating at the two inspiration events, and what is left for the blue
sparks' rolls after the career-start gain and those sparks' listed stats:

| Run | Inspiration line | Race and scenario sparks activated | Left for blue rolls (speed/stamina/guts) |
|---|---|---|---|
| 53-race run 1 | 161/35/56/0 | spark list not recorded | 104/23/35 if none |
| 53-race run 2 | 164/41/62/0 | spark list not recorded | 107/29/41 if none |
| Calibration run 1 | 200/32/89/0 | Tenno Sho (Spring) 2★: stamina 6. Our Grand Concert 2★: speed 20, guts 20 | 123/14/48 |
| Calibration run 2 | 149/47/56/6 | Tenno Sho (Spring) 2★: stamina 6. M.C. Nambu Hai 2★: wit 6 | 92/29/35 |
| Calibration run 3 | 155/32/65/0 | Osaka Hai 3★: guts 9 | 98/20/35 |
| Calibration run 5 | 168/38/72/0 | Our Grand Concert 2★: speed 20, guts 20 | 91/26/31 |
| Calibration run 6 | 152/35/65/0 | Asahi Hai F.S. 2★: speed 6, guts 6 | 89/23/38 |

- The 6 wit in calibration run 2, where no uma in the lineage has a wit spark, is M.C. Nambu Hai's.
- In the five runs without a scenario spark, every remainder leaves 2 when divided by 3. Rolls of
  1, 4, 7 and so on give that when the stat's sparks roll twice each, eight rolls for speed and two
  for stamina and guts. So the stamina and guts sparks activated at both events in those runs. Five
  speed rolls also leave 2. The cap increases rule that out in the calibration runs (Stat cap
  increases), so every blue spark activated at both events there; the 53-race runs, whose green
  sparks are not recorded, are taken to have eight speed rolls too.
- The two runs with the Our Grand Concert spark do not fit its listed 20: 31 guts cannot be two such
  rolls. They fit if the spark gave 18, 21 or 24 in run 1 and 19, 22 or 25 in run 5, the same amount
  in both stats.
- Race and scenario sparks gave 9 to 46 stat points per run in the five calibration runs: on average
  9.2 speed, 2.4 stamina, 11 guts and 1.2 wit, 23.8 in total.
- A least-squares mean roll over the five calibration runs is 10.6 for a 2★ spark (40 rolls) and
  18.5 for a 3★ spark (20 rolls). The midpoints of the published ranges, 1 to 16 and 1 to 28, are
  8.5 and 14.5. Counting the two 53-race runs as having no race or scenario spark gives 10.9 and 18.5.

Sprint started at E and ended at A, S, A, A, S, A and S; twelve stars raise E to A at career start.

## Stat cap increases

The same seven runs logged these stat cap increases (speed/stamina/power/guts/wit), with the green
(unique skill) sparks the calibration runs' spark lists show activating at the two inspiration
events:

| Run | Cap increase | Green sparks activated at the inspiration events |
|---|---|---|
| 53-race run 1 | 63/12/3/21/2 | spark list not recorded |
| 53-race run 2 | 61/13/7/22/2 | spark list not recorded |
| Calibration run 1 | 64/12/0/22/2 | Genius x Bakushin = Victory 1★ |
| Calibration run 2 | 58/13/5/21/2 | Lights of Vaudeville 2★, 564 Escapades 2★ |
| Calibration run 3 | 59/12/3/21/1 | 564 Escapades 2★ |
| Calibration run 5 | 59/13/3/21/1 | 564 Escapades 2★ |
| Calibration run 6 | 66/15/7/22/2 | Triumphant Pulse 2★ at both events, 564 Escapades 2★, Lights of Vaudeville 2★, G00 1st. F∞; 1★ |

The row is the whole career's increase. The career-start rule (4, 9 or 16 per blue spark by stars)
gives 43/9/0/16/0 for this lineage. The events alone could give at most 8 guts (two rolls of the 3★
spark) and 4 stamina (two rolls of the 2★ spark), or 8 in calibration run 6 with G00 1st. F∞;,
below the logged 21 to 22 and 12 to 15.

GameTora's spark data (`data/raw/factors.json`) gives each blue spark level a second effect,
types 61 to 65 for speed to wit, worth 1, 1, 1, 2, 2, 2, 3, 3, 3, 4 beside the stat's 1, 4, 7 and
so on up to 28. Read as the cap increase of a roll at that level, it fits every run whose green
sparks are recorded. The table
compares what each run logged beyond the career-start rule and its green sparks (a range where the
green amount is not known) with, in brackets, the range that rolls adding up to the stat left for
blue rolls (previous section) can give, with eight speed rolls. The 53-race runs are taken to have
no race, scenario or green spark, and runs 1 and 5 use the Our Grand Concert spark values that fit
their stats.

| Run | Speed | Stamina | Guts |
|---|---|---|---|
| 53-race run 1 | 20 (14 to 18) | 3 (3 to 4) | 5 (5) |
| 53-race run 2 | 18 (14 to 19) | 4 (4) | 6 (5 to 6) |
| Calibration run 1 | 17 to 19 (15 to 20) | 3 (2 to 3) | 6 (6 to 7) |
| Calibration run 2 | 15 (12 to 17) | 4 (4) | 5 (5) |
| Calibration run 3 | 16 (13 to 18) | 3 (3 to 4) | 5 (5) |
| Calibration run 5 | 16 (12 to 17) | 4 (4) | 5 (4 to 5) |
| Calibration run 6 | 15 to 19 (12 to 17) | 2 to 4 (3 to 4) | 6 (5 to 6) |

- Six values have only one possible sum and each matches the log, among them stamina's 4 in
  calibration runs 2 and 5 and guts' 5 in calibration runs 2 and 3.
- 53-race run 1's speed is 2 above its range. Its spark list was not recorded, and its 3 power
  shows that at least one green spark activated; a green spark with a speed effect would explain it.
- Five speed rolls (two 3★ and three 2★) can raise the cap by at most 14. Every calibration run's
  speed rolls raised it by at least 15, even with its green sparks at their most, so all eight
  speed rolls happened.
- Green sparks carry the same effect types for the stats of the character's growth bonus. In 255
  of the 266 green factors in GameTora's data the effect stats are exactly the character's bonus
  stats, and 99 of the 101 character cards (83 characters) with a 20% and a 10% bonus list 2, 3,
  4, 4 for the 20% stat and 1, 1, 1, 2 for the other, as all five green sparks in the table above
  do. This
  agrees with GameTora's [Our Grand Concert page](gametora-our-grand-concert.md), which says green
  sparks give uncaps at inspiration events by the character's growth bonuses.
- In every calibration run the power and wit increases lie within the least and most the green
  sparks activated at the inspiration events list, and power rose only when one of them had a
  power effect. Lights of Vaudeville and 564 Escapades also activated at career start in every
  calibration run and raised no cap: run 1 logged 0 power.
- A fixed green value per star does not fit. With the second listed value for a 2★ spark, run 2
  would show 6 power instead of 5 and run 6 would show 9 instead of 7. Lights of Vaudeville and 564
  Escapades at 2★ gave 2 or 3 power each, so the amount varies like a roll, as GameTora's page
  says.
- The blue rolls raised the cap by at most 1.79 per 2★ stamina roll (14 rolls) and 2.71 per 3★
  guts roll (14 rolls). The stamina figure is an upper estimate: it takes G00 1st. F∞; in run 6 at
  its least and the 53-race runs as having no green spark.

The tool adds the career-start rule and, for each expected blue spark proc, the cap increase
expected from a roll with the assumed mean roll (setting `blueInspirationGainMean`), taking the
levels that share an increase as equally likely. At the defaults that is 1.25 for 1★, 1.72 for 2★
and 2.61 for 3★, and 58.6/12.4/0/21.2/0 for this lineage, against logged averages of
61.4/12.9/4/21.4/1.7. The tool has no field for green sparks and leaves their increases out.

## Not established

- The Grand Masters comparison rests on 8 runs and one to six readings per card.
- Why Trackblazer runs with Light Hello, a pal that is not linked there, sit at 0.82 when the
  unlinked pal in calibration run 2 gave 0.67.
- How much an Our Grand Concert deck keeps without Light Hello beyond one setup. The figures above
  (Our Grand Concert without a pal: the whole deck) are 3 runs by one trainer with one deck on one
  day, all at 43 races. Also unknown:
  - whether a pal other than Light Hello in her place changes the share. 12 Our Grand Concert runs
    had no Light Hello but did have a pal (958 runs, 943 with her SSR, no row for her R card, 3 with
    no pal), and the per-card views do not separate them;
  - whether the share differs at the 9 to 28 races of a usual agenda;
  - whether Light Hello's R card, which no run in these views used, counts as the linked card as her
    SSR does;
  - whether the Events stats change; the skill points show no sign of a drop.
- How card rows scale above 28 races in Grandmasters. The public Grand Masters runs are all 25 to
  29 races and the calibration runs cover 9 to 28.
- The log's Events row by scenario, and whether its stats depend on the deck. Fujikiseki's scenario
  table gives whole-run totals only. The Grandmasters rows by race count and one Our Grand Concert row
  are above.
- How Race Bonus moves the Events skill points. Four comparisons in two scenarios fit it
  multiplying each race's skill points (Race Bonus and the Events skill points), but none isolates
  the amount a race gives, which races it applies to (the debut and the scenario races as well as
  the agenda's), or how a race's skill points depend on its grade. Runs of one setup and agenda with
  decks of widely different Race Bonus would measure it. Whether it moves the Events stats is not
  known either.
- Why calibration run 6 logged more card skill points than the Our Grand Concert references while
  its card stats matched them exactly.
- The exact stats a scenario spark gives, and how a 1★ blue spark rolls; no logged run has either
  in a form that can be separated.
- How much a green spark raises a cap at an inspiration event: which of its four listed values it
  can give at each star count, and how often.
- How a blue spark's rolls spread over its levels. The tool's expected cap increase per proc
  assumes levels that share an increase are equally likely, which comes out slightly below the
  logged runs (Stat cap increases).
- What the `wl_c 12` condition of the goddess choice is, and which hints Byerley Turk's option
  gives in independent training. No logged run took her option; real run 7 took Godolphin Barb's.
- Which of In Body and Mind and Firm Course Menace needs the three race wins. GameTora's data and
  the Umamusume Wiki disagree, and every logged run got both.
- Which Event hints are the strategy hints from the scenario races.
- The second 53-race run's own sparks include a 1★ Grandmasters spark; what gives it is not recorded.
