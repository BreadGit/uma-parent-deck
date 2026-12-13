import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchedDecisions } from './matched-decisions.ts';

const row = (id: string, lb: number, forecast: number, actual: number, focus = 'Sprint') => ({
  id, forecast, actual, focus, fixed: [1], deck: [{ id: 1, lb }, { id: 2, lb: 4 }], agenda: [1], priorities: ['A'],
});

test('matches one change at a time, averages repeats and respects limit breaks and priority order', () => {
  const a = row('a', 1, 100, 80), b = row('b', 1, 100, 120), c = row('c', 2, 110, 75);
  b.deck.reverse();
  const other = { ...c, agenda: [2] };
  const results = matchedDecisions([a, b, c, other], 'deck')!;
  assert.deepEqual(results.comparisons[0]!.pairs, [{ left: ['a', 'b'], right: ['c'], forecast: -10, actual: 25, direction: 'reversed' }]);
  assert.equal(results.gapError, 35);
  assert.equal(results.regret, 25);
  assert.equal(matchedDecisions([a, other], 'deck'), null);
  assert.equal(matchedDecisions([other, c], 'agenda')!.comparisons.length, 1);
  assert.equal(matchedDecisions([{ ...a, priorities: ['B', 'A'] }, { ...a, priorities: ['A', 'B'] }], 'priorities')!.comparisons.length, 1);
});

test('ties share regret and three pairs from one group have the weight of a single pair in another', () => {
  const result = matchedDecisions([row('a', 1, 90, 100), row('b', 2, 90, 80),
    row('c', 1, 0, 0, 'Balanced'), row('d', 2, 5, 5, 'Balanced'), row('e', 3, 8, 8, 'Balanced')], 'deck')!;
  assert.equal(result.comparisons[0]!.pairs[0]!.direction, 'tie');
  assert.equal(result.comparisons[1]!.pairs.length, 3);
  assert.equal(result.regret, 5);
  assert.equal(result.gapError, 10);
});
