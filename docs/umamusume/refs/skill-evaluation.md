# Skill evaluation and purchase costs

The game's own evaluation points are published by umamusu.wiki ([its pages](#umamusuwikis-skill-values), read
2026-12-06). The [GameWith evaluation simulator](https://gamewith.jp/uma-musume/article/show/279309)
([its skill tables](#gamewiths-skill-tables), checked 2026-12-06) gives its own table; an earlier copy of it, of
2026-09-17, went through
[UmaTools' extractor](https://github.com/daftuyda/UmaTools/blob/7d3a4e16a73bdccd6794e89546e3cd037f4b9ae5/scripts/data/gamewith-skills.js)
and gave the same values for every skill both rate.

Skills of the same rarity can have different evaluation values. Examples before aptitude adjustments:

| Skill | Evaluation points |
| --- | ---: |
| Focus | 129 |
| Concentration | 394 |
| Right-Handed ○ | 129 |
| Right-Handed ◎ | 174 |
| Corner Recovery ○ | 217 |

Aptitude-conditioned skills can have individual scores for each aptitude bucket. UmaTools also
uses approximate multipliers for missing bucket values and compound conditions: S/A at 1.1,
B/C at 0.9, D/E/F at 0.8 and G at 0.7. These are fallback estimates, not verified multipliers
for every skill. An unconditioned skill receives its base value. See the
[rating-table source scope](umatools-rating-tables.md#skill-rating-and-aptitude-buckets).

Hint levels 0 through 5 discount SP costs by 0%, 10%, 20%, 30%, 35% and 40%.
Each discounted purchase cost is rounded down. Upgrades require lower forms to be bought;
the final rating counts the highest bought form rather than adding every prerequisite's rating.
The trainee's ordinary innate and awakening skills consume SP too. Her own unique skill has
a separate level-based evaluation value.

## umamusu.wiki's skill values

Read 2026-12-06. umamusu.wiki builds its skill pages from its copy of the game database: the module behind them,
[Module:Game/Skills/Data](https://umamusu.wiki/Module:Game/Skills/Data), reads the `skill_data` table and gives
each skill `evalPoint = skill_data.grade_value`. The wiki's content is under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

- **[List of skills](https://umamusu.wiki/Game:List_of_Skills).** 1,524 rows in five tables (common, rare,
  negative, unique and inherited unique skills). Each row links `/Game:Skills/<id>`, where the id is the game's
  skill id, the one GameTora uses. "Eval. Points" is the skill's value: Right-Handed ○ 129, Right-Handed ◎ 174,
  Right-Handed Demon 461, Focus 129, Concentration 394. "Skill Points" is the cost of the skill's whole upgrade
  path, not its own: Right-Handed Demon shows 330 where GameTora's cost is 130.
- **Coverage.** The list has all 491 released skills a trainee can buy, the debuffs among them (Right-Handed ×
  −129, Corner Adept × −262). That includes golds GameWith's tables lack, such as You've Got No Shot, Reignition
  and Crystal Clear, each 508. It has no evolved skills. Released unique skills show 340, or 240 for 18 of them;
  the game scores a trainee's own unique skill by its level instead.
- **Evolved skill pages** (`/Game:Skills/<id>`) show the "Evaluation Points" and the skill each evolves from:
  Breakaway Scheme (102001211) shows 633 and evolves from Escape Artist (200541). The wiki's Cargo table of skills
  has no rating field, so each evolved skill's value is read from its own page.
- **Version.** The wiki marks the skills that are only on the Japanese version, which suggests its database copy
  is Japan's. A value that differed between versions would be Japan's here. The eleven logged Global runs that bought skills reproduce
  exactly with the wiki's values for the skills they bought
  ([unique skill level and the rating](independent-training-scenarios.md#unique-skill-level-and-the-rating)).

Compared on 2026-12-06 with the 674 values taken from GameWith's tables for released skills: all 439 normal and
gold values are equal. Of the 235 evolved values, 234 are equal; Slick Serving (華麗なサーブ, 103102211) is 588 in GameWith's table
and 633 on the wiki. The wiki also rates Ready for a Red-Hot Tech! (633), which GameWith's table spells differently
(below).

## GameWith's skill tables

The simulator page embeds its data as JavaScript arrays. The copy fetched on 2026-12-06 has 1,068 skill
rows and 691 evolved skill rows.

The page says its values are GameWith's own checks plus data verified by 地雷さん, published with
permission. Its footer asks readers not to reproduce the site's content without permission or collect
it automatically (スクレイピング), and says detected automated collection may be blocked.

- **Skill rows** (`skillDatas`) give a Japanese name, a class (1 normal, 2 gold, 3 unique) and
  evaluation points. A ○ skill's row holds two numbers, the ○ form's points and the ◎ form's addition:
  右回り◯ (Right-Handed) is `129,45`, so ○ 129 and ◎ 174.
- **Gold rows** with a prerequisite (`p`) give their points above it: 神速 (Divine Speed) is 370 over
  快速 (High Speed, 263), 633 in all; 右回りの鬼 (Right-Handed Demon) is 287 over 右回り◎, 461.
  太陽の叡智 (Wisdom of the Sun) is 370 over 陽の加護 (263), 633. Golds without a prerequisite, such as
  大逃げ (370), give their whole value.
- **Evolved rows** (`evoSkillDatas`) give the evolved skill's name, the gold skill it evolves from and
  its points: 633 for 575 of the 691 rows, the rest from 394 to 758. 脱出大作戦 (Breakaway Scheme),
  from 脱出術 (Escape Artist), is 633.
- **Unique skills** are 180 in the table, except three at 216 (黄金を訪ねて, ずっとずっと輝いて,
  光れ！弾けろ！超新星爆発！). The game scores a trainee's own unique skill by its level instead.
- 24 rows carry a `bug` flag that the page's text does not explain.

The real runs check these values: with Divine Speed and Wisdom of the Sun at 633 and Breakaway Scheme at
633, every logged rating is exactly its stat score, unique skill and bought skills' ratings
([unique skill level and the rating](independent-training-scenarios.md#unique-skill-level-and-the-rating)).

What the tables do not settle:

- 聖女の試練 is the one normal row with a prerequisite (70 over 聖女の挑戦). The page does not show
  whether 70 is its whole value or an addition.
- The page does not list some Global skills: the gold skills 逃亡禁止令 (You've Got No Shot), 再燃焼
  (Reignition) and 明鏡止水 (Crystal Clear) among others, the scenario reward skills, and the debuffs.
- It spells one evolved skill 押忍ッ！気合十分ッス！ where GameTora has 押忍ッ！気合十分っス！ (Ready for a
  Red-Hot Tech!), with a hiragana っ in 十分っス.

## Hint levels in completed runs

The user's first three real runs ([records](../grandmasters-real-runs.json), the Skill Hints pages by
source and, for run 1, the Learn screen after buying) show how the levels arise and what they cost.

- **Summing.** The Learn screen shows one level per skill, the sum of its sources' levels capped at
  5 ("max"). Every one of the 29 skills it still offered in run 1 shows that sum.
- **Prices.** Each offered price is the full price at that level, rounded down, plus the same for
  any lower form not yet bought: Vanguard Spirit costs 320 because its white form, Keeping the Lead,
  160 at level 0, was not bought. The two inherited unique skills, Barcarole of Blessings and Lights
  of Vaudeville, cost 120 at max and 130 at level 4: 200 before the discount.
- **◎ forms** have no hints of their own and show the white form's level: Summer Runner ◎ at 3 from
  Maruzensky's Summer Runner ○ hint, Inner Post Proficiency ◎ at 1.
- **Gold forms** have their own level. Their white and ◎ forms must be bought first, at their own
  level, or at full price when unhinted: run 1 bought Firm Conditions ○ and ◎ at level 0 for Firm
  Course Menace, and High Speed at level 0 for Divine Speed.
- **Run 1's whole spend.** Its bought skills and their prerequisites at these levels cost 2,774,
  exactly its 2,803 skill points less the 29 left. Runs 2 and 4, whose Learn screens were not
  captured, price the same way at 2,846 of 2,874 and 2,756 of 2,843 skill points, taking run 4's
  Breakaway Scheme as Escape Artist bought with Fast-Paced.
- **Training hints** come in steps of one level plus the card's Hint Levels effect (GameTora's card
  data): Shinko Windy [Onwards, Demon Queen Lackeys!] (Hint Levels 3) hinted at 4 or max, Agnes
  Digital [Digital's Recharge Station] (2) at 3 or max, and Mihono Bourbon [Pal-Assisted Training]
  and Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪] (none) at 1 or 2. A card's event hints
  are logged under the card too, at their own level. Of the 51 card hints in those three runs, 48 fit
  a whole number of steps, max, or steps plus one of the card's event hints. The step rule is an
  approximation: the other three, all Maruzensky [Sentimental Flare ♪] (Hint Levels 2) hints at
  level 1, do not fit it and stay unexplained. They are Front Runner Straightaways ○ in run 2 and
  Leader's Pride and Groundwork in run 3, none of which her events give. Logging, for each hint
  Maruzensky gives in a run, the turn, the level shown right after it and her bond gauge would show
  whether the effect is missing from some pickups, for example before a bond or level threshold.
  Run 4's 16 card hints fit the rule except one, again Maruzensky's: Leader's Pride at level 4, a
  step of 3 and 1 more.
- **Event hints** match the levels in GameTora's event data: Seiun Sky's Fast-Paced +2, the
  Progenitors and Guides outing's Divine Speed +3, and +1 for the other card and trainee events. The
  Grandmasters hints are in
  [Grandmasters skill hints](independent-training-scenarios.md#grandmasters-skill-hints).
- **Our Grand Concert's completion hints.** Calibration run 6, the one logged Concert run, lists I
  Wanna Win with You at level 3 and On the Way to Our Dream at level 1 under Event hints. GameTora's
  event data (`data/raw/training_events__scenario.json`, fetched 2026-12-02) lists them in two
  finale events gated on songs learned: event 6838 (1 to 17 songs) gives On the Way to Our Dream +1,
  and event 6839 (18 to 22 songs) gives I Wanna Win with You +1 at 18 to 21 songs and +3 at 22. By
  that data a run gets one or the other, and the +3 says run 6 learned 22 songs. Run 6 is the only
  record of the gold's level, so none shows the +1 at 18 to 21 songs or how often runs reach 22. No card or
  character event in the data gives On the Way to Our Dream, and run 6 does not log its song count,
  so the records do not show where its level-1 hint came from: the finale events may not be
  exclusive in play, or another source gave it. Runs that log their song count and every source of
  the white hint would narrow it down. The planner prices the completion gold at +3 whenever it is
  awarded: on this 200 SP gold that is 140 SP, 40 below the 180 of a +1 hint.
- **Innate and awakening skills** are offered with no hint level, at full price: Hesitant Pace
  Chasers 130, Keeping the Lead 160, Front Runner Savvy ◎ 130.
- **Inheritance hints** vary: a single activation of a 2★ white spark gave levels from 1 to max
  across those three runs (Groundwork 1, Ignited Spirit WIT 2, Fast-Paced 3, Uma Stan 4, Front Runner
  Straightaways ○ max). The records do not show what sets the level.
- **Fast Learner** (run 3) lowers prices further. At the hint prices run 3's purchases would cost
  3,302 against its 2,944 skill points, taking Breakaway Scheme (脱出大作戦, shown as evolved) as
  Escape Artist (脱出術) bought with Fast-Paced. 10 more points of discount give 2,899, and 10% off
  the discounted prices 2,964, which it could not have afforded. The records do not fix the size.

UmaTools' combined CSV can substitute an SP cost for a missing evaluation value. Such rows
are not evidence of a skill's actual rating. Its direct GameWith export distinguishes sourced
evaluation values from these fallbacks. Japanese names and rarity must agree when matching
skills across datasets; do not use a GameWith row ID as a GameTora skill ID.
