# Data sources and validation

The app uses GameTora game data, umamusu.wiki's skill ratings, community measurements, and documented
model assumptions.
These need different checks. A valid JSON shape does not establish completeness or prove a
measurement applies to the selected limit break, race count, or game version.
The shapes of `data/*.json` are the types in `src/types.ts`; `tests/data.test.ts` checks them.

## Updating data

`npm run fetch` downloads the static GameTora sources, refreshes page data, normalizes the
complete set, refreshes the skill ratings, refits the model, and runs `npm run check:data`. A failed
stage stops the command, except the skill ratings, which keep their saved data with a warning (see
[umamusu.wiki skill ratings](#umamusuwiki-skill-ratings)); in the scheduled workflow a wiki stop still
fails the run once the data is committed ([source requests](#source-requests)).
Python with NumPy and openpyxl is required for fitting and the measurement checks.

For an offline rebuild of the saved snapshots, run `npm run recover:data`.

`npm test` includes the same data checks alongside the model and state tests. Application
changes still require the repository's browser verification. Data checks do not replace it.

## Source requests

Every request to GameTora or umamusu.wiki goes through `send` in `scripts/source-host.ts`: one request at
a time, the policy's delay after the previous answer on a monotonic clock, and no more than the run's
cap. A run's first request also waits the delay, since another process may just have made one. The
`GAMETORA` and `UMAMUSU_WIKI` policies in `scripts/source-request.ts` set the delays, caps, size and
time limits and waits: a workflow run makes at most `GAMETORA.requestsPerRun` GameTora requests, of
which the `--due` check may make `GAMETORA.attempts`, and the wiki fetch asks for the list and at most
`UMAMUSU_WIKI.skillPagesPerRun` evolved skill pages. `--skill-pages` can lower that, not raise it.

Each source has a request record, `requests/gametora.json` and `requests/umamusu-wiki.json`. While a
`refusal` is in force, no request is made to that source until someone has checked it and deleted the
entry; while a `wait` is in force, none is made before its time. An answer that asks for a wait of
more than `LONGEST_WAIT_MS` in `scripts/source-host.ts`, seven days, is a refusal that keeps the wait. A
record that cannot be read stops every request to its source. The record is written before each
request with a wait of the policy's `backoffMs`, rewritten when the headers arrive with their outcome
(an answer still to be read counts as a refusal), and rewritten once the body has been read with the
final outcome; a retry or a followed redirect keeps the wait written before it. A Retry-After the run does not wait out before a GameTora
retry adds a wait at least that long, on any answer from either source, which stays after the refusal
is deleted.

Each record has a lock beside it, named after the record with `.lock`. A run that finds the lock stops.
A run removes its lock when it ends, unless a request's answer may not have been recorded: writing the
record failed after the request was sent, the transport failed in an unexpected way, or the run was
killed. Then the lock stays and the next run in that checkout stops; delete it by hand once no fetch is
running and the record has been checked. Each checkout has its own locks and records, so runs in two
worktrees at the same time are not spaced from each other.

In the scheduled workflow, `scripts/keep-request-records.ts` pushes both records to `main` after the
`--due` check and the refresh, also when either failed, combined with `main`'s copies so that every stop
on either side stays; a lock left behind, or a record this run left, the base commit holds or `main`
holds that cannot be read, becomes a refusal for that source. The data commit never carries the records
([deployment](deployment.md#game-data-updates)). The step then lists what needs attention: a refusal in
force, from this run or an earlier one, a wait this run recorded, a wiki `pending` conflict, and a wiki
cache or `pending` value that stops requests though the record holds no stop. Any of these, or a failure
of the step itself, fails the workflow run.

Known limits, accepted as they are:

- When `main` cannot be fetched or all three push attempts are rejected, the step fails and the stops this run recorded are lost with the runner, as they are when
  the runner dies before the push.
- When an answer carries several Retry-After values that disagree, the latest time counts.
- The transport sees at most 1,000 header lines of an answer, Node's limit; a Retry-After,
  `cf-mitigated` or coding header after those is not seen.
- A `Content-Encoding` or `Transfer-Encoding` value of `identity` counts as no coding.

Other limits: a stop the workflow records reaches a local run only after the checkout pulls `main`, and
a local `npm run fetch` reads only the local records, so pull `main` first and commit and push a stop it
records. Once a refusal is deleted, requests resume at the next refresh that runs; for the wiki that
needs a changed GameTora manifest or a manual run of the workflow.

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
throttle spaces them and one cap counts them. `classifyGameTora` in `scripts/gametora-request.ts` decides
what each answer allows: only a whole HTTP 200 is used, and a whole HTTP 404 means only that an image
does not exist. No answer or a plain server error is retried within the policy's attempts and then
waits; a redirect within GameTora is followed within them. Every other answer is a refusal: HTTP 401,
403 or 429, a bot check (looked for in every body except an HTTP 200 sent as JSON or PNG), an encoded
answer, one that is not readable HTTP, one not read whole whatever its status, a partial HTTP 206, and a
file that is not the JSON or PNG it should be. Ids, page names, manifest hashes and the build id from
GameTora's data are checked against their exact shape before they name a file or an address.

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
cap, the size and time limits and the waits, and `node scripts/fetch-skill-ratings.ts --help` lists
the options. A list that drops or changes many cached values, or a build that rates far fewer skills
than now, is held back with a warning (`MIN_KEPT_SHARE` and `MAX_CHANGED_VALUES` in the script);
`--accept-changes` takes it after a check.

The wiki follows the rules for [source requests](#source-requests); `classifyWiki` in the script decides
what each answer allows. Any answer other than the whole, expected page is a refusal: a refusal status, a
redirect, a bot check, an encoded answer, an answer that is not readable HTTP, and a page that was not
read to the end because it was cut short, too large or too slow. So is a page that was read whole but
cannot be used: one the parser does not recognize, or a value that fails `entryProblem` in the script,
which requires a canonical skill id, a value in `RATING_RANGE` and, for an evolved skill page, a skill
GameTora lists as a released evolved skill with the same Japanese name and parent. The cache is checked
for ids and values only; a cached value that no longer matches GameTora is listed under `missing`
instead. Only a server error or no answer at all waits instead, for the policy's `backoffMs`.

One answer is neither: a whole HTTP 404 for an evolved skill page that is the wiki's own page for a page
that does not exist (its `wgPageName` is the skill's page, its `wgArticleId` is 0, and it has MediaWiki's
`noarticletext` notice). The record's `skipped` entry then holds that skill back for the policy's
`missingSkipMs`, 30 days, and the run goes on to the next skill; a Retry-After on that answer still holds
the whole wiki. A 404 that does not look like that is a refusal.

The record's `pending` entries hold evolved skill pages read whose values the cache does not hold yet,
so a run that fails after reading them does not ask for them again; the next run moves them into the
cache. A pending value the cache does not hold that fails `entryProblem`, for example because GameTora
renamed the skill meanwhile, or that differs from the cache's, stops requests until the record is fixed.
While the record cannot be read or used, the ratings are still rebuilt from the cache without its
pending values, so they follow new GameTora data; an unreadable cache keeps the ratings file as it is.
When the workflow combines the record with `main`'s, a pending value the two hold differently, after
dropping those `main`'s cache already holds, is reported and `main`'s is kept.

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
