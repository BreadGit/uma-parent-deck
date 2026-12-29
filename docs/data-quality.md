# Data sources and validation

The app uses GameTora game data, umamusu.wiki's skill ratings, community measurements, and documented
model assumptions.
These need different checks. A valid JSON shape does not establish completeness or prove a
measurement applies to the selected limit break, race count, or game version.
The shapes of `data/*.json` are the types in `src/types.ts`; `tests/data.test.ts` checks them.

## Updating data

`npm run fetch` runs `node scripts/refresh-data.ts`, which downloads the static GameTora sources,
refreshes page data, normalizes the complete set, refreshes the skill ratings, refits the model and runs
`npm run check:data`; `--help` lists the steps. A failed step stops the command; how a stop at either
source ends it is under [source requests](#source-requests). The command then shows whether requests
are switched off, and fails while they are.
Python with NumPy and openpyxl is required for fitting and the measurement checks.

For an offline rebuild of the saved snapshots, run `npm run recover:data`.

`npm test` includes the same data checks alongside the model and state tests. Application
changes still require the repository's browser verification. Data checks do not replace it.

## Source requests

Every request to GameTora or umamusu.wiki goes through `send` in `scripts/source-host.ts`: one request at
a time, the policy's delay after the previous answer on a monotonic clock, and no more than the run's
cap. A run's first request also waits the delay, since another process may just have made one. The
`GAMETORA` and `UMAMUSU_WIKI` policies in `scripts/source-request.ts` set the delays, caps and size and
time limits. Nothing is retried.

One switch, in `scripts/source-switch.ts`, covers both sites. A run switches it off before its first
request and back on only after every request finished with the expected answer. `npm run fetch` is one
run from its first step to its last: the switch stays off through the GameTora and wiki fetches, the fit
and the data check, and goes back on only when every step succeeded. Any other ending
leaves it off with nothing left to do: an unexpected answer, a timeout, an error, a cancelled or
killed process, or reaching a cap. If the switch cannot be read or switched off, nothing is sent.
While it is off, every run sends nothing and says since when, why if known, and how to resume; it fails,
except a scheduled workflow run within 3 days of a recorded failure, which skips the refresh. Resuming is
allowed a day after the failure at the earliest, or at the time a site's Retry-After names if that is later.
The scheduled workflow allows it an hour after the failure when its fetch finished cleanly and a later step,
such as the tests, failed. A failure whose time was not recorded, such as a killed fetch, counts from when
the next fetch or resume finds the switch off; until then the status shows the resume time as if it
failed now.

- **Local runs** use a file, which exists while requests are off; `node scripts/source-switch.ts --help`
  says where it is, shows the state without an option, never changing it, and resumes with `--resume`.
  Deleting the file switches requests on without the wait.
- **The scheduled workflow** uses a branch; see [game data updates](deployment.md#game-data-updates).

An answer is unexpected unless it is the whole file asked for (`judge` in `scripts/source-host.ts` lists
the cases). The first unexpected answer ends that site's requests for the run and leaves the switch off.
A GameTora stop fails the refresh, since a partial download is not a complete snapshot. A wiki stop
does not: the refresh goes on with the ratings it has
([umamusu.wiki skill ratings](#umamusuwiki-skill-ratings)). Reaching a cap ends requests the same way as
an unexpected answer; each cap is set above what a run plans, so only a runaway reaches it.

Known limits, accepted as they are:

- The transport sees at most 1,000 header lines of an answer, Node's limit; a Retry-After,
  `cf-mitigated` or coding header after those is not seen.
- A `Content-Encoding` value of `identity` counts as no coding. A `Transfer-Encoding` other than
  `chunked`, `identity` included, is unexpected.
- The local switch and the workflow's are separate, so a stop in one does not reach the other. A
  different `HOME`, `XDG_STATE_HOME` or `UMA_SOURCE_SWITCH` selects a different local switch.
- A table that downloads cleanly and later fails the importer's own validation does not stop the
  remaining requests of that run; the switch stays off afterwards.
- A change of the computer's clock can shorten or lengthen the wait before a resume. A Retry-After in
  an obsolete date form or out of range counts as none, so the wait is a day. A Retry-After on an
  interim answer is lost if the final answer times out.

## GameTora

The importer checks required source tables, IDs, cross-file references, event structures and
normalized values before writing application data. Reconciliation covers Global supports,
trainee outfits, skills, the G1 calendar, ranks, effects and scenario data. Source IDs identify
records; character names alone cannot distinguish alternate cards or outfits.

Global event overrides and historical reward versions take precedence over newer JP rewards.
The selected content period has explicit canaries. A new period or a changed canary requires
review, rather than silently continuing with the previous period.

Unknown support-effect IDs and unique payloads remain in the data so the UI can flag them.
Unexpected structures that cannot be interpreted safely stop normalization. Reward flags also
remain in the data. Unverified skill-reward flags appear in source explanations and support
coverage; the model does not invent a probability for their meaning.

Page caches track their source inputs and cached contents. Changed inputs or corrupted contents
invalidate a cache entry. Legacy caches remain usable offline after structural reconciliation;
their first online refresh establishes revision records. Once those records exist, incomplete
refreshes cannot be normalized as a complete snapshot. Cache validation does not prove an
unchanged upstream page is correct. Explicit forced page refreshes remain available with
`node scripts/fetch-event-names.ts --force`.

GameTora requests follow the `GAMETORA` policy in `scripts/source-request.ts` and the rules for
[source requests](#source-requests). One process makes every GameTora request of `npm run fetch`, so one
throttle spaces them and one cap counts them. A whole HTTP 404 means only that an image does not exist,
and a redirect is followed only to another path on the same GameTora host, over https on the default
port and without credentials. A JSON file must be valid UTF-8 JSON of the expected shape,
and a PNG must pass `pngFile` in `scripts/gametora-request.ts`, which checks its whole structure and
bounds its decoded size. Ids, page names, manifest hashes and the build id from GameTora's data are
checked against their exact shape before they name a file or an address.

Offline normalization must preserve the last actual fetch time. Regeneration is not evidence
that the source was fetched again.

## umamusu.wiki skill ratings

`scripts/fetch-skill-ratings.ts` reads the game's own evaluation points (`skill_data.grade_value`)
from umamusu.wiki: its [list of skills](https://umamusu.wiki/Game:List_of_Skills) for normal, gold
and unique skills, and each evolved skill's own page, since the list leaves evolved skills out. It
caches the values in `data/raw/umamusu-wiki-skills.json` and builds `data/skill-ratings.json` from
them, keyed by skill id; the wiki's content is CC BY-SA 4.0 and the page footer credits it. What
the pages show is in [skill evaluation](umamusume/refs/skill-evaluation.md#umamusuwikis-skill-values).

A refresh requests the list once, then only the released evolved skills the cache has no value for,
at most a run's cap. The `UMAMUSU_WIKI` policy in `scripts/source-request.ts` sets the spacing, the
cap and the size and time limits, and `node scripts/fetch-skill-ratings.ts --help` lists
the options. A list that drops or changes many cached values, or a build that rates far fewer skills
than now, is held back with a warning (`MIN_KEPT_SHARE` and `MAX_CHANGED_VALUES` in the script);
`--accept-changes` takes it after a check. Holding one back does not end the run's requests or leave the
switch off.

The wiki follows the rules for [source requests](#source-requests); it is never redirected. A page
that was read whole but cannot be used also ends the run's wiki requests: one the parser does not
recognize, or a value that fails `entryProblem` in the script, which requires a canonical skill id, a
value in `RATING_RANGE` and, for an evolved skill page, a skill GameTora lists as a released evolved
skill with the same Japanese name and parent. The cache is checked for ids and values only; a cached
value that no longer matches GameTora is listed under `missing` instead. After a stop, the ratings are
rebuilt from the cache and the values read before it, so they follow new GameTora data; an unreadable
cache keeps the ratings file as it is and also leaves requests switched off.

A whole HTTP 404 for an evolved skill page that is the wiki's own page for a page that does not exist
(its `wgPageName` is the skill's page, its `wgArticleId` is 0, and it has MediaWiki's `noarticletext`
notice) means the wiki has no page for that skill yet; the run goes on, and a later refresh asks again.
A 404 that does not look like that is unexpected.

A value is used only when the wiki's Japanese name, and for an evolved skill the skill it evolves
from, match GameTora's. `data/skill-ratings.json` lists every released normal, gold and evolved
skill without a value under `missing`, with the reason. Those keep the rarity fallback in
`skillScore` (`src/model/rank.ts`).

## Community measurements

`analysis/measurement_sources.py` derives the extracts from the original saved sources. It
finds both workbook card tables by their headers and preserves source locations, card IDs,
run counts, quality flags and exclusion reasons. Populated rows outside recognized tables,
duplicate observations, changed headers and unrecognized formats fail extraction.

Loopacord rows qualify only when the source marks them updated and sufficiently tested.
The source's approximately 28-race schedule is a calibration reference, not proof of an exact
race count in every run. A `50+` count remains a lower bound in the UI. Unqualified rows remain
in the extract but do not become observed references or training examples.

Fujikiseki medians come from the displayed median values; means come from the explicit mean
metadata. The saved report contains mixed aggregates. Its hidden per-limit-break rows contain
no saved measurements. These aggregates remain available for inspection but cannot establish
an exact limit break and compatible run conditions, so the current fit excludes them.

The workbook's race and focus parsers check headers and match run IDs. Per-card contributions
must sum to the recorded deck totals. Trainee growth uses explicit outfit IDs. Total, event and
card summaries of the same runs are not independent samples.

The fitted model records hashes of its source data and fitting code. Tests reject a stale model
and direct the updater to refit. They also compare the generated extracts against the saved
sources. Hand-editing an extracted number cannot silently change the next fit.

## Limits of the evidence

Known gaps in the imported data: career goals come per character, so an alternate outfit shows the base
outfit's goals; the two Group cards' random events and Team Sirius's sixth chain event are incomplete.

Source reconciliation establishes what was imported and why. It cannot establish that every
community reading or upstream game description is correct. Model evaluation holds complete
cards out of training; it does not validate all game mechanics or full-deck outcomes.

Numerical rules and estimates live in `src/model/rules.ts` and `src/settings.ts`. Their source
notes distinguish measurements from assumptions. Unmeasured rates, unknown source flags,
missing deck context and effects absent from the formula remain limitations. Keep those
limitations visible when changing labels or adding new data.
