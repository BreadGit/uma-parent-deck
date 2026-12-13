import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRatings, ratingCrps, ratingMetrics } from './rating-metrics.ts';

test('a deterministic rating has absolute error and independent draws include self-pairs', () => {
  assert.equal(ratingCrps([100], 50, 0, 163), 13);
  assert.equal(ratingCrps([100, 200], 50, 0, 150), 25);
  assert.equal(ratingCrps([200, 100, 200, 100], 50, 0, 150), 25);
  assert.throws(() => ratingCrps([], 0, 1, 100));
  assert.throws(() => ratingCrps([1], 0, -1, 100));
});

test('normal CRPS penalizes misses and both too little and too much spread', () => {
  const score = (sd: number, actual: number) => ratingCrps([100], 50, sd, actual);
  assert.ok(Math.abs(score(20, 150) - 20 * (Math.SQRT2 - 1) / Math.sqrt(Math.PI)) < 1e-8);
  assert.ok(score(20, 150) < score(20, 170));
  assert.equal(score(20, 130), score(20, 170));
  assert.ok(Math.abs(ratingCrps([100, 200], 50.5, 20, 163) - 22.5958122) < 0.0001);
  assert.ok(score(20, 170) < score(1, 170));
  assert.ok(score(20, 170) < score(100, 170));
});

test('repeats share a plan weight, focuses stay separate and individual RMSE counts each run', () => {
  const metrics = ratingMetrics([
    { setup: 'A', focus: 'Sprint', error: -10, crps: 4 },
    { setup: 'A', focus: 'Sprint', error: 10, crps: 6 },
    { setup: 'A', focus: 'Balanced', error: 20, crps: 15 },
  ]);
  assert.equal(metrics.crps, 10);
  assert.equal(metrics.meanError, 10);
  assert.equal(metrics.bias, 10);
  assert.equal(metrics.rmse, Math.sqrt(200));
});

test('the sensitivity check drops all focuses of the setup driving the improvement', () => {
  const { plans } = ratingMetrics([
    { setup: 'A', focus: 'Sprint', error: 0, crps: 5 },
    { setup: 'A', focus: 'Balanced', error: 0, crps: 5 },
    { setup: 'B', focus: 'Sprint', error: 0, crps: 14 },
  ]);
  const comparison = compareRatings(plans, { 'A/Sprint': 10, 'A/Balanced': 10, 'B/Sprint': 10 });
  assert.equal(comparison.skill, 0.2);
  assert.equal(comparison.omitted, 'A');
  assert.equal(comparison.remainingGain, -4);
  assert.throws(() => compareRatings(plans, { 'A/Sprint': 16 }));
});

test('weighted fractional purchase outcomes agree with repeated draws and a fixed purchase shift', () => {
  assert.equal(ratingCrps([.5, 100.5], 0, 0, .5, [3, 1]), 6.25);
  const actual = ratingCrps([10.5, 11.5], 5, 30, 7, [1, 2]);
  assert.ok(Math.abs(actual - ratingCrps([10, 11, 11], 5.5, 30, 7)) < 1e-10);
  assert.throws(() => ratingCrps([1], 0, 0, 0, [0]));
  assert.throws(() => ratingCrps([1, 2], 0, 0, 0, [1]));
});
