// Rebuilds data/skill-ratings.json from GameWith's evaluation simulator page, whose skill tables are saved in
// data/raw/gamewith-skills.json. Load policy: GAMEWITH in source-request.ts. A failed or refused request, a changed
// page or a large drop in rated skills keeps the saved data and prints a warning; the command still succeeds.
// data/raw/gamewith-requests.json records the last request, which spaces requests a week apart, and a refusal or bot
// check, which stops them until it is removed.
//
// Usage: node scripts/fetch-skill-ratings.ts [--offline | --force]
// --offline makes no request and rebuilds from the saved page.
// --force requests the page even when the last request was recent or a refusal is recorded.
import { appendFile } from 'node:fs/promises';
import path from 'node:path';
import { GAMEWITH, createThrottle, requestSource } from './source-request.ts';
import { exists, readJson, readJsonOr, writeJson } from './json-file.ts';
import { errorMessage, isEvolved, isGold, isNormal, isNormalOrGold, type Skill } from '../src/types.ts';

/** What a bot check or challenge page says in place of the article. */
const BOT_CHECK = /captcha|challenge-platform|cf-chl|just a moment|attention required|access denied|unusual traffic|アクセスが制限/i;

type Literal = string | number | Literal[] | { [key: string]: Literal };

/**
 * Reads one JavaScript array or object literal of strings and numbers starting at `start`, without evaluating it.
 * Anything else, such as an identifier, call or template string, is an error.
 */
export function parseLiteral(text: string, start: number): { value: Literal; end: number } {
  let i = start;
  const fail = (what: string): never => { throw new Error(`${what} at offset ${i}: ${JSON.stringify(text.slice(i, i + 40))}`); };
  const space = () => { while (/\s/.test(text[i] ?? '')) i++; };
  const string = (): string => {
    const quote = text[i++];
    let out = '';
    for (;;) {
      const ch = text[i++] ?? fail('Unterminated string');
      if (ch === quote) return out;
      if (ch !== '\\') { out += ch; continue; }
      const esc = text[i++] ?? fail('Unterminated string');
      if (esc === 'u' || esc === 'x') {
        const hex = text.slice(i, i + (esc === 'u' ? 4 : 2));
        if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== (esc === 'u' ? 4 : 2)) fail('Invalid escape');
        out += String.fromCharCode(parseInt(hex, 16));
        i += hex.length;
      } else if (esc === '\r' || esc === '\n') {
        if (esc === '\r' && text[i] === '\n') i++;
      } else out += ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' } as Record<string, string>)[esc] ?? esc;
    }
  };
  const value = (): Literal => {
    space();
    const ch = text[i];
    if (ch === "'" || ch === '"') return string();
    if (ch === '[') {
      i++;
      const items: Literal[] = [];
      for (;;) {
        space();
        if (text[i] === ']') { i++; return items; }
        items.push(value());
        space();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') fail('Expected , or ]');
      }
    }
    if (ch === '{') {
      i++;
      const obj: Record<string, Literal> = {};
      for (;;) {
        space();
        if (text[i] === '}') { i++; return obj; }
        let key: string;
        if (text[i] === "'" || text[i] === '"') key = string();
        else {
          key = (/^[A-Za-z_$][\w$]*/.exec(text.slice(i, i + 64)) ?? fail('Expected a key'))[0];
          i += key.length;
        }
        space();
        if (text[i++] !== ':') fail('Expected :');
        Object.defineProperty(obj, key, { value: value(), enumerable: true, writable: true, configurable: true });
        space();
        if (text[i] === ',') i++;
        else if (text[i] !== '}') fail('Expected , or }');
      }
    }
    const number = (/^-?\d+(?:\.\d+)?/.exec(text.slice(i, i + 32)) ?? fail('Unsupported value'))[0];
    i += number.length;
    return Number(number);
  };
  const result = value();
  return { value: result, end: i };
}

/** The literal assigned to `window.<name>` in the page. */
export function embeddedData(html: string, name: string): Literal {
  const marker = `window.${name}=`;
  const at = html.indexOf(marker);
  if (at < 0) throw new Error(`The page no longer assigns window.${name}`);
  if (html.indexOf(marker, at + 1) >= 0) throw new Error(`The page assigns window.${name} more than once`);
  return parseLiteral(html, at + marker.length).value;
}

export type PageDownload = { html: string; requests: number } | { failure: string; stop: boolean; requests: number };

/**
 * Requests GameWith's skill evaluation page under the GAMEWITH load policy. Any answer other than the page or a server
 * error, such as a refusal, a missing page or a bot check, returns `stop: true`: no further request to gamewith.jp
 * should be made until someone has looked at it.
 */
export async function downloadSkillPage(url: string = GAMEWITH.skillsPage,
  options: { wait?: (ms: number) => Promise<void>; delayMs?: number; timeoutMs?: number } = {}): Promise<PageDownload> {
  const throttle = createThrottle(options.delayMs ?? GAMEWITH.delayMs);
  try {
    const response = await requestSource(url, throttle.wait, GAMEWITH.userAgent, { attempts: GAMEWITH.attempts,
      retryStatuses: GAMEWITH.retryStatuses, backoffMs: options.delayMs ?? GAMEWITH.delayMs, wait: options.wait, timeoutMs: options.timeoutMs,
      redirect: 'manual' });
    const { status } = response;
    if (!response.ok) {
      const retryAfter = response.headers.get('retry-after'), location = response.headers.get('location');
      await response.body?.cancel();
      const detail = `HTTP ${status}${retryAfter ? `, Retry-After ${retryAfter}` : ''}${location ? `, to ${location}` : ''}`;
      if ((GAMEWITH.retryStatuses as readonly number[]).includes(status)) return { failure: `GameWith had a server error (${detail})`, stop: false, requests: throttle.count };
      return { failure: `GameWith ${status === 403 || status === 429 ? 'refused the request' : 'did not serve the page'} (${detail})`, stop: true, requests: throttle.count };
    }
    const html = await response.text();
    if (!html.includes('window.skillDatas=') && (status !== 200 || BOT_CHECK.test(html))) {
      return { failure: `GameWith answered with a bot check instead of the page (HTTP ${status})`, stop: true, requests: throttle.count };
    }
    return { html, requests: throttle.count };
  } catch (error) {
    return { failure: `request failed: ${errorMessage(error)}`, stop: false, requests: throttle.count };
  }
}

/** The rows of the page's skill table: name, class (1 normal, 2 gold, 3 unique), evaluation points and prerequisite. */
export interface PageSkill { n: string; c: string; ap: string; p?: string }
/** The rows of the page's evolved skill table: evolved name, the name of the skill it evolves from, and its points. */
export interface PageEvolved { sa: string; sb: string; sp: number }
/** The part of the page the ratings come from, as saved in RAW_PAGE. */
export interface SkillPage { url: string; fetchedAt: string; skillDatas: PageSkill[]; evoSkillDatas: PageEvolved[] }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Checks the shape of the page's skill tables, so a changed page fails here instead of producing wrong ratings. */
export function validateSkillPage(value: unknown): SkillPage {
  if (!isRecord(value) || typeof value.url !== 'string' || typeof value.fetchedAt !== 'string' || Number.isNaN(Date.parse(value.fetchedAt))) {
    throw new Error('The saved page has no source or date');
  }
  const { skillDatas, evoSkillDatas } = value;
  if (!Array.isArray(skillDatas) || !skillDatas.length) throw new Error('The page has no skill rows');
  if (!Array.isArray(evoSkillDatas) || !evoSkillDatas.length) throw new Error('The page has no evolved skill rows');
  for (const row of skillDatas) {
    if (!isRecord(row) || typeof row.n !== 'string' || !['1', '2', '3'].includes(row.c as string)
      || typeof row.ap !== 'string' || !/^\d+(,\d+)?$/.test(row.ap) || (row.p !== undefined && typeof row.p !== 'string')) {
      throw new Error(`Unfamiliar skill row ${JSON.stringify(row)}`);
    }
  }
  for (const row of evoSkillDatas) {
    if (!isRecord(row) || typeof row.sa !== 'string' || typeof row.sb !== 'string' || !Number.isInteger(row.sp) || (row.sp as number) < 0) {
      throw new Error(`Unfamiliar evolved skill row ${JSON.stringify(row)}`);
    }
  }
  return value as unknown as SkillPage;
}

/** The rows and fields of the page's skill tables that the import reads, ready to save: unique skills are left out. */
export function skillPageFrom(html: string, url: string, fetchedAt: string): SkillPage {
  const page = validateSkillPage({ url, fetchedAt, skillDatas: embeddedData(html, 'skillDatas'), evoSkillDatas: embeddedData(html, 'evoSkillDatas') });
  return { url, fetchedAt,
    skillDatas: page.skillDatas.filter((row) => row.c !== '3').map(({ n, c, ap, p }) => (p === undefined ? { n, c, ap } : { n, c, ap, p })),
    evoSkillDatas: page.evoSkillDatas.map(({ sa, sb, sp }) => ({ sa, sb, sp })) };
}

/** Japanese skill names compared up to Unicode compatibility forms, the large circles and the wave dash's two encodings. */
export const normalizeName = (name: string) => name.normalize('NFKC').replace(/[◯〇]/g, '○').replace(/〜/g, '~');

/**
 * The page's evaluation points per normal and gold skill name. A row for a ○ skill with two values covers the ○ form
 * (the first) and the ◎ form (the sum). A gold row with a prerequisite gives its points over that skill's, so its
 * total needs the prerequisite's own total. Rows whose total cannot be told, a normal skill with a prerequisite and a
 * gold skill whose prerequisite has no single total, are left out.
 */
export function pageSkillValues(rows: PageSkill[]): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  const add = (name: string, gold: boolean, value: number) => {
    const key = `${gold ? 'gold' : 'normal'}:${normalizeName(name)}`;
    out.set(key, (out.get(key) ?? new Set<number>()).add(value));
  };
  for (const row of rows) {
    if (row.c !== '1' || row.p) continue;
    const parts = row.ap.split(',').map(Number);
    if (parts.length === 1) add(row.n, false, parts[0]!);
    else if (normalizeName(row.n).endsWith('○')) {
      const stem = normalizeName(row.n).slice(0, -1);
      add(`${stem}○`, false, parts[0]!);
      add(`${stem}◎`, false, parts[0]! + parts[1]!);
    }
  }
  for (const row of rows) {
    if (row.c !== '2' || row.ap.includes(',')) continue;
    const own = Number(row.ap);
    if (!row.p) { add(row.n, true, own); continue; }
    const parent = out.get(`normal:${normalizeName(row.p)}`);
    if (parent?.size === 1) add(row.n, true, own + [...parent][0]!);
  }
  return out;
}

/** The fields of GameTora's raw skill rows that the import reads: an evolved skill names the skill it evolves from. */
interface RawSkill { id: number; pre_evo?: { old?: number } }
export type SkillRatings = Record<number, { base: number; nameJp: string | null }>;

/**
 * Ratings for released normal, gold and evolved skills, matched by Japanese name and kind. An evolved skill must also
 * match the name of the skill it evolves from. A skill gets a rating only when every matching row agrees on it.
 */
export function buildRatings(page: SkillPage, skills: Skill[], rawSkills: RawSkill[]): SkillRatings {
  const values = pageSkillValues(page.skillDatas);
  const nameJp = new Map(skills.map((s) => [s.id, s.nameJp]));
  const evolvesFrom = new Map(rawSkills.map((s) => [s.id, s.pre_evo?.old]));
  const ratings: SkillRatings = {};
  for (const skill of skills) {
    if (skill.unreleasedEn || !skill.nameJp) continue;
    const name = normalizeName(skill.nameJp);
    let found: Set<number> | undefined;
    if (isNormalOrGold(skill)) found = values.get(`${isGold(skill) ? 'gold' : 'normal'}:${name}`);
    else if (isEvolved(skill)) {
      const before = nameJp.get(evolvesFrom.get(skill.id) ?? NaN);
      if (!before) continue;
      found = new Set(page.evoSkillDatas.filter((row) => normalizeName(row.sa) === name && normalizeName(row.sb) === normalizeName(before)).map((row) => row.sp));
    }
    if (found?.size === 1) ratings[skill.id] = { base: [...found][0]!, nameJp: skill.nameJp };
  }
  return ratings;
}

/** A refresh that would drop more than this share of the current ratings is taken as a changed page and refused. */
export const MIN_KEPT_SHARE = 0.9;

const ROOT = path.resolve(import.meta.dirname, '..');
export const RAW_PAGE = path.join(ROOT, 'data', 'raw', 'gamewith-skills.json');
/** When the last request to GameWith was made, and the refusal or bot check that stops further requests, if any. */
export const REQUEST_LOG = path.join(ROOT, 'data', 'raw', 'gamewith-requests.json');
interface RequestLog { lastRequestAt: string; refusal?: { at: string; reason: string } }

const isDate = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
function validateRequestLog(value: unknown): RequestLog {
  if (!isRecord(value) || !isDate(value.lastRequestAt)
    || (value.refusal !== undefined && (!isRecord(value.refusal) || !isDate(value.refusal.at) || typeof value.refusal.reason !== 'string'))) {
    throw new Error('expected a lastRequestAt date and an optional refusal with a date and a reason');
  }
  return value as unknown as RequestLog;
}

export interface RefreshOptions {
  offline?: boolean;
  force?: boolean;
  rawPage?: string;
  requestLog?: string;
  out?: string;
  skillsFile?: string;
  rawSkillsFile?: string;
  download?: () => Promise<PageDownload>;
  now?: () => number;
  log?: (message: string) => void;
  warn?: (message: string) => unknown;
}

async function warnOnConsole(message: string) {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning title=Skill ratings::${message}` : `Warning: ${message}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `**Skill ratings:** ${message}\n\n`);
}

/**
 * Requests GameWith's page when the last request is older than GAMEWITH.minAgeMs and no refusal is recorded, then
 * rebuilds the ratings from the newest page. Returns whether the ratings file was written.
 */
export async function refreshSkillRatings({ offline = false, force = false, rawPage = RAW_PAGE, requestLog = REQUEST_LOG,
  out = path.join(ROOT, 'data', 'skill-ratings.json'), skillsFile = path.join(ROOT, 'data', 'skills.json'),
  rawSkillsFile = path.join(ROOT, 'data', 'raw', 'skills.json'), download = () => downloadSkillPage(), now = Date.now,
  log = console.log, warn = warnOnConsole }: RefreshOptions = {}): Promise<boolean> {
  let page: SkillPage | undefined, fresh: SkillPage | undefined;
  if (await exists(rawPage)) {
    try { page = validateSkillPage(await readJson(rawPage)); }
    catch (error) { await warn(`The saved GameWith page cannot be read (${errorMessage(error)}).`); }
  }
  let requests: RequestLog | undefined, unreadableLog: string | undefined;
  if (await exists(requestLog)) {
    try { requests = validateRequestLog(await readJson(requestLog)); }
    catch (error) { unreadableLog = errorMessage(error); }
  }
  const lastRequestAt = requests?.lastRequestAt ?? page?.fetchedAt;
  const kept = () => `Kept the saved page${page ? ` from ${page.fetchedAt}` : ''}.`;
  if (offline) log('Skill ratings: offline, using the saved page.');
  else if (unreadableLog !== undefined && !force) {
    await warn(`${path.basename(requestLog)} cannot be read (${unreadableLog}); no request is made until it is fixed or removed. ${kept()}`);
  } else if (requests?.refusal && !force) {
    const { at, reason } = requests.refusal;
    await warn(`GameWith stopped requests on ${at} (${reason}); none is made until someone has checked it and removed the refusal from ${path.basename(requestLog)} or run with --force. ${kept()}`);
  } else if (lastRequestAt && !force && now() - Date.parse(lastRequestAt) < GAMEWITH.minAgeMs) {
    if (Date.parse(lastRequestAt) > now()) await warn(`GameWith's last request is dated ${lastRequestAt}, in the future; no request is made until then.`);
    log(`Skill ratings: GameWith was last asked on ${lastRequestAt}, less than ${GAMEWITH.minAgeMs / 86_400_000} days ago; not requesting the page again.`);
  } else {
    const fetchedAt = new Date(now()).toISOString();
    const result = await download();
    log(`Skill ratings: ${result.requests} request${result.requests === 1 ? '' : 's'} to GameWith.`);
    const refusal = !('failure' in result) ? undefined : result.stop ? { at: fetchedAt, reason: result.failure } : requests?.refusal;
    await writeJson(requestLog, { lastRequestAt: fetchedAt, ...(refusal ? { refusal } : {}) });
    if ('failure' in result) {
      await warn(`${result.failure}. ${kept()}${result.stop ? ` No further request is made until someone has checked this and removed the refusal from ${path.basename(requestLog)}.` : ''}`);
    } else {
      try {
        fresh = skillPageFrom(result.html, GAMEWITH.skillsPage, fetchedAt);
      } catch (error) {
        await warn(`The GameWith page has changed shape (${errorMessage(error)}). ${kept()}`);
      }
    }
  }
  const source = fresh ?? page;
  if (!source) { await warn(`No saved GameWith page; kept ${path.basename(out)} as it is.`); return false; }
  const skills: Skill[] = await readJson(skillsFile);
  const ratings = buildRatings(source, skills, await readJson(rawSkillsFile));
  const previous = Object.keys((await readJsonOr(out, { ratings: {} })).ratings).length;
  const count = Object.keys(ratings).length;
  if (count < previous * MIN_KEPT_SHARE) {
    await warn(`The ${fresh ? 'new' : 'saved'} page rates ${count} skills against ${previous} now; kept ${fresh ? `the saved page and ${path.basename(out)} as they are` : `${path.basename(out)} as it is`}.`);
    return false;
  }
  if (fresh) await writeJson(rawPage, fresh);
  await writeJson(out, { source: source.url, fetchedAt: source.fetchedAt, ratings });
  const rated = skills.filter((s) => ratings[s.id]);
  const kinds = [['normal', isNormal], ['gold', isGold], ['evolved', isEvolved]] as const;
  log(`Skill ratings: ${count} skills rated (${kinds.map(([kind, is]) => `${rated.filter(is).length} ${kind}`).join(', ')}), from the page fetched ${source.fetchedAt}.`);
  return true;
}

if (import.meta.main) {
  const args = new Set(process.argv.slice(2));
  const unknown = [...args].filter((arg) => arg !== '--offline' && arg !== '--force');
  if (unknown.length) throw new Error(`Unknown option ${unknown.join(', ')}. Usage: node scripts/fetch-skill-ratings.ts [--offline | --force]`);
  if (args.has('--offline') && args.has('--force')) throw new Error('Choose only one of --offline and --force.');
  await refreshSkillRatings({ offline: args.has('--offline'), force: args.has('--force') });
}
