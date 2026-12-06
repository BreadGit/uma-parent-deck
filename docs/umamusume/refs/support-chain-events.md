# Support card chain events

How far a support card's chain gets in independent training, and the outcomes that stop it.

## Reach measurements

Loopacord's workbook ([saved copy](../loopacord-independent-training-research.xlsx), sheet "Chain
Finish Rate Data") logs 102 independent-training runs with one 23-race deck. Each column records
whether a run got a skill that one chain stage gives. The sheet names a column by character and skill
only; the card below is the one whose chain gives that skill in GameTora's event data
(`data/cards.json`, fetched 2026-12-02).

| Sheet column | Card and skill | Stage | Runs with it |
|---|---|---|---:|
| SSR First Chain | King Halo [Tonight, We Waltz]: Uma Stan | 1, option 2 | 69% |
| SSR Second Chain | Kitasan Black [Fire at My Heels]: Straightaway Adept | 2, option 2 | 36% |
| SSR Third Chain 1 | Kitasan Black [Fire at My Heels]: Professor of Curvature | 3 | 11% |
| SSR Third Chain 2 | King Halo [Tonight, We Waltz]: Blinding Flash or Gap Closer | 3 | 13% |
| SR First Chain | Curren Chan [Cozy Cute Memory ♪]: Shrewd Step | 1, option 2 | 74% |
| SR Second Chain 1 | Curren Chan [Cozy Cute Memory ♪]: Sprint Corners ○ | 2 | 39% |
| SR Second Chain 2 | Mejiro Ryan [On and Off the Court]: Nimble Navigator | 2 | 31% |
| SR Second Chain (Agemasen) | Shinko Windy [///WARNING GATE///]: Shifting Gears | 2, one of two outcomes | 23% |

None of these five cards has an outcome that ends its chain (next section), so the first seven
columns measure how often a chain reaches each stage when nothing stops it early. The Shinko Windy
column counts runs that got Shifting Gears, which only one of her two second-stage outcomes gives,
so it measures the hint and not the reach of her second stage. Other decks and race schedules are
unmeasured.

## Outcomes that end a chain

GameTora's event data gives some outcomes a reward of type `ee`. In the 2026-12-02 data, 34 of the 485
chain events carry it, on 31 SSR and SR cards. The saved data does not include GameTora's label for
the reward. Reading it as "the chain stops after this outcome" rests on where it appears:

- It is never on a card's last chain stage.
- On an earlier stage it marks a whole option or one of an option's outcomes. Sweep Tosho [Lamplit
  Training of a Witch-to-Be]'s first stage gives Maverick ○ +5 in its second option, which carries
  it. Twin Turbo [Turbo Booooost!]'s top option at stages 1 and 2 has two outcomes, one of which
  carries it; at stage 2 the other outcome gives Leader's Pride +3. Matikanefukukitaru [Touching
  Sleeves Is Good Luck! ♪] has the same shape at stages 1 and 2, with no skill in the outcome that
  continues.
- It also appears outside chains: on random event 2 of the ten R, SR and SSR cards of Tazuna
  Hayakawa, Aoi Kiryuin, Riko Kashimoto, Sasami Anshinzawa and Light Hello, and on Nishino Flower's
  trainee choice event 4 ("Catching the Evening Blooms"). What it stops there is not established.
  Light Hello [From the Ground Up] was in every Loopacord run above and her date finale came in all
  102, so it did not stop her dates there; the sheet does not record whether the marked outcome
  happened in those runs.

The game does not publish outcome odds. For a stage like Matikanefukukitaru's, whether the chain goes
on depends on those odds, which nobody has measured.

## Logged runs

- **Matikanefukukitaru [Touching Sleeves Is Good Luck! ♪]** was in the deck of all four
  [real runs](../grandmasters-real-runs.json) and of Oguri fan run 1
  ([records](../grandmasters-independent-training-runs.json)). None lists her third stage's Lucky Seven
  or Super Lucky Seven among event hints; fan run 1 has Lucky Seven as her training hint. If the
  third stage came at the measured 12%, five runs without it would happen 53% of the time; at a
  quarter of that, which even odds at two half-ending stages give, 86%. The runs fit both.
- **Mihono Bourbon [Pal-Assisted Training]**, in the same four real runs, ends her chain only in her
  first stage's second option (Corner Recovery ○). The runs prioritized Wet Conditions ○ alone, so
  the first stage took its top option, which continues, and no run lists Corner Recovery ○ under
  event hints. Run 4 lists Front Runner Straightaways ○ there, which her second stage gives, but so
  does the trainee's story event "Got a Bite", so the records do not place it.
