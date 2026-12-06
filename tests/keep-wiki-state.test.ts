import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STATE_FILES, keepWikiState } from '../scripts/keep-wiki-state.ts';

const [RECORD, CACHE] = STATE_FILES as [string, string];
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const identity = (cwd: string) => { git(cwd, 'config', 'user.name', 'Test'); git(cwd, 'config', 'user.email', 'test@example.invalid'); };

/** A bare origin with the cache on main, and a clone standing in for the workflow's checkout. */
async function repos(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'uma-wiki-state-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = join(dir, 'origin.git'), seed = join(dir, 'seed'), run = join(dir, 'run'), other = join(dir, 'other');
  git(dir, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  git(dir, 'clone', '--quiet', origin, seed);
  identity(seed);
  await mkdir(join(seed, 'data', 'raw'), { recursive: true });
  await writeFile(join(seed, CACHE), '{"v":1}\n');
  await writeFile(join(seed, 'data', 'cards.json'), '[]\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '--quiet', '-m', 'seed');
  git(seed, 'push', '--quiet', 'origin', 'HEAD:main');
  for (const clone of [run, other]) { git(dir, 'clone', '--quiet', origin, clone); identity(clone); }
  const show = (file: string) => git(other, 'show', `origin/main:${file}`);
  const fetch = () => git(other, 'fetch', '--quiet', 'origin');
  return { run, other, base: git(run, 'rev-parse', 'HEAD'), show, fetch, log: () => {} };
}

test('the state push sends only the wiki files this run changed, whether or not the request record exists', async (t) => {
  const { run, base, show, fetch, log } = await repos(t);
  assert.deepEqual(await keepWikiState({ root: run, base, log }), [], 'nothing changed');
  await writeFile(join(run, CACHE), '{"v":2}\n');
  await writeFile(join(run, 'data', 'cards.json'), '[1]\n');
  assert.deepEqual(await keepWikiState({ root: run, base, log }), [CACHE], 'a run with no request record');
  fetch();
  assert.equal(show(CACHE), '{"v":2}');
  assert.equal(show('data/cards.json'), '[]', 'other data waits for validation');
  await writeFile(join(run, RECORD), '{"refusal":{}}\n');
  assert.deepEqual(await keepWikiState({ root: run, base: git(run, 'rev-parse', 'origin/main'), log }), [RECORD], 'a new record, onto the main it pushed');
  fetch();
  assert.equal(show(RECORD), '{"refusal":{}}');
  assert.equal(git(run, 'worktree', 'list').split('\n').length, 1, 'the temporary worktree is removed');
});

test('the state push never overwrites a wiki file main changed during the run, and still pushes the rest', async (t) => {
  const { run, other, base, show, fetch, log } = await repos(t);
  await writeFile(join(other, CACHE), '{"v":"pushed by hand"}\n');
  git(other, 'add', CACHE);
  git(other, 'commit', '--quiet', '-m', 'cache');
  git(other, 'push', '--quiet', 'origin', 'HEAD:main');
  await writeFile(join(run, RECORD), '{"refusal":{"reason":"429"}}\n');
  await writeFile(join(run, CACHE), '{"v":4}\n');
  const notes: string[] = [];
  await assert.rejects(keepWikiState({ root: run, base, log, summary: (m) => notes.push(m) }),
    /main changed data\/raw\/umamusu-wiki-skills\.json since .*not overwriting it/);
  fetch();
  assert.equal(show(RECORD), '{"refusal":{"reason":"429"}}', 'the refusal still reaches main');
  assert.equal(show(CACHE), '{"v":"pushed by hand"}');
  assert.match(notes[0]!, /^main changed data\/raw\/umamusu-wiki-skills\.json .* this run's copy:\n\n```json\n\{"v":4\}\n```$/);
});

test('the state push ignores a new check time alone and checks its arguments', async (t) => {
  const { run, base, log } = await repos(t);
  await writeFile(join(run, CACHE), '{"fetchedAt":"2026-12-07T00:00:00.000Z","v":1}\n');
  assert.deepEqual(await keepWikiState({ root: run, base, log }), []);
  await assert.rejects(keepWikiState({ root: run, base: 'f'.repeat(40), log }), /is not a commit/);
  await assert.rejects(keepWikiState({ root: run, base, attempts: 0, log }), /attempts must be/);
});
