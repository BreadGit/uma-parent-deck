import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { RECORDS, keepRequestRecords } from '../scripts/keep-request-records.ts';
import { mergeRecords, type RequestRecord } from '../scripts/fetch-skill-ratings.ts';
import { REFRESH_PATHS } from '../scripts/data-refresh.ts';

const CACHE = 'data/raw/umamusu-wiki-skills.json';
const RECORD = RECORDS[1]!.file, GAMETORA = RECORDS[0]!.file;
const combine = (run: RequestRecord, main: RequestRecord, cached?: Parameters<typeof mergeRecords>[2]) => mergeRecords(run, main, cached).record;
const keepPushed = async (options: Parameters<typeof keepRequestRecords>[0]) => (await keepRequestRecords(options)).pushed;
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
  await writeFile(join(seed, CACHE), `${JSON.stringify({ source: 'https://umamusu.wiki/Game:List_of_Skills', license: 'CC BY-SA 4.0', fetchedAt: '2026-12-06T00:00:00.000Z',
    ratings: { 200011: { base: 174, nameJp: '右回り◎' } }, evolved: {} })}\n`);
  await writeFile(join(seed, 'data', 'skills.json'), JSON.stringify([{ id: 102001211, name: 'Breakaway Scheme', nameJp: '脱出大作戦', rarity: 6, cost: 0, unreleasedEn: false }]));
  await writeFile(join(seed, 'data', 'raw', 'skills.json'), JSON.stringify([{ id: 102001211, pre_evo: { old: 200541 } }]));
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
  assert.equal(await keepPushed({ root: run, base, log }), false, 'no record');
  await write(run, CACHE, '{"v":2}\n');
  await write(run, RECORD, text(refusal('HTTP 429')));
  assert.equal(await keepPushed({ root: run, base, log }), true);
  assert.deepEqual(JSON.parse(show(RECORD)!), refusal('HTTP 429'));
  assert.notEqual(show(CACHE), '{"v":2}', 'the cache waits for the validated data commit');
  assert.equal(git(run, 'worktree', 'list').split('\n').length, 1, 'the temporary worktree is removed');
  assert.equal(existsSync(join(run, RECORD)), false, 'the checkout\'s record is back to the base commit\'s');
  assert.equal(git(run, 'status', '--porcelain'), 'M data/raw/umamusu-wiki-skills.json');

  const second = await repos(t);
  await second.write(second.run, RECORD, text({}));
  assert.equal(await keepPushed({ root: second.run, base: second.base, log }), false, 'an empty record is no change');

  const third = await repos(t);
  await third.onMain((repo) => third.write(repo, RECORD, '{\n}\n'));
  git(third.run, 'pull', '--quiet', 'origin', 'main');
  await third.write(third.run, RECORD, text({}));
  assert.equal(await keepPushed({ root: third.run, base: git(third.run, 'rev-parse', 'HEAD'), log }), false, 'the same record in other text');
  assert.equal(git(third.run, 'status', '--porcelain'), '', 'and the checkout is left clean for the rebase');
});

test('a record main changed during the run is combined with the run\'s, keeping every stop', async (t) => {
  const { run, base, show, onMain, write, log } = await repos(t);
  await onMain((repo) => write(repo, RECORD, text(wait())));
  await write(run, RECORD, text(refusal('HTTP 429')));
  assert.equal(await keepPushed({ root: run, base, log }), true);
  assert.deepEqual(JSON.parse(show(RECORD)!), { ...refusal('HTTP 429'), ...wait() });

  const second = await repos(t);
  await second.onMain((repo) => second.write(repo, RECORD, text(refusal('by hand'))));
  await second.write(second.run, RECORD, text(refusal('by hand')));
  assert.equal(await keepPushed({ root: second.run, base: second.base, log }), false, 'main already holds it');
});

test('combining keeps either refusal, the later wait and every pending value', () => {
  assert.deepEqual(combine(refusal('ours'), wait()), { ...refusal('ours'), ...wait(), pending: {}, skipped: {} });
  assert.deepEqual(combine({}, refusal('theirs')).refusal, refusal('theirs').refusal);
  assert.equal(combine(wait('2026-12-09T00:00:00.000Z'), wait()).wait!.until, '2026-12-09T00:00:00.000Z');
  assert.equal(combine(wait(), wait('2026-12-09T00:00:00.000Z')).wait!.until, '2026-12-09T00:00:00.000Z');
  assert.deepEqual(combine(pending(633), pending(700)).pending, pending(700).pending, 'main\'s value, which the next run checks against the cache');
  assert.deepEqual(mergeRecords(pending(633), pending(700)).conflicts, ['pending skill 102001211: this run read 633, 脱出大作戦, from 200541, main holds 700, 脱出大作戦, from 200541; main\'s is kept']);
  assert.deepEqual(mergeRecords(pending(633), pending(700), pending(633).pending).conflicts, [], 'a value main\'s cache holds is not a conflict');
  assert.deepEqual(mergeRecords(pending(633), pending(633)).conflicts, []);
  const skip = (until: string) => ({ skipped: { 102001212: { at: '2026-12-06T00:00:00.000Z', until } } });
  assert.deepEqual(combine(skip('2027-01-05T00:00:00.000Z'), skip('2027-01-09T00:00:00.000Z')).skipped, skip('2027-01-09T00:00:00.000Z').skipped, 'the later skip');
  assert.deepEqual(combine(skip('2027-01-09T00:00:00.000Z'), {}).skipped, skip('2027-01-09T00:00:00.000Z').skipped);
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
  assert.equal(await keepPushed({ root: run, base: git(run, 'rev-parse', 'HEAD'), log }), true);
  assert.deepEqual(JSON.parse(show(RECORD)!), wait());
});

test('a run that made no request pushes nothing, so a refusal cleared on main stays cleared', async (t) => {
  const { run, base, show, onMain, write, log } = await repos(t);
  await onMain((repo) => write(repo, RECORD, text(refusal('old'))));
  git(run, 'pull', '--quiet', 'origin', 'main');
  const held = git(run, 'rev-parse', 'HEAD');
  await onMain(async (repo) => { await rm(join(repo, RECORD)); });
  assert.equal(await keepPushed({ root: run, base: held, log }), false);
  assert.equal(show(RECORD), null);
  assert.ok(base);
});

test('the data commit never carries the record, so rebasing it onto main keeps main\'s', async (t) => {
  for (const change of ['delete', 'edit'] as const) {
    const { run, base, show, onMain, write, log } = await repos(t);
    await write(run, RECORD, text(refusal('HTTP 429')));
    await write(run, CACHE, '{"v":2}\n');
    assert.equal(await keepPushed({ root: run, base, log }), true);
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

test('a record that cannot be read becomes a refusal for its source alone, and the other source\'s record still goes to main', async (t) => {
  const at = Date.parse('2026-12-06T01:00:00.000Z');
  const { run, base, show, onMain, write, log } = await repos(t);
  await onMain((repo) => write(repo, RECORD, '{"refusal":1}\n'));
  await write(run, GAMETORA, text(refusal('HTTP 429')));
  await write(run, RECORD, text(wait()));
  const kept = await keepRequestRecords({ root: run, base, log, now: () => at });
  assert.equal(kept.pushed, true);
  assert.deepEqual(JSON.parse(show(GAMETORA)!), refusal('HTTP 429'));
  assert.deepEqual(JSON.parse(show(RECORD)!), { refusal: { at: '2026-12-06T01:00:00.000Z', url: RECORD, reason: JSON.parse(show(RECORD)!).refusal.reason }, ...wait() });
  assert.match(JSON.parse(show(RECORD)!).refusal.reason, /^the record on main cannot be read \(expected an optional refusal/);
  assert.match(kept.attention.join('\n'), /umamusu\.wiki: requests stopped/);
  assert.equal(git(run, 'status', '--porcelain'), '', 'the checkout is left as the base commit had it');

  const broken = await repos(t);
  await broken.onMain((repo) => write(repo, RECORD, '{,}\n'));
  git(broken.run, 'pull', '--quiet', 'origin', 'main');
  await broken.write(broken.run, GAMETORA, text({}));
  const keptBroken = await keepRequestRecords({ root: broken.run, base: git(broken.run, 'rev-parse', 'HEAD'), log, now: () => at });
  assert.equal(keptBroken.pushed, true, 'a malformed record at the base commit is replaced by a refusal');
  assert.match(JSON.parse(broken.show(RECORD)!).refusal.reason, /cannot be read/);
  assert.equal(broken.show(GAMETORA), null, 'an empty GameTora record is no change');
  assert.equal(git(broken.run, 'status', '--porcelain'), '');
});

test('the state push checks its arguments', async (t) => {
  const { run, base, log } = await repos(t);
  await assert.rejects(keepPushed({ root: run, base: 'f'.repeat(40), log }), /is not a commit/);
  await assert.rejects(keepPushed({ root: run, base, attempts: 0, log }), /attempts must be/);
});

test('a lock a fetch left becomes a refusal on main, for either source', async (t) => {
  for (const file of [GAMETORA, RECORD]) {
    const { run, base, show, write, log } = await repos(t);
    await write(run, file, text(wait()));
    await write(run, `${file}.lock`, '123 abc\n');
    const kept = await keepRequestRecords({ root: run, base, log, now: () => Date.parse('2026-12-06T01:00:00.000Z') });
    assert.equal(kept.pushed, true, file);
    const record = JSON.parse(show(file)!);
    assert.deepEqual(record.refusal, { at: '2026-12-06T01:00:00.000Z', url: wait().wait.url, reason: `a fetch stopped before it recorded an answer and left ${file}.lock` }, file);
    assert.deepEqual(record.wait, wait().wait, `${file}: the wait stays too`);
    assert.match(kept.attention.join('\n'), /removed the refusal/, file);
    assert.ok(existsSync(join(run, `${file}.lock`)), `${file}: the lock itself stays`);
  }
  const { run, base, show, write, log } = await repos(t);
  await write(run, `${GAMETORA}.lock`, '1\n');
  assert.equal((await keepRequestRecords({ root: run, base, log })).pushed, true, 'a lock without a record');
  assert.match(JSON.parse(show(GAMETORA)!).refusal.reason, /left requests\/gametora\.json\.lock/);
});

test('both records go to main in one push, combined with main\'s', async (t) => {
  const { run, base, show, onMain, write, log } = await repos(t);
  await onMain((repo) => write(repo, GAMETORA, text(wait('2026-12-09T00:00:00.000Z'))));
  await write(run, GAMETORA, text(refusal('HTTP 429')));
  await write(run, RECORD, text(wait()));
  const kept = await keepRequestRecords({ root: run, base, log });
  assert.equal(kept.pushed, true);
  assert.deepEqual(JSON.parse(show(GAMETORA)!), { ...refusal('HTTP 429'), ...wait('2026-12-09T00:00:00.000Z') });
  assert.deepEqual(JSON.parse(show(RECORD)!), wait());
  assert.equal(git(run, 'status', '--porcelain'), '', 'the checkout is left as the base commit had it');
});

test('a refusal, a wait this run recorded, or a pending conflict needs attention; an old wait does not', async (t) => {
  const first = await repos(t);
  assert.deepEqual((await keepRequestRecords({ root: first.run, base: first.base, log: first.log })).attention, [], 'nothing recorded');
  await first.write(first.run, RECORD, text(wait()));
  assert.match((await keepRequestRecords({ root: first.run, base: first.base, log: first.log })).attention.join(), /umamusu\.wiki: requests wait until 2026-12-07/);

  const second = await repos(t);
  await second.onMain((repo) => second.write(repo, GAMETORA, text({ ...refusal('old'), ...wait() })));
  git(second.run, 'pull', '--quiet', 'origin', 'main');
  const held = git(second.run, 'rev-parse', 'HEAD');
  const kept = await keepRequestRecords({ root: second.run, base: held, log: second.log });
  assert.deepEqual([kept.pushed, kept.attention.length], [false, 1], 'a refusal from an earlier run, every run until it is removed');
  await second.onMain((repo) => second.write(repo, GAMETORA, text(wait())));
  git(second.run, 'pull', '--quiet', 'origin', 'main');
  assert.deepEqual((await keepRequestRecords({ root: second.run, base: git(second.run, 'rev-parse', 'HEAD'), log: second.log })).attention, [],
    'a wait from an earlier run is not reported again');

  const third = await repos(t);
  await third.onMain((repo) => third.write(repo, RECORD, text(pending(700))));
  await third.write(third.run, RECORD, text(pending(633)));
  const conflict = await keepRequestRecords({ root: third.run, base: third.base, log: third.log });
  assert.match(conflict.attention.join(), /pending skill 102001211: this run read 633.*main holds 700/);
  assert.equal(conflict.pushed, false, 'main already holds the kept value');
});

test('a failed push leaves the checkout as the base commit had it, so the data commit can still rebase', async (t) => {
  const { run, base, write, log } = await repos(t);
  const origin = git(run, 'remote', 'get-url', 'origin');
  await writeFile(join(origin, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await write(run, RECORD, text(refusal('HTTP 429')));
  await write(run, GAMETORA, text(wait()));
  await assert.rejects(keepRequestRecords({ root: run, base, log }), /Could not push .* after 3 attempts/);
  assert.equal(git(run, 'status', '--porcelain'), '');
});

test('a wiki cache or pending value that stops requests needs attention though the record holds no stop', async (t) => {
  const { run, base, write, log } = await repos(t);
  const renamed = { pending: { 102001211: { ...pending(633).pending[102001211], nameJp: '別名' } } };
  await write(run, RECORD, text(renamed));
  assert.match((await keepRequestRecords({ root: run, base, log })).attention.join(), /umamusu\.wiki: umamusu-wiki\.json cannot be used \(its pending skill 102001211: the wiki names it 別名/);
  const second = await repos(t);
  await second.write(second.run, CACHE, '{"v":2}\n');
  assert.match((await keepRequestRecords({ root: second.run, base: second.base, log })).attention.join(), /umamusu-wiki-skills\.json cannot be read/);
  const third = await repos(t);
  assert.deepEqual((await keepRequestRecords({ root: third.run, base: third.base, log })).attention, [], 'a usable cache and record');
});
