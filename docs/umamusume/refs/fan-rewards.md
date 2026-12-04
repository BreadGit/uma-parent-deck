# Fan rewards

Sources checked 2026-09-11. These distinguish measured manual-training rewards from assumptions
about independent training. A completed run's displayed fans are not enough to identify every reward.

## Concert measurements

[mee1080/umasim's Grand Live notes](https://github.com/mee1080/umasim/blob/018546efe2e555c87128d3962603117904910337/data/grand_live_memo.md)
are primary manual JP observations. The [vendored excerpt](umasim-grand-live-memo.md) preserves the
reward observations but omits manual skill-event and final-concert unlock instructions.
The source is commit `018546efe2e555c87128d3962603117904910337`, retrieved 2026-09-11.
The repository's [AGPL-3.0 license](umasim-LICENSE) is included. See the sections
`ステータスアップ` and `ライブ上昇量` for the reward summary and individual observations.

| Concert | Calendar timing | Success | Great success |
|---|---|---:|---:|
| First promotion | Junior late December | 100 | 1,000 |
| Second promotion | Classic late June | 200 | 2,000 |
| Third promotion | Classic late December | 550 | 5,500 |
| Fourth promotion | Senior late June | 650 | 6,500 |
| Ordinary final | Senior late December | 200 | 2,000 |
| Special final | Senior late December | N/A | 9,000 |

The measured special concert achieves great success. Four great promotional concerts
and a special final award 24,000 fans in total. The ordinary final replaces the special final.
Rewards become available after the concert turn, not at the start of that turn.

These measurements do not establish independent-training concert outcome probabilities. The logged
runs [below](#race-fans-in-independent-training) fit concert rewards that take neither the deck's Fan
Bonus nor the race fan increase.

## Race rewards

The [game overview](../GAMEPLAY.md#supports-and-skills) distinguishes Fan Bonus from Race Bonus.
[GameWith's own 38-trial measurement](https://gamewith.jp/uma-musume/article/show/261535) reports
base fans multiplied by the additive deck Fan Bonus and a random multiplier. The measured mean is
1.053, with observed values from 1.00 to 1.09. This sample does not prove the distribution or its limits
in independent training.

[TMA's fan calculator](https://tma.main.jp/uma/fan_calc.php) lists the URA finale win rewards as
7,000, 10,000 and 30,000. These races occur after the regular calendar. In independent training,
the [objective-race rule](shoppo-independent-training-race-odds.md#objective-races) guarantees wins
for objectives that require a placing. These rewards describe a completed run.

The [community race-program table](https://wikiwiki.jp/sppenpen/レープロ) gives the placing ratios
below. This is secondary evidence; it is not an official specification. No separate post-race event
fan increase is included in these ratios.

| Place | Share of first-place fans |
|---|---:|
| 1 | 100% |
| 2 | 40% |
| 3 | 25% |
| 4 | 15% |
| 5 | 10% |
| Below 5 | No placing reward |

[Shoppo's empirical loss-place table](shoppo-independent-training-race-odds.md#finishing-place-on-a-loss-18-runners-no-streak)
uses 18 runners. Applying it to the win chance after streak penalties is an approximation.
Runner counts and all possible loss outcomes are not known for every agenda race.

## Race fans in independent training

Seven user runs with known decks and agendas, in the [Fuji observations](../fuji-independent-training-runs.json)
and the [calibration runs](../grandmasters-calibration-runs.json). "Race base" is the first-place
fans of the agenda's races at the placings logged, with the 700-fan debut, plus the 47,000 of Our
Grand Concert's three scenario races.

| Run | Scenario | Fan Bonus | Race base | Fans logged |
|---|---|---:|---:|---:|
| Calibration run 5, all wins | Grandmasters | 80% | 97,200 + scenario races | 314,086 |
| Calibration run 3, all wins | Grandmasters | 80% | 217,700 + scenario races | 550,985 |
| Calibration run 1, one loss in an unknown race | Grandmasters | 80% | 297,300 + scenario races | 697,548 |
| Calibration run 2, all wins | Grandmasters | 88% | 297,300 + scenario races | 740,627 |
| Calibration run 6, all wins | Our Grand Concert | 88% | 344,300 | 720,816 |
| Fuji run 1 | Our Grand Concert | 68% | 276,350 | 530,666 |
| Fuji run 2 | Our Grand Concert | 68% | 274,100 | 525,656 |

Grandmasters has no concerts, and runs 3 and 5 differ only in the agenda, so the two solve for both
unknowns: fans = race base × (1 + Fan Bonus) × 1.092, with 62,562 base fans from the three
Grandmasters races. Those values give 738,919 for run 2 and 707,476 for run 1 before its loss.

With the multiplier at 1.09, the top of GameWith's manual range, the Our Grand Concert runs leave
24,613 and 23,724 fans for the Fuji runs' concerts and 15,276 for run 6's. Four great promotional
concerts and a special final give 24,000 with no multiplier. The same multiplier leaves 62,885,
63,128 and 64,123 base fans for the Grandmasters races in runs 5, 3 and 2. How the Grandmasters
total splits over its three races is not known.

## Support effects by level

[Umasim's support data](https://github.com/mee1080/umasim/blob/018546efe2e555c87128d3962603117904910337/data/support_card.txt)
provides an independent comparison for the cached GameTora level anchors. Interpolate linearly
between explicit anchors, round down, keep zero before the first unlock, and hold the last value
after the final anchor. Unique effects have their own unlock level.

Light Hello SSR has Fan Bonus 5/6/8/10/10 and Race Bonus 1/2/3/5/5 at LB0 through LB4.
Her LB2 level is 40. The six-card deck in the [Fuji observations](../fuji-independent-training-runs.json)
has 68% Fan Bonus at the level caps corresponding to the reported LBs.
