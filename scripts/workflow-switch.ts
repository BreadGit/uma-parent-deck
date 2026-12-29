// The scheduled workflow's source switch (source-switch.ts): switch.json on origin's source-requests branch, which
// holds nothing else. A branch that does not exist means the switch has never been switched off. Uses the checkout's
// origin and Git identity. Run with --help for the commands.

import { execFileSync } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { DAY_MS, SwitchOff, oneLine, offMessage, readLocalSwitch, resumeAt, runMain, validateOff, type Off } from './source-switch.ts';
import { errorMessage, isPlainObject } from '../src/types.ts';

export const SWITCH_BRANCH = 'source-requests';
export const SWITCH_FILE = 'switch.json';
export const WORKFLOW_RESUME = 'To resume, run the Update game data workflow by hand with “Resume source requests” ticked';
/** How long scheduled runs skip quietly after a recorded failure before they fail again as a reminder. */
export const REMINDER_AFTER_MS = 3 * DAY_MS;

/** The branch's switch: on since a time, or off with its record. */
export type BranchSwitch = { on: true; since?: string; run?: string } | (Off & { on: false });

export function validateBranchSwitch(value: unknown): BranchSwitch {
  if (isPlainObject(value) && value.on === true && Object.keys(value).every((k) => ['on', 'since', 'run'].includes(k))
    && (value.since === undefined || (typeof value.since === 'string' && !Number.isNaN(Date.parse(value.since))))
    && (value.run === undefined || typeof value.run === 'string')) return value as BranchSwitch;
  if (isPlainObject(value) && value.on === false) return { ...validateOff(value, ['on']), on: false };
  throw new Error('expected on: true, or on: false with since, reason and optionally failedAt, retryAfter and run');
}

const git = (cwd: string, args: string[], input?: string) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();

/** The branch's switch and its commit, or a switch never switched off and no commit. Throws when it cannot be read. */
export function readBranch(cwd: string): { state: BranchSwitch; tip: string | null } {
  let listed: string;
  try {
    listed = git(cwd, ['ls-remote', '--exit-code', 'origin', `refs/heads/${SWITCH_BRANCH}`]);
  } catch (error) {
    if ((error as { status?: number }).status === 2) return { state: { on: true }, tip: null };
    throw new Error(`the ${SWITCH_BRANCH} branch cannot be listed (${errorMessage(error)})`);
  }
  const tip = listed.split(/\s/)[0]!;
  if (!/^[0-9a-f]{40,64}$/.test(tip)) throw new Error(`the ${SWITCH_BRANCH} branch has no commit id`);
  git(cwd, ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `refs/heads/${SWITCH_BRANCH}`]);
  if (git(cwd, ['rev-parse', 'FETCH_HEAD']) !== tip) throw new Error(`the ${SWITCH_BRANCH} branch moved while it was read`);
  try {
    return { state: validateBranchSwitch(JSON.parse(git(cwd, ['show', `${tip}:${SWITCH_FILE}`]))), tip };
  } catch (error) {
    throw new Error(`${SWITCH_FILE} on the ${SWITCH_BRANCH} branch cannot be read (${errorMessage(error)}); a resume cannot fix it, so fix the file or delete the branch, which switches requests on`);
  }
}

/**
 * Pushes `state` as the branch's next commit after `tip`, or as its first commit when `tip` is null. The push only
 * fast-forwards, so it fails when anyone else moved the branch meanwhile. Returns the new commit.
 */
export function writeBranch(cwd: string, state: BranchSwitch, tip: string | null, message: string): string {
  const blob = git(cwd, ['hash-object', '-w', '--stdin'], `${JSON.stringify(state, null, 1)}\n`);
  const tree = git(cwd, ['mktree'], `100644 blob ${blob}\t${SWITCH_FILE}\n`);
  const commit = git(cwd, ['commit-tree', tree, ...(tip ? ['-p', tip] : []), '-m', message]);
  git(cwd, ['push', '--quiet', 'origin', `${commit}:refs/heads/${SWITCH_BRANCH}`]);
  return commit;
}

export interface WorkflowOptions { cwd?: string; run: string; now?: () => number; localFile?: string }
const iso = (time: number) => new Date(time).toISOString();

/** The branch's off record with a failure time, recording `now` on the branch when it had none. Returns the new tip too. */
function withFailureTime(cwd: string, off: Off, tip: string, now: number): { off: Off & { failedAt: string }; tip: string } {
  if (off.failedAt) return { off: off as Off & { failedAt: string }, tip };
  const recorded = { ...off, failedAt: iso(now) };
  try { return { off: recorded, tip: writeBranch(cwd, { ...recorded, on: false }, tip, 'Record when source requests were found switched off') }; }
  catch { return { off: recorded, tip }; }
}

/**
 * Whether a scheduled run should skip the refresh without failing: the switch is off with a recorded failure less than
 * REMINDER_AFTER_MS ago. Returns the notice for the run's summary, or null when the run goes on to `start`, which
 * refuses it or switches requests off. Throws as a reminder once the failure is older, and when the switch cannot be read.
 */
export function check({ cwd = process.cwd(), now = Date.now, resume = false }: Omit<WorkflowOptions, 'run'> & { resume?: boolean }): string | null {
  if (resume) return null;
  const { state } = readBranch(cwd);
  if (state.on || !state.failedAt) return null;
  const off = state as Off & { failedAt: string };
  if (now() - Date.parse(off.failedAt) >= REMINDER_AFTER_MS) throw new SwitchOff(oneLine(`Still off after ${REMINDER_AFTER_MS / DAY_MS} days: ${offMessage(off, WORKFLOW_RESUME)}`));
  return oneLine(`${offMessage(off, WORKFLOW_RESUME)} This scheduled run skipped the refresh without failing; runs fail again ${REMINDER_AFTER_MS / DAY_MS} days after the failure as a reminder.`);
}

/**
 * Switches the branch's switch off for run `run` before its first request. Throws SwitchOff while it is off, unless
 * `resume` and the resume time has passed. Throws when the switch cannot be read or written.
 */
export function start({ cwd = process.cwd(), run, now = Date.now, resume = false }: WorkflowOptions & { resume?: boolean }): void {
  let { state, tip } = readBranch(cwd);
  if (!state.on) {
    const found = withFailureTime(cwd, state, tip!, now());
    tip = found.tip;
    if (!resume) throw new SwitchOff(offMessage(found.off, WORKFLOW_RESUME));
    if (now() < resumeAt(found.off)) throw new SwitchOff(oneLine(`Not resumed: ${offMessage(found.off, 'Resume')}`));
  }
  const since = iso(now());
  writeBranch(cwd, { on: false, since, reason: `the run ${run} started at ${since} and has not finished cleanly`, run }, tip, `Switch source requests off for ${run}`);
}

/**
 * Switches the branch's switch back on after run `run`, once the local switch shows every request process finished
 * cleanly and the branch still holds this run's off record. Throws otherwise.
 */
export async function finish({ cwd = process.cwd(), run, now = Date.now, localFile }: WorkflowOptions): Promise<void> {
  const local = await readLocalSwitch(localFile);
  if (local) throw new Error(oneLine(`requests in this run did not finish cleanly: ${local.reason}`));
  const { state, tip } = readBranch(cwd);
  if (state.on || state.run !== run) throw new Error(`the switch is not the one this run switched off, so it is left as it is`);
  writeBranch(cwd, { on: true, since: iso(now()), run }, tip, `Switch source requests back on after ${run}`);
}

/**
 * Records on the branch why run `run` did not finish cleanly, keeping the switch off. When the local switch shows that
 * every request process finished cleanly, the record says so, which shortens the wait before a resume. Returns the record.
 */
export async function failed({ cwd = process.cwd(), run, now = Date.now, localFile }: WorkflowOptions): Promise<Off & { failedAt: string }> {
  let local: Off | undefined;
  try { local = await readLocalSwitch(localFile); } catch (error) { local = { since: iso(now()), reason: errorMessage(error) }; }
  const requestsClean = local === undefined;
  const { state, tip } = readBranch(cwd);
  if (!state.on && state.run !== run) throw new Error('the switch was switched off by another run, so it is left as it is');
  const off = {
    since: state.on ? iso(now()) : state.since,
    reason: local?.failedAt ? local.reason : `a step of the run ${run} failed, was cancelled or ran out of time before the run finished cleanly`,
    failedAt: local?.failedAt ?? iso(now()),
    ...(local?.retryAfter ? { retryAfter: local.retryAfter } : {}),
    run,
    ...(requestsClean ? { requestsClean: true as const } : {}),
  };
  writeBranch(cwd, { ...off, on: false }, tip, `Record why source requests stay off after ${run}`);
  return off;
}

const USAGE = `Usage: node scripts/workflow-switch.ts check [--resume] | start [--resume] | finish | failed
check [--resume]  prints skip=true to GITHUB_OUTPUT when a scheduled run should skip the refresh without failing, because requests are off after a recorded failure; fails once that failure is ${REMINDER_AFTER_MS / DAY_MS} days old. Makes no change.
start [--resume]  switches requests off before the run's first request, or fails while they are off; --resume lets the run go ahead once the resume time has passed.
finish            switches them back on, once every request process of the run left the local switch on.
failed            records on the ${SWITCH_BRANCH} branch why the run did not finish cleanly; requests stay off.
Runs in the Update game data workflow, which sets GITHUB_SERVER_URL, GITHUB_REPOSITORY and GITHUB_RUN_ID.`;

async function summary(message: string) {
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `**Source requests:** ${oneLine(message)}\n\n`);
}

if (import.meta.main) {
  await runMain(async () => {
    const [command, ...rest] = process.argv.slice(2);
    if (command === '--help' && !rest.length) { console.log(USAGE); return; }
    const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: id } = process.env;
    if (!server || !repository || !id) throw new Error('GITHUB_SERVER_URL, GITHUB_REPOSITORY and GITHUB_RUN_ID name the run; this command runs in the workflow.');
    const run = `${server}/${repository}/actions/runs/${id}`;
    if (command === 'check' && (rest.length === 0 || (rest.length === 1 && rest[0] === '--resume'))) {
      let notice: string | null;
      try {
        notice = check({ resume: rest[0] === '--resume' });
      } catch (error) {
        await summary(errorMessage(error));
        throw error;
      }
      if (notice) {
        console.log(notice);
        await summary(notice);
        if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'skip=true\n');
      }
    } else if (command === 'start' && (rest.length === 0 || (rest.length === 1 && rest[0] === '--resume'))) {
      try {
        start({ run, resume: rest[0] === '--resume' });
      } catch (error) {
        await summary(errorMessage(error));
        throw error;
      }
      console.log('Source requests are switched off for this run; they go back on when it finishes cleanly.');
    } else if (command === 'finish' && !rest.length) {
      await finish({ run });
      console.log('Source requests are switched back on.');
      if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'on=true\n');
    } else if (command === 'failed' && !rest.length) {
      const message = offMessage(await failed({ run }), WORKFLOW_RESUME);
      console.log(message);
      await summary(message);
    } else throw new Error(`Unknown command. ${USAGE.split('\n')[0]}`);
  });
}
