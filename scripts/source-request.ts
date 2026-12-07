import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { setTimeout as sleep } from 'node:timers/promises';
import { errorMessage, isGameIdKey } from '../src/types.ts';

/** A generic browser user agent: requests to sources carry nothing that identifies this tool or its user. */
export const BROWSER_USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';

/**
 * GameTora load policy: one request at a time, `delayMs` after the previous answer, no identifying headers, at most
 * `attempts` requests per file counting retries and redirects within gametora.com, and at most `requestsPerRun` in a
 * run: the --due check may make `attempts` of them, and the fetch the rest. Only no answer or a plain server error is
 * retried, after a backoff and at most `longestRetryWaitMs`; when the retries do not clear it, requests wait `backoffMs`
 * or longer if Retry-After asks. Any other answer that is not the expected file stops every request until someone has
 * checked it (gametora-request.ts).
 */
export const GAMETORA = {
  base: 'https://gametora.com',
  userAgent: BROWSER_USER_AGENT,
  delayMs: 1_100,
  timeoutMs: 30_000,
  maxBytes: 32 * 1024 * 1024,
  attempts: 3,
  longestRetryWaitMs: 60_000,
  requestsPerRun: 1_500,
  backoffMs: 86_400_000,
} as const;
/** GameTora's list of its static feed files, each with the hash of its current version. */
export const GAMETORA_MANIFEST = `${GAMETORA.base}/data/manifests/umamusume.json`;

/**
 * umamusu.wiki load policy: one request at a time, `delayMs` after the previous answer, no identifying headers, no retry
 * and no redirect. A refresh reads the list of skills once and at most `skillPagesPerRun` evolved skill pages, only
 * those it has no value for; an evolved skill whose page is cleanly missing is skipped for `missingSkipMs`. A plain
 * server error or no answer waits `backoffMs`, or longer if Retry-After asks; any other answer that is not the expected
 * page stops every request until someone has checked it.
 */
export const UMAMUSU_WIKI = {
  listPage: 'https://umamusu.wiki/Game:List_of_Skills',
  listPageName: 'Game:List_of_Skills',
  skillPageBase: 'https://umamusu.wiki/Game:Skills/',
  /** An evolved skill's page; the id must be a canonical skill id. */
  skillPage: (id: string) => {
    if (!isGameIdKey(id)) throw new Error(`${JSON.stringify(id)} is not a skill id`);
    return `https://umamusu.wiki/Game:Skills/${id}`;
  },
  skillPageName: 'Game:Skills/',
  license: 'CC BY-SA 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  userAgent: BROWSER_USER_AGENT,
  delayMs: 8_000,
  timeoutMs: 30_000,
  maxBytes: 3 * 1024 * 1024,
  skillPagesPerRun: 20,
  backoffMs: 86_400_000,
  missingSkipMs: 30 * 86_400_000,
} as const;

/** Milliseconds on a clock that only moves forward, and a sleep on the same clock. */
export interface Clock { now(): number; sleep(ms: number): Promise<unknown> }
export const MONOTONIC: Clock = { now: () => performance.now(), sleep: (ms) => sleep(ms) };

/**
 * Spaces requests at least `delayMs` apart on a monotonic clock and counts them: `wait` before each request, `hold` once
 * its answer has ended. A new throttle starts as if a request had just ended.
 */
export function createThrottle(delayMs: number, clock: Clock = MONOTONIC) {
  let last = clock.now(), count = 0;
  return {
    async wait() {
      const next = last + delayMs;
      // A timer can fire a millisecond early by the clock, so wait until the full delay has passed.
      for (let ms = next - clock.now(); ms > 0; ms = next - clock.now()) await clock.sleep(ms);
      last = clock.now();
      count++;
    },
    hold() { last = clock.now(); },
    get count() { return count; },
  };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', NonBreakingSpace: ' ' };
/** Decodes HTML character references; `unknown` gives the text for one it cannot decode. */
export function decodeEntities(text: string, unknown: (name: string) => string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name[0] !== '#') return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : unknown(match);
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : unknown(match);
  });
}
/** HTML without its comments; a comment left open runs to the end, as in a browser. */
export const withoutComments = (html: string) => html.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
/** HTML with each script, style and template element replaced by a space; one left open runs to the end. Linear time. */
export function withoutScripts(html: string): string {
  const open = /<(script|style|template)\b/gi, parts: string[] = [];
  let at = 0;
  for (let start = open.exec(html); start; open.lastIndex = at, start = open.exec(html)) {
    parts.push(html.slice(at, start.index), ' ');
    const close = new RegExp(`</${start[1]}\\s*>`, 'gi');
    close.lastIndex = open.lastIndex;
    const end = close.exec(html);
    at = end ? close.lastIndex : html.length;
    if (!end) break;
  }
  parts.push(html.slice(at));
  return parts.join('');
}
/** HTML with every tag replaced by `gap`, or by what `gap` gives for the tag; a `<` with no `>` after it is text. Linear time. */
export function withoutTags(html: string, gap: string | ((tag: string) => string) = ''): string {
  const parts: string[] = [];
  let at = 0;
  for (let open = html.indexOf('<'); open >= 0; open = html.indexOf('<', at)) {
    const close = html.indexOf('>', open + 1);
    if (close < 0) break;
    parts.push(html.slice(at, open), typeof gap === 'string' ? gap : gap(html.slice(open, close + 1)));
    at = close + 1;
  }
  parts.push(html.slice(at));
  return parts.join('');
}
/** The pieces of `text` between each `open` and the next `close` after it, left to right. Linear time. */
export function between(text: string, open: string, close: string): string[] {
  const pieces: string[] = [];
  for (let start = text.indexOf(open); start >= 0;) {
    const end = text.indexOf(close, start + open.length);
    if (end < 0) break;
    pieces.push(text.slice(start + open.length, end));
    start = text.indexOf(open, end + close.length);
  }
  return pieces;
}
/** `text` without each piece from an `open` to the next `close` after it. Linear time. */
export function withoutBetween(text: string, open: string, close: string): string {
  const parts: string[] = [];
  let at = 0;
  for (let start = text.indexOf(open); start >= 0; start = text.indexOf(open, at)) {
    const end = text.indexOf(close, start + open.length);
    if (end < 0) break;
    parts.push(text.slice(at, start));
    at = end + close.length;
  }
  parts.push(text.slice(at));
  return parts.join('');
}
/** The text a reader sees, in lower case: scripts and styles dropped, tags replaced by `gap`, entities decoded, spaces collapsed. */
export const visibleText = (html: string, gap = '') =>
  decodeEntities(withoutTags(withoutScripts(withoutComments(html)), gap), (e) => e).replace(/\s+/g, ' ').toLowerCase();

const BOT_PROMPT = /\b(?:not an? (?:ro)?bot|(?:verify|verifying|confirm|prove)(?: that)? you(?: are|'re|’re) (?:an? )?human|are you (?:an? )?(?:human|robot)|(?:complete|solve|enter) the captcha|checking your browser|checking if the site connection is secure)\b/;
const CHALLENGE_MARKUP = /<title>\s*just a moment|\/cdn-cgi\/challenge-platform\/|_cf_chl_opt|\bclass\s*=\s*["'][^"']*\b(?:cf-turnstile|g-recaptcha|h-captcha)\b|challenges\.cloudflare\.com|hcaptcha\.com|google\.com\\?\/recaptcha|recaptcha\.net|\.within\.website\b|\bid\s*=\s*["']anubis_/i;
/** Whether a page is a bot check: a prompt in its visible text, or a challenge product's markup outside comments. */
export function isBotCheck(html: string): boolean {
  const markup = withoutComments(html);
  return CHALLENGE_MARKUP.test(markup) || [visibleText(markup), visibleText(markup, ' ')].some((text) => BOT_PROMPT.test(text));
}

/** A response's status and every header line in the order sent, names in lower case. */
export interface Head { status: number; headers: [string, string][] }
/** A response's body as far as it was read; `problem` says why it is incomplete. */
export interface Body { bytes: Buffer; complete: boolean; problem?: string }
export type Reply = Head & Body;
/** Sends one request; `onHead` runs once the headers arrive, and the body is read only after it has finished. */
export type Transport = (url: string, onHead: (head: Head) => unknown) => Promise<Reply>;
/** No status line arrived: the connection failed or the time ran out first. */
export class NoAnswer extends Error {}
/** The server sent something, but not a whole status line and header block that HTTP can parse. */
export class Unreadable extends Error {}

export const headerValues = ({ headers }: Head, name: string) => headers.filter(([n]) => n === name).map(([, value]) => value.trim());
/** Codings other than identity and chunked that a response names; the transport asks for none and decodes none. */
export const contentCodings = (head: Head) => [...headerValues(head, 'content-encoding'), ...headerValues(head, 'transfer-encoding')]
  .flatMap((v) => v.split(',')).map((v) => v.trim().toLowerCase()).filter((v) => v && v !== 'identity' && v !== 'chunked');

const IMF_DATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
/** The time one Retry-After value names, as seconds from `now` or an HTTP date; null when it is neither or cannot be dated. */
export function retryAfterTime(value: string, now: number): number | null {
  const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : IMF_DATE.test(value) ? Date.parse(value) : NaN;
  return Number.isNaN(new Date(time).getTime()) ? null : time;
}
/** The latest time any Retry-After line names; null when a line cannot be read, undefined when there is none. */
export function longestRetryAfter(head: Head, now: number): number | null | undefined {
  const times = headerValues(head, 'retry-after').map((v) => retryAfterTime(v, now));
  if (!times.length) return undefined;
  return times.includes(null) ? null : Math.max(...(times as number[]));
}

/**
 * Sends one HTTP/1.1 GET for uncompressed content on a new connection that is never reused. The returned promise
 * settles within `timeoutMs` whatever the server does: it rejects with NoAnswer when nothing arrived, with Unreadable
 * when something arrived but no whole header block, and otherwise resolves with the body as far as it was read, at most
 * `maxBytes`. The head carries the header lines of any interim 1xx answers before the final answer's. Nothing is
 * retried, redirected or decoded, and an error thrown by `onHead` rejects the promise.
 */
export function requestOnce(url: string, { userAgent, timeoutMs, maxBytes, ca }: { userAgent: string; timeoutMs: number; maxBytes: number; ca?: string },
  onHead: (head: Head) => unknown = () => {}): Promise<Reply> {
  const target = new URL(url);
  const send = target.protocol === 'https:' ? httpsRequest : target.protocol === 'http:' ? httpRequest : undefined;
  if (!send) return Promise.reject(new Error(`${target.protocol} is not HTTP`));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0, settled = false, received = false, head: Head | undefined, headWork: Promise<unknown> | undefined;
    const interim: [string, string][] = [];
    const lines = (raw: string[]) => raw.flatMap((value, i) => (i % 2 ? [] : [[value.toLowerCase(), raw[i + 1] ?? ''] as [string, string]]));
    const end = (problem?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.destroy();
      if (!head || !headWork) { reject(new (received ? Unreadable : NoAnswer)(problem ?? 'no answer')); return; }
      const body: Body = { bytes: Buffer.concat(chunks), complete: problem === undefined, ...(problem === undefined ? {} : { problem }) };
      headWork.then(() => resolve({ ...head!, ...body }), reject);
    };
    const req = send(target, { agent: false, headers: { 'User-Agent': userAgent, Accept: '*/*', 'Accept-Encoding': 'identity' }, ...(ca ? { ca } : {}) });
    const timer = setTimeout(() => end(`no complete answer within ${timeoutMs} ms`), timeoutMs);
    const receive = (res: IncomingMessage, readBody: boolean) => {
      head = { status: res.statusCode ?? 0, headers: [...interim, ...lines(res.rawHeaders)] };
      let reading = false;
      const cutShort = () => { if (reading || !res.complete) end(res.complete ? undefined : 'the body was cut short'); };
      res.on('error', cutShort);
      res.on('close', cutShort);
      headWork = Promise.resolve(head).then(onHead);
      headWork.then(() => {
        if (settled) return;
        if (!readBody) { end('the server switched protocols'); return; }
        reading = true;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) end(`the body is larger than ${maxBytes} bytes`);
          else chunks.push(chunk);
        });
        res.on('end', cutShort);
        if (res.destroyed) cutShort();
      }, () => end('the headers could not be handled'));
    };
    req.on('socket', (socket) => socket.prependOnceListener('data', () => { received = true; }));
    req.on('information', (info) => interim.push(...lines(info.rawHeaders)));
    req.on('response', (res) => receive(res, true));
    req.on('upgrade', (res, socket) => { socket.destroy(); receive(res, false); });
    req.on('error', (error) => end(errorMessage(error)));
    req.end();
  });
}
