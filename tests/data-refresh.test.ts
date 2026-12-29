import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { REFRESH_PATHS, changedSources, contentForComparison, snapshotDigest } from '../scripts/data-refresh.ts';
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

test('the data snapshot holds the wiki cache', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'uma-snapshot-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of REFRESH_PATHS) {
    if (/\.\w+$/.test(path)) { await mkdir(join(root, dirname(path)), { recursive: true }); await writeFile(join(root, path), 'x'); }
    else await mkdir(join(root, path, 'raw'), { recursive: true });
  }
  await writeFile(join(root, 'data', 'cards.json'), '[]');
  const before = await snapshotDigest(root);
  await writeFile(join(root, 'data', 'raw', 'umamusu-wiki-skills.json'), '{}');
  assert.notEqual(await snapshotDigest(root), before);
});

const workflow = await readFile(new URL('../.github/workflows/update-data.yml', import.meta.url), 'utf8');
const job = (name: string) => {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  const end = workflow.slice(start + 1).search(/\n  [a-z]+:\n/);
  return workflow.slice(start, end < 0 ? undefined : start + 1 + end);
};
const steps = (jobText: string) => jobText.split('\n      - ').slice(1);

test('the update workflow switches source requests off before its first request and back on only after every step succeeded', () => {
  const refresh = steps(job('refresh'));
  const index = (pattern: RegExp) => refresh.findIndex((s) => pattern.test(s));
  const off = index(/^name: Switch source requests off\n/), on = index(/^name: Switch source requests back on\n/);
  const record = index(/^name: Record why source requests stay off\n/);
  assert.ok(off >= 0 && on > off && record === on + 1);
  assert.match(refresh[off]!, /run: scripts\/no-workflow-commands\.sh node scripts\/workflow-switch\.ts start \$\{\{ inputs\.resume && '--resume' \|\| '' \}\}$/);
  assert.doesNotMatch(refresh[off]!, /\n {8}(if|continue-on-error):/, 'a failed start fails the job');
  for (const step of refresh.slice(0, off)) assert.doesNotMatch(step, /refresh-data|fetch|npm run/, 'no request before the switch is off');
  assert.ok(index(/refresh-data\.ts --due/) > off && index(/npm run refresh:data/) > off);
  for (const step of refresh.slice(off, on)) {
    assert.doesNotMatch(step, /always\(\)|failure\(\)|cancelled\(\)|continue-on-error/, `${step.split('\n')[0]}: only a run whose steps all succeeded reaches the on step`);
  }
  assert.doesNotMatch(refresh[on]!, /\n {8}if:/);
  assert.match(refresh[on]!, /continue-on-error: true\n {8}run: scripts\/no-workflow-commands\.sh node scripts\/workflow-switch\.ts finish$/);
  assert.match(refresh[record]!, /if: always\(\) && steps\.switch\.outcome == 'success' && steps\.on\.outputs\.on != 'true'\n {8}continue-on-error: true\n {8}run: scripts\/no-workflow-commands\.sh node scripts\/workflow-switch\.ts failed$/);
  assert.match(job('refresh'), /\n {6}on: \$\{\{ steps\.on\.outputs\.on \}\}\n/);
});

test('a scheduled run checks the switch without sending a request, and skips the refresh only when the check says so', () => {
  const check = steps(job('switch'));
  for (const step of check) assert.doesNotMatch(step, /refresh-data|fetch|npm /, 'the check sends no request');
  assert.match(check.at(-1)!, /^id: check\n {8}if: github\.event_name == 'schedule'\n {8}run: scripts\/no-workflow-commands\.sh node scripts\/workflow-switch\.ts check$/, 'a manual run goes on to start, which refuses it while requests are off');
  assert.match(job('switch'), /\n {6}skip: \$\{\{ steps\.check\.outputs\.skip \}\}\n/);
  assert.match(job('refresh'), /\n {4}needs: switch\n {4}if: needs\.switch\.result == 'success' && needs\.switch\.outputs\.skip != 'true'\n/, 'a failed check skips the refresh too');
});

test('a refresh that leaves requests off keeps the data it fetched, after the switch has recorded why, without holding back the deploy', () => {
  const refresh = steps(job('refresh'));
  const record = refresh.findIndex((s) => /^name: Record why source requests stay off\n/.test(s));
  const list = refresh.findIndex((s) => /^name: List the fetched data to keep\n/.test(s));
  const keep = refresh.findIndex((s) => /^name: Keep the fetched data\n/.test(s));
  assert.ok(record >= 0 && list > record && keep === list + 1);
  for (const step of [refresh[list]!, refresh[keep]!]) {
    assert.match(step, /\n {8}if: \$\{\{ !cancelled\(\) && steps\.refresh\.outcome != 'skipped' && \(failure\(\) \|\| steps\.on\.outputs\.on != 'true'\) \}\}\n {8}continue-on-error: true\n/,
      'also after a tolerated request failure, which leaves every step successful');
  }
  assert.match(job('refresh'), /git pull --quiet --rebase origin main \|\| \{ git rebase --abort; exit 1; \}\n/, 'a failed rebase leaves the fetched snapshot, not conflict markers');
  assert.match(refresh[list]!, /node scripts\/refresh-data\.ts --paths\n/);
  assert.match(refresh[keep]!, /\n {10}path: \$\{\{ steps\.kept\.outputs\.paths \}\}\n {10}retention-days: 7\n {10}if-no-files-found: error\n/);
});

test('a run that leaves source requests off fails, without holding back the deploy, and offers a resume', () => {
  const sources = job('sources');
  assert.match(sources, /needs: refresh\n {4}if: always\(\)\n/);
  assert.match(sources, /if: needs\.refresh\.result != 'skipped' && needs\.refresh\.outputs\.on != 'true'\n[\s\S]*exit 1$/, 'a refresh that ran passes only with an explicit on');
  assert.match(job('deploy'), /needs: refresh\n {4}if: needs\.refresh\.outputs\.changed == 'true'\n/);
  assert.match(workflow, /workflow_dispatch:\n {4}inputs:\n {6}resume:\n {8}description: .+\n {8}type: boolean\n {8}default: false\n/);
  assert.doesNotMatch(workflow, /requests\/|keep-request-records|::(warning|error)/);
});

test('fetched text cannot issue workflow commands in the steps that print it', () => {
  for (const step of [...steps(job('switch')), ...steps(job('refresh'))]) {
    if (/node scripts\/(refresh-data|workflow-switch)\.ts(?! --paths)|npm (run|test)/.test(step)) assert.match(step, /run: scripts\/no-workflow-commands\.sh /, step.split('\n')[0]!);
  }
  const deploy = job('deploy');
  assert.match(deploy, /cp scripts\/no-workflow-commands\.sh "\$RUNNER_TEMP\/no-workflow-commands\.sh"[\s\S]*git checkout --quiet "\$tag"/, 'the filter is copied before the release is checked out');
  assert.match(deploy, /run: bash "\$RUNNER_TEMP\/no-workflow-commands\.sh" bash -c 'npm run fit && npm test && npm run build && npm run test:browsers'/, "the release's own code fits the stat model it is tested and deployed with");
});
