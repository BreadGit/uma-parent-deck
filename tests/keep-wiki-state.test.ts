import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { RECORD_FILE as RECORD, keepWikiState, recordToPush } from '../scripts/keep-wiki-state.ts';

const CACHE = 'data/raw/umamusu-wiki-skills.json';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const identity = (cwd: string) => { git(cwd, 'config', 'user.name', 'Test'); git(cwd, 'config', 'user.email', 'test@example.invalid'); };
const refusal = (reason: string) => ({ refusal: { at: '2026-12-06T00:00:00.000Z', url: 'https://umamusu.wiki/Game:List_of_Skills', reason } });
const wait = { wait: { until: '2026-12-07T00:00:00.000Z', at: '2026-12-06T00:00:00.000Z', url: 'https://umamusu.wiki/Game:List_of_Skills', reason: 'HTTP 503' } };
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
  const pushFromOther = async (file: string, content: string) => {
    git(other, 'pull', '--quiet', 'origin', 'main');
    await writeFile(join(other, file), content);
    git(other, 'add', file);
    git(other, 'commit', '--quiet', '-m', 'by hand');
    git(other, 'push', '--quiet', 'origin', 'HEAD:main');
  };
  return { run, base: git(run, 'rev-parse', 'HEAD'), show, pushFromOther, log: () => {} };
}

test('the state push sends a new or changed request record, and nothing else, to main', async (t) => {
  const { run, base, show, log } = await repos(t);
  assert.equal(await keepWikiState({ root: run, base, log }), false, 'no record');
  await writeFile(join(run, CACHE), '{"v":2}\n');
  await writeFile(join(run, RECORD), text(refusal('HTTP 429')));
  assert.equal(await keepWikiState({ root: run, base, log }), true);
  assert.deepEqual(JSON.parse(show(RECORD)!), refusal('HTTP 429'));
  assert.equal(show(CACHE), '{"v":1}', 'the cache waits for the validated data commit');
  assert.equal(git(run, 'worktree', 'list').split('\n').length, 1, 'the temporary worktree is removed');
  assert.equal(await keepWikiState({ root: run, base, log }), false, 'main already has it');
});

test('a record main changed during the run is not overwritten, but a refusal of the run is added to it', async (t) => {
  const { run, base, show, pushFromOther, log } = await repos(t);
  await pushFromOther(RECORD, text(wait));
  await writeFile(join(run, RECORD), text(refusal('HTTP 429')));
  assert.equal(await keepWikiState({ root: run, base, log }), true);
  assert.deepEqual(JSON.parse(show(RECORD)!), { ...wait, ...refusal('HTTP 429') });
  assert.deepEqual(JSON.parse(readFileSync(join(run, RECORD), 'utf8')), { ...wait, ...refusal('HTTP 429') }, 'the checkout holds main\'s record');

  const second = await repos(t);
  await second.pushFromOther(RECORD, text(refusal('cleared by hand later')));
  await writeFile(join(second.run, RECORD), text(wait));
  const notes: string[] = [];
  assert.equal(await keepWikiState({ root: second.run, base: second.base, log: second.log, summary: (m) => notes.push(m) }), false);
  assert.deepEqual(JSON.parse(second.show(RECORD)!), refusal('cleared by hand later'));
  assert.deepEqual(JSON.parse(readFileSync(join(second.run, RECORD), 'utf8')), refusal('cleared by hand later'));
  assert.match(notes[0]!, /^main changed data\/raw\/umamusu-wiki-requests\.json during this run.*this run's copy:\n\n```json\n\{\n "wait"/s);
});

test('the merge keeps main\'s record and only adds a missing refusal', () => {
  const base = text({}), ours = text(refusal('ours')), theirs = text(wait);
  assert.equal(recordToPush(base, base, base), null);
  assert.deepEqual(recordToPush(ours, base, base), { text: ours, merged: false });
  assert.deepEqual(recordToPush(ours, null, null), { text: ours, merged: false });
  assert.deepEqual(JSON.parse(recordToPush(ours, base, theirs)!.text), { ...wait, ...refusal('ours') });
  assert.equal(recordToPush(ours, base, text(refusal('theirs'))), null, 'main\'s own refusal stays');
  assert.equal(recordToPush(text(wait), base, text({ missing: {} })), null, 'only a refusal is merged');
});

test('the state push checks its arguments', async (t) => {
  const { run, base, log } = await repos(t);
  await assert.rejects(keepWikiState({ root: run, base: 'f'.repeat(40), log }), /is not a commit/);
  await assert.rejects(keepWikiState({ root: run, base, attempts: 0, log }), /attempts must be/);
});
