import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { setTimeout as sleep } from 'node:timers/promises';
import { errorMessage, isGameIdKey } from '../src/types.ts';

/** A generic browser user agent: requests to sources carry nothing that identifies this tool or its user. */
export const BROWSER_USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';

/**
 * GameTora load policy: one request at a time, `delayMs` after the previous answer, no identifying headers, nothing
 * retried, and a redirect to another path on the same host followed at most `redirects` times per file. The --due check may make
 * `dueRequests` requests and the fetch the rest of `requestsPerRun`, so a workflow run makes at most that many; the
 * request that reaches a cap ends the run's requests, so `dueRequests` exceeds the manifest and its redirects.
 * `maxBytes` bounds each answer by the kind of file asked for.
 */
export const GAMETORA = {
  base: 'https://gametora.com',
  userAgent: BROWSER_USER_AGENT,
  delayMs: 1_100,
  timeoutMs: 30_000,
  maxBytes: { json: 16 * 1024 * 1024, html: 16 * 1024 * 1024, png: 2 * 1024 * 1024 },
  redirects: 2,
  dueRequests: 4,
  requestsPerRun: 1_500,
} as const;
/** GameTora's list of its static feed files, each with the hash of its current version. */
export const GAMETORA_MANIFEST = `${GAMETORA.base}/data/manifests/umamusume.json`;

/**
 * umamusu.wiki load policy: one request at a time, `delayMs` after the previous answer, no identifying headers, no retry
 * and no redirect. A refresh reads the list of skills once and at most `skillPagesPerRun` evolved skill pages, only
 * those it has no value for. `requestsPerRun` caps the run's requests above that, so only a runaway reaches it.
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
  requestsPerRun: 25,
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
/** What a request asks for: a JSON file, a PNG image or an HTML page. */
export type Expect = 'json' | 'png' | 'html';
/** Sends one request for a file of the kind `expect` names. */
export type Transport = (url: string, expect: Expect) => Promise<Reply>;
/** No status line arrived: the connection failed or the time ran out first. */
export class NoAnswer extends Error {}
/** The server sent something, but not a whole status line and header block that HTTP can parse. */
export class Unreadable extends Error {}

export const headerValues = ({ headers }: Head, name: string) => headers.filter(([n]) => n === name).map(([, value]) => value.trim());
const codings = (head: Head, name: string) => headerValues(head, name).flatMap((v) => v.split(',')).map((v) => v.trim().toLowerCase()).filter(Boolean);
/** Why the answer's codings are not the ones the transport can read, or undefined: no content coding but identity, no transfer coding but chunked. */
export function codingProblem(head: Head): string | undefined {
  const content = codings(head, 'content-encoding').filter((v) => v !== 'identity');
  const transfer = codings(head, 'transfer-encoding').filter((v) => v !== 'chunked');
  if (content.length) return `Content-Encoding ${content.join(', ')}`;
  if (transfer.length) return `Transfer-Encoding ${transfer.join(', ')}`;
  return undefined;
}

const MEDIA_TYPES: Record<Expect, string> = { json: 'application/json', png: 'image/png', html: 'text/html' };
/** Why the answer's media type is not the one asked for, or undefined: one Content-Type line, the exact type, and no parameter but charset=utf-8. */
export function mediaTypeProblem(head: Head, expect: Expect): string | undefined {
  const values = headerValues(head, 'content-type');
  if (values.length !== 1) return `${values.length} Content-Type lines where one ${MEDIA_TYPES[expect]} was expected`;
  const [type, ...parameters] = values[0]!.split(';').map((part) => part.trim());
  if (type!.toLowerCase() !== MEDIA_TYPES[expect] || parameters.some((p) => !/^charset\s*=\s*(?:utf-8|"utf-8")$/i.test(p))) {
    return `Content-Type ${values[0]} where ${MEDIA_TYPES[expect]} was expected`;
  }
  return undefined;
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });
/** The bytes as UTF-8 text; bytes that are not valid UTF-8 are an error. */
export function utf8Text(bytes: Uint8Array): string {
  try { return UTF8.decode(bytes); }
  catch { throw new Error('the file is not valid UTF-8'); }
}

const IMF_DATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
/** The time one Retry-After value names, as seconds from `now` or an HTTP date; null when it is neither or cannot be dated. */
export function retryAfterTime(value: string, now: number): number | null {
  const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : IMF_DATE.test(value) ? Date.parse(value) : NaN;
  return Number.isNaN(new Date(time).getTime()) ? null : time;
}
/** The latest time the Retry-After lines that can be read name, or undefined when none can. */
export function latestRetryAfter(head: Head, now: number): number | undefined {
  const times = headerValues(head, 'retry-after').map((v) => retryAfterTime(v, now)).filter((t) => t !== null);
  return times.length ? Math.max(...times) : undefined;
}

/**
 * Sends one HTTP/1.1 GET for uncompressed content on a new connection that is never reused. The returned promise
 * settles within `timeoutMs` whatever the server does: it rejects with NoAnswer when nothing arrived, with Unreadable
 * when something arrived but no whole header block, and otherwise resolves with the body as far as it was read, at most
 * `maxBytes`. The head carries the header lines of any interim 1xx answers before the final answer's. Nothing is
 * retried, redirected or decoded.
 */
export function requestOnce(url: string, { userAgent, timeoutMs, maxBytes, ca }: { userAgent: string; timeoutMs: number; maxBytes: number; ca?: string }): Promise<Reply> {
  const target = new URL(url);
  const send = target.protocol === 'https:' ? httpsRequest : target.protocol === 'http:' ? httpRequest : undefined;
  if (!send) return Promise.reject(new Error(`${target.protocol} is not HTTP`));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0, settled = false, received = false, head: Head | undefined;
    const interim: [string, string][] = [];
    const lines = (raw: string[]) => raw.flatMap((value, i) => (i % 2 ? [] : [[value.toLowerCase(), raw[i + 1] ?? ''] as [string, string]]));
    const end = (problem?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.destroy();
      if (!head) { reject(new (received ? Unreadable : NoAnswer)(problem ?? 'no answer')); return; }
      resolve({ ...head, bytes: Buffer.concat(chunks), complete: problem === undefined, ...(problem === undefined ? {} : { problem }) });
    };
    const req = send(target, { agent: false, headers: { 'User-Agent': userAgent, Accept: '*/*', 'Accept-Encoding': 'identity' }, ...(ca ? { ca } : {}) });
    const timer = setTimeout(() => end(`no complete answer within ${timeoutMs} ms`), timeoutMs);
    const receive = (res: IncomingMessage) => { head = { status: res.statusCode ?? 0, headers: [...interim, ...lines(res.rawHeaders)] }; };
    req.on('socket', (socket) => socket.prependOnceListener('data', () => { received = true; }));
    req.on('information', (info) => interim.push(...lines(info.rawHeaders)));
    req.on('response', (res) => {
      receive(res);
      const finish = () => end(res.complete ? undefined : 'the body was cut short');
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) end(`the body is larger than ${maxBytes} bytes`);
        else chunks.push(chunk);
      });
      res.on('end', finish);
      res.on('error', finish);
      res.on('close', finish);
    });
    req.on('upgrade', (res, socket) => { socket.destroy(); receive(res); end('the server switched protocols'); });
    req.on('error', (error) => end(errorMessage(error)));
    req.end();
  });
}
