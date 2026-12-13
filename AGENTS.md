# Working rules for this repo

Choose verification proportional to the change. For documentation-only edits, review the text, links,
and diff. For isolated UI copy or styling edits, inspect the affected UI and run relevant layout or
browser checks. For changes to calculations, state, data loading, or shared application code, run
`npx tsc --noEmit`, `npm test`, and `npm run smoke`. Verify the requested behavior as well as test results.

The analysis tests inside `npm test` run Python unittest modules and need `python3` with numpy and openpyxl.
Without them those tests skip with a notice in the summary rather than failing; treat a skip as untested, not passing.
`npm run test:quick` skips them on purpose for the inner loop; run `npm test` before reporting work complete.
Changes to the inventory scanner also run `npm run test:scanner`.

Run heavy verification commands one at a time on the laptop. Each command handles its own parallelism;
launching unit, browser, and build checks together compounds CPU and memory use.

The smoke test drives headless Chromium through the main flows and checks for horizontal overflow at
390, 768, 1280, 1440, 1680 and 1920 px in both themes. Reserve the browser regression suite for large
changes or review before a release. Large changes include work spanning several user
flows or substantial changes to shared planning, persistence, or worker behavior. Routine isolated
changes use the checks above and direct verification of the affected behavior; changing a browser
interaction alone does not require the regression suite.

`npm run test:e2e` runs smoke, the browser regressions, scroll-anchor and scanner checks in parallel. When those
regressions are warranted, run it once instead of also running smoke separately. If smoke already
passed on the same code and server, run the rest of its files from `package.json` to avoid repeating it.

Browser checks need a running dev or preview server. They default to port 5173; set `URL` for another
address. Set `SCREENSHOT_PATH=''` to skip the smoke screenshot or set a temporary path to inspect it.
Smoke and the regressions first compare the dev server's build hash with this checkout and stop when
they differ, because a server for another worktree answers on the same port with other code.

For a one-off browser check, run `node tests/scratch.mjs <script.mjs>`, `--eval '<expression>'` or
`--shot <path.png>`: it supplies `page` and the test helpers, so the script can live in `/tmp` and
needs no imports. A script elsewhere cannot import `playwright` itself; do not copy scratch files into
the tree to work around that. Take field ids and `data-*` attributes from `src/ui`, not from memory,
before waiting on a selector: a miss costs a 30-second timeout.

Code should be self documenting, with tests covering expected behaviors.

## Audience

The tool is in its early stages: only the user uses it now, and the user plans to open it to a wider
audience once it is ready. Until then, old share codes and saved state may break when that keeps the
code simpler.

## Product principles

This tool prioritizes useful estimates and convenient data entry. Support partial input where the
model can produce a meaningful result, and make consequential assumptions or limitations clear.
Improve rank estimates using the inputs the planner already has. Avoid adding parent white-spark
entry or screenshot reading for rank estimation.
Judge rank predictions by both the average rating and the spread of possible outcomes. Use the
[held-out rating checks](docs/stat-model-evaluation.md#rating-checks-with-runs-held-out) when
comparing models.

Recommend one usable deck from the trainee, inventory and goal. The planner weighs alternatives
internally. Let the user refine the result through the existing settings and skill list without
asking them to compare decks or resolve close calls. Preserve manual card controls.

Model skill purchases using choices the player can make on the Learn screen. Reserve enough SP
to cover each obtainable Required family. Spend the remaining SP on gold skills first, then
Preferred targets in priority order, then generally useful skills such as straightaway and
corner skills. Calculate rating from those purchases without assuming the player can optimize
hidden rating values.
Once validated, use affordability in both Parent goal odds and deck selection. Keep skill
availability separate from what the run can afford.

Estimates should hold across the race counts a parent run can have, because agendas differ widely
between runs. Measure or check a change to the stat, skill point or fan model at low, typical and
high G1 counts, for example 9, 18 and 28 logged races. Agendas of G2 and G3 races are outside what
the tool plans.

Distinguish incomplete input, malformed data, and genuinely impossible outcomes. Apply validation
appropriate to each case.

Preserve valid user-entered data across unrelated edits, and do not require additional input merely to
simplify implementation.

Hide information that applies only to a choice the user has not made. For example, with one scenario
selected the page shows no setting, note or copy that only concerns the other, and a hidden setting keeps
its saved value.

Prefer specific terms where a general one could be unclear, for example "Target skill" rather than
"Target". Page elements should not jump or resize as the user enters data, and layouts stay compact and
consistent with the sections around them. Keep UI conventions consistent across the page, such as one
help icon and the same pin and close behavior for every tooltip. Prevent invalid states rather than
removing shortcuts or accessibility features to avoid mistakes. Merges and rewrites keep the behavior
of both sides; report any behavior removed.

Keep the cards being worked on together when sorting Card ranking. Show pins and the suggested
deck first, then mark where sorting begins with a small sort label and a thin line. Reserve the
accent rule for the panel itself. Selecting the same header reverses the order. Each newly
selected column starts highest first, even when the last one was ascending. Keep the table at
the same scroll position when reversing the order or switching columns.

An action's label and tooltip describe the current plan and what the action does; they do not forecast its
side effects. Make each action one edit to saved state. On click, take the latest save and work out what
the edit changes in the action's scope. Estimates that follow from that scope change without a dialog and
are not listed. For example, the prioritized skills dialog covers Parent goal, the list, the deck, skills'
sources and the parent goal chance, while rank score, the SS or better chance, SP cost and spark estimates
follow, so a plain add or remove still applies at once. Apply it at once when the only change in scope is
the one its label names, an add, swap or Parent goal edit gets its skill something, no deck search that
could change the deck would run, and the label still fits the latest save. Otherwise show the changes in a
dialog with Apply and Cancel, and change nothing until the user confirms; Apply works the changes out again
on the state it then writes to and saves only if they are still the ones listed. For example, a prioritized
skills swap that costs another skill its event lists that loss before applying, and keeps an extra another
tab saved since. A change counts when the page would show it differently: the parent goal chance asks only
when its headline value or range changes, so attempt counts may move without a dialog, and a source's
chance counts when Target coverage would write it differently. A dialog names a source, its event and
option, and its chance with the same functions as the panels that show it. A remove asks when another
skill gains from it. When the cards change, the dialog lists the action's own skills, every form of the targets and listed
skills, and the panel's skills that lose a source, sums the rest in one line, and lists them all under a
Show all toggle. Parent goal
chips are offered without checking that they help; the dialog says when one gets its skill nothing.

Follow these principles across the project. Keep implemented defaults and calculations in their
defining code. Keep external game evidence, provenance, and uncertainty in `docs/umamusume/`, and
link the implementation to the relevant evidence. Distinguish observations from modeling assumptions;
a dated source record remains evidence even when the implementation uses a different value.

## Development server

Keep a development server running for this project so the user can review it from a phone or another
device on the same local network. At the start of a work session, check for an existing project server
and reuse it. If none is running, start `npm run dev` from the project root and leave it running after
the task finishes, unless the user asks otherwise.

Port 5173 is for the main checkout. Each git worktree uses its own port, 5174 or higher, unless its own
instructions name one: reuse the server already running for that worktree, or start one on the lowest free
port. Before reusing a server, confirm it
belongs to the checkout you are working in: find its directory with `readlink /proc/<pid>/cwd` (the pid is
in `ss -ltnp`). In a worktree, run `npm ci` first (a fresh worktree has no `node_modules`), start
`npm run dev -- --port <n> --strictPort`, and pass `URL=http://localhost:<n>/` to the browser checks.
Run the server as a systemd user service so it outlives the agent session, named after the checkout
directory:
`systemd-run --user --unit="uma-dev-$(basename "$PWD")" --same-dir --setenv=PATH="$PATH" -p Restart=on-failure npm run dev -- --port <n> --strictPort`.
Poll it with `curl`. Its output is in `journalctl --user -u uma-dev-<dir>`; restart it with
`systemctl --user restart uma-dev-<dir>`. If the unit name is taken by a stopped or failed unit, run
`systemctl --user reset-failed uma-dev-<dir>` first. Do not `pkill` vite, since the running server is the
one the user reviews from.

The preview browser tools (`preview_open`, `preview_navigate`) cannot reach `localhost`. Navigate with
`{kind: 'environment-port', port: <n>}`, which resolves to the LAN address, and confirm the returned
title is `Uma parent deck` before evaluating anything: `preview_open` reports success while the tab sits
on a Chrome error page.

`npm run dev` already uses `vite --host` to listen on all interfaces. Preserve that default. Do not add
`--host 127.0.0.1` or `--host localhost` unless the user explicitly requests access only from this computer.
If an existing project server listens only on loopback, restart it with `npm run dev`. Verify an HTTP
response at the machine's LAN address and report the network URL printed by Vite,
`http://<this machine's LAN IP>:<port>`, so the user can open it from another device.

## Layout

Game information is curated and vendored in `docs/umamusume/`. This directory is for game information only, including mechanics, guides, and reference datasets. Check it before stating a game rule, and also search online unless it answers the question definitively. Keep project architecture, implementation notes, and plans outside this directory. Game terms are defined in `docs/umamusume/GLOSSARY.md`; tool terms are defined in `docs/GLOSSARY.md`.

- `src/model/`: pure game and tool logic, no DOM. `run.ts` has `planRun()`, the whole pipeline from the
  user's choices to the plan the page shows; `sparks.ts` finds skill sources, `deck.ts` and `goal-deck.ts`
  build and search decks, `goal.ts` evaluates parent goals. Named game constants in `rules.ts`; tunable estimates with
  their provenance in `src/settings.ts` (`SETTING_HELP` there is the user-facing source note, and
  `SETTING_SPEC` is what each value accepts).
- `src/state.ts`: the one persisted object and the one migration path from every older shape. Nothing
  else touches localStorage.
- `src/ui/`: lit-html templates. `context.ts` holds the data, the store, view state and the memoized plan;
  panels change persisted state only through `update()`. One module per panel under `panels/`;
  `plan-worker.ts` runs deck search off the main thread.
- `src/scanner/`: the screenshot inventory scanner, embedded in the planner from the Inventory panel and standalone in `scanner.html`; `session.ts` is the shared flow, which reads support-card screenshots in a worker
  and exports `inventory.json`. It shares styles, copy and form helpers with `src/ui/` but not the planner's data or state.
- `tests/`: `model.test.ts` has a test per rule, `run.test.ts` covers the pipeline and the family-aware
  ordering, `state.test.ts` covers migration and setting specs, `data.test.ts` checks `data/*.json` shape
  and references (run it after a fetch or a refit), `calibration.test.ts` replays each logged run in
  `docs/umamusume/grandmasters-calibration-runs.json` against the model (add a run there, then `npm run fit`).
  Tests are type-checked with the app.

## lit-html

lit owns the children of everything it renders: never set `innerHTML` or `textContent` inside the app
root. An element a handler writes to directly (the threshold `<output>`) is bound by property
(`.value=`), not by a child expression. Boolean attributes use `?open=` and `?disabled=`. Every field
that mirrors state (inputs the user types into and every `<select>`) binds `.value=${live(...)}`: a `<select>`
the user has changed ignores later `?selected` changes on its options, so one that lit reuses for a different
card or stat keeps a stale value (the deck LB dropdowns did). Render a list whose rows carry fields with
`repeat()` keyed by identity, so a row that changes identity gets a new element. Build `<option>` lists with
`options()` from `src/ui/form.ts`: it keys options by value, so a placeholder that disappears does not shift the
selected index onto a different entry. Read event values through `selectValue()`, `inputValue()` and `isChecked()`
rather than casting `e.target`. Panels in `src/ui/app.ts` use `trackedPanel()` from `src/ui/context.ts`, which records the `view`
fields a panel reads and re-renders it only when one of them, the plan or the persisted state changes. Writing a
`view` field schedules that render; see `src/ui/context.ts` for when to render at once.
Write user-facing text where it is shown, except the prioritized skills panel's, which is in
`src/ui/priority-text.ts` without DOM code so node tests can check it against the plan; how a skill's source and its chance read there, in its tooltips and in Target coverage comes from `src/model/source-names.ts` and `src/ui/source-text.ts`. `src/ui/copy.ts` holds the panel titles and control labels that
other modules' text names, so renaming one updates every mention. Confirmations and notices use `src/ui/dialog.ts`, not
`window.confirm` or `alert`. Interactive elements may carry `data-tip` for hover and focus help, and only
non-interactive elements pin the tooltip on click. The smoke test's
`assertFieldsMatchState` compares every state-bound field with the saved state; call it after any new
interaction. Keep the
`data-*` attributes on interactive elements: the smoke test selects by them.

Styling: colours come from CSS variables in the two theme blocks at the top of `src/style.css`, nothing
else. A theme block may set variables; it may not restyle a base class such as `.tag` (that override
outranks every variant and has bitten us twice). No inline styles in templates; add a utility class.

Data: `npm run fetch` is the automatic game data update (the scheduled Update game data workflow runs it)
and the only thing that talks to the data sources. It updates all game data the tool vendors, skill data
included: GameTora's data and umamusu.wiki's skill ratings. A new game data source joins it, with a load policy
in `scripts/source-request.ts`, sends every request through `send` in `scripts/source-host.ts` within a source run (`scripts/source-switch.ts`), and caches its responses in `data/raw`. Rating values are the game's own, taken from a
published copy of the game database, and never rest on a site's or a person's own judgement: skill ratings, for
example, are the game's `skill_data.grade_value` as umamusu.wiki publishes it (CC BY-SA 4.0, credited in the page
footer), and the tool makes no requests to GameWith. `npm run recover:data` rebuilds
`data/*.json` from `data/raw` without a request, refits the stat model and runs `npm run check:data`, as
`npm run fetch` does after downloading. After another data change, run `npm run fit` and `npm run check:data`.
Names shown in the tool are the official Global names wherever the data has one: skills use `name` with
GameTora's translation as `altName`, and a support card uses GameTora's `name_en_gl` over its `char_name`
(Progenitors and Guides, not Ancestors & Guides).

## Commits

This project is published and managed as `BreadGit`. Verify Git's author identity and the
GitHub CLI account before committing or pushing; keep that identity in the project's Git configuration.

Work on `main`; pushing it publishes nothing. A release is a `v*` tag, cut as described in
[deployment](docs/deployment.md). The user decides when a release happens and usually asks an agent to
cut it. Do not push, tag, or open a pull request unless the user asks. Split work into focused, logical commits as you go;
include the tests and documentation for a change with that change. Use imperative commit messages.
Run the required checks before reporting the work complete.

Review the staged diff before each commit. Stage only changes that belong to the task, and preserve
unrelated work already in the workspace. Do not commit `docs/screenshot.png`.

## Shared instructions

This file is the shared project guidance for all AI agents. Keep project-wide instructions here.
Documents on `main` do not name feature branches or worktrees; a branch documents its own specifics.
`CLAUDE.md` imports this file so Claude reads the same guidance without a second copy to maintain.
