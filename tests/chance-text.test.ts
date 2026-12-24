import assert from 'node:assert/strict';
import test from 'node:test';
import { chanceRange } from '../src/model/chance-text.ts';

const text = (lowerProbability: number, probability: number, upperProbability: number) => chanceRange({ lowerProbability, probability, upperProbability });

test('a goal chance shows its estimate, then its range only when the ends read differently', () => {
  assert.equal(text(.00872, .02512, .04408), '~2.5% (0.87% – 4.4%)');
  assert.equal(text(0, .012, .04), '~1.2% (0% – 4.0%)');
  assert.equal(text(.058, .058, .058), '5.8%');
  assert.equal(text(.05801, .05802, .05803), '5.8%');
  assert.equal(text(.00998, .00999, .01001), '1.00%', 'the same number with fewer decimals is not a range');
  assert.equal(text(0, .000001, .0002), '<0.001% (0% – 0.020%)');
});
