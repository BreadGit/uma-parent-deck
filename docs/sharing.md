# Sharing

A share is a snapshot of panels 1–4, the extras the user added to the prioritized skills, and manual
G1 schedule overrides.
It contains the trainee, parent goal, targets and their lineage, blue and pink legacy sparks,
aptitude overrides, pinned and ignored cards, borrowing choice, scenario, training focus and win threshold.
It excludes inventory, advanced settings, theme, transient UI state and cached
recommendations. It preserves choices rather than a particular calculated result.

## Ownership and loading

`src/share.ts` selects the share scope and encodes and validates codes without game data or browser
state. `src/state.ts` applies a validated snapshot to the existing save. `src/ui/share.ts` owns URL
loading and synchronization through the existing context update hook. Sharing uses the browser
address bar. `src/ui/app.ts` shows a notice only when saved choices are unavailable in the game data.

The code sits in the URL fragment as `run=<code>` (`shareUrl` and `shareCode` in `src/share.ts`).
Browsers do not send the fragment to the server, so reloading the page or opening a link keeps the
choices out of requests and host logs. Links made before this carry the code in the `run` query
parameter. They still load, and the first write moves the code into the fragment.

An incoming code loads before the first render. Invalid or unsupported codes do not
change saved choices. Browser history navigation also loads incoming codes and checks that no
user edit occurred during decoding. Every history navigation invalidates unfinished imports and URL
writes for the previous location, including navigation to a URL without a share code.
The address bar updates with `history.replaceState`, so edits do not add browser-history entries.
Only shared input changes trigger encoding. Compression is debounced by 300 ms and older asynchronous
results cannot replace newer snapshots. The app removes an outdated code immediately on an edit;
reloading during the debounce therefore reads the latest local save. Reset all cancels pending writes
and removes the code before reloading. Other URL parameters and other fragment text are preserved.

## Format contract

The first character is the share-format version. The second is `j` for UTF-8 JSON or `d` for raw
DEFLATE of that JSON. The remaining characters are unpadded base64url. The encoder selects whichever
byte representation is smaller. Both incoming codes and decompressed JSON have size limits to bound
loading work.

Format 3 extends format 2 with slot 14, and format 4 extends format 3 with slots 15 and 16. Format 5 keeps
format 4's slots and changes the white lineage entry in slot 4 from per-side totals to the stars on each uma.
Format 6 keeps format 5's slots and changes the schedule overrides in slot 14 from signed numbers to calendar ID
tuples. Format 7 extends format 6 with slot 17. Formats 2 to 7 use these positional slots; a format's decoder rejects
slots past its last.
A null or omitted top-level slot has the fixed format default;
trailing default slots are omitted. Nested tuples have fixed lengths. Empty lists differ from default
values wherever a default is nonempty.

| Slot | Meaning | Representation |
|---|---|---|
| 0 | Trainee | Game card ID or null |
| 1 | Trainee stars | Integer 1–5 |
| 2 | Parent goal | `[blue mask, blue stars, pink goals]`; pink goal is `[aptitude, stars]` |
| 3 | Target white sparks | `[game skill ID, role, stars, priority]` per target, in user order |
| 4 | White lineage | Format 5: `[game skill ID, stars on each of the six umas]` per entry, 0 for none, parent 1's parent and two grandparents then parent 2's; formats 2 to 4: `[game skill ID, copies 1, copies 2, stars 1, stars 2]` per parent side |
| 5 | Blue legacy sparks | Two sides of three numbers; 0 is unentered, otherwise `stat index * 3 + stars` |
| 6 | Pink legacy sparks | Six slots; 0 is unentered, otherwise `[aptitude index, stars, inferred flag]` |
| 7 | Aptitude overrides | `[aptitude index, grade index]` per override |
| 8 | Pinned support cards | Game card IDs in user order |
| 9 | Borrow from all | 0 or 1 |
| 10 | Added extras | Game skill IDs of the extras the user added to the prioritized skills, in the order added; earlier versions stored the arranged extras here, which now read as added |
| 11 | Unused | Game skill IDs, validated and ignored; earlier versions stored hidden extras here. Encoders write it empty |
| 12 | Training focus | Fixed focus index |
| 13 | Win threshold | Number 0–1 |
| 14 | Schedule overrides, format 3 onward | Format 6: `[calendar ID, flag]` per override; 1 forces the race in, 0 forces it out. Formats 3 to 5: signed calendar IDs; positive forces in, negative forces out |
| 15 | Ignored support cards, format 4 onward | Game card IDs in user order; none may also be pinned |
| 16 | Borrow ignored cards, format 4 onward | 0 or 1 |
| 17 | Scenario, format 7 onward | Game scenario ID of a supported scenario (`SUPPORTED_SCENARIOS` in `src/model/rules.ts`); the format default is 5, Grandmasters |

The fixed stat order is speed, stamina, power, guts, wit. The fixed aptitude order is turf, dirt,
sprint, mile, medium, long, front, pace, late, end. Pink goals reserve index 0 for any aptitude;
their specific aptitudes start at 1. Pink legacy sparks and overrides use zero-based aptitude indexes.
Grades are A through G. Focuses are balanced, stamina, sprint. Target roles are required and preferred.
The flag values are 0 for false and 1 for true. These indexes must never come from a dataset's row order.

The literal defaults in `src/share.ts` are part of the format contract. They must not follow changes
to application defaults. Format 1 is the original prototype's named-object payload with a leading
saved-state version of 20. Its decoder retains that payload's defaults and does not check the current
saved-state version. New shares use the newest format, `FORMAT` in `src/share.ts`.

Older per-side lineage totals decode by placing their copies the way the lineage form does: each side's
parent first at 3★, then her grandparents, and the star total taken from the last-filled copies. A total
below the copy count gives each copy one star. Format 5 rejects stars outside 0 to 3 and tuples of any other length.

Formats 1 to 6 carry no scenario and leave the receiving device's scenario unchanged, so their pinned scenario card
may belong to another scenario. A scenario ID the decoder does not support makes the code invalid.

Format 4 defaults ignored cards to an empty list and the borrow-ignored flag to 0, as every older format does
on decode: a share replaces the ignored cards like the pinned cards. Format 3 defaults schedule overrides to an empty list, which restores automatic scheduling.
Formats 1 and 2 omit that field on decode, so importing them preserves the receiving device's
overrides. Calendar IDs are the dataset's calendar keys, independent of its row order: an entry number,
with a suffix such as `_2` for a later year's running of the same entry (`isCalendarId` in `src/types.ts`).
Formats 3 to 5 stored only whole-number IDs, signed by the override, so they could not carry a suffix.
Each ID appears once; conflicting flags or signs are invalid. Unknown IDs survive loading and data refreshes.
The flag stores the existing boolean override directly, which also supports future individual
race exclusions without changing the format. This does not add an exclusion control or change
mandatory career goals. An override identifies a particular calendar running, not every year of a race.

## Data and format changes

Weekly additions and renames require no share-format change. Game IDs remain the stored identity.
Current saved-state migration preserves target IDs and their inactive lineage even if the dataset
removes them or changes their family. Older save shapes still normalize their historical family aliases.
Unavailable or reclassified targets are excluded from calculations, with a notice listing the IDs.
If the same IDs become available again, they participate without reimporting the code. A replacement
ID requires a deliberate, tested migration; the decoder must not guess based on a name or row position.

Change the share-format version when changing field meanings, tuple positions, numeric mappings or
omitted defaults. Retain older decoders and literal compatibility fixtures unless dropping them simplifies the code; see
[Audience](../AGENTS.md#audience). When adding a new shared
input, decide how older codes should populate it. Do not reuse the saved-state version for this decision.
The explicit shared-input selector makes a new RunInput field a compile-time decision.

`tests/share.test.ts` includes historical codes with literal expected inputs, round trips for all
curated templates, partial inputs, unknown and reclassified data, malformed payloads and size limits.
Browser regressions cover URL loading, inventory preservation, immediate reloads, Reset all,
manual schedule picks and skips, concurrent compression and mobile layouts. Run these checks after
format changes; run the historical fixtures and state tests with data refreshes as well. Expected calculated results may change with the data.
