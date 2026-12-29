// The switch that stops every request to the data sources (GameTora and umamusu.wiki). A run switches it off before its
// first request and back on only once it has finished cleanly, so any other ending leaves it off with nothing left to
// do. While it is off, no run sends a request until someone resumes it, at the earliest a day after the failure (an
// hour when the scheduled workflow records that every request finished cleanly) or at the time a site asked for in
// Retry-After. The scheduled workflow keeps its switch on a branch (workflow-switch.ts); a local run keeps it in a
// file, which exists exactly while the switch is off.
//
// Usage: node scripts/source-switch.ts [--resume]

import { randomUUID } from 'node:crypto';
import { link, mkdir, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { errorMessage, isPlainObject } from '../src/types.ts';

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

/**
 * Why the switch is off: since when, the reason, when the failure happened if known, a time a site asked to wait until,
 * and whether every request of the failed run finished cleanly.
 */
export interface Off { since: string; reason: string; failedAt?: string; retryAfter?: string; run?: string; requestsClean?: true }

const isDate = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const OFF_FIELDS = ['since', 'reason', 'failedAt', 'retryAfter', 'run', 'requestsClean'];
/** Checks a switch-off record; anything else is an error. */
export function validateOff(value: unknown, extra: string[] = []): Off {
  if (!isPlainObject(value) || Object.keys(value).some((k) => ![...OFF_FIELDS, ...extra].includes(k)) || !isDate(value.since)
    || typeof value.reason !== 'string' || !value.reason || (value.failedAt !== undefined && !isDate(value.failedAt))
    || (value.retryAfter !== undefined && !isDate(value.retryAfter)) || (value.run !== undefined && typeof value.run !== 'string')
    || (value.requestsClean !== undefined && value.requestsClean !== true)) {
    throw new Error('expected since, reason and optionally failedAt, retryAfter, run and requestsClean');
  }
  return value as unknown as Off;
}

/** The wait after a failure: an hour when every request finished cleanly, otherwise a day. */
const failureWait = (off: Off) => (off.requestsClean ? HOUR_MS : DAY_MS);
/** When requests may resume: after the failure's wait, or the time a site asked for if that is later. */
export const resumeAt = (off: Off & { failedAt: string }) =>
  Math.max(Date.parse(off.failedAt) + failureWait(off), off.retryAfter ? Date.parse(off.retryAfter) : 0);

/** Text as one line: control and line-separator characters become \u escapes, so fetched text cannot start a log line. */
export const oneLine = (text: string) =>
  text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const iso = (time: number) => new Date(time).toISOString();
/** What the switch being off means and how to resume, for `howToResume`, which names the action. */
export function offMessage(off: Off & { failedAt: string }, howToResume: string): string {
  const after = off.retryAfter && Date.parse(off.retryAfter) > Date.parse(off.failedAt) + failureWait(off)
    ? `the time ${off.retryAfter} a source asked to wait until`
    : off.requestsClean ? `an hour after the failure at ${off.failedAt}, since every request finished cleanly` : `a day after the failure at ${off.failedAt}`;
  return oneLine(`Requests to GameTora and umamusu.wiki are switched off since ${off.since}: ${off.reason}. No request is sent until someone resumes them. ${howToResume} at ${iso(resumeAt(off))} or later, ${after}.`);
}
export const LOCAL_RESUME = 'To resume, run node scripts/source-switch.ts --resume';

/** The switch is off: no request may be sent. */
export class SwitchOff extends Error {}
/** A source answered in a way the run did not expect, or a request may not be sent: this run sends no further request. */
export class SourceStopped extends Error {}

/** The local switch file: the user's state directory, shared by every checkout on this computer; UMA_SOURCE_SWITCH names another. */
export const localSwitchFile = () => process.env.UMA_SOURCE_SWITCH
  || path.join(process.env.XDG_STATE_HOME || path.join(homedir(), '.local', 'state'), 'uma', 'source-requests-off.json');

const unreadable = (file: string, error: unknown) => new Error(`the switch ${file} cannot be read (${errorMessage(error)})`);
const MAX_RECORD_BYTES = 1 << 20;
/** The record in an open switch file. A refused run may be adding a failure time, so a record read cut short is read once more. */
async function readRecord(file: string, handle: FileHandle): Promise<Off> {
  const read = async () => {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(MAX_RECORD_BYTES), 0, MAX_RECORD_BYTES, 0);
    return validateOff(JSON.parse(buffer.toString('utf8', 0, bytesRead)));
  };
  try { return await read().catch(read); }
  catch (error) { throw unreadable(file, error); }
}

/** The local switch: undefined while on, the record while off. A file that cannot be read is an error. */
export async function readLocalSwitch(file = localSwitchFile()): Promise<Off | undefined> {
  let handle: FileHandle;
  try { handle = await open(file, 'r'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw unreadable(file, error);
  }
  try { return await readRecord(file, handle); }
  finally { await handle.close(); }
}

const recordText = (off: Off) => `${JSON.stringify(off, null, 1)}\n`;
/** Writes `off` to a temporary file and has `place` put it at `file`, so the switch is never seen partly written. */
async function writeLocal(file: string, off: Off, place: (temp: string, file: string) => Promise<void>) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx');
    try { await handle.writeFile(recordText(off)); await handle.sync(); }
    finally { await handle.close(); }
    await place(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
  const dir = await open(path.dirname(file), 'r');
  try { await dir.sync(); } finally { await dir.close(); }
}
/** Creates the local switch-off record; fails with EEXIST when there is one. */
const createLocal = (file: string, off: Off) => writeLocal(file, off, link);
/** Replaces the local switch-off record; the file exists throughout, so the switch never reads as on. */
const rewriteLocal = (file: string, off: Off) => writeLocal(file, off, rename);

/**
 * The local switch while it is off, with its failure time recorded, or undefined when it is on: a record without one,
 * from a run that never finished, gets `now`, and a file that cannot be read becomes such a record. Recording is
 * attempted, not required. The run that wrote the record may still be going, so the time is written into the file that
 * was read: a switch that run removes or replaces meanwhile stays as that run left it.
 */
async function offWithFailure(file: string, now: number): Promise<Off & { failedAt: string } | undefined> {
  let handle: FileHandle;
  try { handle = await open(file, 'r+').catch(() => open(file, 'r')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    return { since: iso(now), reason: unreadable(file, error).message, failedAt: iso(now) };
  }
  try {
    let off: Off;
    try { off = await readRecord(file, handle); }
    catch (error) { off = { since: iso(now), reason: errorMessage(error) }; }
    if (off.failedAt) return off as Off & { failedAt: string };
    const recorded = { ...off, failedAt: iso(now) };
    const bytes = Buffer.from(recordText(recorded));
    await handle.write(bytes, 0, bytes.length, 0).then(() => handle.truncate(bytes.length)).then(() => handle.sync()).catch(() => {});
    return recorded;
  } finally {
    await handle.close();
  }
}

/** The error for a run refused because of the switch at `file`, whose failure time it records; `on` is the message when the switch is on by now. */
async function refusal(file: string, now: number, on: string): Promise<SwitchOff> {
  const off = await offWithFailure(file, now);
  return new SwitchOff(off ? offMessage(off, LOCAL_RESUME) : oneLine(on));
}

/** Whether `off` is the record `run` wrote. */
const isRecord = (off: Off | null | undefined, run: Pick<Off, 'since' | 'reason'>) => off?.since === run.since && off.reason === run.reason;

/** The environment variable that makes a child process's source run join a run its parent holds (`holdSourceRun`). */
const HELD_RUN = 'UMA_SOURCE_RUN';

/**
 * One process's requests to the data sources. `start` switches the local switch off before any request, or throws
 * when it is already off or cannot be written. `fail` records why this run's requests ended; `finish` switches it on
 * again unless the run failed. In a child process of `holdSourceRun`, `start` joins the parent's run instead, and
 * `finish` leaves switching on to the parent.
 */
export class SourceRun {
  readonly file: string;
  private readonly now: () => number;
  private readonly since: string;
  private readonly reason: string;
  private readonly joined: boolean;
  private failure: string | undefined;
  private retryAfter: number | undefined;

  private constructor(file: string, now: () => number, off: Off, joined = false) {
    this.file = file;
    this.now = now;
    this.since = off.since;
    this.reason = off.reason;
    this.joined = joined;
  }

  static async start({ file = localSwitchFile(), now = Date.now, held = process.env[HELD_RUN] }: { file?: string; now?: () => number; held?: string } = {}): Promise<SourceRun> {
    if (held !== undefined) return SourceRun.join(file, now, held);
    const since = iso(now());
    const off: Off = { since, reason: `a fetch started at ${since} (process ${process.pid}) and has not finished cleanly` };
    const unwritable = (error: unknown) => new SwitchOff(oneLine(`The switch ${file} cannot be switched off (${errorMessage(error)}), so no request is sent.`));
    try { await mkdir(path.dirname(file), { recursive: true }); }
    catch (error) { throw unwritable(error); }
    try {
      await createLocal(file, off);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw unwritable(error);
      throw await refusal(file, now(), 'Another fetch was running and has just finished, so this one sent no request. Run it again.');
    }
    return new SourceRun(file, now, off);
  }

  /** Joins the run whose record `held` is, while the switch still holds that record unchanged; throws SwitchOff otherwise. */
  private static async join(file: string, now: () => number, held: string): Promise<SourceRun> {
    let record: Off;
    try { record = validateOff(JSON.parse(held)); }
    catch { throw new SwitchOff(`${HELD_RUN} does not hold a switch-off record, so no request is sent.`); }
    const off = await readLocalSwitch(file).catch(() => null);
    if (isRecord(off, record)) return new SourceRun(file, now, record, true);
    throw await refusal(file, now(), `The switch ${file} was switched on during the run that started this process, so no request is sent.`);
  }

  /** The environment under which a child process's source run joins this run. */
  childEnv(): Record<string, string> {
    return { UMA_SOURCE_SWITCH: path.resolve(this.file), [HELD_RUN]: JSON.stringify({ since: this.since, reason: this.reason }) };
  }

  /** Why this run's requests ended, or undefined while they may go on. */
  get ended(): string | undefined { return this.failure; }

  /** Ends this run's requests: the switch stays off, with the first reason given and the latest Retry-After time. */
  async fail(reason: string, retryAfter?: number) {
    this.failure ??= oneLine(reason);
    if (retryAfter !== undefined && retryAfter > (this.retryAfter ?? -Infinity)) this.retryAfter = retryAfter;
    await rewriteLocal(this.file, { since: this.since, reason: this.failure, failedAt: iso(this.now()),
      ...(this.retryAfter === undefined ? {} : { retryAfter: iso(this.retryAfter) }) });
  }

  /** Ends this run's requests like `fail`, unless the record is no longer this run's, as when a child process recorded its own failure. */
  async failUnlessRecorded(reason: string) {
    if (isRecord(await readLocalSwitch(this.file).catch(() => undefined), { since: this.since, reason: this.reason })) await this.fail(reason);
  }

  /**
   * Switches the local switch on again when no request of this run failed, it still holds this run's record and this
   * run did not join another; returns whether it did.
   */
  async finish(): Promise<boolean> {
    if (this.failure || this.joined) return false;
    if (!isRecord(await readLocalSwitch(this.file).catch(() => undefined), { since: this.since, reason: this.reason })) return false;
    await rm(this.file);
    return true;
  }
}

/**
 * Runs `body` as one source run: the switch goes off first and back on only when `body` returns and no request failed.
 * An error thrown by `body` is recorded as the reason, if the record can be written, and thrown again.
 */
export async function withSourceRun<T>(body: (run: SourceRun) => Promise<T>, options: { file?: string; now?: () => number } = {}): Promise<T> {
  const run = await SourceRun.start(options);
  let value: T;
  try {
    value = await body(run);
  } catch (error) {
    await run.fail(`the fetch stopped with an error: ${errorMessage(error)}`).catch(() => {});
    throw error;
  }
  await run.finish();
  return value;
}

/**
 * Runs `body` with the switch off throughout, for a run made of several processes: `body` gets the environment under
 * which a child process's source run joins this one instead of switching the switch itself. The switch goes back on
 * only when `body` returns and no child recorded a failure. An error thrown by `body` is recorded as the reason, unless
 * a child already recorded one, and thrown again.
 */
export async function holdSourceRun<T>(body: (env: Record<string, string>) => Promise<T>, options: { file?: string; now?: () => number } = {}): Promise<T> {
  const run = await SourceRun.start(options);
  let value: T;
  try {
    value = await body(run.childEnv());
  } catch (error) {
    await run.failUnlessRecorded(`the refresh stopped with an error: ${errorMessage(error)}`).catch(() => {});
    throw error;
  }
  await run.finish();
  return value;
}

/**
 * Resumes local requests: switches the local switch on when it is off and the resume time has passed. Returns the
 * message to show and whether requests may now be sent.
 */
export async function resumeLocal({ file = localSwitchFile(), now = Date.now }: { file?: string; now?: () => number } = {}): Promise<{ on: boolean; message: string }> {
  const recorded = await offWithFailure(file, now());
  if (!recorded) return { on: true, message: 'Requests to GameTora and umamusu.wiki are already on.' };
  if (now() < resumeAt(recorded)) {
    return { on: false, message: oneLine(`Not resumed: ${offMessage(recorded, 'Resume')}`) };
  }
  await rm(file);
  return { on: true, message: 'Requests to GameTora and umamusu.wiki are on again.' };
}

/** The local switch's state as a message, and whether it is on. Only reads: a failure time not recorded counts as `now`. */
export async function localState({ file = localSwitchFile(), now = Date.now }: { file?: string; now?: () => number } = {}): Promise<{ on: boolean; message: string }> {
  let off: Off | undefined;
  try { off = await readLocalSwitch(file); } catch (error) { off = { since: iso(now()), reason: errorMessage(error) }; }
  if (!off) return { on: true, message: 'Requests to GameTora and umamusu.wiki are on.' };
  const message = offMessage({ ...off, failedAt: off.failedAt ?? iso(now()) }, LOCAL_RESUME);
  return { on: false, message: off.failedAt ? message : `${message} No failure time is recorded yet, so it counts as now; the next fetch or resume records it.` };
}

/** Runs an entry point: an error ends the process with exit code 1 and one line per message, never fetched text on a line of its own. */
export async function runMain(body: () => Promise<unknown>) {
  try {
    await body();
  } catch (error) {
    console.error(`Error: ${oneLine(errorMessage(error))}`);
    const stack = error instanceof Error && !(error instanceof SwitchOff || error instanceof SourceStopped) ? error.stack ?? '' : '';
    const frames = stack.split('\n').filter((line) => /^\s+at /.test(line));
    if (frames.length) console.error(frames.map(oneLine).join('\n'));
    process.exitCode = 1;
  }
}

const USAGE = `Usage: node scripts/source-switch.ts [--resume]
Without an option, shows whether requests to GameTora and umamusu.wiki are on and exits 1 while they are off.
--resume  switches them back on, at the earliest a day after the failure or at the time a source asked to wait until.
The switch is ${localSwitchFile()} (set UMA_SOURCE_SWITCH for another file); it exists while requests are off.`;

if (import.meta.main) {
  await runMain(async () => {
    const args = process.argv.slice(2);
    if (args.some((a) => a !== '--resume' && a !== '--help') || args.length > 1) throw new Error('Unknown option. Run with --help for the options.');
    if (args[0] === '--help') { console.log(USAGE); return; }
    const { on, message } = args[0] === '--resume' ? await resumeLocal() : await localState();
    (on ? console.log : console.error)(message);
    if (!on) process.exitCode = 1;
  });
}
