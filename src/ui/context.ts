// Panels change the store through update(), which saves and renders at once. Writing a view field schedules a render
// after the current handler; call renderNow() when the next statement needs the updated DOM.
import { guard } from 'lit-html/directives/guard.js';
import { render, type TemplateResult } from 'lit-html';
import { BUILD_VERSION } from 'virtual:build-version';
import { planningKey } from '../recommendation.ts';
import { loadData } from '../data.ts';
import { loadState, saveState, saveRecommendation, storedIfChanged, watchSavedState, type AppState } from '../state.ts';
import { errorMessage } from '../types.ts';
import { planRun, isLegalRunSelection, deckSearchChange, type RunInput, type RunOptions, type RunPlan, type DeckSelection } from '../model/run.ts';
import type { PlanWorkerRequest, PlanWorkerResponse } from './plan-worker.ts';
import defaultInventory from '../../inventory.json' with { type: 'json' };

export const data = loadData();
export const store: AppState = loadState(data, defaultInventory);
let inputKey = planningKey(store.run, store.settings, store.inventory);
let revision = 0;
/** Changes whenever the persisted state does, including a save another tab wrote. */
export const stateRevision = () => revision;

export type SearchField = 'requiredQuery' | 'preferredQuery' | 'traineeQuery' | 'cardQuery' | 'ignoreQuery' | 'missionTraineeQuery';
/** Panels memoize by the identity of each field they read, so object and list fields are readonly: replace them. */
const viewState = {
  requiredQuery: '',
  preferredQuery: '',
  targetEditorId: null as number | null,
  targetGroupsOpen: { required: true, preferred: true } as Readonly<Record<'required' | 'preferred', boolean>>,
  goalTemplateId: '',
  traineeQuery: '',
  cardQuery: '',
  ignoreQuery: '',
  missionTraineeQuery: '',
  missionPaste: '',
  missionRaceQuery: '',
  missionEventPick: '',
  missionImportNotice: '',
  activeSearch: null as SearchField | null,
  /** Each search keeps its own keyboard highlight; -1 is none. */
  suggestIndexes: { requiredQuery: -1, preferredQuery: -1, traineeQuery: -1, cardQuery: -1, ignoreQuery: -1, missionTraineeQuery: -1 } as Readonly<Record<SearchField, number>>,
  showAdvanced: false,
  showSparks: false,
  showPinkSparks: false,
  showAgenda: false,
  showDetails: false,
  expandedRankingCards: [] as readonly number[],
  /** Advanced settings whose last typed value was rejected, with the accepted range. */
  settingErrors: {} as Readonly<Record<string, Readonly<{ value: string; message: string }>>>,
  /** Null until the user toggles it: the not-listed targeted skills open when one needs attention. */
  showUnlisted: null as boolean | null,
  showDefaultExtras: false,
  showKeptExtras: false,
  /** Prioritized-skill warnings the user dismissed, by what they named. */
  dismissedWarnings: [] as readonly string[],
  showLineageParents: false,
  scannerOpen: false,
  scannerLoading: false,
  searchPending: false,
  searchFailed: false,
};
export type View = typeof viewState;

let renderer: () => void = () => {};
let renderQueued = false;
export function onRender(fn: () => void) { renderer = fn; }
export function renderNow() {
  renderQueued = false;
  renderer();
}
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  queueMicrotask(() => { if (renderQueued) renderNow(); });
}

interface PanelMemo { token: object; plan: RunPlan; revision: number; values: Map<keyof View, unknown> }
const panels = new Map<string, PanelMemo>();
let renderingPanel: string | null = null;
export const view: View = new Proxy(viewState, {
  get(target, key) {
    const k = key as keyof View;
    if (renderingPanel) panels.get(renderingPanel)?.values.set(k, target[k]);
    return target[k];
  },
  set(target, key, value) {
    const k = key as keyof View;
    if (!Object.is(target[k], value)) {
      (target as Record<keyof View, unknown>)[k] = value;
      queueRender();
    }
    return true;
  },
});

/**
 * lit commits a template's children before moving to the next sibling, so every view read during this panel's
 * render, including inside repeat() item templates, lands in its own memo. The guard token only changes when the
 * plan, the persisted state or a recorded view value changed, so an unchanged panel is skipped without walking its
 * bindings.
 */
export function trackedPanel(name: string, shown: RunPlan, build: () => TemplateResult) {
  let memo = panels.get(name);
  if (!memo || memo.plan !== shown || memo.revision !== revision || [...memo.values].some(([k, v]) => viewState[k] !== v)) {
    memo = { token: {}, plan: shown, revision, values: new Map() };
    panels.set(name, memo);
  }
  return guard([memo.token], () => { renderingPanel = name; return build(); });
}
/** Render a page of trackedPanel()s, so view reads after it are not recorded for its last panel. */
export function renderTracked(page: TemplateResult, container: HTMLElement) {
  try { render(page, container); } finally { renderingPanel = null; }
}

let updated: () => void = () => {};
/** Observe successful user edits, excluding recommendation-cache writes and view-only changes. */
export function onUpdate(fn: () => void) { updated = fn; }
/** Take over a save another tab wrote. The caller re-renders. */
function adopt(saved: AppState) {
  delete store.recommendation;
  Object.assign(store, saved);
  revision++;
  inputKey = planningKey(store.run, store.settings, store.inventory);
}
/** Whether a change to the planning input of `value`, the plan for `run`, starts a deck search. */
export const searches = (value: RunPlan, run: RunInput = store.run) => !!value.trainee && !value.issues.length && run.goal.blueStats.length > 0;
/** Take over the latest save before writing the whole state, so another tab's change is not lost. */
function adoptLatest(): boolean {
  const latest = storedIfChanged(data);
  if (latest) adopt(latest);
  return !!latest;
}
watchSavedState(data, (saved) => {
  adopt(saved);
  updated();
  renderNow();
}, renderNow);
/** The plan for the latest save, taking over and showing one another tab wrote since this page rendered. */
export function latestPlan(): RunPlan {
  const latest = storedIfChanged(data);
  if (latest) { adopt(latest); updated(); renderNow(); }
  return plan();
}
/**
 * Apply a change to the persisted state, save it and re-render. Returns whether the save was written. A save another tab
 * wrote since this page rendered is taken over first, so `fn` reads what it changes from `s`, not from values the page
 * rendered. When `check` is given, it runs on the state `fn` would change, and nothing changes unless it returns true.
 */
export function update(fn: (s: AppState) => void, check?: () => boolean): boolean {
  const adopted = adoptLatest();
  if (check && !check()) {
    if (adopted) { updated(); renderNow(); }
    return false;
  }
  fn(store);
  revision++;
  const nextKey = planningKey(store.run, store.settings, store.inventory);
  if (nextKey !== inputKey) delete store.recommendation;
  inputKey = nextKey;
  const saved = saveState(store);
  updated();
  renderNow();
  return saved;
}

/** The search key plus the user's arrangement of the extras, which changes the plan shown but not the search. */
const displayKey = () => `${inputKey}${JSON.stringify(store.run.addedExtras)}`;
let cache: { searchKey: string; displayKey: string; value: RunPlan } | null = null;
let worker: Worker | null = null, requestId = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let previous: DeckSelection | undefined;
const SEARCH_DELAY_MS = 400;
export function retrySearch() {
  adoptLatest();
  delete store.recommendation;
  saveState(store);
  cache = null;
  renderNow();
}
/** The saved deck search result for `run`, whose planning key is `key`, while it is still legal. */
function restoredFor(run: RunInput, key: string) {
  const saved = store.recommendation;
  return saved?.build === BUILD_VERSION && saved.key === key && isLegalRunSelection(saved.selection, run, store.settings, store.inventory, data) ? saved : undefined;
}
const shownOptions = (restored: ReturnType<typeof restoredFor>): RunOptions =>
  restored ? { selection: restored.selection, summary: restored.summary, search: false } : { previous, search: false };
let planned: { key: string; value: RunPlan }[] = [];
/** The plan the page would show for `run` before any deck search, without the panel's statuses and advice; it changes nothing. */
export function planFor(run: RunInput): RunPlan {
  const options = { ...shownOptions(restoredFor(run, planningKey(run, store.settings, store.inventory))), panel: false };
  const key = JSON.stringify([run, store.settings, store.inventory, options]);
  const known = planned.find((p) => p.key === key);
  if (known) return known.value;
  const value = planRun(run, store.settings, store.inventory, data, options);
  planned = [{ key, value }, ...planned.slice(0, 3)];
  return value;
}
/** Whether saving `run`, for which the page would first show `shown`, starts a deck search that can change the deck shown. */
export function searchesAfter(run: RunInput, shown: RunPlan): 'cards' | 'borrow' | false {
  const key = planningKey(run, store.settings, store.inventory);
  return key !== inputKey && !restoredFor(run, key) && searches(shown, run) ? deckSearchChange(shown, run, store.settings, store.inventory, data) ?? false : false;
}
/**
 * Keep the displayed cards while updating their estimates and searching after a pause in editing. An edit to the
 * extra prioritized skills re-evaluates the deck shown and leaves any running search alone.
 */
export function plan(): RunPlan {
  const key = inputKey, shown = displayKey();
  if (cache?.displayKey === shown) return cache.value;
  const sameSearch = cache?.searchKey === key;
  if (!sameSearch) { clearTimeout(timer); worker?.terminate(); worker = null; }
  const id = sameSearch ? requestId : ++requestId;
  const restored = restoredFor(store.run, key);
  if (!restored) delete store.recommendation;
  const value = planRun(store.run, store.settings, store.inventory, data, shownOptions(restored));
  previous = value.deckResult.deck.map((e) => ({ id: e.card.id, lb: e.lb, borrowed: e.borrowed }));
  cache = { searchKey: key, displayKey: shown, value };
  if (sameSearch) return value;
  view.searchFailed = false;
  view.searchPending = !restored && searches(value);
  if (view.searchPending) timer = setTimeout(() => {
    const current = () => id === requestId && cache?.searchKey === key;
    // Every way a search can fail settles it here, so the deck never stays pending; the deck shown keeps its estimates.
    const fail = (detail: string) => {
      if (!current()) return;
      console.warn('Deck search failed:', detail);
      view.searchPending = false;
      view.searchFailed = true;
      worker?.terminate(); worker = null;
      renderNow();
    };
    try {
      worker = new Worker(new URL('./plan-worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = (event) => fail(event.message ?? 'worker error');
      worker.onmessageerror = () => fail('unreadable worker message');
      worker.onmessage = ({ data: response }: MessageEvent<PlanWorkerResponse>) => {
        if (!current()) return;
        if (response.kind === 'error') { fail(response.message); return; }
        try {
          cache!.value = planRun(store.run, store.settings, store.inventory, data,
            { selection: response.selection, summary: response.summary, search: false });
          cache!.displayKey = displayKey();
          previous = response.selection;
          view.searchPending = false;
          worker?.terminate(); worker = null;
          if (response.summary && isLegalRunSelection(response.selection, store.run, store.settings, store.inventory, data)) {
            saveRecommendation(store, { build: BUILD_VERSION, key, selection: response.selection, summary: response.summary });
          }
          renderNow();
        } catch (error) { fail(errorMessage(error)); }
      };
      worker.postMessage({ run: store.run, settings: store.settings, inventory: store.inventory } satisfies PlanWorkerRequest);
    } catch (error) { fail(errorMessage(error)); }
  }, SEARCH_DELAY_MS);
  return value;
}
