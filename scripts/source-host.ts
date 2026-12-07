// One source site's requests within a source run (source-switch.ts): `send` is the one place that makes a request. It
// sends one request at a time, spaced on a monotonic clock, within the run's cap, and ends every request of the run at
// the first answer that is not the expected file.

import { MONOTONIC, NoAnswer, Unreadable, codingProblem, createThrottle, headerValues, isBotCheck, latestRetryAfter, mediaTypeProblem,
  type Clock, type Expect, type Reply, type Transport } from './source-request.ts';
import { SourceStopped, oneLine, type SourceRun } from './source-switch.ts';
import { errorMessage } from '../src/types.ts';

/** What an answer is: the file, a clean "not found" where that is allowed, a redirect to follow, or anything else. */
export type Verdict = { kind: 'file' } | { kind: 'missing' } | { kind: 'follow'; to: string } | { kind: 'unexpected'; why: string; retryAfter?: number };

export interface Expected {
  expect: Expect;
  /** A whole HTTP 404 means the file does not exist. */
  allowMissing?: boolean;
  /** The address a redirect to `location` may be followed to, or undefined when it may not. */
  follow?: (location: string) => string | undefined;
}

const loose = new TextDecoder('utf-8');
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/**
 * What one answer is. A whole HTTP 200 of the expected media type without a Content-Range is the file, unless an
 * HTML page is a bot check; a whole HTTP 404 is `missing` where allowed; a redirect (301, 302, 303, 307 or 308) `follow` accepts is followed. Every other answer is unexpected:
 * any Retry-After, a bot check, a coding the transport cannot read, an answer not read whole, and every other status.
 */
export function judge(site: string, reply: Reply, { expect, allowMissing = false, follow }: Expected, now: number): Verdict {
  const location = headerValues(reply, 'location');
  const detail = [`HTTP ${reply.status}`, ...headerValues(reply, 'retry-after').map((v) => `Retry-After ${v}`), ...location.map((v) => `to ${v}`)].join(', ');
  const retryAfter = latestRetryAfter(reply, now);
  const unexpected = (why: string): Verdict => ({ kind: 'unexpected', why: `${why} (${detail})`, ...(retryAfter === undefined ? {} : { retryAfter }) });
  if (headerValues(reply, 'retry-after').length) return unexpected(`${site} asked to wait`);
  if (headerValues(reply, 'cf-mitigated').length) return unexpected(`${site} answered with a bot check`);
  const coding = codingProblem(reply);
  if (coding) return unexpected(`${site} sent an answer in a coding that was not asked for: ${coding}`);
  if (!reply.complete) return unexpected(`the answer was not read whole: ${reply.problem}`);
  const data = reply.status === 200 && expect !== 'html';
  if (!data && isBotCheck(loose.decode(reply.bytes))) return unexpected(`${site} answered with a bot check`);
  if (reply.status === 200) {
    const range = headerValues(reply, 'content-range');
    if (range.length) return unexpected(`${site} sent part of the file asked for: Content-Range ${range.join(', ')}`);
    const type = mediaTypeProblem(reply, expect);
    return type ? unexpected(`${site} did not send the file asked for: ${type}`) : { kind: 'file' };
  }
  if (reply.status === 404 && allowMissing) return { kind: 'missing' };
  const to = REDIRECTS.has(reply.status) && location.length === 1 ? follow?.(location[0]!) : undefined;
  if (to) return { kind: 'follow', to };
  return unexpected(`${site} did not serve the file`);
}

/** An answer `send` returns: the file's value, a missing file's value, or the address a redirect leads to. */
export type Sent<T> = { kind: 'file'; value: T } | { kind: 'missing'; value: T } | { kind: 'follow'; to: string };

export interface SiteOptions {
  /** The site's name in messages. */
  name: string;
  delayMs: number;
  /** The most requests the run may make to the site; reaching it ends the run's requests. */
  cap: number;
  transport: Transport;
  /** Wall time, for Retry-After. */
  now?: () => number;
  /** The monotonic clock that spaces requests. */
  clock?: Clock;
}

export class SourceHost {
  readonly name: string;
  readonly cap: number;
  private readonly run: SourceRun;
  private readonly transport: Transport;
  private readonly throttle;
  private readonly now: () => number;
  private busy = false;

  constructor(run: SourceRun, { name, delayMs, cap, transport, now = Date.now, clock = MONOTONIC }: SiteOptions) {
    if (!Number.isSafeInteger(cap) || cap < 1) throw new Error('cap must be a whole number from 1');
    this.run = run;
    this.name = name;
    this.cap = cap;
    this.transport = transport;
    this.now = now;
    this.throttle = createThrottle(delayMs, clock);
  }

  get requests() { return this.throttle.count; }

  /** Ends the run's requests with `why` and throws SourceStopped. */
  private async stop(why: string, retryAfter?: number): Promise<never> {
    await this.run.fail(why, retryAfter);
    throw new SourceStopped(oneLine(`${why}. No further request is sent; requests stay switched off.`));
  }

  /**
   * Makes one request, `delayMs` after the previous answer, while the run's requests have not ended. `read` takes the
   * file, or a missing file where allowed; an error it throws makes the answer unexpected. An unexpected answer ends
   * the run's requests and throws SourceStopped. The request that reaches the cap is answered, and ends the run's
   * requests after it.
   */
  async send<T>(url: string, expected: Expected, read: (bytes: Buffer, kind: 'file' | 'missing') => T): Promise<Sent<T>> {
    if (this.busy) throw new Error(`${this.name}: one request at a time`);
    if (this.run.ended) throw new SourceStopped(oneLine(`${this.name}: this run's requests ended (${this.run.ended}); no request is sent.`));
    this.busy = true;
    try {
      await this.throttle.wait();
      let reply: Reply;
      try {
        reply = await this.transport(url, expected.expect);
      } catch (error) {
        if (error instanceof NoAnswer) return await this.stop(`${this.name} did not answer (${error.message}) at ${url}`);
        if (error instanceof Unreadable) return await this.stop(`${this.name} sent an answer that is not readable HTTP (${error.message}) at ${url}`);
        throw error;
      } finally {
        this.throttle.hold();
      }
      const verdict = judge(this.name, reply, expected, this.now());
      if (verdict.kind === 'unexpected') return await this.stop(`${verdict.why} at ${url}`, verdict.retryAfter);
      let sent: Sent<T>;
      if (verdict.kind === 'follow') sent = verdict;
      else {
        try { sent = { kind: verdict.kind, value: read(reply.bytes, verdict.kind) }; }
        catch (error) { return await this.stop(`the answer from ${this.name} cannot be used (${errorMessage(error)}) at ${url}`); }
      }
      if (this.requests >= this.cap) await this.run.fail(`this run reached its cap of ${this.cap} requests to ${this.name}`);
      return sent;
    } finally {
      this.busy = false;
    }
  }
}
