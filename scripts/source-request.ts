import { setTimeout as sleep } from 'node:timers/promises';

/** A generic browser user agent: requests to sources carry nothing that identifies this tool or its user. */
export const BROWSER_USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';

/** GameTora load policy: one request at a time, and no identifying headers. */
export const GAMETORA = {
  base: 'https://gametora.com',
  userAgent: BROWSER_USER_AGENT,
  delayMs: 1_100,
} as const;
/** GameTora's list of its static feed files, each with the hash of its current version. */
export const GAMETORA_MANIFEST = `${GAMETORA.base}/data/manifests/umamusume.json`;

/**
 * umamusu.wiki load policy: one request at a time, `delayMs` apart, no identifying headers, no retry and no redirect.
 * A refresh reads the list of skills once and at most `skillPagesPerRun` evolved skill pages, only those it has no
 * value for. A server error or network failure waits `backoffMs`, or longer if Retry-After asks; a refusal, bot check
 * or unreadable page stops every request until someone has checked it. A missing skill page is asked again after
 * `missingRecheckMs`.
 */
export const UMAMUSU_WIKI = {
  listPage: 'https://umamusu.wiki/Game:List_of_Skills',
  listPageName: 'Game:List_of_Skills',
  skillPage: (id: string) => `https://umamusu.wiki/Game:Skills/${id}`,
  skillPageName: 'Game:Skills/',
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  userAgent: BROWSER_USER_AGENT,
  delayMs: 8_000,
  timeoutMs: 30_000,
  skillPagesPerRun: 20,
  maxSkillPagesPerRun: 250,
  backoffMs: 86_400_000,
  missingRecheckMs: 30 * 86_400_000,
} as const;

/** Milliseconds on a clock that only moves forward, and a sleep on the same clock. */
export interface Clock { now(): number; sleep(ms: number): Promise<unknown> }
export const MONOTONIC: Clock = { now: () => performance.now(), sleep: (ms) => sleep(ms) };

/**
 * Spaces requests at least `delayMs` apart on a monotonic clock and counts them. Pass `wait` to requestSource.
 * `settle` waits until a request could follow the last one; `hold` spaces the next request as if one were made now.
 */
export function createThrottle(delayMs: number = GAMETORA.delayMs, clock: Clock = MONOTONIC) {
  let last: number | undefined, count = 0;
  const settle = async () => {
    if (last === undefined) return;
    const next = last + delayMs;
    // A timer can fire a millisecond early by the clock, so wait until the full delay has passed.
    for (let ms = next - clock.now(); ms > 0; ms = next - clock.now()) await clock.sleep(ms);
  };
  return {
    async wait() { await settle(); last = clock.now(); count++; },
    settle,
    hold() { last = clock.now(); },
    get count() { return count; },
  };
}

/** Retry temporary upstream failures without bypassing the importer's request throttle. */
export async function requestSource(url: string, beforeRequest: () => Promise<void>, userAgent: string,
  { attempts = 3, timeoutMs = 30_000, wait = (ms: number) => sleep(ms), backoffMs = GAMETORA.delayMs as number,
    retryStatuses = [429, 500, 502, 503, 504] as readonly number[] } = {}) {
  for (let attempt = 0; ; attempt++) {
    await beforeRequest();
    let response: Response;
    try {
      response = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      if (attempt + 1 >= attempts) throw error;
      await wait(backoffMs * 2 ** attempt);
      continue;
    }
    if (!retryStatuses.includes(response.status) || attempt + 1 >= attempts) return response;
    const retryAfter = response.headers.get('retry-after');
    const delay = retryAfter === null ? 0 : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
    // Long server cooldowns belong to a later scheduled run, not another immediate request.
    if (delay > 60_000) return response;
    await response.body?.cancel();
    await wait(Math.max(backoffMs * 2 ** attempt, Number.isFinite(delay) ? delay : 0));
  }
}
