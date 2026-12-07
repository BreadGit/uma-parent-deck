// Rebuilds data/skill-ratings.json from umamusu.wiki, which publishes the game database's skill_data.grade_value: the
// list of skills for normal, gold and unique skills, and each evolved skill's own page. Load policy: UMAMUSU_WIKI in
// source-request.ts. The values read are cached in data/raw/umamusu-wiki-skills.json; requests/umamusu-wiki.json records
// a refusal, which stops every request to the wiki until someone removes it, a wait, evolved skill pages read whose
// values the cache does not hold yet, and evolved skills whose page is missing, skipped for a while. Every request goes
// through the wiki's host (source-host.ts).

import { appendFile, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { UMAMUSU_WIKI, between, contentCodings, decodeEntities, headerValues, isBotCheck, longestRetryAfter, requestOnce, withoutBetween,
  withoutComments, withoutScripts, withoutTags, type Clock, type Transport } from './source-request.ts';
import { combineStops, commandText, isDate, isText, openHost, summaryText, validateStops, type Answer, type Outcome, type Stops } from './source-host.ts';
import { exists, readJson, readJsonOr, writeJson } from './json-file.ts';
import { errorMessage, isEvolved, isGameIdKey, isGold, isNormal, isNormalOrGold, isPlainObject, type Skill } from '../src/types.ts';

/** Japanese skill names compared up to Unicode compatibility forms, the large circles and the wave dash's two encodings. */
export const normalizeName = (name: string) => name.normalize('NFKC').replace(/[◯〇]/g, '○').replace(/〜/g, '~');

/** Text of an HTML fragment: tags removed and entities decoded. An entity it does not know is an error. */
export function htmlText(fragment: string): string {
  return decodeEntities(withoutTags(fragment), (entity) => { throw new Error(`Unknown HTML entity ${entity}`); }).trim();
}

/** A skill's evaluation points and Japanese name as the wiki gives them. */
export interface WikiRating { base: number; nameJp: string }
/** An evolved skill's page: its points, Japanese name, the skill it evolves from, and when the page was read. */
export interface WikiEvolved extends WikiRating { evolvesFrom: number; fetchedAt: string }
/** Released evolved skills by id, with the Japanese name and the skill each evolves from as GameTora gives them. */
export type Roster = Map<string, { nameJp?: string | null; evolvesFrom?: number }>;

/** Evaluation points outside this range are not taken from a page. */
export const RATING_RANGE = { min: -1000, max: 1000 } as const;
export const isRating = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= RATING_RANGE.min && (value as number) <= RATING_RANGE.max;
/** Whether two evolved values agree, whenever each was read. */
export const sameValue = (a: WikiEvolved, b: WikiEvolved) => a.base === b.base && a.nameJp === b.nameJp && a.evolvesFrom === b.evolvesFrom;

/**
 * Why a rating entry cannot be used, or null: the id and every field are checked, and with `roster` an evolved entry
 * must also be a released evolved skill with GameTora's Japanese name and parent. Every value read, recorded or cached
 * passes here.
 */
export function entryProblem(id: string, entry: unknown, kind: 'list' | 'evolved', roster?: Roster): string | null {
  const fields = kind === 'list' ? ['base', 'nameJp'] : ['base', 'nameJp', 'evolvesFrom', 'fetchedAt'];
  if (!isGameIdKey(id)) return `${JSON.stringify(id)} is not a skill id`;
  if (!isPlainObject(entry) || Object.keys(entry).length !== fields.length || !fields.every((f) => Object.hasOwn(entry, f))) {
    return `skill ${id} does not have exactly the fields ${fields.join(', ')}`;
  }
  if (!isRating(entry.base)) return `skill ${id}: the evaluation value ${JSON.stringify(entry.base)} is not a whole number from ${RATING_RANGE.min} to ${RATING_RANGE.max}`;
  if (!isText(entry.nameJp) || entry.nameJp.trim() !== entry.nameJp) return `skill ${id}: the Japanese name ${JSON.stringify(entry.nameJp)} is empty or padded`;
  if (kind === 'list') return null;
  if (typeof entry.evolvesFrom !== 'number' || !isGameIdKey(String(entry.evolvesFrom))) return `skill ${id}: ${JSON.stringify(entry.evolvesFrom)} is not a skill id to evolve from`;
  if (!isDate(entry.fetchedAt)) return `skill ${id}: ${JSON.stringify(entry.fetchedAt)} is not a date`;
  if (!roster) return null;
  const skill = roster.get(id);
  if (!skill) return `skill ${id} is not a released evolved skill`;
  const differs = mismatch(entry as unknown as WikiEvolved, skill.nameJp, skill.evolvesFrom);
  return differs && `skill ${id}: ${differs}`;
}
/** How a wiki value differs from GameTora's skill, or null; `evolvesFrom` is compared only for an evolved value. */
function mismatch(wiki: WikiRating & { evolvesFrom?: number }, nameJp: string | null | undefined, evolvesFrom?: number): string | null {
  if (!nameJp || normalizeName(wiki.nameJp) !== normalizeName(nameJp)) return `the wiki names it ${wiki.nameJp}, GameTora ${nameJp ?? 'nothing'}`;
  if (wiki.evolvesFrom !== undefined && wiki.evolvesFrom !== evolvesFrom) return `the wiki has it evolve from skill ${wiki.evolvesFrom}, GameTora from ${evolvesFrom ?? 'none'}`;
  return null;
}
function checkEntries<T>(value: unknown, what: string, kind: 'list' | 'evolved'): Record<string, T> {
  if (!isPlainObject(value)) throw new Error(`${what} is not an object`);
  for (const [id, entry] of Object.entries(value)) {
    const problem = entryProblem(id, entry, kind);
    if (problem) throw new Error(`unfamiliar ${what} entry: ${problem}`);
  }
  return value as Record<string, T>;
}

/** A skill name from its HTML; an empty one means the page's layout is not the one the parser knows. */
function skillName(fragment: string): string {
  const name = htmlText(fragment);
  if (!name) throw new Error('a skill name is empty');
  return name;
}

const LICENSE_LINK = `href="${UMAMUSU_WIKI.licenseUrl}"`;
/** The page without its comments, once it is known to be the named wiki page, whole and not a bot check. */
function namedPage(html: string, pageName: string): string {
  if (isBotCheck(html)) throw new Error('the page carries a bot check');
  const page = withoutComments(html);
  if (!/<\/html>\s*$/.test(page)) throw new Error('the page does not end');
  const names = [...page.matchAll(/"wgPageName":"([^"]*)"/g)].map((m) => m[1]);
  if (names.length !== 1 || names[0] !== pageName) throw new Error(`the page is not ${pageName} (it names ${names.join(', ') || 'no page'})`);
  return page;
}
/** The named wiki page without its comments, scripts and styles, once it is known to be whole and to link its licence. */
function wikiPage(html: string, pageName: string): string {
  const page = namedPage(html, pageName);
  if (!page.includes(LICENSE_LINK)) throw new Error(`the page no longer links its licence, ${UMAMUSU_WIKI.license}`);
  return withoutScripts(page);
}
/** Checks that an answer is the wiki's own page saying that the evolved skill's page does not exist. */
export function parseMissingSkillPage(html: string, id: number): void {
  const page = namedPage(html, `${UMAMUSU_WIKI.skillPageName}${id}`);
  const articles = [...page.matchAll(/"wgArticleId":(\d+)/g)].map((m) => m[1]);
  if (articles.length !== 1 || articles[0] !== '0') throw new Error('the page is not marked as one that does not exist');
  if (!/\bclass="noarticletext\b/.test(page)) throw new Error('the page does not say that it has no text');
}

function rating(text: string): number {
  if (!/^-?\d+$/.test(text) || !isRating(Number(text))) throw new Error(`the evaluation value ${text} is not a whole number from ${RATING_RANGE.min} to ${RATING_RANGE.max}`);
  return Number(text);
}

const TABLE_HEADER = '<table class="wikitable sortable mw-collapsible"><tbody><tr><th>Icon</th><th>Skill Names</th><th>Description</th><th>Skill Points</th><th>Eval. Points</th><th>Point Ratio</th></tr>';
/** Each skill link in a fragment as [id, link text]. Linear time. */
const skillLinks = (fragment: string) => between(fragment, '<a href="/Game:Skills/', '</a>')
  .map((piece) => /^(\d+)" title="Game:Skills\/\1">([\s\S]*)$/.exec(piece)).filter((m) => m !== null);
const countSkillLinks = (html: string) => html.match(/\bhref\s*=\s*["']?\/Game:Skills\//gi)?.length ?? 0;

/**
 * The evaluation points of every row of the wiki's list of skills, by skill id. Every table must have the known
 * columns and every row a single skill link and a whole number of points; a skill listed twice must agree. The
 * "Skill Points" column is the cost of the whole upgrade path, not the skill's own, and is not read.
 */
export function parseSkillList(html: string): Record<string, WikiRating> {
  const page = wikiPage(html, UMAMUSU_WIKI.listPageName);
  const tables = page.split('<table').slice(1).map((t) => `<table${t}`);
  if (!tables.length) throw new Error('the page has no skill table');
  const out: Record<string, WikiRating> = {};
  for (const table of tables) {
    if (!table.startsWith(TABLE_HEADER)) throw new Error(`unfamiliar table ${JSON.stringify(table.slice(0, 200))}`);
    if (table.indexOf('</tbody></table>') < 0) throw new Error('a skill table does not end');
    const body = table.slice(TABLE_HEADER.length, table.indexOf('</tbody></table>'));
    const rows = body.split('</tr>').slice(0, -1);
    if (body.split('</tr>').at(-1) !== '') throw new Error('a skill table has text after its last row');
    if (!rows.length) throw new Error('a skill table has no rows');
    for (const row of rows) {
      if (!row.startsWith('<tr><td>') || !row.endsWith('</td>')) throw new Error(`unfamiliar row ${JSON.stringify(row.slice(0, 200))}`);
      const cells = row.slice('<tr><td>'.length, -'</td>'.length).split('</td><td>');
      const links = skillLinks(cells[1] ?? '');
      if (cells.length !== 6 || links.length !== 1 || countSkillLinks(row) !== 1 || !/^-?\d+$/.test(cells[4]!)) throw new Error(`unfamiliar row ${JSON.stringify(row.slice(0, 300))}`);
      const id = links[0]![1]!;
      const jp = between(cells[1]!, '<i>', '</i>');
      if (jp.length > 1) throw new Error(`skill ${id} has more than one Japanese name`);
      const value = { base: rating(cells[4]!), nameJp: skillName(jp[0] ?? links[0]![2]!) };
      const problem = entryProblem(id, value, 'list');
      if (problem) throw new Error(problem);
      const seen = out[id];
      if (seen && (seen.base !== value.base || seen.nameJp !== value.nameJp)) throw new Error(`skill ${id} is listed twice with different values`);
      Object.defineProperty(out, id, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return out;
}

const INFO_TABLE_START = /^\s*<table class="wikitable uma-theme">\s*<caption>Skill Info<\/caption>\s*<tbody>/;
/** A row's heading and cell: `<tr><th>…</th><td>…</td>` and nothing else but spaces, or null. Linear time. */
function rowCells(part: string): [string, string] | null {
  const open = /^\s*<tr>\s*<th>/.exec(part);
  const headEnd = open ? part.indexOf('</th>', open[0].length) : -1;
  if (!open || headEnd < 0) return null;
  const rest = part.slice(headEnd + '</th>'.length).trimEnd();
  const cell = /^\s*<td>/.exec(rest);
  if (!cell || !rest.endsWith('</td>') || rest.length < cell[0].length + '</td>'.length) return null;
  return [part.slice(open[0].length, headEnd), rest.slice(cell[0].length, -'</td>'.length)];
}
/** The cells of an evolved skill page's info table by row heading. The table and each row must be closed. */
function infoRows(page: string): Map<string, string> {
  const tables = between(page, '<div class="skill-info-container">', '</tbody></table>').filter((piece) => INFO_TABLE_START.test(piece));
  if (tables.length !== 1) throw new Error('the page does not have one complete skill info table');
  const parts = tables[0]!.replace(INFO_TABLE_START, '').split('</tr>');
  if (parts.pop()!.trim()) throw new Error('the skill info table has text after its last row');
  const rows = new Map<string, string>();
  for (const part of parts) {
    const row = rowCells(part);
    if (!row || /<\/?t[dhr][\s>]/.test(row[0] + row[1])) throw new Error(`unfamiliar skill info row ${JSON.stringify(part.slice(0, 200))}`);
    const heading = htmlText(withoutBetween(row[0], '<span class="text">', '</span>'));
    if (rows.has(heading)) throw new Error(`the skill info table has two ${heading} rows`);
    rows.set(heading, row[1]);
  }
  return rows;
}

/**
 * An evolved skill's page, read at `fetchedAt`: its one visible evaluation value, Japanese name and the one skill it
 * evolves from. With `roster`, the entry must also match GameTora's skill (entryProblem).
 */
export function parseSkillPage(html: string, id: number, fetchedAt: string, roster?: Roster): WikiEvolved {
  const page = wikiPage(html, `${UMAMUSU_WIKI.skillPageName}${id}`);
  const header = between(page, '<div class="skill-page-header">', '<div class="skill-info-container">')[0];
  if (!header) throw new Error('the page has no skill header');
  const italic = between(header, '<i>', '</i>'), bold = between(header, '<p><b>', '</b>')[0];
  if (italic.length > 1) throw new Error('the skill header has more than one Japanese name');
  const rows = infoRows(page);
  const pointsCell = rows.get('Evaluation Points') ?? '';
  const points = /^<b>(-?\d+)<\/b>(?:\s|$)/.exec(pointsCell);
  if (!points || (pointsCell.match(/<(?:b|strong)[\s>]/gi)?.length ?? 0) !== 1) throw new Error('the page does not show one evaluation value');
  const fromCell = rows.get('Evolves From') ?? '';
  const from = [...fromCell.matchAll(/<a href="\/Game:Skills\/(\d+)" title="Game:Skills\/\1">[^<]+<\/a>/g)];
  if (from.length !== 1 || countSkillLinks(fromCell) !== 1) throw new Error('the page does not name one skill it evolves from');
  if (!isGameIdKey(from[0]![1]!)) throw new Error(`${from[0]![1]} is not a skill id`);
  const entry = { base: rating(points[1]!), nameJp: skillName(italic[0] ?? bold ?? ''), evolvesFrom: Number(from[0]![1]), fetchedAt };
  const problem = entryProblem(String(id), entry, 'evolved', roster);
  if (problem) throw new Error(problem);
  return entry;
}

/**
 * What one wiki answer allows. No answer or a server error waits at least UMAMUSU_WIKI.backoffMs, and a server error
 * that is also refused keeps that wait; a whole HTTP 200 is a page to read, and a whole HTTP 404 is `missing` where
 * `allowMissing`; anything else is a refusal. Any Retry-After also stops requests until its time.
 */
export function classifyWiki(answer: Answer, now: number, { allowMissing = false }: { allowMissing?: boolean } = {}): Outcome {
  if ('noAnswer' in answer) return { kind: 'wait', why: `the request had no answer (${answer.noAnswer})`, detail: 'no answer', until: now + UMAMUSU_WIKI.backoffMs };
  const { head, body } = answer;
  const retryAfter = headerValues(head, 'retry-after');
  const detail = [`HTTP ${head.status}`, ...retryAfter.map((v) => `Retry-After ${v}`), ...headerValues(head, 'location').map((v) => `to ${v}`)].join(', ');
  const base = { detail, ...(retryAfter.length ? { retryAfter: retryAfter.join(', ') } : {}) };
  const asked = longestRetryAfter(head, now);
  if (asked === null) return { kind: 'refused', why: 'the wiki asked to wait for a time that cannot be read or recorded', ...base };
  const serverError = head.status >= 500 && head.status <= 599;
  const until = serverError ? Math.max(now + UMAMUSU_WIKI.backoffMs, asked ?? 0) : asked;
  const timed = until === undefined ? base : { ...base, until };
  const refused = (why: string): Outcome => ({ kind: 'refused', why, ...timed });
  if (headerValues(head, 'cf-mitigated').length) return refused('the wiki answered with a bot check');
  const codings = contentCodings(head);
  if (codings.length) return refused(`the wiki sent an encoded answer (${codings.join(', ')}) though none was asked for`);
  if (body && isBotCheck(body.bytes.toString('utf8'))) return refused('the wiki answered with a bot check');
  const whole = !body || body.complete;
  if (head.status === 200) return whole ? { kind: 'page', why: 'the wiki served the page', ...timed } : refused(`the page was not read to the end: ${body!.problem}`);
  if (serverError) return { kind: 'wait', why: 'the wiki had a server error', ...timed };
  if (head.status === 404 && allowMissing) return whole ? { kind: 'missing', why: 'the wiki has no such page', ...timed } : refused(`the page was not read to the end: ${body!.problem}`);
  return refused([401, 403, 429].includes(head.status) ? 'the wiki refused the request' : 'the wiki did not serve the page');
}

/** The values read from the wiki: the list of skills, as of `fetchedAt`, and each evolved skill page read. */
export interface WikiCache { source: string; license: string; fetchedAt: string; ratings: Record<string, WikiRating>; evolved: Record<string, WikiEvolved> }
export function validateCache(value: unknown): WikiCache {
  if (!isPlainObject(value) || value.source !== UMAMUSU_WIKI.listPage || value.license !== UMAMUSU_WIKI.license || !isDate(value.fetchedAt)) {
    throw new Error(`expected the source ${UMAMUSU_WIKI.listPage}, the licence ${UMAMUSU_WIKI.license} and a fetchedAt date`);
  }
  const ratings = checkEntries<WikiRating>(value.ratings, 'list', 'list');
  if (!Object.keys(ratings).length) throw new Error('the list has no skills');
  checkEntries<WikiEvolved>(value.evolved, 'evolved skill', 'evolved');
  if (Object.keys(value).length !== 5) throw new Error('unexpected fields');
  return value as unknown as WikiCache;
}

/**
 * The wiki's request record: its stops (source-host.ts), `pending` evolved skill pages read whose values the cache does
 * not hold yet, so they are not asked again, and `skipped` evolved skills whose page is missing, not asked before `until`.
 */
export interface RequestRecord extends Stops {
  pending?: Record<string, WikiEvolved>;
  skipped?: Record<string, { at: string; until: string }>;
}
export function validateRecord(value: unknown): RequestRecord {
  const record = validateStops<RequestRecord>(value, ['pending', 'skipped']);
  if (record.pending !== undefined) checkEntries(record.pending, 'pending evolved skill', 'evolved');
  if (record.skipped !== undefined) {
    if (!isPlainObject(record.skipped)) throw new Error('skipped is not an object');
    for (const [id, entry] of Object.entries(record.skipped)) {
      if (!isGameIdKey(id) || !isPlainObject(entry) || Object.keys(entry).length !== 2 || !isDate(entry.at) || !isDate(entry.until)) {
        throw new Error(`unfamiliar skipped evolved skill entry ${JSON.stringify(id)}`);
      }
    }
  }
  return record;
}
/** The record without pending values `cached` holds and without skips that ended by `now` or whose value `cached` holds. */
export function pruneRecord(record: RequestRecord, cached: Record<string, WikiEvolved>, now: number): RequestRecord {
  const pending = Object.fromEntries(Object.entries(record.pending ?? {}).filter(([id, entry]) => !cached[id] || !sameValue(cached[id], entry)));
  const skipped = Object.fromEntries(Object.entries(record.skipped ?? {}).filter(([id, skip]) => !cached[id] && Date.parse(skip.until) > now));
  return { ...record, pending, skipped };
}
/**
 * Two records combined, for a push onto main: both records' stops, every pending value `cached` does not hold, and every
 * skip with its later end. A pending value the two hold differently is a conflict: main's is kept and the conflict
 * reported.
 */
export function mergeRecords(run: RequestRecord, main: RequestRecord, cached: Record<string, WikiEvolved> = {}): { record: RequestRecord; conflicts: string[] } {
  const ours = pruneRecord(run, cached, -Infinity), theirs = pruneRecord(main, cached, -Infinity);
  const conflicts = Object.keys(ours.pending!).filter((id) => theirs.pending![id] && !sameValue(ours.pending![id]!, theirs.pending![id]!))
    .map((id) => `pending skill ${id}: this run read ${describe(ours.pending![id]!)}, main holds ${describe(theirs.pending![id]!)}; main's is kept`);
  const skipped = { ...ours.skipped };
  for (const [id, skip] of Object.entries(theirs.skipped!)) if (!skipped[id] || Date.parse(skip.until) > Date.parse(skipped[id].until)) skipped[id] = skip;
  return { record: { ...combineStops(run, main), pending: { ...ours.pending, ...theirs.pending }, skipped }, conflicts };
}
const describe = (entry: WikiEvolved) => `${entry.base}, ${entry.nameJp}, from ${entry.evolvesFrom}`;

/** Released skills by kind: the ones a trainee can buy, and the evolved ones, each wiki page of which is read once. */
export const isBuyable = (s: Skill) => !s.unreleasedEn && isNormalOrGold(s) && s.cost !== null && s.cost > 0;

/** The fields of GameTora's raw skill rows that the build reads: an evolved skill names the skill it evolves from. */
interface RawSkill { id: number; pre_evo?: { old?: number } }
export function evolvedRoster(skills: Skill[], rawSkills: RawSkill[]): Roster {
  const parent = new Map(rawSkills.map((s) => [s.id, s.pre_evo?.old]));
  return new Map(skills.filter((s) => !s.unreleasedEn && isEvolved(s)).sort((a, b) => a.id - b.id)
    .map((s) => [String(s.id), { nameJp: s.nameJp, evolvesFrom: parent.get(s.id) }]));
}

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
    const reason = !wiki ? (isEvolved(skill) ? 'its wiki page has not been read yet' : 'the wiki\'s list of skills does not have it')
      : mismatch(wiki, skill.nameJp, evolvesFrom.get(skill.id));
    if (!reason) ratings[skill.id] = { base: wiki!.base, nameJp: skill.nameJp! };
    else if (isNormalOrGold(skill) || isEvolved(skill)) missing[skill.id] = { name: skill.name, reason };
  }
  return { source: UMAMUSU_WIKI.listPage, evolvedSource: `${UMAMUSU_WIKI.skillPageBase}{id}`, license: UMAMUSU_WIKI.license,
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
export const REQUEST_RECORD = path.join(ROOT, 'requests', 'umamusu-wiki.json');
const SKILLS = path.join(ROOT, 'data', 'skills.json'), RAW_SKILLS = path.join(ROOT, 'data', 'raw', 'skills.json');

export interface RefreshOptions {
  offline?: boolean;
  /** A saved copy of the list of skills, read in place of a request. */
  listPage?: string;
  /** How many evolved skill pages this run may request, at most UMAMUSU_WIKI.skillPagesPerRun. */
  skillPages?: number;
  acceptChanges?: boolean;
  cache?: string;
  requestRecord?: string;
  out?: string;
  skillsFile?: string;
  rawSkillsFile?: string;
  request?: Transport;
  /** Wall time, for the dates recorded. */
  now?: () => number;
  /** The monotonic clock that spaces requests. */
  clock?: Clock;
  log?: (message: string) => void;
  warn?: (message: string) => unknown;
}

async function warnOnConsole(message: string) {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning title=Skill ratings::${commandText(message)}` : `Warning: ${message}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `**Skill ratings:** ${summaryText(message)}\n\n`);
}

/** Checks the options of every entry point, so a call from code is held to the same limits as the command line. */
export function checkOptions({ offline, listPage, skillPages, acceptChanges }: Pick<RefreshOptions, 'offline' | 'listPage' | 'skillPages' | 'acceptChanges'>) {
  if (offline !== undefined && typeof offline !== 'boolean') throw new Error('offline must be true or false');
  if (acceptChanges !== undefined && typeof acceptChanges !== 'boolean') throw new Error('acceptChanges must be true or false');
  if (listPage !== undefined && !isText(listPage)) throw new Error('listPage must name a file');
  if (skillPages !== undefined && (!Number.isSafeInteger(skillPages) || skillPages < 0 || skillPages > UMAMUSU_WIKI.skillPagesPerRun)) {
    throw new Error(`skillPages must be a whole number from 0 to ${UMAMUSU_WIKI.skillPagesPerRun}`);
  }
  if (offline && skillPages) throw new Error('offline makes no requests, so it takes no skillPages');
}

/** Why the record's pending values cannot be used, or null: each the cache does not hold must pass entryProblem and not differ from the cache. */
function pendingProblem(record: RequestRecord, cache: WikiCache | undefined, roster: Roster): string | null {
  for (const [id, entry] of Object.entries(record.pending ?? {})) {
    const cached = cache?.evolved[id];
    if (cached && sameValue(cached, entry)) continue;
    const problem = entryProblem(id, entry, 'evolved', roster);
    if (problem) return `its pending ${problem}`;
    if (cached) return `its pending skill ${id} (${entry.base}, ${entry.nameJp}, from ${entry.evolvesFrom}) differs from the cache's (${cached.base}, ${cached.nameJp}, from ${cached.evolvesFrom})`;
  }
  return null;
}

/**
 * Why the files a refresh reads before its first request stop every request to the wiki though `record` holds no stop,
 * or null: a cache that cannot be read, or a pending value that fails pendingProblem. The refresh makes the same checks.
 */
export async function storedProblem(record: RequestRecord, { cache: cacheFile = CACHE, skillsFile = SKILLS, rawSkillsFile = RAW_SKILLS }:
  Pick<RefreshOptions, 'cache' | 'skillsFile' | 'rawSkillsFile'> = {}): Promise<string | null> {
  let cache: WikiCache | undefined;
  if (await exists(cacheFile)) {
    try { cache = validateCache(await readJson(cacheFile)); }
    catch (error) { return `${path.basename(cacheFile)} cannot be read (${errorMessage(error)})`; }
  }
  if (!Object.keys(record.pending ?? {}).length) return null;
  const problem = pendingProblem(record, cache, evolvedRoster(await readJson(skillsFile), await readJson(rawSkillsFile)));
  return problem && `${path.basename(REQUEST_RECORD)} cannot be used (${problem})`;
}

/**
 * Reads the list of skills, from a saved copy or one request, then requests up to `skillPages` evolved skill pages the
 * cache has no value for and the record does not skip, and rebuilds the ratings from the cache. Every request goes
 * through the wiki's host, which records each answer before the next request. Returns whether the ratings file was
 * written.
 */
export async function refreshSkillRatings(options: RefreshOptions = {}): Promise<boolean> {
  checkOptions(options);
  const { offline = false, listPage, skillPages = offline ? 0 : UMAMUSU_WIKI.skillPagesPerRun, acceptChanges = false,
    cache: cacheFile = CACHE, requestRecord = REQUEST_RECORD, out = path.join(ROOT, 'data', 'skill-ratings.json'),
    skillsFile = SKILLS, rawSkillsFile = RAW_SKILLS, now = Date.now, clock, log = console.log, warn = warnOnConsole } = options;
  const skills: Skill[] = await readJson(skillsFile), rawSkills: RawSkill[] = await readJson(rawSkillsFile);
  const roster = evolvedRoster(skills, rawSkills);
  let cache: WikiCache | undefined, blocked: string | undefined;
  if (await exists(cacheFile)) {
    try { cache = validateCache(await readJson(cacheFile)); }
    catch (error) { blocked = `${path.basename(cacheFile)} cannot be read (${errorMessage(error)})`; }
  }
  const wiki = await openHost<RequestRecord>({
    name: 'umamusu.wiki', recordFile: requestRecord, delayMs: UMAMUSU_WIKI.delayMs, backoffMs: UMAMUSU_WIKI.backoffMs, cap: 1 + skillPages,
    transport: options.request ?? ((url, onHead) => requestOnce(url, UMAMUSU_WIKI, onHead)), now, clock,
    readRecord: (value) => {
      const record = validateRecord(value);
      const problem = pendingProblem(record, cache, roster);
      if (problem) throw new Error(problem);
      return record;
    },
  });
  try {
    if (blocked) {
      await warn(`${blocked}; no request is made and ${path.basename(out)} is kept until it is fixed.`);
      return false;
    }
    if (wiki.unusable) await warn(`${wiki.unusable}; ${offline ? 'the offline rebuild' : 'no request is made, and the rebuild from the cache'} leaves out the evolved values it holds.`);
    else wiki.record = pruneRecord(wiki.record, cache?.evolved ?? {}, now());
    const record = (): RequestRecord => (wiki.unusable ? {} : wiki.record);

    const answered: string[] = [];
    /** Requests one page through the host and reports what it allows. Returns what `read` returned, and whether another request may follow. */
    const ask = async <T>(url: string, read: (html: string, outcome: Outcome) => T, allowMissing = false): Promise<{ value?: T; more: boolean }> => {
      const { outcome, value } = await wiki.send(url, (answer, at) => classifyWiki(answer, at, { allowMissing }), (bytes, o) => read(bytes.toString('utf8'), o));
      answered.push(outcome.kind);
      const until = outcome.until === undefined ? '' : ` No request is made before ${new Date(outcome.until).toISOString()}.`;
      if (outcome.kind === 'refused') {
        await warn(`${outcome.why} (${outcome.detail}) at ${url}. No request to umamusu.wiki is made until someone has checked this and removed the refusal from ${path.basename(requestRecord)}.${until}`);
      } else if (until) await warn(`${outcome.why} (${outcome.detail}) at ${url}.${until}`);
      return { value, more: wiki.stop === undefined };
    };
    const saveCache = (next: WikiCache) => { cache = validateCache(next); return writeJson(cacheFile, next); };

    let stopped = offline;
    const { refusal, wait } = record();
    if (offline) log('Skill ratings: offline, using the cached values.');
    else if (wiki.unusable) stopped = true;
    else if (refusal) {
      await warn(`umamusu.wiki stopped requests on ${refusal.at} (${refusal.reason}); none is made until someone has checked it and removed the refusal from ${path.basename(requestRecord)}.`);
      stopped = true;
    } else if (wiki.stop) {
      log(`Skill ratings: waiting until ${wait!.until} after ${wait!.reason}; no request to umamusu.wiki.`);
      stopped = true;
    }

    let fresh: Record<string, WikiRating> | undefined, listAt: string | undefined;
    if (listPage) {
      try { fresh = parseSkillList(await readFile(listPage, 'utf8')); }
      catch (error) { await warn(`${listPage} cannot be read as the list of skills (${errorMessage(error)}).`); }
      listAt = (await stat(listPage)).mtime.toISOString();
    } else if (!stopped) {
      const answer = await ask(UMAMUSU_WIKI.listPage, parseSkillList);
      fresh = answer.value;
      listAt = new Date(now()).toISOString();
      stopped = !answer.more;
    }
    if (fresh && cache && listPage && Date.parse(listAt!) < Date.parse(cache.fetchedAt)) {
      await warn(`${listPage} is from ${listAt}, older than the cached list of ${cache.fetchedAt}; the cached list is kept.`);
    } else if (fresh) {
      const change = listChange(cache?.ratings, fresh);
      if (change && !acceptChanges) await warn(`The new list of skills is not used: ${change}. Check it, then run with --accept-changes to take it.`);
      else await saveCache({ source: UMAMUSU_WIKI.listPage, license: UMAMUSU_WIKI.license, fetchedAt: listAt!, ratings: fresh, evolved: cache?.evolved ?? {} });
    }

    const unbuilt = Object.entries(record().pending ?? {}).filter(([id]) => !cache?.evolved[id]);
    if (cache && unbuilt.length) await saveCache({ ...cache, evolved: { ...cache.evolved, ...Object.fromEntries(unbuilt) } });

    if (cache && !stopped && skillPages > 0) {
      const skipped = record().skipped ?? {};
      const due = [...roster.keys()].filter((id) => !cache!.evolved[id] && !skipped[id]);
      for (const id of due.slice(0, skillPages)) {
        const answer = await ask(UMAMUSU_WIKI.skillPage(id), (html, { kind }) => {
          const at = now();
          if (kind === 'missing') {
            parseMissingSkillPage(html, Number(id));
            const until = new Date(at + UMAMUSU_WIKI.missingSkipMs).toISOString();
            wiki.record = { ...wiki.record, skipped: { ...wiki.record.skipped, [id]: { at: new Date(at).toISOString(), until } } };
            log(`Skill ratings: umamusu.wiki has no page for evolved skill ${id}; it is not asked for before ${until}.`);
            return undefined;
          }
          const entry = parseSkillPage(html, Number(id), new Date(at).toISOString(), roster);
          wiki.record = { ...wiki.record, pending: { ...wiki.record.pending, [id]: entry } };
          return entry;
        }, true);
        if (answer.value) await saveCache({ ...cache, evolved: { ...cache.evolved, [id]: answer.value } });
        if (!answer.more) break;
      }
      if (due.length > skillPages) log(`Skill ratings: ${due.length - skillPages} evolved skill pages are left for later runs (at most ${skillPages} a run).`);
    }
    if (wiki.requests) {
      const counts = [...new Set(answered)].map((kind) => `${answered.filter((k) => k === kind).length} ${kind}`).join(', ');
      log(`Skill ratings: ${wiki.requests} request${wiki.requests === 1 ? '' : 's'} to umamusu.wiki (${counts}).`);
    }

    if (!cache) { await warn(`No cached values from umamusu.wiki; kept ${path.basename(out)} as it is.`); return false; }
    const built = buildRatings(cache, skills, rawSkills);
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
    await wiki.close();
  }
}

const USAGE = `Usage: node scripts/fetch-skill-ratings.ts [--offline] [--list-page <saved.html>] [--skill-pages <n>] [--accept-changes]
--offline           makes no request and rebuilds the ratings from the cache.
--list-page <file>  reads a saved copy of ${UMAMUSU_WIKI.listPage} instead of requesting it.
--skill-pages <n>   how many evolved skill pages this run may request, from 0 to ${UMAMUSU_WIKI.skillPagesPerRun}, the default.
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
