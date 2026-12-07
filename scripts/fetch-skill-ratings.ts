// Rebuilds data/skill-ratings.json from umamusu.wiki, which publishes the game database's skill_data.grade_value: the
// list of skills for normal, gold and unique skills, and each evolved skill's own page. Load policy: UMAMUSU_WIKI in
// source-request.ts. The values read are cached in data/raw/umamusu-wiki-skills.json; data/raw/umamusu-wiki-requests.json
// records a refusal, which stops every request to the wiki until someone removes it, a server error's wait, skill
// pages the wiki did not have, and evolved skill pages read whose values the cache does not hold yet.

import { randomUUID } from 'node:crypto';
import { appendFile, link, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { MONOTONIC, UMAMUSU_WIKI, createThrottle, type Clock } from './source-request.ts';
import { exists, readJson, readJsonOr, writeFileAtomic, writeJson } from './json-file.ts';
import { errorMessage, isEvolved, isGameIdKey, isGold, isNormal, isNormalOrGold, isPlainObject, type Skill } from '../src/types.ts';

/** Japanese skill names compared up to Unicode compatibility forms, the large circles and the wave dash's two encodings. */
export const normalizeName = (name: string) => name.normalize('NFKC').replace(/[◯〇]/g, '○').replace(/〜/g, '~');

/** What a bot check or challenge page carries in place of the wiki's article, in its body or headers. */
const BOT_CHECK = /<title>\s*just a moment|challenge-platform|cf-chl[-_]|cf_chl|cf-turnstile|attention required! \| cloudflare|verify(?:ing)? (?:that )?you are (?:a )?human|are you (?:a )?(?:human|robot)|not a (?:ro)?bot\b|bot (?:check|verification|protection)\b|checking your browser|anubis|g-recaptcha|h-captcha|hcaptcha\.com/i;
export const isBotCheck = (body: string, headers: Headers) => headers.get('cf-mitigated') !== null || BOT_CHECK.test(body);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Text of an HTML fragment: tags removed and entities decoded. An entity it does not know is an error. */
export function htmlText(fragment: string): string {
  return fragment.replace(/<[^>]*>/g, '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (_m, name: string) => {
    if (name[0] === '#') return String.fromCodePoint(name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
    const char = ENTITIES[name];
    if (char === undefined) throw new Error(`Unknown HTML entity &${name};`);
    return char;
  }).trim();
}

/** A skill's evaluation points and Japanese name as the wiki gives them. */
export interface WikiRating { base: number; nameJp: string }
/** An evolved skill's page: its points, Japanese name, the skill it evolves from, and when the page was read. */
export interface WikiEvolved extends WikiRating { evolvesFrom: number; fetchedAt: string }

/** A skill name from its HTML; an empty one means the page's layout is not the one the parser knows. */
function skillName(fragment: string): string {
  const name = htmlText(fragment);
  if (!name) throw new Error('a skill name is empty');
  return name;
}

const LICENSE_LINK = `href="${UMAMUSU_WIKI.licenseUrl}"`;
function checkWikiPage(html: string, pageName: string) {
  if (BOT_CHECK.test(html)) throw new Error('the page carries a bot check');
  if (!/<\/html>\s*$/.test(html)) throw new Error('the page does not end');
  const names = [...html.matchAll(/"wgPageName":"([^"]*)"/g)].map((m) => m[1]);
  if (names.length !== 1 || names[0] !== pageName) throw new Error(`the page is not ${pageName} (it names ${names.join(', ') || 'no page'})`);
  if (!html.includes(LICENSE_LINK)) throw new Error(`the page no longer links its licence, ${UMAMUSU_WIKI.license}`);
}

/** Evaluation points outside this range are not taken from a page. */
export const RATING_RANGE = { min: -1000, max: 1000 } as const;
export const isRating = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= RATING_RANGE.min && (value as number) <= RATING_RANGE.max;
function rating(text: string): number {
  if (!/^-?\d+$/.test(text) || !isRating(Number(text))) throw new Error(`the evaluation value ${text} is not a whole number from ${RATING_RANGE.min} to ${RATING_RANGE.max}`);
  return Number(text);
}

const TABLE_HEADER = '<table class="wikitable sortable mw-collapsible"><tbody><tr><th>Icon</th><th>Skill Names</th><th>Description</th><th>Skill Points</th><th>Eval. Points</th><th>Point Ratio</th></tr>';

/**
 * The evaluation points of every row of the wiki's list of skills, by skill id. Every table must have the known
 * columns and every row a single skill link and a whole number of points; a skill listed twice must agree. The
 * "Skill Points" column is the cost of the whole upgrade path, not the skill's own, and is not read.
 */
export function parseSkillList(html: string): Record<string, WikiRating> {
  checkWikiPage(html, UMAMUSU_WIKI.listPageName);
  const tables = html.split('<table').slice(1).map((t) => `<table${t}`);
  if (!tables.length) throw new Error('the page has no skill table');
  const out: Record<string, WikiRating> = {};
  for (const table of tables) {
    if (!table.startsWith(TABLE_HEADER)) throw new Error(`unfamiliar table ${JSON.stringify(table.slice(0, 200))}`);
    const body = table.slice(TABLE_HEADER.length, table.indexOf('</tbody></table>'));
    if (table.indexOf('</tbody></table>') < 0) throw new Error('a skill table does not end');
    const rows = body.split('</tr>').slice(0, -1);
    if (body.split('</tr>').at(-1) !== '') throw new Error('a skill table has text after its last row');
    if (!rows.length) throw new Error('a skill table has no rows');
    for (const row of rows) {
      if (!row.startsWith('<tr><td>') || !row.endsWith('</td>')) throw new Error(`unfamiliar row ${JSON.stringify(row.slice(0, 200))}`);
      const cells = row.slice('<tr><td>'.length, -'</td>'.length).split('</td><td>');
      const links = [...(cells[1] ?? '').matchAll(/<a href="\/Game:Skills\/(\d+)" title="Game:Skills\/\1">([\s\S]*?)<\/a>/g)];
      if (cells.length !== 6 || links.length !== 1 || !/^-?\d+$/.test(cells[4]!)) throw new Error(`unfamiliar row ${JSON.stringify(row.slice(0, 300))}`);
      const id = links[0]![1]!;
      if (!isGameIdKey(id)) throw new Error(`unfamiliar skill id ${id}`);
      const jp = [...cells[1]!.matchAll(/<i>([\s\S]*?)<\/i>/g)];
      if (jp.length > 1) throw new Error(`skill ${id} has more than one Japanese name`);
      const value = { base: rating(cells[4]!), nameJp: skillName(jp[0]?.[1] ?? links[0]![2]!) };
      const seen = out[id];
      if (seen && (seen.base !== value.base || seen.nameJp !== value.nameJp)) throw new Error(`skill ${id} is listed twice with different values`);
      Object.defineProperty(out, id, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return out;
}

const INFO_TABLE = /<div class="skill-info-container">\s*<table class="wikitable uma-theme">\s*<caption>Skill Info<\/caption>\s*<tbody>([\s\S]*?)<\/tbody><\/table>/g;
/** The cells of an evolved skill page's info table by row heading. The table and each row must be closed. */
function infoRows(html: string): Map<string, string> {
  const tables = [...html.matchAll(INFO_TABLE)];
  if (tables.length !== 1) throw new Error('the page does not have one complete skill info table');
  const parts = tables[0]![1]!.split('</tr>');
  if (parts.pop()!.trim()) throw new Error('the skill info table has text after its last row');
  const rows = new Map<string, string>();
  for (const part of parts) {
    const row = /^\s*<tr>\s*<th>([\s\S]*?)<\/th>\s*<td>([\s\S]*?)<\/td>\s*$/.exec(part);
    if (!row || /<\/?t[dhr][\s>]/.test(row[1]! + row[2]!)) throw new Error(`unfamiliar skill info row ${JSON.stringify(part.slice(0, 200))}`);
    const heading = htmlText(row[1]!.replace(/<span class="text">[\s\S]*?<\/span>/g, ''));
    if (rows.has(heading)) throw new Error(`the skill info table has two ${heading} rows`);
    rows.set(heading, row[2]!);
  }
  return rows;
}

/** An evolved skill's page: its evaluation points, Japanese name and the skill it evolves from. */
export function parseSkillPage(html: string, id: number): Omit<WikiEvolved, 'fetchedAt'> {
  checkWikiPage(html, `${UMAMUSU_WIKI.skillPageName}${id}`);
  const header = /<div class="skill-page-header">([\s\S]*?)<div class="skill-info-container">/.exec(html)?.[1];
  if (!header) throw new Error('the page has no skill header');
  const italic = [...header.matchAll(/<i>([\s\S]*?)<\/i>/g)], bold = /<p><b>([\s\S]*?)<\/b>/.exec(header);
  if (italic.length > 1) throw new Error('the skill header has more than one Japanese name');
  const rows = infoRows(html);
  const points = /^<b>(-?\d+)<\/b>(?:\s|$)/.exec(rows.get('Evaluation Points') ?? '');
  if (!points) throw new Error('the page does not show one evaluation value');
  const fromCell = rows.get('Evolves From') ?? '';
  const from = [...fromCell.matchAll(/<a href="\/Game:Skills\/(\d+)" title="Game:Skills\/\1">[^<]+<\/a>/g)];
  if (from.length !== 1 || fromCell.split('href="/Game:Skills/').length !== 2) throw new Error('the page does not name one skill it evolves from');
  return { base: rating(points[1]!), nameJp: skillName(italic[0]?.[1] ?? bold?.[1] ?? ''), evolvesFrom: Number(from[0]![1]) };
}

/** How the wiki answered a request. Anything but the page, a missing skill page or a server error is a refusal. */
export type Answer =
  | { kind: 'page'; html: string }
  | { kind: 'missing'; reason: string }
  | { kind: 'wait'; reason: string; until: string; retryAfter?: string }
  | { kind: 'refused'; reason: string; retryAfter?: string };

/** The time a Retry-After header names, in seconds or as a date; null when it names neither. */
export function retryAfterMs(value: string | null, now: number): number | null {
  if (value === null) return null;
  if (/^\d+$/.test(value.trim())) return now + Number(value.trim()) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : date;
}

/**
 * Classifies one response by its status and headers, and by its body as far as it arrived (`complete` is false when it
 * was cut short). A bot check is a refusal whatever the status, so it is tested first. A server error waits at least
 * UMAMUSU_WIKI.backoffMs, longer when Retry-After asks for it. A missing page is only expected of a skill page.
 */
export function classify(status: number, headers: Headers, body: string, { now, skillPage, complete = true }: { now: number; skillPage: boolean; complete?: boolean }): Answer {
  const retryAfter = headers.get('retry-after') ?? undefined;
  const detail = `HTTP ${status}${retryAfter ? `, Retry-After ${retryAfter}` : ''}${headers.get('location') ? `, to ${headers.get('location')}` : ''}`;
  const extra = retryAfter ? { retryAfter } : {};
  const waitUntil = (reason: string, until: number): Answer => {
    const date = new Date(until);
    if (Number.isNaN(date.getTime())) return { kind: 'refused', reason: `${reason} and asked to wait longer than can be recorded (${detail})`, ...extra };
    return { kind: 'wait', reason: `${reason} (${detail})`, until: date.toISOString(), ...extra };
  };
  if (isBotCheck(body, headers)) return { kind: 'refused', reason: `the wiki answered with a bot check (${detail})`, ...extra };
  if (status === 200) return complete ? { kind: 'page', html: body } : waitUntil('the page was cut short', now + UMAMUSU_WIKI.backoffMs);
  if (status >= 500 && status <= 599) return waitUntil('the wiki had a server error', Math.max(now + UMAMUSU_WIKI.backoffMs, retryAfterMs(retryAfter ?? null, now) ?? 0));
  if (status === 404 && skillPage) return { kind: 'missing', reason: `the wiki has no page for it (${detail})` };
  return { kind: 'refused', reason: `the wiki ${status === 401 || status === 403 || status === 429 ? 'refused the request' : 'did not serve the page'} (${detail})`, ...extra };
}

/** Requests one page; `skillPage` says whether it is a skill page, which alone may be missing. */
export type Requester = (url: string, skillPage: boolean) => Promise<Answer>;

/** A response's status and headers, and its body as far as it arrived; `complete` is false when it was cut short. */
export interface Reply { status: number; headers: Headers; body: string; complete: boolean }

const DECODERS: Record<string, () => NodeJS.ReadWriteStream> = { gzip: createGunzip, 'x-gzip': createGunzip, deflate: createInflate, br: createBrotliDecompress };

async function readReply(res: IncomingMessage): Promise<Reply> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(res.headers)) for (const v of [value ?? []].flat()) headers.append(name, v);
  const encoding = res.headers['content-encoding']?.trim().toLowerCase() ?? 'identity';
  const decode = encoding === 'identity' ? [] : DECODERS[encoding] ? [DECODERS[encoding]()] : undefined;
  const chunks: Buffer[] = [];
  let complete = decode !== undefined;
  if (decode) {
    await pipeline(res, ...decode, async (source: AsyncIterable<Buffer>) => { for await (const chunk of source) chunks.push(chunk); })
      .catch(() => { complete = false; });
  } else res.destroy();
  return { status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString('utf8'), complete: complete && res.complete };
}

/**
 * Sends one HTTP/1.1 GET on a new connection, which is never reused, retried, redirected or upgraded to HTTP/2,
 * whatever the server answers. Rejects only when no response arrives.
 */
export function requestOnce(url: string, headers: Record<string, string>, { timeoutMs, ca }: { timeoutMs: number; ca?: string }): Promise<Reply> {
  const target = new URL(url);
  const send = target.protocol === 'https:' ? httpsRequest : target.protocol === 'http:' ? httpRequest : undefined;
  if (!send) return Promise.reject(new Error(`${target.protocol} is not HTTP`));
  return new Promise((resolve, reject) => {
    const req = send(target, { agent: false, headers, signal: AbortSignal.timeout(timeoutMs), ...(ca ? { ca } : {}) }, (res) => resolve(readReply(res)));
    req.on('error', reject);
    req.end();
  });
}

/** The headers of every request: a generic browser's, without cookies or anything else that identifies the tool or its user. */
const REQUEST_HEADERS = { 'User-Agent': UMAMUSU_WIKI.userAgent, Accept: 'text/html', 'Accept-Encoding': 'gzip, deflate, br' };

/**
 * Requests one page from the wiki per call with requestOnce. Spacing is the caller's. A network failure waits like a
 * server error. `ca` trusts another certificate authority, for tests.
 */
export function wikiRequester({ timeoutMs = UMAMUSU_WIKI.timeoutMs, now = Date.now, ca }: { timeoutMs?: number; now?: () => number; ca?: string } = {}): Requester {
  return async (url, skillPage) => {
    let reply: Reply;
    try { reply = await requestOnce(url, REQUEST_HEADERS, { timeoutMs, ca }); }
    catch (error) {
      return { kind: 'wait', reason: `the request failed (${errorMessage(error)})`, until: new Date(now() + UMAMUSU_WIKI.backoffMs).toISOString() };
    }
    return classify(reply.status, reply.headers, reply.body, { now: now(), skillPage, complete: reply.complete });
  };
}

const isDate = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isInt = (value: unknown): value is number => Number.isSafeInteger(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isEvolvedEntry = (e: Record<string, unknown>) => isRating(e.base) && isText(e.nameJp) && isInt(e.evolvesFrom) && isDate(e.fetchedAt) && Object.keys(e).length === 4;
function checkEntries<T>(value: unknown, what: string, check: (entry: Record<string, unknown>) => boolean): Record<string, T> {
  if (!isPlainObject(value)) throw new Error(`${what} is not an object`);
  for (const [id, entry] of Object.entries(value)) {
    if (!isGameIdKey(id) || !isPlainObject(entry) || !check(entry)) throw new Error(`unfamiliar ${what} entry ${id}: ${JSON.stringify(entry)}`);
  }
  return value as Record<string, T>;
}

/** The values read from the wiki: the list of skills, as of `fetchedAt`, and each evolved skill page read. */
export interface WikiCache { source: string; license: string; fetchedAt: string; ratings: Record<string, WikiRating>; evolved: Record<string, WikiEvolved> }
export function validateCache(value: unknown): WikiCache {
  if (!isPlainObject(value) || value.source !== UMAMUSU_WIKI.listPage || value.license !== UMAMUSU_WIKI.license || !isDate(value.fetchedAt)) {
    throw new Error(`expected the source ${UMAMUSU_WIKI.listPage}, the licence ${UMAMUSU_WIKI.license} and a fetchedAt date`);
  }
  const ratings = checkEntries<WikiRating>(value.ratings, 'list', (e) => isRating(e.base) && isText(e.nameJp) && Object.keys(e).length === 2);
  if (!Object.keys(ratings).length) throw new Error('the list has no skills');
  checkEntries<WikiEvolved>(value.evolved, 'evolved skill', isEvolvedEntry);
  if (Object.keys(value).length !== 5) throw new Error('unexpected fields');
  return value as unknown as WikiCache;
}

/**
 * A refusal stops all requests until someone removes it; a wait ends by itself; a missing page is asked again later.
 * `pending` holds evolved skill pages read whose values the cache does not hold yet, so they are not asked again.
 */
export interface RequestRecord {
  refusal?: { at: string; url: string; reason: string; retryAfter?: string };
  wait?: { until: string; at: string; url: string; reason: string; retryAfter?: string };
  missing?: Record<string, { at: string; reason: string }>;
  pending?: Record<string, WikiEvolved>;
}
export function validateRecord(value: unknown): RequestRecord {
  const stopEntry = (e: unknown, extra: string) => isPlainObject(e) && isDate(e.at) && isText(e.url) && isText(e.reason)
    && (e.retryAfter === undefined || isText(e.retryAfter)) && (extra !== 'until' || isDate(e.until))
    && Object.keys(e).every((k) => ['at', 'url', 'reason', 'retryAfter', extra].includes(k));
  if (!isPlainObject(value) || Object.keys(value).some((k) => !['refusal', 'wait', 'missing', 'pending'].includes(k))
    || (value.refusal !== undefined && !stopEntry(value.refusal, 'at'))
    || (value.wait !== undefined && !stopEntry(value.wait, 'until'))) {
    throw new Error('expected an optional refusal (at, url, reason), wait (until, at, url, reason), missing pages and pending evolved skills');
  }
  if (value.missing !== undefined) checkEntries(value.missing, 'missing page', (e) => isDate(e.at) && isText(e.reason) && Object.keys(e).length === 2);
  if (value.pending !== undefined) checkEntries(value.pending, 'pending evolved skill', isEvolvedEntry);
  return value as RequestRecord;
}
/** The record's file text, in one field order and without empty fields, so equal records have equal text. */
export function formatRecord({ refusal, wait, missing, pending }: RequestRecord): string {
  const some = <T extends object>(map: T | undefined) => (map && Object.keys(map).length ? map : undefined);
  return `${JSON.stringify({ refusal, wait, missing: some(missing), pending: some(pending) }, null, 1)}\n`;
}

/** Released skills by kind: the ones a trainee can buy, and the evolved ones, each wiki page of which is read once. */
export const isBuyable = (s: Skill) => !s.unreleasedEn && isNormalOrGold(s) && s.cost !== null && s.cost > 0;
const releasedEvolved = (skills: Skill[]) => skills.filter((s) => !s.unreleasedEn && isEvolved(s)).sort((a, b) => a.id - b.id);

/** The fields of GameTora's raw skill rows that the build reads: an evolved skill names the skill it evolves from. */
interface RawSkill { id: number; pre_evo?: { old?: number } }
export interface SkillRatingsFile {
  source: string; evolvedSource: string; license: string; licenseUrl: string; value: string; fetchedAt: string;
  ratings: Record<string, WikiRating>;
  missing: Record<string, { name: string; reason: string }>;
}

/**
 * The ratings of every released skill the wiki gives a value for. A value whose Japanese name, or for an evolved skill
 * the skill it evolves from, differs from GameTora's is not used. Released normal, gold and evolved skills without a
 * usable value are listed in `missing` with the reason. The file depends only on the files committed with it.
 */
export function buildRatings(cache: WikiCache, skills: Skill[], rawSkills: RawSkill[]): SkillRatingsFile {
  const evolvesFrom = new Map(rawSkills.map((s) => [s.id, s.pre_evo?.old]));
  const ratings: SkillRatingsFile['ratings'] = {}, missing: SkillRatingsFile['missing'] = {};
  for (const skill of [...skills].sort((a, b) => a.id - b.id)) {
    if (skill.unreleasedEn) continue;
    const wiki = isEvolved(skill) ? cache.evolved[skill.id] : cache.ratings[skill.id];
    let reason: string | undefined;
    if (!wiki) {
      reason = isEvolved(skill) ? 'its wiki page has not been read yet' : 'the wiki\'s list of skills does not have it';
    } else if (!skill.nameJp || normalizeName(wiki.nameJp) !== normalizeName(skill.nameJp)) {
      reason = `the wiki names it ${wiki.nameJp}, GameTora ${skill.nameJp ?? 'nothing'}`;
    } else if (isEvolved(skill) && (wiki as WikiEvolved).evolvesFrom !== evolvesFrom.get(skill.id)) {
      reason = `the wiki has it evolve from skill ${(wiki as WikiEvolved).evolvesFrom}, GameTora from ${evolvesFrom.get(skill.id) ?? 'none'}`;
    }
    if (reason === undefined) ratings[skill.id] = { base: wiki!.base, nameJp: skill.nameJp! };
    else if (isNormalOrGold(skill) || isEvolved(skill)) missing[skill.id] = { name: skill.name, reason };
  }
  return { source: UMAMUSU_WIKI.listPage, evolvedSource: UMAMUSU_WIKI.skillPage('{id}'), license: UMAMUSU_WIKI.license,
    licenseUrl: UMAMUSU_WIKI.licenseUrl, value: 'skill_data.grade_value from the game database, as umamusu.wiki publishes it',
    fetchedAt: cache.fetchedAt, ratings, missing };
}

/** A new list of skills must keep this share of the cached skills ... */
export const MIN_KEPT_SHARE = 0.9;
/** ... and change the value of at most this many of the skills both have, unless --accept-changes is given. */
export const MAX_CHANGED_VALUES = 10;

/** Why a new list of skills is not taken in place of the cached one, or null when it can be. */
export function listChange(cached: Record<string, WikiRating> | undefined, fresh: Record<string, WikiRating>): string | null {
  if (!cached) return null;
  const ids = Object.keys(cached);
  const kept = ids.filter((id) => fresh[id]);
  const changed = kept.filter((id) => fresh[id]!.base !== cached[id]!.base);
  if (kept.length < ids.length * MIN_KEPT_SHARE) return `it has ${kept.length} of the ${ids.length} skills in the cached list, fewer than ${MIN_KEPT_SHARE * 100}%`;
  if (changed.length > MAX_CHANGED_VALUES) {
    return `${changed.length} of the ${kept.length} skills it shares with the cached list have a different value, more than ${MAX_CHANGED_VALUES} (${changed.slice(0, 5).map((id) => `${id}: ${cached[id]!.base} to ${fresh[id]!.base}`).join(', ')}${changed.length > 5 ? ', …' : ''})`;
  }
  return null;
}

const ROOT = path.resolve(import.meta.dirname, '..');
export const CACHE = path.join(ROOT, 'data', 'raw', 'umamusu-wiki-skills.json');
export const REQUEST_RECORD = path.join(ROOT, 'data', 'raw', 'umamusu-wiki-requests.json');

export interface RefreshOptions {
  offline?: boolean;
  /** A saved copy of the list of skills, read in place of a request. */
  listPage?: string;
  /** How many evolved skill pages this run may request. */
  skillPages?: number;
  acceptChanges?: boolean;
  cache?: string;
  requestRecord?: string;
  out?: string;
  skillsFile?: string;
  rawSkillsFile?: string;
  request?: Requester;
  /** Wall time, for the dates recorded. */
  now?: () => number;
  /** The monotonic clock that spaces requests. */
  clock?: Clock;
  log?: (message: string) => void;
  warn?: (message: string) => unknown;
}

async function warnOnConsole(message: string) {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning title=Skill ratings::${message}` : `Warning: ${message}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `**Skill ratings:** ${message}\n\n`);
}

/** Checks the options of every entry point, so a call from code is held to the same limits as the command line. */
export function checkOptions({ offline, listPage, skillPages, acceptChanges }: Pick<RefreshOptions, 'offline' | 'listPage' | 'skillPages' | 'acceptChanges'>) {
  if (offline !== undefined && typeof offline !== 'boolean') throw new Error('offline must be true or false');
  if (acceptChanges !== undefined && typeof acceptChanges !== 'boolean') throw new Error('acceptChanges must be true or false');
  if (listPage !== undefined && !isText(listPage)) throw new Error('listPage must name a file');
  if (skillPages !== undefined && (!Number.isSafeInteger(skillPages) || skillPages < 0 || skillPages > UMAMUSU_WIKI.maxSkillPagesPerRun)) {
    throw new Error(`skillPages must be a whole number from 0 to ${UMAMUSU_WIKI.maxSkillPagesPerRun}`);
  }
  if (offline && skillPages) throw new Error('offline makes no requests, so it takes no skillPages');
}

const isAlive = (pid: number) => {
  try { return process.kill(pid, 0); } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
};

/**
 * Takes the lock for this run's request record and cache, or throws when another live process holds it. The lock file
 * appears with its owner already written, and a dead owner's lock is moved aside before it is checked and removed, so
 * a live owner's lock is never removed. `stale` says a dead owner's lock was taken over.
 */
async function lock(file: string): Promise<{ stale: boolean; release: () => Promise<void> }> {
  const lockFile = `${file}.lock`, name = path.basename(lockFile);
  const token = `${process.pid} ${randomUUID()}`;
  const draft = `${file}.${randomUUID()}.lock`;
  await writeFile(draft, token);
  try {
    let stale = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await link(draft, lockFile);
        return { stale, release: async () => { if (await readFile(lockFile, 'utf8').catch(() => null) === token) await rm(lockFile); } };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      const held = await readFile(lockFile, 'utf8').catch(() => null);
      if (held === null) continue;
      const pid = Number(/^(\d+) [\w-]+$/.exec(held)?.[1]);
      if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`${name} names no process; remove it if no skill ratings refresh is running.`);
      if (isAlive(pid)) throw new Error(`Another skill ratings refresh (process ${pid}) holds ${name}; remove it if no skill ratings refresh is running.`);
      const aside = `${file}.${randomUUID()}.stale.lock`;
      try { await rename(lockFile, aside); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      const moved = await readFile(aside, 'utf8');
      if (moved !== held) {
        await link(aside, lockFile).catch(() => {});
        await rm(aside);
        throw new Error(`Another skill ratings refresh took ${name} meanwhile.`);
      }
      await rm(aside);
      stale = true;
    }
    throw new Error(`Could not take ${name}.`);
  } finally {
    await rm(draft, { force: true });
  }
}

/**
 * Reads the list of skills, from a saved copy or one request, then requests up to `skillPages` evolved skill pages the
 * cache has no value for, and rebuilds the ratings from the cache. Each answer is recorded before the next request.
 * Returns whether the ratings file was written.
 */
export async function refreshSkillRatings(options: RefreshOptions = {}): Promise<boolean> {
  checkOptions(options);
  const { offline = false, listPage, skillPages = offline ? 0 : UMAMUSU_WIKI.skillPagesPerRun, acceptChanges = false,
    cache: cacheFile = CACHE, requestRecord = REQUEST_RECORD, out = path.join(ROOT, 'data', 'skill-ratings.json'),
    skillsFile = path.join(ROOT, 'data', 'skills.json'), rawSkillsFile = path.join(ROOT, 'data', 'raw', 'skills.json'),
    now = Date.now, clock = MONOTONIC, log = console.log, warn = warnOnConsole } = options;
  const request = options.request ?? wikiRequester({ now });
  const throttle = createThrottle(UMAMUSU_WIKI.delayMs, clock);
  const { stale, release } = await lock(cacheFile);
  if (stale) throttle.hold();
  try {
    let cache: WikiCache | undefined, record: RequestRecord = {}, blocked: string | undefined;
    if (await exists(cacheFile)) {
      try { cache = validateCache(await readJson(cacheFile)); }
      catch (error) { blocked = `${path.basename(cacheFile)} cannot be read (${errorMessage(error)})`; }
    }
    if (await exists(requestRecord)) {
      try { record = validateRecord(await readJson(requestRecord)); }
      catch (error) {
        const problem = `${path.basename(requestRecord)} cannot be read (${errorMessage(error)})`;
        if (offline) await warn(`${problem}; the offline rebuild leaves out the evolved values it holds.`);
        else blocked = problem;
      }
    }
    if (blocked) {
      await warn(`${blocked}; no request is made and ${path.basename(out)} is kept until it is fixed.`);
      return false;
    }
    const saveRecord = () => writeFileAtomic(requestRecord, formatRecord(record));
    const answered: string[] = [];
    /** Requests one page, spaced from the end of the last, and records a refusal or wait before anything else happens. */
    const ask = async (url: string, skillPage: boolean): Promise<Answer> => {
      await throttle.wait();
      const answer = await request(url, skillPage);
      throttle.hold();
      const at = new Date(now()).toISOString();
      answered.push(answer.kind);
      if (answer.kind === 'refused') {
        record.refusal = { at, url, reason: answer.reason, ...(answer.retryAfter ? { retryAfter: answer.retryAfter } : {}) };
        await saveRecord();
        await warn(`${answer.reason} at ${url}. No request to umamusu.wiki is made until someone has checked this and removed the refusal from ${path.basename(requestRecord)}.`);
      } else if (answer.kind === 'wait') {
        record.wait = { until: answer.until, at, url, reason: answer.reason, ...(answer.retryAfter ? { retryAfter: answer.retryAfter } : {}) };
        await saveRecord();
        await warn(`${answer.reason} at ${url}; no request is made before ${answer.until}.`);
      } else if (record.wait) {
        delete record.wait;
        await saveRecord();
      }
      return answer;
    };
    /** Records a page that answered but cannot be read: the importer needs a look before the next request. */
    const unreadable = async (url: string, error: unknown) => {
      const reason = `the page changed shape (${errorMessage(error)})`;
      record.refusal = { at: new Date(now()).toISOString(), url, reason };
      await saveRecord();
      await warn(`${reason} at ${url}. No request to umamusu.wiki is made until someone has checked this and removed the refusal from ${path.basename(requestRecord)}.`);
    };
    const saveCache = (next: WikiCache) => { cache = validateCache(next); return writeJson(cacheFile, next); };
    const pendingInCache = Object.keys(record.pending ?? {}).filter((id) => cache?.evolved[id]);
    if (pendingInCache.length) {
      for (const id of pendingInCache) delete record.pending![id];
      await saveRecord();
    }

    let stopped = offline;
    if (offline) log('Skill ratings: offline, using the cached values.');
    else if (record.refusal) {
      await warn(`umamusu.wiki stopped requests on ${record.refusal.at} (${record.refusal.reason}); none is made until someone has checked it and removed the refusal from ${path.basename(requestRecord)}.`);
      stopped = true;
    } else if (record.wait && Date.parse(record.wait.until) > now()) {
      log(`Skill ratings: waiting until ${record.wait.until} after ${record.wait.reason}; no request to umamusu.wiki.`);
      stopped = true;
    }

    let listHtml: string | undefined, listAt: string | undefined;
    if (listPage) {
      listHtml = await readFile(listPage, 'utf8');
      listAt = (await stat(listPage)).mtime.toISOString();
    } else if (!stopped) {
      const answer = await ask(UMAMUSU_WIKI.listPage, false);
      if (answer.kind === 'page') { listHtml = answer.html; listAt = new Date(now()).toISOString(); }
      else stopped = true;
    }
    if (listHtml !== undefined) {
      let fresh: Record<string, WikiRating> | undefined;
      try { fresh = parseSkillList(listHtml); }
      catch (error) {
        if (listPage) await warn(`${listPage} cannot be read as the list of skills (${errorMessage(error)}).`);
        else { await unreadable(UMAMUSU_WIKI.listPage, error); stopped = true; }
      }
      if (fresh && cache && Date.parse(listAt!) < Date.parse(cache.fetchedAt)) {
        await warn(`${listPage} is from ${listAt}, older than the cached list of ${cache.fetchedAt}; the cached list is kept.`);
      } else if (fresh) {
        const change = listChange(cache?.ratings, fresh);
        if (change && !acceptChanges) await warn(`The new list of skills is not used: ${change}. Check it, then run with --accept-changes to take it.`);
        else await saveCache({ source: UMAMUSU_WIKI.listPage, license: UMAMUSU_WIKI.license, fetchedAt: listAt!, ratings: fresh, evolved: cache?.evolved ?? {} });
      }
    }

    const unbuilt = Object.entries(record.pending ?? {}).filter(([id]) => !cache?.evolved[id]);
    if (cache && unbuilt.length) await saveCache({ ...cache, evolved: { ...cache.evolved, ...Object.fromEntries(unbuilt) } });

    const skills: Skill[] = await readJson(skillsFile);
    if (cache && !stopped && skillPages > 0) {
      const due = releasedEvolved(skills).filter((s) => !cache!.evolved[s.id]
        && !(record.missing?.[s.id] && now() - Date.parse(record.missing[s.id]!.at) < UMAMUSU_WIKI.missingRecheckMs));
      for (const skill of due.slice(0, skillPages)) {
        const url = UMAMUSU_WIKI.skillPage(String(skill.id));
        const answer = await ask(url, true);
        if (answer.kind === 'missing') {
          record.missing = { ...record.missing, [skill.id]: { at: new Date(now()).toISOString(), reason: answer.reason } };
          await saveRecord();
          await warn(`${skill.name} (${skill.id}): ${answer.reason}; the pass stops here and asks again after ${UMAMUSU_WIKI.missingRecheckMs / 86_400_000} days.`);
          break;
        }
        if (answer.kind !== 'page') break;
        let page: Omit<WikiEvolved, 'fetchedAt'>;
        try { page = parseSkillPage(answer.html, skill.id); }
        catch (error) { await unreadable(url, error); break; }
        const value: WikiEvolved = { ...page, fetchedAt: new Date(now()).toISOString() };
        record.pending = { ...record.pending, [skill.id]: value };
        if (record.missing) delete record.missing[skill.id];
        await saveRecord();
        await saveCache({ ...cache!, evolved: { ...cache!.evolved, [skill.id]: value } });
      }
      if (due.length > skillPages) log(`Skill ratings: ${due.length - skillPages} evolved skill pages are left for later runs (at most ${skillPages} a run).`);
    }
    if (throttle.count) {
      const counts = [...new Set(answered)].map((kind) => `${answered.filter((k) => k === kind).length} ${kind}`).join(', ');
      log(`Skill ratings: ${throttle.count} request${throttle.count === 1 ? '' : 's'} to umamusu.wiki (${counts}).`);
    }

    if (!cache) { await warn(`No cached values from umamusu.wiki; kept ${path.basename(out)} as it is.`); return false; }
    const built = buildRatings(cache, skills, await readJson(rawSkillsFile));
    const previous = Object.keys((await readJsonOr<{ ratings?: object }>(out, {})).ratings ?? {}).length;
    const count = Object.keys(built.ratings).length;
    if (count < previous * MIN_KEPT_SHARE && !acceptChanges) {
      await warn(`The cached values rate ${count} skills against ${previous} in ${path.basename(out)}, fewer than ${MIN_KEPT_SHARE * 100}%; kept it as it is. Check them, then run with --accept-changes to take them.`);
      return false;
    }
    await writeJson(out, built);
    const rated = skills.filter((s) => built.ratings[s.id]);
    const kinds = [['normal', isNormal], ['gold', isGold], ['evolved', isEvolved]] as const;
    log(`Skill ratings: ${count} skills rated (${kinds.map(([kind, is]) => `${rated.filter(is).length} ${kind}`).join(', ')}, ${rated.filter((s) => !isNormalOrGold(s) && !isEvolved(s)).length} other); ${Object.keys(built.missing).length} released normal, gold or evolved skills without a value.`);
    return true;
  } finally {
    await throttle.settle();
    await release();
  }
}

const USAGE = `Usage: node scripts/fetch-skill-ratings.ts [--offline] [--list-page <saved.html>] [--skill-pages <n>] [--accept-changes]
--offline           makes no request and rebuilds the ratings from the cache.
--list-page <file>  reads a saved copy of ${UMAMUSU_WIKI.listPage} instead of requesting it.
--skill-pages <n>   how many evolved skill pages this run may request: ${UMAMUSU_WIKI.skillPagesPerRun} by default, at most ${UMAMUSU_WIKI.maxSkillPagesPerRun}.
--accept-changes    takes a list of skills, or a build, that drops or changes many of the current values.`;

export function parseArgs(argv: string[]): RefreshOptions & { help?: boolean } {
  const options: RefreshOptions & { help?: boolean } = {};
  const usage = 'Run with --help for the options.';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = () => { const v = argv[++i]; if (v === undefined || v.startsWith('--')) throw new Error(`${arg} needs a value. ${usage}`); return v; };
    if (arg === '--help') options.help = true;
    else if (arg === '--offline') options.offline = true;
    else if (arg === '--accept-changes') options.acceptChanges = true;
    else if (arg === '--list-page') options.listPage = value();
    else if (arg === '--skill-pages') {
      const v = value();
      if (!/^\d+$/.test(v)) throw new Error(`--skill-pages takes a whole number. ${usage}`);
      options.skillPages = Number(v);
    } else throw new Error(`Unknown option ${arg}. ${usage}`);
  }
  checkOptions(options);
  return options;
}

if (import.meta.main) {
  const { help, ...options } = parseArgs(process.argv.slice(2));
  if (help) console.log(USAGE);
  else await refreshSkillRatings(options);
}
