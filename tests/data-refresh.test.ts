import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { REFRESH_PATHS, changedSources, contentForComparison, snapshotDigest } from '../scripts/data-refresh.ts';
import { RECORD_FILE } from '../scripts/keep-wiki-state.ts';
import recorded from '../data/raw/hashes.json' with { type: 'json' };

test('a refresh is due when a recorded source file has a new hash in the GameTora manifest', () => {
  const manifest = { 'support-cards': 'a1', skills: 'b1', 'unused/source': 'c1' };
  assert.deepEqual(changedSources(manifest, { 'support-cards': 'a1', skills: 'b1' }), []);
  assert.deepEqual(changedSources({ ...manifest, 'unused/source': 'c2' }, { 'support-cards': 'a1', skills: 'b1' }), [], 'a file the snapshot does not use');
  assert.deepEqual(changedSources({ ...manifest, skills: 'b2' }, { 'support-cards': 'a1', skills: 'b1' }), ['skills']);
  assert.deepEqual(changedSources({ skills: 'b1' }, { 'support-cards': 'a1', skills: 'b1' }), ['support-cards'], 'a file removed from the manifest');
  assert.deepEqual(changedSources(Object.fromEntries(Object.keys(recorded).map(key => [key, 'new'])), recorded), Object.keys(recorded));
  assert.throws(() => changedSources([], { skills: 'b1' }), /not an object/);
  assert.throws(() => changedSources(manifest, {}), /records no source files/);
});

test('refresh comparison ignores check times but detects changed mission content and artwork', () => {
  const old = Buffer.from(JSON.stringify({ fetchedAt: '2026-10-01', events: [{ id: 1 }] }));
  const checked = Buffer.from(JSON.stringify({ fetchedAt: '2026-10-02', events: [{ id: 1 }] }));
  const changed = Buffer.from(JSON.stringify({ fetchedAt: '2026-10-02', events: [{ id: 2 }] }));
  assert.equal(contentForComparison('data/missions.json', old), contentForComparison('data/missions.json', checked));
  assert.notEqual(contentForComparison('data/missions.json', old), contentForComparison('data/missions.json', changed));
  assert.notDeepEqual(contentForComparison('public/assets/card.webp', old), contentForComparison('public/assets/card.webp', changed));
  assert.equal(contentForComparison('data/raw/manifest.json', old), contentForComparison('data/raw/manifest.json', changed));
  for (const path of ['data/skill-ratings.json', 'data/raw/umamusu-wiki-skills.json']) {
    assert.equal(contentForComparison(path, old), contentForComparison(path, checked), path);
    assert.notEqual(contentForComparison(path, old), contentForComparison(path, changed), path);
  }
});

test('refresh comparison ignores fitting roundoff but retains source and model changes', () => {
  const original = Buffer.from('{"fit":{"rmse":2.6134651659180705},"slope":0.8456547015729503}');
  const refitted = Buffer.from('{"fit":{"rmse":2.6134651659180737},"slope":0.8456547015729488}');
  const changed = Buffer.from('{"fit":{"rmse":2.6134651659180737},"slope":0.845655}');
  assert.equal(contentForComparison('data/stat-model.json', original), contentForComparison('data/stat-model.json', refitted));
  assert.notEqual(contentForComparison('data/stat-model.json', original), contentForComparison('data/stat-model.json', changed));
  assert.notDeepEqual(contentForComparison('data/raw/support-cards.json', original), contentForComparison('data/raw/support-cards.json', refitted));
});

test('the wiki request record and its lock are outside the data snapshot', async (t) => {
  for (const path of REFRESH_PATHS) assert.ok(!`${RECORD_FILE}.lock`.startsWith(`${path}/`) && !RECORD_FILE.startsWith(`${path}/`) && RECORD_FILE !== path, path);
  const root = await mkdtemp(join(tmpdir(), 'uma-snapshot-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of REFRESH_PATHS) {
    if (/\.\w+$/.test(path)) { await mkdir(join(root, dirname(path)), { recursive: true }); await writeFile(join(root, path), 'x'); }
    else await mkdir(join(root, path, 'raw'), { recursive: true });
  }
  await writeFile(join(root, 'data', 'cards.json'), '[]');
  const before = await snapshotDigest(root);
  await mkdir(join(root, dirname(RECORD_FILE)), { recursive: true });
  await writeFile(join(root, RECORD_FILE), '{"wait":{}}');
  await writeFile(join(root, `${RECORD_FILE}.lock`), '1');
  assert.equal(await snapshotDigest(root), before);
  await writeFile(join(root, 'data', 'raw', 'umamusu-wiki-skills.json'), '{}');
  assert.notEqual(await snapshotDigest(root), before, 'the cache is data');
});
