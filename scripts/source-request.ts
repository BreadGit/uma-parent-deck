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
 * GameWith load policy for its skill evaluation page: a request a week at most, and no identifying headers. Redirects
 * are not followed. A server error or network failure is retried once, after `delayMs` or the server's Retry-After; a
 * refusal, redirect, missing page or bot check stops requests until someone has checked it.
 */
export const GAMEWITH = {
  skillsPage: 'https://gamewith.jp/uma-musume/article/show/279309',
  userAgent: BROWSER_USER_AGENT,
  minAgeMs: 7 * 86_400_000,
  delayMs: 5_000,
  attempts: 2,
  retryStatuses: [500, 502, 503, 504],
} as const;

/** Spaces requests at least `delayMs` apart and counts them. Pass `wait` to requestSource. */
export function createThrottle(delayMs: number = GAMETORA.delayMs) {
  let last = 0, count = 0;
  return {
    async wait() {
      // A timer can fire a millisecond early by the clock, so wait until the full delay has passed.
      for (let ms = last + delayMs - Date.now(); ms > 0; ms = last + delayMs - Date.now()) await sleep(ms);
      last = Date.now();
      count++;
    },
    get count() { return count; },
  };
}

/** Retry temporary upstream failures without bypassing the importer's request throttle. */
export async function requestSource(url: string, beforeRequest: () => Promise<void>, userAgent: string,
  { attempts = 3, timeoutMs = 30_000, wait = (ms: number) => sleep(ms), backoffMs = GAMETORA.delayMs as number,
    retryStatuses = [429, 500, 502, 503, 504] as readonly number[], redirect = 'follow' as RequestRedirect } = {}) {
  for (let attempt = 0; ; attempt++) {
    await beforeRequest();
    let response: Response;
    try {
      response = await fetch(url, { headers: { 'User-Agent': userAgent }, redirect, signal: AbortSignal.timeout(timeoutMs) });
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
