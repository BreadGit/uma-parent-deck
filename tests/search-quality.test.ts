import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from '../src/data.ts';
import { defaultState } from '../src/state.ts';
import { planRun } from '../src/model/run.ts';
import { searchCases } from './search-fixtures.ts';
import { OUR_GRAND_CONCERT } from '../src/model/rules.ts';

const data = loadData();

for (const { name, setup, reference } of searchCases(data)) test(`cheaper exploration retains search quality for ${name}`, async () => {
  const saved = defaultState(data, OUR_GRAND_CONCERT);
  saved.run.traineeCardId = 100501;
  saved.inventory['30017'] = null;
  await setup(saved);
  const baseline = planRun(saved.run, saved.settings, saved.inventory, data, { selection: reference, search: false });
  assert.ok(baseline.goalEstimate.probability! > 0, 'the reference completes the required goal');
  const result = planRun(saved.run, saved.settings, saved.inventory, data);
  assert.equal(result.search!.score.count, result.search!.score.total, 'every requirement remains achievable');
  assert.ok(result.goalEstimate.probability! >= baseline.goalEstimate.probability! * (1 - saved.settings.goalTieTolerance),
    `${result.goalEstimate.probability} falls below the reference ${baseline.goalEstimate.probability}`);
  assert.ok(result.search!.evaluated < 50, 'local exploration reserves full evaluations for its finalists');
});
