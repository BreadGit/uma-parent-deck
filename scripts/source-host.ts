// One source host's requests in one run: its record of stops, its lock, its spacing, its cap, and `send`, the one place
// that makes a request and records what the answer allows before anything else happens.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MONOTONIC, NoAnswer, Unreadable, createThrottle, type Body, type Clock, type Head, type Transport } from './source-request.ts';
import { exists, readJson, writeFileAtomic } from './json-file.ts';
import { errorMessage, isPlainObject } from '../src/types.ts';

/** Why requests stopped: when, at which request, and the answer's reason. */
export interface Stop { at: string; url: string; reason: string; retryAfter?: string }
/** A refusal stops all requests until someone removes it, and a wait until its time. */
export interface Stops { refusal?: Stop; wait?: Stop & { until: string } }

/**
 * What an answer allows. The caller reads a `page` or a `missing` answer; `retry` asks again after `after` ms and
 * `follow` asks `to`; `wait` stops requests until `until`, and `refused` until someone removes the refusal. A `page` or
 * `missing` answer may also carry `until` from Retry-After, which stops requests until then. `why` and `detail` make the
 * recorded reason.
 */
export interface Outcome {
  kind: 'page' | 'missing' | 'retry' | 'follow' | 'wait' | 'refused';
  why: string; detail: string; until?: number; retryAfter?: string; after?: number; to?: string;
}
/** An answer's status and headers, then its body once read, or no answer at all. */
export type Answer = { head: Head; body?: Body } | { noAnswer: string };
/** A host's rules for answers. Called with the headers alone, then with the body, it must decide both times. */
export type Classify = (answer: Answer, now: number) => Outcome;

/** A message as one GitHub Actions workflow command line: fetched text cannot start another command. */
export const commandText = (message: string) => message.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
/** A message as one line of a step summary. */
export const summaryText = (message: string) => message.replace(/[\r\n]+/g, ' ');

/** No request may be made to the host: a stop is in force, or this run's answers stopped requests. */
export class SourceStopped extends Error {}

export const isDate = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
export const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** The record's refusal and wait, checked; `extra` names the host's own fields, which the caller checks. */
export function validateStops<R extends Stops = Stops>(value: unknown, extra: string[] = []): R {
  const stopEntry = (e: unknown, until: boolean) => isPlainObject(e) && isDate(e.at) && isText(e.url) && isText(e.reason)
    && (e.retryAfter === undefined || isText(e.retryAfter)) && (!until || isDate(e.until))
    && Object.keys(e).every((k) => ['at', 'url', 'reason', 'retryAfter', ...(until ? ['until'] : [])].includes(k));
  if (!isPlainObject(value) || Object.keys(value).some((k) => !['refusal', 'wait', ...extra].includes(k))
    || (value.refusal !== undefined && !stopEntry(value.refusal, false))
    || (value.wait !== undefined && !stopEntry(value.wait, true))) {
    throw new Error(`expected an optional refusal (at, url, reason) and wait (until, at, url, reason)${extra.length ? ` and ${extra.join(', ')}` : ''}`);
  }
  return value as R;
}
/** The record's file text: refusal, wait, then the other fields by name, without empty ones, so equal records have equal text. */
export function formatRecord(record: Stops): string {
  const { refusal, wait, ...rest } = record as Stops & Record<string, unknown>;
  const filled = Object.keys(rest).sort().filter((k) => rest[k] !== undefined && !(isPlainObject(rest[k]) && !Object.keys(rest[k]).length));
  return `${JSON.stringify({ refusal, wait, ...Object.fromEntries(filled.map((k) => [k, rest[k]])) }, null, 1)}\n`;
}
/** Why the record stops requests at `now`, or undefined. */
export function stopInForce({ refusal, wait }: Stops, now: number): string | undefined {
  if (refusal) return `requests stopped on ${refusal.at} (${refusal.reason}) until someone removes the refusal`;
  if (wait && Date.parse(wait.until) > now) return `requests wait until ${wait.until} after ${wait.reason}`;
  return undefined;
}
/** The record with `outcome` as its refusal and wait. */
export function withOutcome<R extends Stops>(record: R, outcome: Outcome, url: string, at: string): R {
  const { refusal: _refusal, wait: _wait, ...rest } = record;
  const stop = { at, url, reason: `${outcome.why} (${outcome.detail})`, ...(outcome.retryAfter ? { retryAfter: outcome.retryAfter } : {}) };
  return {
    ...(outcome.kind === 'refused' ? { refusal: stop } : {}),
    ...(outcome.until !== undefined ? { wait: { until: new Date(outcome.until).toISOString(), ...stop } } : {}),
    ...rest,
  } as R;
}
/** Both records' stops: either refusal, and the wait that ends later. */
export function combineStops(a: Stops, b: Stops): Stops {
  const wait = !a.wait || (b.wait && Date.parse(b.wait.until) > Date.parse(a.wait.until)) ? b.wait : a.wait;
  return { ...(a.refusal ?? b.refusal ? { refusal: a.refusal ?? b.refusal } : {}), ...(wait ? { wait } : {}) };
}
/** The longest wait a source may set; an answer asking for longer stops requests until someone has checked it. */
export const LONGEST_WAIT_MS = 7 * 86_400_000;
function boundWait(outcome: Outcome, now: number): Outcome {
  if (outcome.until === undefined || outcome.until <= now + LONGEST_WAIT_MS || outcome.kind === 'refused') return outcome;
  return { ...outcome, kind: 'refused', why: `${outcome.why}, and asked to wait until ${new Date(outcome.until).toISOString()}, more than ${LONGEST_WAIT_MS / 86_400_000} days` };
}

/** Whether an outcome stops further requests this run. */
const stops = (outcome: Outcome) => outcome.kind === 'wait' || outcome.kind === 'refused' || (outcome.until !== undefined && outcome.kind !== 'retry');

export interface HostOptions<R extends Stops> {
  /** The host's name in messages. */
  name: string;
  recordFile: string;
  delayMs: number;
  /** How long requests wait after a request whose answer was never recorded. */
  backoffMs: number;
  /** The most requests this run may make. */
  cap: number;
  transport: Transport;
  /** Checks the record file's content; a record it rejects stops every request. */
  readRecord: (value: unknown) => R;
  /** Wall time, for the dates recorded. */
  now?: () => number;
  /** The monotonic clock that spaces requests. */
  clock?: Clock;
}

/** The lock file of a record; it stays when a request's answer may not have been recorded. */
export const lockFile = (recordFile: string) => `${recordFile}.lock`;

/**
 * Takes the record's lock and reads the record. Throws when the lock exists: nothing removes a lock but its own run, once
 * every answer it got is recorded, or a person.
 */
export async function openHost<R extends Stops>(options: HostOptions<R>): Promise<SourceHost<R>> {
  if (!Number.isSafeInteger(options.cap) || options.cap < 0) throw new Error('cap must be a whole number from 0');
  const lock = lockFile(options.recordFile);
  await mkdir(path.dirname(lock), { recursive: true });
  const owner = `${process.pid} ${randomUUID()}\n`;
  try {
    await writeFile(lock, owner, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new Error(`${lock} exists: another ${options.name} fetch is running, or one stopped before it recorded an answer. Once no fetch is running, check ${path.basename(options.recordFile)} and remove the lock.`);
  }
  let record = {} as R, unusable: string | undefined;
  try {
    if (await exists(options.recordFile)) record = options.readRecord(await readJson(options.recordFile));
  } catch (error) {
    unusable = `${path.basename(options.recordFile)} cannot be used (${errorMessage(error)})`;
  }
  return new SourceHost(options, record, unusable, lock, owner);
}

export class SourceHost<R extends Stops> {
  /** The record as this run holds it; the caller may change its own fields, which the next answer's write saves. */
  record: R;
  readonly name: string;
  readonly recordFile: string;
  readonly cap: number;
  readonly unusable: string | undefined;
  private readonly options: HostOptions<R>;
  private readonly lock: string;
  private readonly owner: string;
  private readonly throttle;
  private readonly now: () => number;
  private readonly clock: Clock;
  private readonly stoppedAtOpen: string | undefined;
  private stoppedBy: string | undefined;
  private busy = false;
  private unrecorded = false;

  constructor(options: HostOptions<R>, record: R, unusable: string | undefined, lock: string, owner: string) {
    this.options = options;
    this.unusable = unusable;
    this.lock = lock;
    this.owner = owner;
    this.name = options.name;
    this.recordFile = options.recordFile;
    this.cap = options.cap;
    this.record = record;
    this.now = options.now ?? Date.now;
    this.clock = options.clock ?? MONOTONIC;
    this.throttle = createThrottle(options.delayMs, this.clock);
    this.stoppedAtOpen = stopInForce(record, this.now());
  }

  /** Why no request may be made now, or undefined. */
  get stop(): string | undefined {
    return this.unusable ?? this.stoppedAtOpen ?? this.stoppedBy;
  }
  get requests() { return this.throttle.count; }
  sleep(ms: number) { return this.clock.sleep(ms); }

  private async write(outcome: Outcome, url: string) {
    this.record = withOutcome(this.record, outcome, url, new Date(this.now()).toISOString());
    await mkdir(path.dirname(this.recordFile), { recursive: true });
    await writeFileAtomic(this.recordFile, formatRecord(this.record));
  }

  /**
   * Makes one request, spaced `delayMs` after the previous answer, within the cap and only while no stop is in force.
   * Records a wait before the request, the headers' outcome as soon as they arrive (an answer still to be read counts as
   * a refusal), and the whole answer's after `read` has taken a `page` or `missing` answer; a `read` that throws makes
   * the answer a refusal. A `retry` or `follow` keeps the wait recorded before the request. If a write fails after the
   * request was sent, the lock stays.
   */
  async send<T>(url: string, classify: Classify, read?: (bytes: Buffer, outcome: Outcome) => T): Promise<{ outcome: Outcome; value?: T }> {
    if (this.busy) throw new Error(`${this.name}: one request at a time`);
    const stop = this.stop;
    if (stop) throw new SourceStopped(`${this.name}: ${stop}; no request is made.`);
    if (this.throttle.count >= this.cap) {
      const why = `this run has made its ${this.cap} requests`;
      await this.write({ kind: 'wait', why, detail: 'request cap', until: this.now() + this.options.backoffMs }, url);
      this.stoppedBy = why;
      throw new SourceStopped(`${this.name}: ${why}; no further request is made.`);
    }
    this.busy = true;
    try {
      await this.throttle.wait();
      await this.write({ kind: 'wait', why: 'a request was sent and its answer was not recorded', detail: 'no answer', until: this.now() + this.options.backoffMs }, url);
      this.unrecorded = true;
      let outcome: Outcome, value: T | undefined;
      const judge: Classify = (answer, now) => boundWait(classify(answer, now), now);
      try {
        const reply = await this.options.transport(url, async (head) => {
          const early = judge({ head }, this.now());
          if (early.kind === 'page' || early.kind === 'missing') await this.write({ ...early, kind: 'refused', why: 'the answer was not read to the end' }, url);
          else if (early.kind === 'wait' || early.kind === 'refused') await this.write(early, url);
        });
        outcome = judge({ head: reply, body: reply }, this.now());
        if (read && (outcome.kind === 'page' || outcome.kind === 'missing')) {
          try { value = read(reply.bytes, outcome); }
          catch (error) { outcome = { ...outcome, kind: 'refused', why: `the answer cannot be used (${errorMessage(error)})` }; }
        }
      } catch (error) {
        if (error instanceof Unreadable) outcome = { kind: 'refused', why: 'the answer is not readable HTTP', detail: error.message };
        else if (error instanceof NoAnswer) outcome = judge({ noAnswer: error.message }, this.now());
        else throw error;
      } finally {
        this.throttle.hold();
      }
      if (outcome.kind === 'wait' && outcome.until === undefined) outcome = { ...outcome, until: this.now() + this.options.backoffMs };
      if (outcome.kind !== 'retry' && outcome.kind !== 'follow') await this.write(outcome, url);
      this.unrecorded = false;
      if (stops(outcome)) this.stoppedBy = `${outcome.why} (${outcome.detail}) at ${url}`;
      return { outcome, value };
    } finally {
      this.busy = false;
    }
  }

  /** Removes the lock, unless a request's answer may not have been recorded. */
  async close() {
    if (this.unrecorded) return;
    if (await readFile(this.lock, 'utf8').catch(() => null) === this.owner) await rm(this.lock);
  }
}
