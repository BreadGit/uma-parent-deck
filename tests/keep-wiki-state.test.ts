import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { RECORD_FILE as RECORD, combine, keepWikiState } from '../scripts/keep-wiki-state.ts';
import { REFRESH_PATHS } from '../scripts/data-refresh.ts';

const CACHE = 'data/raw/umamusu-wiki-skills.json';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const identity = (cwd: string) => { git(cwd, 'config', 'user.name', 'Test'); git(cwd, 'config', 'user.email', 'test@example.invalid'); };
const stop = (reason: string) => ({ at: '2026-12-06T00:00:00.000Z', url: 'https://umamusu.wiki/Game:List_of_Skills', reason });
const refusal = (reason: string) => ({ refusal: stop(reason) });
const wait = (until = '2026-12-07T00:00:00.000Z') => ({ wait: { until, ...stop('HTTP 503') } });
const pending = (base = 633) => ({ pending: { 102001211: { base, nameJp: '脱出大作戦', evolvesFrom: 200541, fetchedAt: '2026-12-06T00:00:00.000Z' } } });
const text = (value: unknown) => `${JSON.stringify(value, null, 1)}\n`;

/** A bare origin with the cache on main, a clone standing in for the workflow's checkout, and another for a person. */
async function repos(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'uma-wiki-state-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = join(dir, 'origin.git'), seed = join(dir, 'seed'), run = join(dir, 'run'), other = join(dir, 'other');
  git(dir, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  git(dir, 'clone', '--quiet', origin, seed);
  identity(seed);
  await mkdir(join(seed, 'data', 'raw'), { recursive: true });
  await writeFile(join(seed, CACHE), '{"v":1}\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '--quiet', '-m', 'seed');
  git(seed, 'push', '--quiet', 'origin', 'HEAD:main');
  for (const clone of [run, other]) { git(dir, 'clone', '--quiet', origin, clone); identity(clone); }
  const show = (file: string) => { git(other, 'fetch', '--quiet', 'origin'); try { return git(other, 'show', `origin/main:${file}`); } catch { return null; } };
  const onMain = async (change: (repo: string) => Promise<void>) => {
    git(other, 'pull', '--quiet', 'origin', 'main');
    await change(other);
    git(other, 'add', '--all');
    git(other, 'commit', '--quiet', '-m', 'by hand');
    git(other, 'push', '--quiet', 'origin', 'HEAD:main');
  };
  const write = async (repo: string, file: string, content: string) => { await mkdir(dirname(join(repo, file)), { recursive: true }); await writeFile(join(repo, file), content); };
  return { run, base: git(run, 'rev-parse', 'HEAD'), show, onMain, write, log: () => {} };
}

test('the state push sends a new or changed request record, and nothing else, to main, and leaves the checkout clean', async (t) => {
  const { run, base, show, write, log } = await repos(t);
  assert.equal(await keepWikiState({ root: run, base, log }), false, 'no record');
  await write(run, CACHE, '{"v":2}\n');
  await write(run, RECORD, text(refusal('HTTP 429')));
  assert.equal(await keepWikiState({ root: run, base, log }), true);
  assert.deepEqual(JSON.parse(show(RECORD)!), refusal('HTTP 429'));
  assert.equal(show(CACHE), '{"v":1}', 'the cache waits for the validated data commit');
  assert.equal(git(run, 'worktree', 'list').split('\n').length, 1, 'the temporary worktree is removed');
  assert.equal(existsSync(join(run, RECORD)), false, 'the checkout\'s record is back to the base commit\'s');
  assert.equal(git(run, 'status', '--porcelain'), 'M data/raw/umamusu-wiki-skills.json');

  const second = await repos(t);
  await second.write(second.run, RECORD, text({}));
  assert.equal(await keepWikiState({ root: second.run, base: second.base, log }), false, 'an empty record is no change');

  const third = await repos(t);
  await third.onMain((repo) => third.write(repo, RECORD, '{\n}\n'));
  git(third.run, 'pull', '--quiet', 'origin', 'main');
  await third.write(third.run, RECORD, text({}));
  assert.equal(await keepWikiState({ root: third.run, base: git(third.run, 'rev-parse', 'HEAD'), log }), false, 'the same record in other text');
  assert.equal(git(third.run, 'status', '--porcelain'), '', 'and the checkout is left clean for the rebase');
});

test('a record main changed during the run is combined with the run\'s, keeping every stop', async (t) => {
  const { run, base, show, onMain, write, log } = await repos(t);
  await onMain((repo) => write(repo, RECORD, text(wait())));
  await write(run, RECORD, text(refusal('HTTP 429')));
  assert.equal(await keepWikiState({ root: run, base, log }), true);
  assert.deepEqual(JSON.parse(show(RECORD)!), { ...refusal('HTTP 429'), ...wait() });

  const second = await repos(t);
  await second.onMain((repo) => second.write(repo, RECORD, text(refusal('by hand'))));
  await second.write(second.run, RECORD, text(refusal('by hand')));
  assert.equal(await keepWikiState({ root: second.run, base: second.base, log }), false, 'main already holds it');
});

test('combining keeps either refusal, the later wait and every pending value', () => {
  assert.deepEqual(combine(refusal('ours'), wait()), { ...refusal('ours'), ...wait(), pending: {} });
  assert.deepEqual(combine({}, refusal('theirs')).refusal, refusal('theirs').refusal);
  assert.equal(combine(wait('2026-12-09T00:00:00.000Z'), wait()).wait!.until, '2026-12-09T00:00:00.000Z');
  assert.equal(combine(wait(), wait('2026-12-09T00:00:00.000Z')).wait!.until, '2026-12-09T00:00:00.000Z');
  assert.deepEqual(combine(pending(633), pending(700)).pending, pending(700).pending, 'main\'s value, which the next run checks against the cache');
  assert.deepEqual(combine({}, pending(633), pending(633).pending).pending, {}, 'a value main\'s cache holds leaves the record');
  assert.deepEqual(combine({}, pending(633), pending(700).pending).pending, pending(633).pending, 'a value the cache contradicts stays for the next run to report');
});

test('pending values main\'s cache holds leave main\'s record at the next push', async (t) => {
  const { run, show, onMain, write, log } = await repos(t);
  const entry = pending(633).pending[102001211];
  await onMain(async (repo) => {
    await write(repo, RECORD, text(pending(633)));
    await write(repo, CACHE, JSON.stringify({ source: 'https://umamusu.wiki/Game:List_of_Skills', license: 'CC BY-SA 4.0', fetchedAt: '2026-12-06T00:00:00.000Z',
      ratings: { 200011: { base: 174, nameJp: '右回り◎' } }, evolved: { 102001211: entry } }));
  });
  git(run, 'pull', '--quiet', 'origin', 'main');
  await write(run, RECORD, text(wait()));
  assert.equal(await keepWikiState({ root: run, base: git(run, 'rev-parse', 'HEAD'), log }), true);
  assert.deepEqual(JSON.parse(show(RECORD)!), wait());
});

test('a run that made no request pushes nothing, so a refusal cleared on main stays cleared', async (t) => {
  const { run, base, show, onMain, write, log } = await repos(t);
  await onMain((repo) => write(repo, RECORD, text(refusal('old'))));
  git(run, 'pull', '--quiet', 'origin', 'main');
  const held = git(run, 'rev-parse', 'HEAD');
  await onMain(async (repo) => { await rm(join(repo, RECORD)); });
  assert.equal(await keepWikiState({ root: run, base: held, log }), false);
  assert.equal(show(RECORD), null);
  assert.ok(base);
});

test('the data commit never carries the record, so rebasing it onto main keeps main\'s', async (t) => {
  for (const change of ['delete', 'edit'] as const) {
    const { run, base, show, onMain, write, log } = await repos(t);
    await write(run, RECORD, text(refusal('HTTP 429')));
    await write(run, CACHE, '{"v":2}\n');
    assert.equal(await keepWikiState({ root: run, base, log }), true);
    await onMain(async (repo) => (change === 'delete' ? rm(join(repo, RECORD)) : writeFile(join(repo, RECORD), text(wait()))));
    git(run, 'add', '--', ...REFRESH_PATHS.filter((path) => existsSync(join(run, path))));
    git(run, 'commit', '--quiet', '-m', 'Update game data');
    git(run, 'pull', '--quiet', '--rebase', 'origin', 'main');
    git(run, 'push', '--quiet', 'origin', 'HEAD:main');
    assert.equal(show(RECORD), change === 'delete' ? null : text(wait()).trim(), change);
    assert.equal(show(CACHE), '{"v":2}', `${change}: the data arrives`);
    assert.equal(existsSync(join(run, RECORD)) ? readFileSync(join(run, RECORD), 'utf8') : null, change === 'delete' ? null : text(wait()));
  }
});

test('the state push stops on a malformed record on main, and checks its arguments', async (t) => {
  const { run, base, onMain, write, log } = await repos(t);
  await onMain((repo) => write(repo, RECORD, '{"refusal":1}\n'));
  await write(run, RECORD, text(refusal('HTTP 429')));
  await assert.rejects(keepWikiState({ root: run, base, log }), /expected an optional refusal/);
  await assert.rejects(keepWikiState({ root: run, base: 'f'.repeat(40), log }), /is not a commit/);
  await assert.rejects(keepWikiState({ root: run, base, attempts: 0, log }), /attempts must be/);
});
