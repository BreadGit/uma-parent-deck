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

`npm run smoke` drives the main flows in headless Chromium and checks for horizontal overflow at six
widths in both themes. Reserve the browser regression suite (`npm run test:e2e`, which includes smoke)
for large changes, meaning work spanning several user flows or substantial changes to shared planning,
persistence or worker behavior, and for review before a release. Changing a browser interaction alone
does not require it. When smoke already passed on the same code and server, run the other files of
`test:e2e` from `package.json` instead of repeating it.

Browser checks need a running dev or preview server on port 5173, or set `URL`. They stop when the
server's build hash differs from this checkout, because a server for another worktree answers on the
same port with other code. Set `SCREENSHOT_PATH=''` to skip the smoke screenshot or set a temporary
path to inspect it.

For a one-off browser check, use `node tests/scratch.mjs` (usage at the top of the file). A script
outside the repository cannot import `playwright` itself; do not copy scratch files into the tree to
work around that. Take field ids and `data-*` attributes from `src/ui`, not from memory,
before waiting on a selector: a miss costs a 30-second timeout.

Code should be self documenting, with tests covering expected behaviors.

## Audience

The tool is in its early stages: only the user uses it now, and the user plans to open it to a wider
audience once it is ready. Until then, old share codes and saved state may break when that keeps the
code simpler.

## Friend parents for player advice

When recommending a Champions Meeting build or parent farming run, check the user's veterans
and recent results first. Automatically search [uma.moe](https://uma.moe/database) when a
borrow could materially improve the recommended run, such as a missing inherited acceleration,
an aptitude threshold or a strong family for repeated farming. Also search for parents the
user specifically requests. Skip speculative alternatives and marginal upgrades.

Use one focused query per gap, with at most two automatic searches per analysis. Compare
candidates locally. Save the filters and results, including empty results, in private JSON
files under `~/.cache/uma-moe/` and reuse matching searches for 24 hours. Space requests at
least five seconds apart. Stop on errors or bot checks, respect Retry-After and ask before
retrying, paging or running a batch.

For these private lookups, use `curl` with `GET https://uma.moe/search/query`. Pass the
`X-API-Key` header on stdin with `--header @-` from `~/.config/uma-moe/api-key` on the laptop.
Keep the key out of arguments, logs, the app and the repository. Send only search filters,
never the user's export. Use `search_type=inheritance`,
`page=0`, `limit=25` and `max_follower_num=999`. Use outfit card IDs for `main_parent_id`.
Spark values are the factor ID from `data/raw/factors.json` times 100 plus stars, as in
`main_parent_pink_sparks=3203` for a 3★ Mile parent or `pink_sparks=3406,3407,3408,3409`
for 6–9★ Long across the family.

Give the trainer ID, outfit, relevant sparks, shared G1 wins and pairing with the user's
own veteran. Include a backup from the same results when useful. Distinguish current listings
from past borrows and flag uncertain availability.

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

Show an uncertain chance as the best estimate with its range in parentheses, such as `~2.5% (0.87% – 4.4%)`,
with the range smaller in headline figures, and show the number alone when nothing is uncertain.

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

In Card ranking, keep the cards being worked on together: pins and the suggested deck first, then a
small sort label and a thin line where sorting begins. Reserve the accent rule for the panel itself.
A newly selected column starts highest first, the same header reverses it, and the table keeps its
scroll position (`tests/card-ranking.test.ts`, `tests/regressions-editor.mjs`).

An action's label and tooltip describe the current plan and what the action does, not its side
effects. Each action is one edit to saved state, worked out on the latest save when clicked. Apply it
at once when the label still fits that save, the only change in the action's scope is the one its
label names, an add, swap or Parent goal edit gets its skill something, and no deck search that could
change the deck would run. Estimates that follow from the scope, such as rank score, the SS or better
chance, SP cost and spark estimates, change without a dialog. Otherwise list the changes in a dialog
with Apply and Cancel and change nothing until the user confirms; Apply saves only if the changes are
still the ones listed. A change counts when the page would show it differently, and a dialog
describes sources and chances with the same functions as the panels that show them. A remove asks
when another skill gains from it. Parent goal chips are offered without checking that they help; the
dialog says when one gets its skill nothing. `tests/priority-actions.test.ts` covers each action's
scope, what counts as a change and what the dialog lists.

Follow these principles across the project. Keep implemented defaults and calculations in their
defining code. Keep external game evidence, provenance, and uncertainty in `docs/umamusume/`, and
link the implementation to the relevant evidence. Distinguish observations from modeling assumptions;
a dated source record remains evidence even when the implementation uses a different value.

## Development server

Keep a development server running so the user can review the project from a phone or another device
on the local network. At the start of a work session, reuse the checkout's server or start one, and
leave it running after the task unless the user asks otherwise.

- **Ports.** 5173 is for the main checkout. Each git worktree uses its own port, 5174 or higher, unless
  its own instructions name one; start a new server on the lowest free port. Before reusing a server,
  confirm it belongs to your checkout with `readlink /proc/<pid>/cwd` (the pid is in `ss -ltnp`). A
  fresh worktree needs `npm ci` first. Pass `URL=http://localhost:<n>/` to the browser checks.
- **Service.** Run the server as a systemd user service named after the checkout so it outlives the
  agent session:
  `systemd-run --user --unit="uma-dev-$(basename "$PWD")" --same-dir --setenv=PATH="$PATH" -p Restart=on-failure npm run dev -- --port <n> --strictPort`.
  Its output is in `journalctl --user -u uma-dev-<dir>`. If a stopped or failed unit holds the name,
  run `systemctl --user reset-failed uma-dev-<dir>` first. Do not `pkill` vite, since the running
  server is the one the user reviews from.
- **Network.** `npm run dev` listens on all interfaces (`vite --host`). Keep that unless the user asks
  for access only from this computer, and restart a loopback-only server with `npm run dev`. Check
  that the LAN address answers and report the network URL Vite prints.
- **Preview tools.** `preview_open` and `preview_navigate` cannot reach `localhost`. Navigate with
  `{kind: 'environment-port', port: <n>}` and confirm the title is `Uma parent deck` before evaluating
  anything: `preview_open` reports success while the tab sits on a Chrome error page.

## Layout

Game information is curated and vendored in `docs/umamusume/`. This directory is for game information only, including mechanics, guides, and reference datasets. Check it before stating a game rule, and also search online unless it answers the question definitively. Keep project architecture, implementation notes, and plans outside this directory. Game terms are defined in `docs/umamusume/GLOSSARY.md`; tool terms are defined in `docs/GLOSSARY.md`.

- `src/model/` is pure game and tool logic with no DOM; `planRun()` in `run.ts` is the whole pipeline
  from the user's choices to the plan the page shows. Named game constants go in `rules.ts`, tunable
  estimates with their provenance in `src/settings.ts` (`SETTING_HELP` is the user-facing source note).
- `src/state.ts` holds the one persisted object and the one migration path from every older shape.
  Nothing else touches localStorage.
- In `src/ui/`, panels change persisted state only through `update()` in `context.ts`.
- `src/scanner/` shares styles, copy and form helpers with `src/ui/` but not the planner's data or state.
- A logged run goes in its record under `docs/umamusume/`, followed by `npm run fit`;
  `tests/calibration.test.ts` replays every record. Tests are type-checked with the app.

## lit-html

lit owns the children of everything it renders: never set `innerHTML` or `textContent` inside the app
root. An element a handler writes to directly (the threshold `<output>`) is bound by property
(`.value=`), not by a child expression. Boolean attributes use `?open=` and `?disabled=`. Every field
that mirrors state (inputs the user types into and every `<select>`) binds `.value=${live(...)}`: a `<select>`
the user has changed ignores later `?selected` changes on its options, so one that lit reuses for a different
card or stat keeps a stale value. Render a list whose rows carry fields with
`repeat()` keyed by identity, so a row that changes identity gets a new element. Build `<option>` lists with
`options()` from `src/ui/form.ts`: it keys options by value, so a placeholder that disappears does not shift the
selected index onto a different entry. Read event values through `selectValue()`, `inputValue()` and `isChecked()`
rather than casting `e.target`. A panel re-renders only when a `view` field it reads, the plan or the
persisted state changes (`trackedPanel()` in `src/ui/context.ts`, which also says when to render at once).

Write user-facing text where it is shown. The prioritized skills panel's text is the exception: it is
in `src/ui/priority-text.ts`, without DOM code, so node tests can check it against the plan. Source and
chance wording comes from `src/model/source-names.ts` and `src/ui/source-text.ts`, and `src/ui/copy.ts`
holds the panel titles and control labels other text names. Confirmations and notices use
`src/ui/dialog.ts`, not `window.confirm` or `alert`. Interactive elements may carry `data-tip` for
hover and focus help; only non-interactive elements pin the tooltip on click. Call the smoke test's
`assertFieldsMatchState` after any new interaction, and keep the `data-*` attributes on interactive
elements, since the smoke test selects by them.

Styling: colours come from CSS variables in the two theme blocks at the top of `src/style.css`, nothing
else. A theme block may set variables; it may not restyle a base class such as `.tag`, because that
override outranks every variant. No inline styles in templates; add a utility class.

Data: `npm run fetch` updates all vendored game data and is the only thing that talks to the data
sources ([data sources](docs/data-quality.md), [scheduled update](docs/deployment.md)). A new source
joins it, with a load policy in `scripts/source-request.ts`, sends every request through `send` in
`scripts/source-host.ts` within a source run (`scripts/source-switch.ts`), and caches its responses in
`data/raw`. Rating values are the game's own, from a published copy of the game database, and never
rest on a site's or a person's own judgement; the tool makes no requests to GameWith.
`npm run recover:data` rebuilds `data/*.json` from `data/raw` without a request. After another data
change, run `npm run fit` and `npm run check:data`. Names shown in the tool are the official Global
names wherever the data has one (Progenitors and Guides, not Ancestors & Guides).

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
