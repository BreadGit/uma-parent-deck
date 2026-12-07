// GameTora's rules for answers under the GAMETORA policy, its request record, and the checks on what its files name
// before it goes into a path or URL.

import path from 'node:path';
import { GAMETORA, contentCodings, headerValues, isBotCheck, longestRetryAfter, requestOnce, type Clock, type Transport } from './source-request.ts';
import { SourceStopped, openHost, validateStops, type Answer, type Outcome, type SourceHost, type Stops } from './source-host.ts';
import { isGameId } from '../src/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const GAMETORA_RECORD = path.join(ROOT, 'requests', 'gametora.json');

const onGameTora = (url: URL) => url.protocol === 'https:' && (url.hostname === 'gametora.com' || url.hostname.endsWith('.gametora.com'));
/** An HTTP 200 body with exactly one of these media types is data; any other body, one without a media type included, is checked for a bot check. */
const DATA_TYPE = /^(?:application\/json|image\/png)\s*(?:;|$)/i;

/**
 * What one GameTora answer allows on attempt `attempt` of `url`. Only a whole HTTP 200 is used, and a whole HTTP 404 is
 * `missing` where `allowMissing`. No answer or a plain server error is retried while attempts remain, after a backoff
 * and any Retry-After of at most `longestRetryWaitMs`, and then waits `backoffMs` or longer. A redirect within GameTora
 * is followed while attempts remain. Any Retry-After on another answer is a wait, and every other answer, including
 * one not read whole, a bot check, and HTTP 401, 403 and 429, is a refusal.
 */
export function classifyGameTora(answer: Answer, now: number, { url, attempt, allowMissing }: { url: string; attempt: number; allowMissing: boolean }): Outcome {
  const retries = attempt < GAMETORA.attempts;
  const backoff = GAMETORA.delayMs * 2 ** (attempt - 1);
  if ('noAnswer' in answer) {
    return retries ? { kind: 'retry', why: 'GameTora did not answer', detail: answer.noAnswer, after: backoff }
      : { kind: 'wait', why: 'GameTora did not answer', detail: answer.noAnswer, until: now + GAMETORA.backoffMs };
  }
  const { head, body } = answer;
  const retryAfter = headerValues(head, 'retry-after'), location = headerValues(head, 'location');
  const detail = [`HTTP ${head.status}`, ...retryAfter.map((v) => `Retry-After ${v}`), ...location.map((v) => `to ${v}`)].join(', ');
  const base = { detail, ...(retryAfter.length ? { retryAfter: retryAfter.join(', ') } : {}) };
  const until = longestRetryAfter(head, now);
  if (until === null) return { kind: 'refused', why: 'GameTora asked to wait for a time that cannot be read', ...base };
  const timed = until === undefined ? base : { ...base, until };
  const refused = (why: string): Outcome => ({ kind: 'refused', why, ...timed });
  if ([401, 403, 429].includes(head.status)) return refused('GameTora refused the request');
  if (headerValues(head, 'cf-mitigated').length) return refused('GameTora answered with a bot check');
  const codings = contentCodings(head);
  if (codings.length) return refused(`GameTora sent an encoded answer (${codings.join(', ')}) though none was asked for`);
  if (body) {
    if (!body.complete) return refused(`the answer was not read whole: ${body.problem}`);
    const types = headerValues(head, 'content-type');
    const data = head.status === 200 && types.length === 1 && DATA_TYPE.test(types[0]!);
    if (!data && isBotCheck(body.bytes.toString('utf8'))) return refused('GameTora answered with a bot check');
  }
  if (head.status >= 500 && head.status <= 599) {
    const asked = until === undefined ? 0 : until - now;
    if (retries && asked <= GAMETORA.longestRetryWaitMs) return { kind: 'retry', why: 'GameTora had a server error', ...base, after: Math.max(backoff, asked) };
    return { kind: 'wait', why: 'GameTora had a server error the retries did not clear', ...base, until: Math.max(now + GAMETORA.backoffMs, until ?? 0) };
  }
  if (until !== undefined) return { kind: 'wait', why: 'GameTora asked to wait', ...base, until };
  if (head.status === 200) return { kind: 'page', why: 'GameTora served the file', ...base };
  if (head.status === 404 && allowMissing) return { kind: 'missing', why: 'GameTora has no such file', ...base };
  if (head.status >= 300 && head.status <= 399 && location.length === 1 && retries) {
    const next = URL.canParse(location[0]!, url) ? new URL(location[0]!, url) : undefined;
    if (next && onGameTora(next)) return { kind: 'follow', why: 'GameTora moved the file', ...base, to: next.href };
  }
  return refused(`GameTora did not serve the file (HTTP ${head.status})`);
}

export type GameTora = SourceHost<Stops>;

/**
 * Opens this run's GameTora requests: the --due check may make GAMETORA.attempts of them, and the fetch the rest of
 * GAMETORA.requestsPerRun, so a workflow run makes at most that many.
 */
export function openGameTora({ purpose, recordFile = GAMETORA_RECORD, transport, now, clock }:
  { purpose: 'due' | 'fetch'; recordFile?: string; transport?: Transport; now?: () => number; clock?: Clock }): Promise<GameTora> {
  return openHost({
    name: 'GameTora', recordFile, delayMs: GAMETORA.delayMs, backoffMs: GAMETORA.backoffMs,
    cap: purpose === 'due' ? GAMETORA.attempts : GAMETORA.requestsPerRun - GAMETORA.attempts,
    transport: transport ?? ((url, onHead) => requestOnce(url, GAMETORA, onHead)),
    readRecord: (value) => validateStops(value), now, clock,
  });
}

/**
 * Requests one GameTora file, with GameTora's retries and redirects, and returns what `read` makes of it; a `read` that
 * throws makes the answer a refusal. Returns `{ found: false }` for a whole HTTP 404 when `allowMissing`. Throws
 * SourceStopped when the answer stops requests, after recording it.
 */
export async function requestGameTora<T>(gametora: GameTora, url: string, read: (bytes: Buffer) => T, { allowMissing = false } = {}):
  Promise<{ found: true; value: T } | { found: false }> {
  let target = url;
  for (let attempt = 1; ; attempt++) {
    if (!URL.canParse(target) || !onGameTora(new URL(target))) throw new Error(`${target} is not a GameTora address`);
    const { outcome, value } = await gametora.send(target, (answer, now) => classifyGameTora(answer, now, { url: target, attempt, allowMissing }),
      (bytes, { kind }) => (kind === 'page' ? read(bytes) : undefined));
    if (outcome.kind === 'retry') await gametora.sleep(outcome.after!);
    else if (outcome.kind === 'follow') target = outcome.to!;
    else if (outcome.kind === 'page' && outcome.until === undefined) return { found: true, value: value as T };
    else if (outcome.kind === 'missing' && outcome.until === undefined) return { found: false };
    else {
      const held = outcome.kind === 'refused' ? `until someone has checked it and removed the refusal from ${path.basename(gametora.recordFile)}`
        : `before ${new Date(outcome.until!).toISOString()}`;
      throw new SourceStopped(`${target}: ${outcome.why} (${outcome.detail}). No request to GameTora is made ${held}.`);
    }
  }
}

/** A JSON file's content: the array or object it must be. */
export function jsonFile(shape: 'array' | 'object') {
  return (bytes: Buffer): unknown => {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    if (shape === 'array' ? !Array.isArray(value) : (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error(`the file is not a JSON ${shape}`);
    return value;
  };
}
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** An image's bytes, once they begin as a PNG file does. */
export function pngFile(bytes: Buffer): Buffer {
  if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw new Error('the file is not a PNG image');
  return bytes;
}

/** An id GameTora's data gives, as a path or URL segment: a positive whole number, or an error naming `what`. */
export function idSegment(value: unknown, what: string): string {
  if (!isGameId(value)) throw new Error(`${what} ${JSON.stringify(value)} is not a positive whole number`);
  return String(value);
}
/** A name GameTora's data gives, as a URL segment: lower-case words of letters and digits joined by hyphens. */
export function slugSegment(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) throw new Error(`${what} ${JSON.stringify(value)} is not a page name`);
  return value;
}
/** A manifest hash as a file name part: eight lower-case hexadecimal digits. */
export function hashSegment(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}$/.test(value)) throw new Error(`${what} ${JSON.stringify(value)} is not a manifest hash`);
  return value;
}
/** A Next.js build id as a URL segment. */
export function buildIdSegment(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error(`build id ${JSON.stringify(value)} is not a build id`);
  return value;
}
