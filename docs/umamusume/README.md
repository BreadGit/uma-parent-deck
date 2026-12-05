# Umamusume game information

This directory is for game information only: mechanics, terminology, saved guides, and reference
datasets. Keep project architecture, implementation notes, plans, and progress reports outside it.
Project behavior is documented in the [root README](../../README.md) and [tool glossary](../GLOSSARY.md).

Use these local references before browsing for game information. Check source dates and whether a
rule applies to Global or JP. The [curated reference index](refs/README.md) describes evidence and conflicts.

- [Game basics and mechanics](GAMEPLAY.md): start here for the career loop, account progression,
  ordinary races, independent training, supports, skills, and parent farming. This replaces the
  outdated beginner and mechanics PDF/text pairs while retaining their useful broad context.
- [Game glossary](GLOSSARY.md): Global terminology and community equivalents.
- [Curated references](refs/README.md): spark generation, inheritance, race odds, rating tables,
  support effects, and saved scenario guides.
- [Two Fuji independent-training runs](fuji-independent-training-runs.json): user-reported inputs,
  race finishes, final stats, fans and ratings. Two observations, not a calibration dataset.
- [Two Oguri Cap Grandmasters runs](grandmasters-independent-training-runs.json): user-reported
  53-race runs without the scenario card, with each card's contribution, the Events row and every hint.
- [Grandmasters calibration runs](grandmasters-calibration-runs.json): user-reported runs with one
  fixed deck, parents and trainee, varying the fifth card, the agenda and the scenario.
- [Grandmasters real runs](grandmasters-real-runs.json): user-reported parent-training runs with their
  trainee, deck, agenda, running style and parents' sparks, and the skills learned.
- [Fujikiseki scenario views](fujikiseki-scenarios-2026-12-03/): the insights page filtered by
  scenario, saved 2026-12-03, and its card rows as `cards.json`.
- [Loopacord workbook](loopacord-independent-training-research.xlsx) and
  [card data](loopacord-card-data.csv): independent-training measurements, including chain completion.
- [Fujikiseki report](fujikiseki-insights-2026-09-04.html), [CSV](fujikiseki-card-table.csv), and
  [JSON](fujikiseki-card-table.json): saved independent-training observations.
