import assert from 'node:assert/strict';
import { GRANDMASTERS, OUR_GRAND_CONCERT, SUPPORTED_SCENARIOS } from '../src/model/rules.ts';
import realRuns from '../docs/umamusume/grandmasters-real-runs.json' with { type: 'json' };

/**
 * A lookup a test's premise depends on, such as a card, character or skill found in the vendored data. Fails at the lookup
 * rather than with a TypeError further down when a data refresh removes it. Describe `what` when the failing line alone
 * would not say which value was missing, such as a lookup inside a helper or loop.
 */
export function must<T>(value: T | null | undefined, what = 'the looked-up value'): T {
  assert.ok(value != null, `expected ${what}`);
  return value;
}

type RealSetup = (typeof realRuns.setups)['seiun-sky-front'];

/** A real run's setup. A setup with `sameAs` takes the fields it does not list from the setup named there. */
export function realSetup(id: string): RealSetup {
  const setups: Record<string, Partial<RealSetup> & { sameAs?: string }> = realRuns.setups;
  const entry = must(setups[id], `real-run setup ${id}`);
  return entry.sameAs ? { ...realSetup(entry.sameAs), ...entry } : entry as RealSetup;
}

/** Wording about one scenario's own mechanics, cards or measurements, which the page shows only while that scenario is selected. */
export const SCENARIO_ONLY_WORDING: Record<number, RegExp> = {
  [OUR_GRAND_CONCERT]: /Grand Concert|\bconcerts?\b|\bsongs\b|\blesson\b|\bunaffiliated\b|Senior November live|Light Hello/gi,
  [GRANDMASTERS]: /Grandmasters|\bgoddess(es)?\b|wisdom levels?|Darley Arabian|Godolphin Barb|Byerley Turk|Progenitors and Guides/gi,
};

/**
 * Each passage of `text` that uses wording belonging only to a scenario other than `scenarioId`, with its context.
 * Occurrences of `allowed` strings, such as card and skill names shown as data, are left out first.
 */
export function otherScenarioWording(text: string, scenarioId: number, allowed: readonly string[] = []): string[] {
  const kept = [...allowed].sort((a, b) => b.length - a.length).reduce((t, name) => t.replaceAll(name, ' '), text);
  return SUPPORTED_SCENARIOS.filter((id) => id !== scenarioId).flatMap((id) => [...kept.matchAll(SCENARIO_ONLY_WORDING[id]!)]
    .map((m) => kept.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60).replace(/\s+/g, ' ').trim()));
}
