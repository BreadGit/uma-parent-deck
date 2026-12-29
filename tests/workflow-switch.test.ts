import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DAY_MS, HOUR_MS, SwitchOff } from '../scripts/source-switch.ts';
import { REMINDER_AFTER_MS, SWITCH_BRANCH, SWITCH_FILE, check, failed, finish, readBranch, start, writeBranch } from '../scripts/workflow-switch.ts';

const ROOT = join(import.meta.dirname, '..');
const AT = '2026-12-06T00:00:00.000Z';
const NOW = Date.parse(AT);
const RUN_A = 'https://github.com/o/r/actions/runs/1', RUN_B = 'https://github.com/o/r/actions/runs/2';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** A bare origin with a main branch, a clone of it as the workflow checks it out, and a local switch file that does not exist. */
async function repos(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'uma-workflow-switch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = join(dir, 'origin.git'), clone = join(dir, 'clone');
  git(dir, 'init', '--quiet', '--bare', '-b', 'main', origin);
  git(dir, 'clone', '--quiet', origin, clone);
  git(clone, 'config', 'user.name', 'Test');
  git(clone, 'config', 'user.email', 'test@example.invalid');
  await writeFile(join(clone, 'README'), 'x');
  git(clone, 'add', 'README');
  git(clone, 'commit', '--quiet', '-m', 'main');
  git(clone, 'push', '--quiet', 'origin', 'main');
  const localFile = join(dir, 'state', 'source-requests-off.json');
  const onBranch = () => JSON.parse(git(origin, 'show', `${SWITCH_BRANCH}:${SWITCH_FILE}`));
  const commits = () => Number(git(origin, 'rev-list', '--count', SWITCH_BRANCH));
  return { dir, origin, clone, localFile, onBranch, commits };
}

test('the first run creates the branch with the switch off, and a clean finish switches it back on', async (t) => {
  const { clone, localFile, onBranch, commits, origin } = await repos(t);
  assert.deepEqual(readBranch(clone), { state: { on: true }, tip: null }, 'no branch: never switched off');
  start({ cwd: clone, run: RUN_A, now: () => NOW });
  assert.deepEqual(onBranch(), { on: false, since: AT, reason: `the run ${RUN_A} started at ${AT} and has not finished cleanly`, run: RUN_A });
  await finish({ cwd: clone, run: RUN_A, now: () => NOW + 60_000, localFile });
  assert.deepEqual(onBranch(), { on: true, since: '2026-12-06T00:01:00.000Z', run: RUN_A });
  assert.equal(commits(), 2);
  assert.deepEqual(git(origin, 'ls-tree', '--name-only', SWITCH_BRANCH), SWITCH_FILE, 'the branch holds only the switch');
  assert.equal(git(clone, 'status', '--porcelain'), '', 'the checkout is untouched');
  assert.equal(git(origin, 'rev-list', '--count', 'main'), '1', 'main gets no commit');
  start({ cwd: clone, run: RUN_B, now: () => NOW + DAY_MS });
  assert.equal(onBranch().run, RUN_B, 'the next run switches it off again');
});

test('while the switch is off, a scheduled run fails, records when it found it off, and changes nothing else', async (t) => {
  const { clone, onBranch } = await repos(t);
  start({ cwd: clone, run: RUN_A, now: () => NOW });
  const later = NOW + 3_600_000;
  assert.throws(() => start({ cwd: clone, run: RUN_B, now: () => later }), (error: Error) => error instanceof SwitchOff
    && error.message === `Requests to GameTora and umamusu.wiki are switched off since ${AT}: the run ${RUN_A} started at ${AT} and has not finished cleanly. No request is sent until someone resumes them. To resume, run the Update game data workflow by hand with “Resume source requests” ticked at 2026-12-07T01:00:00.000Z or later, a day after the failure at 2026-12-06T01:00:00.000Z.`);
  assert.deepEqual(onBranch(), { on: false, since: AT, reason: `the run ${RUN_A} started at ${AT} and has not finished cleanly`, run: RUN_A, failedAt: '2026-12-06T01:00:00.000Z' },
    'the unknown failure time counts from when the switch was found off');
  assert.throws(() => start({ cwd: clone, run: RUN_B, now: () => later + DAY_MS }), SwitchOff, 'without resume, it stays off however long it waits');
});

test('resume is refused before a day after the failure, or before a later Retry-After, and accepted after', async (t) => {
  const { clone, localFile, onBranch } = await repos(t);
  start({ cwd: clone, run: RUN_A, now: () => NOW });
  await mkdir(join(localFile, '..'), { recursive: true });
  await writeFile(localFile, JSON.stringify({ since: AT, reason: 'GameTora asked to wait (HTTP 429, Retry-After 259200)', failedAt: AT, retryAfter: new Date(NOW + 3 * DAY_MS).toISOString() }));
  await failed({ cwd: clone, run: RUN_A, now: () => NOW + 60_000, localFile });
  const recorded = onBranch();
  assert.deepEqual(recorded, { on: false, since: AT, reason: 'GameTora asked to wait (HTTP 429, Retry-After 259200)', failedAt: AT, retryAfter: '2026-12-09T00:00:00.000Z', run: RUN_A });
  for (const at of [NOW + DAY_MS, NOW + 3 * DAY_MS - 1]) {
    assert.throws(() => start({ cwd: clone, run: RUN_B, now: () => at, resume: true }), /^Error: Not resumed: .* Resume at 2026-12-09T00:00:00\.000Z or later, the time 2026-12-09T00:00:00\.000Z a source asked to wait until\.$/);
    assert.deepEqual(onBranch(), recorded, 'a refused resume changes nothing');
  }
  start({ cwd: clone, run: RUN_B, now: () => NOW + 3 * DAY_MS, resume: true });
  assert.deepEqual(onBranch(), { on: false, since: '2026-12-09T00:00:00.000Z', reason: `the run ${RUN_B} started at 2026-12-09T00:00:00.000Z and has not finished cleanly`, run: RUN_B });

  const second = await repos(t);
  start({ cwd: second.clone, run: RUN_A, now: () => NOW });
  await mkdir(join(second.localFile, '..'), { recursive: true });
  await writeFile(second.localFile, JSON.stringify({ since: AT, reason: 'umamusu.wiki did not serve the file (HTTP 503)', failedAt: AT }));
  await failed({ cwd: second.clone, run: RUN_A, now: () => NOW, localFile: second.localFile });
  assert.throws(() => start({ cwd: second.clone, run: RUN_B, now: () => NOW + DAY_MS - 1, resume: true }), SwitchOff, 'a failed request waits a day');
  start({ cwd: second.clone, run: RUN_B, now: () => NOW + DAY_MS, resume: true });
  assert.equal(second.onBranch().run, RUN_B);
});

test('a run whose requests all finished cleanly may resume an hour after it failed', async (t) => {
  const { clone, localFile, onBranch } = await repos(t);
  start({ cwd: clone, run: RUN_A, now: () => NOW });
  const off = await failed({ cwd: clone, run: RUN_A, now: () => NOW, localFile });
  assert.equal(off.requestsClean, true);
  assert.equal(onBranch().requestsClean, true);
  assert.throws(() => start({ cwd: clone, run: RUN_B, now: () => NOW + HOUR_MS - 1, resume: true }),
    /^Error: Not resumed: .* Resume at 2026-12-06T01:00:00\.000Z or later, an hour after the failure at 2026-12-06T00:00:00\.000Z, since every request finished cleanly\.$/);
  start({ cwd: clone, run: RUN_B, now: () => NOW + HOUR_MS, resume: true });
  assert.equal(onBranch().run, RUN_B);

  const unreadable = await repos(t);
  start({ cwd: unreadable.clone, run: RUN_A, now: () => NOW });
  await mkdir(join(unreadable.localFile, '..'), { recursive: true });
  await writeFile(unreadable.localFile, 'garbage');
  assert.equal((await failed({ cwd: unreadable.clone, run: RUN_A, now: () => NOW, localFile: unreadable.localFile })).requestsClean, undefined, 'a local switch that cannot be read is not clean');
  assert.throws(() => start({ cwd: unreadable.clone, run: RUN_B, now: () => NOW + HOUR_MS, resume: true }), SwitchOff);

  const killed = await repos(t);
  start({ cwd: killed.clone, run: RUN_A, now: () => NOW });
  await mkdir(join(killed.localFile, '..'), { recursive: true });
  await writeFile(killed.localFile, JSON.stringify({ since: AT, reason: 'the fetch started and has not finished' }));
  assert.equal((await failed({ cwd: killed.clone, run: RUN_A, now: () => NOW, localFile: killed.localFile })).requestsClean, undefined, 'a request process that never finished is not clean');
  assert.throws(() => start({ cwd: killed.clone, run: RUN_B, now: () => NOW + DAY_MS - 1, resume: true }), SwitchOff);
});

test('the check skips scheduled runs quietly after a recorded failure, and fails again as a reminder', async (t) => {
  const { clone, localFile, onBranch } = await repos(t);
  assert.equal(check({ cwd: clone, now: () => NOW }), null, 'no branch: on');
  start({ cwd: clone, run: RUN_A, now: () => NOW });
  assert.equal(check({ cwd: clone, now: () => NOW }), null, 'off with no failure recorded: start records it and fails');
  await failed({ cwd: clone, run: RUN_A, now: () => NOW, localFile });
  const recorded = onBranch();
  assert.match(check({ cwd: clone, now: () => NOW + HOUR_MS })!, /^Requests to GameTora and umamusu\.wiki are switched off since .* This scheduled run skipped the refresh without failing; runs fail again 3 days after the failure as a reminder\.$/);
  assert.equal(check({ cwd: clone, now: () => NOW + REMINDER_AFTER_MS - 1, resume: true }), null, 'a resume goes on to start');
  assert.throws(() => check({ cwd: clone, now: () => NOW + REMINDER_AFTER_MS }), (error: Error) => error instanceof SwitchOff && /^Still off after 3 days: Requests to GameTora/.test(error.message));
  assert.deepEqual(onBranch(), recorded, 'the check changes nothing');
  const current = await repos(t);
  start({ cwd: current.clone, run: RUN_A });
  await failed({ cwd: current.clone, run: RUN_A, localFile: current.localFile });
  const output = join(current.dir, 'output'), summary = join(current.dir, 'summary.md');
  const env = { ...process.env, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '2', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary };
  const command = spawnSync(process.execPath, [join(ROOT, 'scripts', 'workflow-switch.ts'), 'check'], { cwd: current.clone, env, encoding: 'utf8' });
  assert.equal(command.status, 0, command.stderr);
  assert.equal(await readFile(output, 'utf8'), 'skip=true\n');
  assert.match(await readFile(summary, 'utf8'), /^\*\*Source requests:\*\* Requests to GameTora .* skipped the refresh without failing/);
  start({ cwd: clone, run: RUN_B, now: () => NOW + HOUR_MS, resume: true });
  await finish({ cwd: clone, run: RUN_B, localFile });
  assert.equal(check({ cwd: clone, now: () => NOW + REMINDER_AFTER_MS }), null, 'on again');
});

test('finish switches nothing on unless every request process left the local switch on and the branch holds this run\'s off', async (t) => {
  const { clone, localFile, onBranch } = await repos(t);
  start({ cwd: clone, run: RUN_A, now: () => NOW });
  await mkdir(join(localFile, '..'), { recursive: true });
  await writeFile(localFile, JSON.stringify({ since: AT, reason: 'umamusu.wiki did not serve the file (HTTP 503)', failedAt: AT }));
  await assert.rejects(finish({ cwd: clone, run: RUN_A, localFile }), /did not finish cleanly: umamusu\.wiki did not serve the file/);
  await writeFile(localFile, 'garbage');
  await assert.rejects(finish({ cwd: clone, run: RUN_A, localFile }), /cannot be read/);
  await rm(localFile);
  await assert.rejects(finish({ cwd: clone, run: RUN_B, localFile }), /not the one this run switched off/);
  assert.equal(onBranch().on, false);

  await failed({ cwd: clone, run: RUN_A, now: () => NOW + 60_000, localFile });
  assert.deepEqual(onBranch(), { on: false, since: AT, reason: `a step of the run ${RUN_A} failed, was cancelled or ran out of time before the run finished cleanly`,
    failedAt: '2026-12-06T00:01:00.000Z', run: RUN_A, requestsClean: true }, 'with no failure recorded locally, the time the step ran');
  await assert.rejects(failed({ cwd: clone, run: RUN_B, localFile }), /switched off by another run/);
});

test('a switch that cannot be read, or an off that cannot be pushed, fails the run before any request', async (t) => {
  const { clone } = await repos(t);
  const first = writeBranch(clone, { on: true }, null, 'set up');
  const garbage = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: clone, input: '{"on":"yes"}', encoding: 'utf8' }).trim();
  const tree = execFileSync('git', ['mktree'], { cwd: clone, input: `100644 blob ${garbage}\t${SWITCH_FILE}\n`, encoding: 'utf8' }).trim();
  const commit = git(clone, 'commit-tree', tree, '-p', first, '-m', 'garbage');
  git(clone, 'push', '--quiet', 'origin', `${commit}:refs/heads/${SWITCH_BRANCH}`);
  assert.throws(() => start({ cwd: clone, run: RUN_A, now: () => NOW }), /switch\.json on the source-requests branch cannot be read/);

  const second = await repos(t);
  await writeFile(join(second.origin, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n');
  await chmod(join(second.origin, 'hooks', 'pre-receive'), 0o755);
  assert.throws(() => start({ cwd: second.clone, run: RUN_A, now: () => NOW }), /push/);
  assert.throws(() => git(second.origin, 'rev-parse', '--verify', SWITCH_BRANCH), 'no branch was made');

  const moved = await repos(t);
  start({ cwd: moved.clone, run: RUN_A, now: () => NOW });
  git(moved.origin, 'update-ref', `refs/heads/${SWITCH_BRANCH}`, git(moved.origin, 'rev-parse', 'main'));
  assert.throws(() => start({ cwd: moved.clone, run: RUN_B, now: () => NOW }), /cannot be read/, 'a branch holding something else');
});

test('the start command fails the step with the message and summary while the switch is off', async (t) => {
  const { dir, clone } = await repos(t);
  start({ cwd: clone, run: RUN_A, now: () => NOW });
  const summary = join(dir, 'summary.md');
  const env = { ...process.env, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '2', GITHUB_STEP_SUMMARY: summary };
  const result = spawnSync(process.execPath, [join(ROOT, 'scripts', 'workflow-switch.ts'), 'start'], { cwd: clone, env, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /^Error: Requests to GameTora and umamusu\.wiki are switched off since 2026-12-06T00:00:00\.000Z: the run https:\/\/github\.com\/o\/r\/actions\/runs\/1 started/);
  assert.match(await readFile(summary, 'utf8'), /^\*\*Source requests:\*\* Requests to GameTora and umamusu\.wiki are switched off since/);
  const unknown = spawnSync(process.execPath, [join(ROOT, 'scripts', 'workflow-switch.ts'), 'start', '--resum'], { cwd: clone, env, encoding: 'utf8' });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /^Error: Unknown command\. Usage: node scripts\/workflow-switch\.ts check \[--resume\] \| start \[--resume\] \| finish \| failed\n/);
  const help = spawnSync(process.execPath, [join(ROOT, 'scripts', 'workflow-switch.ts'), '--help'], { cwd: clone, encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage: /);
});
