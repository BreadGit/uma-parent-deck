import { parseRecommendation, type SavedRecommendation } from './recommendation.ts';
import { APTITUDE_KEYS, APT_GRADES, RARITIES, gameIds, isCalendarId, isGameId, isGameIdKey, isPlainObject, perStat, type Data, type Grade, type Inventory, type StatValues } from './types.ts';
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from './settings.ts';
import type { RunInput } from './model/run.ts';
import { DEFAULT_GOAL, emptyPinkLineage, savedTargetId, sanitizeGoal, sanitizeTargets, sanitizePinkLineage } from './model/goal-input.ts';
import type { SharedChoices } from './share.ts';
import { lineageFromSides, lineageFromTotals, sanitizeLineage, type Lineage } from './model/sparks.ts';
import { isLimitBreak, LINEAGE_SLOTS, MAX_LB, MAX_PARENT_STARS, SCENARIO_LINK_CHAR, STARS_PER_SPARK_MAX } from './model/rules.ts';
import { defaultParentSparks, gainOfSparks, parentSparksFromGains, sanitizeParentSparks, sparksFromStars, type ParentSparks } from './model/inherit.ts';
import { clampStars } from './model/trainee.ts';
import { defaultMissionState, type MissionState } from './model/missions.ts';

export type Theme = 'system' | 'light' | 'dark';
export interface UiState { sortKey: string; theme: Theme; showUnowned: boolean; inputsHidden: boolean }
export interface AppState { version: number; run: RunInput; settings: Settings; inventory: Inventory; ui: UiState; missions: MissionState; recommendation?: SavedRecommendation }

export const STATE_VERSION = 29;
export const STATE_KEY = 'uma-parent-deck.v4'; // the key name stays; the version field inside tells the shapes apart
/** A save this app could not read is moved here when the page loads, until the user removes it. */
export const UNREADABLE_KEY = `${STATE_KEY}.unreadable`;
/** Keys used before the single-object store; read once by migrate(), never written again. */
const LEGACY_KEYS = { state: 'uma-parent-deck.state', settings: 'uma-parent-deck.settings', inventory: 'uma-parent-deck.inventory', theme: 'uma-parent-deck.theme' };

export const DEFAULT_RUN: RunInput = {
  goal: structuredClone(DEFAULT_GOAL), pinkLineage: emptyPinkLineage(),
  targets: [], targetLineage: {}, addedExtras: [], traineeCardId: null, traineeStars: 3,
  aptOverrides: {}, raceOverrides: {}, pinnedIds: [], borrowFromAll: false, ignoredIds: [], borrowIgnored: false, parentSparks: [defaultParentSparks(), defaultParentSparks()],
};
export const DEFAULT_UI: UiState = { sortKey: 'score', theme: 'system', showUnowned: true, inputsHidden: false };

/** The scenario's linked cards, highest rarity first. */
export function scenarioLinkCardIds(data: Data, scenarioId: number): number[] {
  return data.cards.filter((c) => c.charId === SCENARIO_LINK_CHAR[scenarioId]).map((c) => c.id).sort((a, b) => b - a);
}
/** Independent training needs the scenario's linked card, so the scenario's best one starts pinned. */
export function defaultPins(data: Data, scenarioId = DEFAULT_SETTINGS.scenarioId): number[] {
  const [best] = scenarioLinkCardIds(data, scenarioId);
  return best === undefined ? [] : [best];
}
export function defaultState(data: Data, scenarioId = DEFAULT_SETTINGS.scenarioId): AppState {
  return { version: STATE_VERSION, run: { ...structuredClone(DEFAULT_RUN), pinnedIds: defaultPins(data, scenarioId) }, settings: { ...structuredClone(DEFAULT_SETTINGS), scenarioId }, inventory: {}, ui: { ...DEFAULT_UI }, missions: defaultMissionState() };
}

function migrateMissions(raw: unknown): MissionState {
  const state = defaultMissionState();
  if (!isPlainObject(raw)) return state;
  const lines = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter((line): line is string => typeof line === 'string' && !!line.trim()))] : [];
  state.eventIds = Array.isArray(raw.eventIds) ? gameIds(raw.eventIds) : null;
  state.customRaceIds = gameIds(raw.customRaceIds);
  state.completedCustomRaceIds = gameIds(raw.completedCustomRaceIds);
  state.completedMissionIds = lines(raw.completedMissionIds);
  state.pastedLines = lines(raw.pastedLines);
  state.traineeCardId = isGameId(raw.traineeCardId) ? raw.traineeCardId : null;
  return state;
}

type Json = Record<string, unknown>;
/** Whether a parsed value has the single-object shape the state key has always held (version 4 onward). */
const isSave = (v: unknown): v is Json & { version: number } => isPlainObject(v) && Number.isSafeInteger(v.version) && (v.version as number) >= 4;
/** Stat arrays are positional. A malformed entry becomes zero without moving the entries after it. */
const savedStats = (raw: unknown): StatValues => perStat((_, i) => {
  const v: unknown = Array.isArray(raw) ? raw[i] : undefined;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
});

function migrateRun(raw: Json, data: Data, scenarioId: number, preserveIds = false): RunInput {
  const run: RunInput = { ...structuredClone(DEFAULT_RUN), pinnedIds: defaultPins(data, scenarioId) };
  if ('addedExtras' in raw || 'wishlistOrder' in raw) run.addedExtras = gameIds(raw.addedExtras ?? raw.wishlistOrder);
  if (isGameId(raw.traineeCardId)) run.traineeCardId = raw.traineeCardId;
  if (typeof raw.traineeStars === 'number') run.traineeStars = raw.traineeStars;
  // Legacy saves clamp to the trainee's rarity. Current saves keep the entered count; planRun applies today's rarity.
  run.traineeStars = clampStars(!preserveIds && run.traineeCardId != null ? data.charByCardId.get(run.traineeCardId) ?? null : null, run.traineeStars);
  if (typeof raw.borrowFromAll === 'boolean') run.borrowFromAll = raw.borrowFromAll;
  // aptitude overrides: S cannot show on the pre-run screen (only an inspiration event reaches it) and wins like A, so it becomes A
  if (isPlainObject(raw.aptOverrides)) for (const k of APTITUDE_KEYS) {
    const v = raw.aptOverrides[k];
    if (typeof v === 'string' && APT_GRADES.includes(v as Grade)) run.aptOverrides[k] = v === 'S' ? 'A' : v as Grade;
  }
  if (isPlainObject(raw.raceOverrides)) {
    run.raceOverrides = Object.fromEntries(Object.entries(raw.raceOverrides).filter(([k, v]) => isCalendarId(k) && typeof v === 'boolean')) as Record<string, boolean>;
  }
  // pins: a single pinnedId (v1) became pinnedIds (v2)
  if (Array.isArray(raw.pinnedIds)) run.pinnedIds = gameIds(raw.pinnedIds);
  else if (isGameId(raw.pinnedId)) run.pinnedIds = [raw.pinnedId];
  // ignored cards: a card is pinned or ignored, never both; the pin wins
  if (Array.isArray(raw.ignoredIds)) run.ignoredIds = gameIds(raw.ignoredIds).filter((id) => !run.pinnedIds.includes(id));
  if (typeof raw.borrowIgnored === 'boolean') run.borrowIgnored = raw.borrowIgnored;
  // blue sparks: one combined blueStars list (v1) became stars per parent (v2), then the start gain per parent as
  // the legacy screen shows it (v5), then the spark of each of the side's three umas (v6). A side whose gains no set
  // of sparks produces becomes empty.
  const starsToGains = (stars: StatValues): StatValues => perStat((_, i) => gainOfSparks(sparksFromStars(stars[i])));
  const sideFromGains = (gains: StatValues): ParentSparks => parentSparksFromGains(gains) ?? defaultParentSparks();
  let gains: StatValues[] | null = null;
  if (Array.isArray(raw.parentSparks) && raw.parentSparks.length === 2) run.parentSparks = raw.parentSparks.map(sanitizeParentSparks);
  else if (Array.isArray(raw.parentGains) && raw.parentGains.length === 2) gains = raw.parentGains.map(savedStats);
  else if (Array.isArray(raw.parentStars) && raw.parentStars.length === 2) gains = raw.parentStars.map(savedStats).map(starsToGains);
  else if (Array.isArray(raw.blueStars)) {
    let left = MAX_PARENT_STARS;
    const all = savedStats(raw.blueStars);
    const p1 = perStat((_, i) => { const take = Math.min(all[i], left); left -= take; return take; });
    gains = [starsToGains(p1), starsToGains(perStat((_, i) => Math.min(MAX_PARENT_STARS, all[i] - p1[i])))];
  }
  if (gains) run.parentSparks = gains.map(sideFromGains);
  run.goal = sanitizeGoal(raw.goal);
  run.targets = sanitizeTargets(raw.targets, data, raw.goal, preserveIds);
  // lineage: {n, stars} (v1) became per-side counts and star totals {k1, k2, p1, p2} (v2), then the stars on each
  // of the six umas (v23). Older totals place their copies the way the form does.
  const lineage: Record<string, Lineage> = {};
  if (isPlainObject(raw.targetLineage)) for (const [k, v] of Object.entries(raw.targetLineage)) {
    const l = migrateLineage(v);
    if (l) lineage[k] = l;
  }
  for (const key of Object.keys(lineage)) {
    const id = isGameIdKey(key) ? savedTargetId(Number(key), data, preserveIds) : null;
    if (id === null) continue;
    // Inactive targets retain their lineage. Prefer exact white keys over old gold/circle aliases.
    run.targetLineage[String(id)] ??= lineage[String(id)] ?? lineage[key]!;
  }
  run.pinkLineage = sanitizePinkLineage(raw.pinkLineage);
  return run;
}
function migrateLineage(v: unknown): Lineage | null {
  if (Array.isArray(v)) return sanitizeLineage(v);
  if (!isPlainObject(v)) return null;
  if (typeof v.k1 === 'number' && typeof v.k2 === 'number') return lineageFromSides(v.k1, typeof v.p1 === 'number' ? v.p1 : 0, v.k2, typeof v.p2 === 'number' ? v.p2 : 0);
  const n = typeof v.n === 'number' ? Math.min(LINEAGE_SLOTS, v.n) : 0;
  if (n <= 0) return null;
  return lineageFromTotals(n, n * (typeof v.stars === 'number' ? v.stars : STARS_PER_SPARK_MAX));
}

/** The rarity defaults an older settings blob assumed; the blob carried its own version, and v2 changed the SSR default. */
function legacyBlobDefaultLb(raw: Json): unknown {
  const version = typeof raw.version === 'number' ? raw.version : 1;
  return version < 2 && isPlainObject(raw.defaultLb) ? { ...raw.defaultLb, SSR: MAX_LB } : raw.defaultLb;
}

/**
 * Before v25 a card without an inventory entry counted as owned at its rarity's default LB (`defaultLb`, MAX_LB unless
 * changed), and choosing that default for a card removed its entry. Now a missing entry means not owned, so each such
 * card is written in at its rarity's default. A rarity whose cards all sat at the default keeps it as an override,
 * which covers cards added later.
 */
function keepLegacyOwnership(state: AppState, savedDefaults: unknown, data: Data) {
  const valid = isPlainObject(savedDefaults) && RARITIES.every((r) => isLimitBreak(savedDefaults[r]));
  for (const rarity of RARITIES) {
    const lb = valid ? savedDefaults[rarity] as number : MAX_LB;
    const keys = data.cards.filter((card) => card.rarity === rarity).map((card) => String(card.id));
    const uniform = keys.every((key) => state.inventory[key] === undefined || state.inventory[key] === lb);
    state.settings.inventoryOverrides[rarity] = uniform ? lb : null;
    for (const key of keys) if (!(key in state.inventory)) state.inventory[key] = lb;
  }
}

export function sanitizeInventory(raw: unknown): Inventory {
  if (!isPlainObject(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([key, lb]) => isGameIdKey(key) && (lb === null || isLimitBreak(lb)))) as Inventory;
}

/**
 * `current` is the v4+ object; the others are the legacy blobs and theme key. Anything malformed falls back to its
 * default. `fallbackInventory` stands in for a legacy inventory blob that was never saved.
 */
/** The blue spark mean rolls every save held before version 27 unless the user had edited them. */
const MIDPOINT_BLUE_ROLLS = [5.5, 8.5, 14.5];
function adoptMeasuredBlueRolls(state: AppState): void {
  if (state.settings.blueInspirationGainMean.every((mean, i) => mean === MIDPOINT_BLUE_ROLLS[i])) {
    state.settings.blueInspirationGainMean = [...DEFAULT_SETTINGS.blueInspirationGainMean];
  }
}

const PLACEHOLDER_APRIL_BOND_RATE = 0.5;
function adoptMeasuredAprilBondRate(state: AppState): void {
  if (state.settings.uniqueAprilBondRate === PLACEHOLDER_APRIL_BOND_RATE) state.settings.uniqueAprilBondRate = DEFAULT_SETTINGS.uniqueAprilBondRate;
}

const PLACEHOLDER_SKILL_SCORE_SD = 400, EARLIER_SKILL_RATING_SHARE = 0.96;
function adoptFittedSkillScore(state: AppState): void {
  if (state.settings.skillScoreSd === PLACEHOLDER_SKILL_SCORE_SD) state.settings.skillScoreSd = DEFAULT_SETTINGS.skillScoreSd;
  if (state.settings.skillRatingShare === EARLIER_SKILL_RATING_SHARE) state.settings.skillRatingShare = DEFAULT_SETTINGS.skillRatingShare;
}

export function migrate(saved: { current?: unknown; state?: unknown; settings?: unknown; inventory?: unknown; theme?: unknown }, data: Data, fallbackInventory: Inventory = {}): AppState {
  const base = defaultState(data);
  if (isSave(saved.current)) {
    const c = saved.current;
    const ui: Json = isPlainObject(c.ui) ? c.ui : {};
    const settings: Json = isPlainObject(c.settings) ? c.settings : {};
    const recommendation = c.version === STATE_VERSION ? parseRecommendation(c.recommendation) : undefined;
    const savedSettings = sanitizeSettings(settings);
    const state: AppState = {
      ...(recommendation ? { recommendation } : {}),
      version: STATE_VERSION,
      run: isPlainObject(c.run) ? migrateRun(c.run, data, savedSettings.scenarioId, c.version >= 21) : defaultState(data, savedSettings.scenarioId).run,
      settings: savedSettings,
      inventory: sanitizeInventory(c.inventory),
      missions: migrateMissions(c.missions),
      ui: {
        sortKey: typeof ui.sortKey === 'string' ? ui.sortKey : DEFAULT_UI.sortKey,
        theme: isTheme(ui.theme) ? ui.theme : DEFAULT_UI.theme,
        showUnowned: typeof ui.showUnowned === 'boolean' ? ui.showUnowned
          : typeof settings.showUnowned === 'boolean' ? settings.showUnowned : DEFAULT_UI.showUnowned,
        inputsHidden: typeof ui.inputsHidden === 'boolean' ? ui.inputsHidden : DEFAULT_UI.inputsHidden,
      },
    };
    if (c.version < 25) keepLegacyOwnership(state, settings.defaultLb, data);
    if (c.version < 27) adoptMeasuredBlueRolls(state);
    if (c.version < 28) adoptMeasuredAprilBondRate(state);
    if (c.version < 29) adoptFittedSkillScore(state);
    return state;
  }
  const settings = isPlainObject(saved.settings) ? sanitizeSettings(saved.settings) : base.settings;
  const state: AppState = {
    version: STATE_VERSION,
    run: isPlainObject(saved.state) ? migrateRun(saved.state, data, settings.scenarioId) : defaultState(data, settings.scenarioId).run,
    settings,
    inventory: sanitizeInventory(saved.inventory === undefined ? fallbackInventory : saved.inventory),
    missions: base.missions,
    ui: { sortKey: isPlainObject(saved.state) && typeof saved.state.sortKey === 'string' ? saved.state.sortKey : DEFAULT_UI.sortKey, theme: isTheme(saved.theme) ? saved.theme : DEFAULT_UI.theme,
      showUnowned: isPlainObject(saved.settings) && typeof saved.settings.version === 'number' && saved.settings.version >= 3
        && typeof saved.settings.showUnowned === 'boolean' ? saved.settings.showUnowned : DEFAULT_UI.showUnowned,
      inputsHidden: DEFAULT_UI.inputsHidden },
  };
  if ([saved.state, saved.settings, saved.inventory].some(isPlainObject)) {
    keepLegacyOwnership(state, isPlainObject(saved.settings) ? legacyBlobDefaultLb(saved.settings) : undefined, data);
  }
  adoptMeasuredBlueRolls(state);
  adoptMeasuredAprilBondRate(state);
  adoptFittedSkillScore(state);
  return state;
}
const isTheme = (v: unknown): v is Theme => v === 'system' || v === 'light' || v === 'dark';

let storageUnavailable = false;
export const isStorageUnavailable = () => storageUnavailable;
/** Saving over a newer version's save would drop choices only it understands, so nothing is written until the user replaces it. */
let newerSave = false;
export const hasNewerSave = () => newerSave;
export function replaceNewerSave(state: AppState) {
  newerSave = false;
  return saveState(state);
}
const readStored = (key: string): string | null => {
  try { return localStorage.getItem(key); }
  catch { storageUnavailable = true; return null; }
};
const parseJson = (raw: string | null): unknown => { try { return raw ? JSON.parse(raw) : undefined; } catch { return undefined; } };
const readJson = (key: string): unknown => parseJson(readStored(key));

const copyUnreadable = (raw: string): boolean => {
  try { localStorage.setItem(UNREADABLE_KEY, raw); return true; }
  catch { return false; }
};
export const unreadableSave = (): string | null => readStored(UNREADABLE_KEY);
export function removeUnreadableSave() {
  try { localStorage.removeItem(UNREADABLE_KEY); } catch { /* nothing to remove when storage is unavailable */ }
}

/** The save as this page last read or wrote it. A write from another tab since then makes the stored text differ. */
let lastRaw: string | null = null;

/** `fallbackInventory` is the starting inventory of a fresh browser; one whose save could not be read is not fresh. */
export function loadState(data: Data, fallbackInventory: Inventory): AppState {
  const raw = lastRaw = readStored(STATE_KEY);
  const current = parseJson(raw);
  newerSave = isSave(current) && current.version > STATE_VERSION;
  const legacy = { state: readJson(LEGACY_KEYS.state), settings: readJson(LEGACY_KEYS.settings), inventory: readJson(LEGACY_KEYS.inventory), theme: readStored(LEGACY_KEYS.theme) };
  const state = migrate({ current, ...legacy }, data, raw === null ? fallbackInventory : {});
  // Migration reads today's data, so save its result once rather than let a later data update reinterpret the old
  // save. If storage is read-only or full, the migrated state still works in memory.
  if (isSave(current) && current.version < STATE_VERSION) saveState(state);
  // An unreadable save is moved aside for the user to download. Without room for the copy it stays in place until the
  // first edit replaces it.
  if (raw !== null && !isSave(current) && copyUnreadable(raw)) saveState(state);
  return state;
}
export function saveState(state: AppState) {
  if (newerSave) return false;
  const serialized = JSON.stringify(state);
  try {
    localStorage.setItem(STATE_KEY, serialized);
    lastRaw = serialized;
    storageUnavailable = false;
    return true;
  } catch {
    storageUnavailable = true;
    return false;
  }
}

/**
 * The save another tab wrote since this page last read or wrote one, to take over before writing the whole state: its
 * storage event can arrive late, or never reach a page restored from the back-forward cache. A save from a newer
 * version is not taken over and turns `hasNewerSave()` true; an unreadable one is not taken over either.
 */
export function storedIfChanged(data: Data): AppState | null {
  const raw = readStored(STATE_KEY);
  if (raw === null || raw === lastRaw) return null;
  const current = parseJson(raw);
  lastRaw = raw;
  newerSave = isSave(current) && current.version > STATE_VERSION;
  return isSave(current) && !newerSave ? migrate({ current }, data) : null;
}

/** Keeps open planner and mission tabs from overwriting each other's newer choices. */
export function watchSavedState(data: Data, accept: (state: AppState) => void, notice: () => void) {
  const check = () => {
    const saved = storedIfChanged(data);
    if (saved) accept(saved);
    else notice();
  };
  window.addEventListener('storage', (event) => { if (event.key === STATE_KEY) check(); });
  window.addEventListener('pageshow', (event) => { if (event.persisted) check(); });
}

/** Replace only the shared inputs. Imported IDs stay intact even when today's data cannot resolve them. */
export function applySharedChoices(state: AppState, choices: SharedChoices) {
  const incoming = structuredClone(choices);
  state.run = { ...state.run, ...incoming.run };
  state.settings = { ...state.settings, ...incoming.settings };
  delete state.recommendation;
}
export function resetRun(state: AppState, data: Data): AppState {
  const reset = {
    ...state,
    run: { ...structuredClone(DEFAULT_RUN), pinnedIds: defaultPins(data) },
    settings: { ...state.settings, focus: DEFAULT_SETTINGS.focus, winThreshold: DEFAULT_SETTINGS.winThreshold, scenarioId: DEFAULT_SETTINGS.scenarioId },
  };
  delete reset.recommendation;
  return reset;
}

/**
 * The cache is optional: it never writes the whole state over a save from another tab that this page has not taken
 * over, and when storage is full it is dropped so the user's smaller choices still save.
 */
export function saveRecommendation(state: AppState, recommendation: SavedRecommendation) {
  state.recommendation = recommendation;
  if (readStored(STATE_KEY) !== lastRaw) return;
  if (!saveState(state)) {
    delete state.recommendation;
    saveState(state);
  }
}
