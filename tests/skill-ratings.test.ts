import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { constants as h2, createSecureServer } from 'node:http2';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { buildRatings, classify, htmlText, isBotCheck, listChange, parseArgs, parseSkillList, parseSkillPage, refreshSkillRatings,
  validateCache, validateRecord, wikiRequester, MAX_CHANGED_VALUES, RATING_RANGE, type Answer, type RefreshOptions, type WikiCache } from '../scripts/fetch-skill-ratings.ts';
import { UMAMUSU_WIKI } from '../scripts/source-request.ts';
import type { Skill } from '../src/types.ts';

const listFixture = await readFile(new URL('fixtures/umamusu-wiki-list-of-skills.html', import.meta.url), 'utf8');
const pageFixture = await readFile(new URL('fixtures/umamusu-wiki-skill-102001211.html', import.meta.url), 'utf8');
const hashPageFixture = await readFile(new URL('fixtures/umamusu-wiki-skill-103801111.html', import.meta.url), 'utf8');
const BREAKAWAY = 102001211, ESCAPE_ARTIST = 200541;

test('the list of skills gives every row\'s evaluation points and Japanese name by skill id', () => {
  const list = parseSkillList(listFixture);
  assert.equal(Object.keys(list).length, 18);
  assert.deepEqual(list['200011'], { base: 174, nameJp: '右回り◎' }, 'a Global skill: its Japanese name is the italic line');
  assert.deepEqual(list['204581'], { base: -174, nameJp: '抱えた動揺' }, 'a Japan-only skill: its name is the link, and debuffs are negative');
  assert.deepEqual(list['202991'], { base: 174, nameJp: '直線コース◎' });
  for (const [id, base] of [['200014', 461], ['200432', 129], ['200431', 394], ['201021', 508], ['201291', 508], ['202291', 508], ['200541', 508], ['110371', 340]] as const) {
    assert.equal(list[id]?.base, base, id);
  }
  assert.equal(list['200014']?.base, 461, 'the Eval. Points column, not the cumulative Skill Points (330)');
});

test('the list parser refuses a page that is not the list of skills or has a changed table', () => {
  const firstRow = /<tr><td><span typeof="mw:File">[\s\S]*?<\/td><\/tr>/.exec(listFixture)![0];
  const changes: [string, string, RegExp][] = [
    ['another page', listFixture.replace('"wgPageName":"Game:List_of_Skills"', '"wgPageName":"Main_Page"'), /not Game:List_of_Skills/],
    ['no licence link', listFixture.replaceAll(UMAMUSU_WIKI.licenseUrl, 'https://example.org/'), /licence/],
    ['a renamed column', listFixture.replace('<th>Eval. Points</th>', '<th>Rating</th>'), /unfamiliar table/],
    ['points that are not a whole number', listFixture.replace(firstRow, firstRow.replace('<td>174</td>', '<td>17.4</td>')), /unfamiliar row/],
    ['a missing cell', listFixture.replace(firstRow, firstRow.replace('<td>0.87</td>', '')), /unfamiliar row/],
    ['two skill links', listFixture.replace(firstRow, firstRow.replace('</b><br />', '</b><a href="/Game:Skills/1" title="Game:Skills/1">x</a><br />')), /unfamiliar row/],
    ['a disagreeing repeat', listFixture.replace(firstRow, firstRow + firstRow.replace('<td>174</td>', '<td>175</td>')), /listed twice/],
    ['an empty name', listFixture.replace(firstRow, firstRow.replace('<i>右回り◎</i>', '<i> </i>')), /name is empty/],
    ['an unknown entity', listFixture.replace(firstRow, firstRow.replace('右回り◎', '右回り&bogus;')), /entity/],
    ['an unfinished table', listFixture.replace('</tbody></table>', '</tbody>'), /does not end/],
    ['no tables', listFixture.split('<table')[0]! + listFixture.slice(listFixture.lastIndexOf('</table>') + 8), /no skill table/],
  ];
  for (const [name, html, error] of changes) assert.throws(() => parseSkillList(html), error, name);
  assert.deepEqual(parseSkillList(listFixture.replace(firstRow, firstRow + firstRow))['200011'], { base: 174, nameJp: '右回り◎' }, 'an agreeing repeat');
  assert.equal(htmlText('<i>a&amp;b&#39;c&#x41;&nbsp;</i>'), "a&b'cA");
});

test('an evolved skill\'s page gives its evaluation points, Japanese name and the skill it evolves from', () => {
  assert.deepEqual(parseSkillPage(pageFixture, BREAKAWAY), { base: 633, nameJp: '脱出大作戦', evolvesFrom: ESCAPE_ARTIST });
  assert.deepEqual(parseSkillPage(hashPageFixture, 103801111), { base: 394, nameJp: '#カワイイかく乱♪', evolvesFrom: 201371 },
    'a name starting with # turns the English line into a list, and the Japanese name is still the header\'s italic line');
  assert.throws(() => parseSkillPage(hashPageFixture.replace('<i>#カワイイかく乱♪</i>', '<i></i>'), 103801111), /name is empty/);
  assert.throws(() => parseSkillPage(pageFixture.replace('<i>脱出大作戦</i>', '<i>a</i><i>b</i>'), BREAKAWAY), /more than one Japanese name/);
  assert.throws(() => parseSkillPage(pageFixture, 100101111), /not Game:Skills\/100101111/);
  assert.throws(() => parseSkillPage(pageFixture.replace('<td><b>633</b>', '<td><b>?</b>'), BREAKAWAY), /one evaluation value/);
  assert.throws(() => parseSkillPage(pageFixture.replace('>Evaluation Points<', '>Evaluation Points<x>Evaluation Points<'), BREAKAWAY), /one evaluation value/);
  assert.throws(() => parseSkillPage(pageFixture.replace('<th>Evolves From</th>', '<th>Evolves</th>'), BREAKAWAY), /evolves from/);
  assert.throws(() => parseSkillPage(pageFixture.replaceAll(UMAMUSU_WIKI.licenseUrl, ''), BREAKAWAY), /licence/);
});

test('a bot check is a refusal whatever its status, even when it carries the page\'s own markers', () => {
  const none = new Headers();
  assert.equal(isBotCheck(listFixture, none) || isBotCheck(pageFixture, none), false, 'the real pages, which mention captchas in their scripts');
  const now = Date.parse('2026-12-06T00:00:00Z');
  const at = (status: number, body: string, headers: Record<string, string> = {}, skillPage = true) => classify(status, new Headers(headers), body, { now, skillPage });
  const challenge = `<title>Just a moment...</title>${pageFixture}`;
  assert.equal(at(200, challenge).kind, 'refused', 'a 200 challenge page that also holds the article');
  assert.equal(at(200, `${listFixture}<script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script>`, {}, false).kind, 'refused');
  assert.equal(at(200, pageFixture, { 'cf-mitigated': 'challenge' }).kind, 'refused', 'a challenge header');
  assert.deepEqual(at(503, '<div class="cf-turnstile"></div>', { 'retry-after': '30' }),
    { kind: 'refused', reason: 'the wiki answered with a bot check (HTTP 503, Retry-After 30)', retryAfter: '30' }, 'a challenge with a server error status is not waited out');
  assert.deepEqual(at(200, pageFixture), { kind: 'page', html: pageFixture });
});

test('a server error waits a day or its Retry-After, a missing skill page is noted, and anything else is a refusal', () => {
  const now = Date.parse('2026-12-06T00:00:00Z');
  const at = (status: number, headers: Record<string, string> = {}, skillPage = true): Answer => classify(status, new Headers(headers), '', { now, skillPage });
  assert.deepEqual(at(503), { kind: 'wait', reason: 'the wiki had a server error (HTTP 503)', until: '2026-12-07T00:00:00.000Z' });
  assert.deepEqual(at(503, { 'retry-after': String(3 * 86_400) }),
    { kind: 'wait', reason: `the wiki had a server error (HTTP 503, Retry-After ${3 * 86_400})`, until: '2026-12-09T00:00:00.000Z', retryAfter: String(3 * 86_400) });
  assert.equal((at(502, { 'retry-after': 'Thu, 10 Dec 2026 00:00:00 GMT' }) as { until: string }).until, '2026-12-10T00:00:00.000Z');
  assert.deepEqual(at(429, { 'retry-after': '120' }), { kind: 'refused', reason: 'the wiki refused the request (HTTP 429, Retry-After 120)', retryAfter: '120' });
  assert.deepEqual(at(403), { kind: 'refused', reason: 'the wiki refused the request (HTTP 403)' });
  assert.deepEqual(at(301, { location: '/elsewhere' }), { kind: 'refused', reason: 'the wiki did not serve the page (HTTP 301, to /elsewhere)' });
  assert.deepEqual(at(404), { kind: 'missing', reason: 'the wiki has no page for it (HTTP 404)' });
  assert.equal(at(404, {}, false).kind, 'refused', 'the list of skills is never expected to be missing');
  assert.equal(at(204).kind, 'refused');
});

async function serve(handler: (count: number, res: ServerResponse) => void) {
  let count = 0;
  const headers: IncomingHttpHeaders[] = [], times: number[] = [];
  const server = createServer((req, res) => { headers.push(req.headers); times.push(Date.now()); handler(++count, res); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { url: `http://127.0.0.1:${address.port}/`, count: () => count, headers, times, close: () => { server.closeAllConnections(); server.close(); } };
}

test('the requester makes one request per page, never retried or redirected, with nothing identifying', async (t) => {
  const now = () => Date.parse('2026-12-06T00:00:00Z');
  const cases: [string, (n: number, res: ServerResponse) => void, Answer['kind']][] = [
    ['page', (_n, res) => res.end(pageFixture), 'page'],
    ['compressed page', (_n, res) => { res.writeHead(200, { 'Content-Encoding': 'gzip' }); res.end(gzipSync(pageFixture)); }, 'page'],
    ['server error', (_n, res) => { res.writeHead(503, { 'Retry-After': '1' }); res.end(); }, 'wait'],
    ['redirect', (_n, res) => { res.writeHead(302, { Location: '/Game:Skills/1' }); res.end(); }, 'refused'],
    ['bot check', (_n, res) => { res.writeHead(403, { 'cf-mitigated': 'challenge' }); res.end('<title>Just a moment...</title>'); }, 'refused'],
    ['dropped connection', (_n, res) => { res.writeHead(200, { 'Content-Length': '100000' }); res.write('<html>'); setTimeout(() => res.destroy(), 10); }, 'wait'],
  ];
  for (const [name, handler, kind] of cases) {
    const server = await serve(handler);
    t.after(server.close);
    const answer = await wikiRequester({ now })(server.url, true);
    assert.equal(answer.kind, kind, name);
    if (answer.kind === 'page') assert.equal(answer.html, pageFixture, name);
    assert.equal(server.count(), 1, `${name}: one request`);
    for (const headers of server.headers) {
      assert.equal(headers['user-agent'], UMAMUSU_WIKI.userAgent);
      for (const identifying of ['cookie', 'referer', 'from', 'authorization']) assert.equal(headers[identifying], undefined, identifying);
    }
  }
});

test('the status and headers decide when the body is cut short', async (t) => {
  const now = () => Date.parse('2026-12-06T00:00:00Z');
  const cutShort = (status: number, headers: Record<string, string>) => (_n: number, res: ServerResponse) => {
    res.writeHead(status, { ...headers, 'Content-Length': '100000' });
    res.write('<html>');
    setTimeout(() => res.destroy(), 10);
  };
  const cases: [string, ReturnType<typeof cutShort>, Answer][] = [
    ['429', cutShort(429, { 'Retry-After': '120' }), { kind: 'refused', reason: 'the wiki refused the request (HTTP 429, Retry-After 120)', retryAfter: '120' }],
    ['403', cutShort(403, {}), { kind: 'refused', reason: 'the wiki refused the request (HTTP 403)' }],
    ['challenge header', cutShort(200, { 'cf-mitigated': 'challenge' }), { kind: 'refused', reason: 'the wiki answered with a bot check (HTTP 200)' }],
    ['503 with three days', cutShort(503, { 'Retry-After': String(3 * 86_400) }),
      { kind: 'wait', reason: `the wiki had a server error (HTTP 503, Retry-After ${3 * 86_400})`, until: '2026-12-09T00:00:00.000Z', retryAfter: String(3 * 86_400) }],
    ['200', cutShort(200, {}), { kind: 'wait', reason: 'the page was cut short (HTTP 200)', until: '2026-12-07T00:00:00.000Z' }],
  ];
  for (const [name, handler, answer] of cases) {
    const server = await serve(handler);
    t.after(server.close);
    assert.deepEqual(await wikiRequester({ now })(server.url, true), answer, name);
  }
  const huge = '9'.repeat(20);
  assert.deepEqual(classify(503, new Headers({ 'retry-after': huge }), '', { now: now(), skillPage: true }),
    { kind: 'refused', reason: `the wiki had a server error and asked to wait longer than can be recorded (HTTP 503, Retry-After ${huge})`, retryAfter: huge });
});

test('one call sends one request on one connection, even when the server asks to retry or answers in HTTP/2', async (t) => {
  let connections = 0, requests = 0;
  const plain = createServer((_req, res) => { requests++; res.writeHead(421); res.end(); });
  plain.on('connection', () => connections++);
  await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve));
  t.after(() => { plain.closeAllConnections(); plain.close(); });
  const answer = await wikiRequester()(`http://127.0.0.1:${(plain.address() as { port: number }).port}/`, false);
  assert.equal(answer.kind, 'refused');
  assert.deepEqual({ connections, requests }, { connections: 1, requests: 1 }, 'HTTP 421 Misdirected Request');

  const dir = await mkdtemp(join(tmpdir(), 'uma-tls-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
  } catch {
    t.skip('openssl is not available to make a loopback certificate');
    return;
  }
  const [key, cert] = await Promise.all([readFile(join(dir, 'key.pem'), 'utf8'), readFile(join(dir, 'cert.pem'), 'utf8')]);
  const seen = { connections: 0, http2: 0, http1: 0 };
  const tls = createSecureServer({ key, cert, allowHTTP1: true }, (req, res) => {
    if (req.httpVersion === '2.0') { seen.http2++; req.stream.close(h2.NGHTTP2_REFUSED_STREAM); return; }
    seen.http1++;
    res.writeHead(421);
    res.end();
  });
  tls.on('secureConnection', () => seen.connections++);
  await new Promise<void>((resolve) => tls.listen(0, '127.0.0.1', resolve));
  t.after(() => tls.close());
  const secure = await wikiRequester({ ca: cert })(`https://127.0.0.1:${(tls.address() as { port: number }).port}/`, false);
  assert.equal(secure.kind, 'refused');
  assert.deepEqual(seen, { connections: 1, http2: 0, http1: 1 }, 'one HTTP/1.1 request');
});

const skill = (id: number, nameJp: string, rarity: number, extra: Partial<Skill> = {}) =>
  ({ id, name: `skill ${id}`, nameJp, rarity, cost: 100, unreleasedEn: false, ...extra }) as Skill;
const skills = [
  skill(200011, '右回り◎', 1), skill(200014, '右回りの鬼', 2), skill(200541, '脱出術', 2), skill(110371, 'Guten Appetit♪', 3, { cost: null }),
  skill(202991, '直線コース◎', 1, { unreleasedEn: true }), skill(200432, '集中', 1), skill(300011, '渇望', 1, { cost: null }),
  skill(BREAKAWAY, '脱出大作戦', 6), skill(102001212, '二番目', 6), skill(102001213, '三番目', 6), skill(102001299, '未公開', 6, { unreleasedEn: true }),
];
const rawSkills = [{ id: BREAKAWAY, pre_evo: { old: ESCAPE_ARTIST } }, { id: 102001212, pre_evo: { old: 200014 } }, { id: 102001213, pre_evo: { old: 200011 } }];
const evolvedPage = (id: number, base = 633, nameJp = '脱出大作戦', from = ESCAPE_ARTIST) => pageFixture.replaceAll(String(BREAKAWAY), String(id))
  .replace('<td><b>633</b>', `<td><b>${base}</b>`).replace('<i>脱出大作戦</i>', `<i>${nameJp}</i>`).replaceAll(`Game:Skills/${ESCAPE_ARTIST}"`, `Game:Skills/${from}"`);
const pages: Record<string, string> = {
  [UMAMUSU_WIKI.listPage]: listFixture,
  [UMAMUSU_WIKI.skillPage(String(BREAKAWAY))]: pageFixture,
  [UMAMUSU_WIKI.skillPage('102001212')]: evolvedPage(102001212, 700, '二番目', 200014),
  [UMAMUSU_WIKI.skillPage('102001213')]: evolvedPage(102001213, 500, '三番目', 200011),
};

test('the ratings take each released skill\'s wiki value when its name and origin agree with GameTora, and list the rest', () => {
  const cache: WikiCache = { source: UMAMUSU_WIKI.listPage, license: UMAMUSU_WIKI.license, fetchedAt: '2026-12-06T00:00:00.000Z', ratings: parseSkillList(listFixture),
    evolved: { [BREAKAWAY]: { ...parseSkillPage(pageFixture, BREAKAWAY), fetchedAt: '2026-12-06T00:00:00.000Z' },
      102001212: { base: 700, nameJp: '二番目', evolvesFrom: 200011, fetchedAt: '2026-12-06T00:00:00.000Z' } } };
  const built = buildRatings(cache, skills, rawSkills);
  assert.deepEqual(built.ratings, { 110371: { base: 340, nameJp: 'Guten Appetit♪' }, 200011: { base: 174, nameJp: '右回り◎' }, 200014: { base: 461, nameJp: '右回りの鬼' },
    200541: { base: 508, nameJp: '脱出術' }, [BREAKAWAY]: { base: 633, nameJp: '脱出大作戦' } }, 'unreleased skills get nothing');
  assert.deepEqual(built.missing, {
    200432: { name: 'skill 200432', reason: 'the wiki names it 集中力, GameTora 集中' },
    300011: { name: 'skill 300011', reason: 'the wiki\'s list of skills does not have it' },
    102001212: { name: 'skill 102001212', reason: 'the wiki has it evolve from skill 200011, GameTora from 200014' },
    102001213: { name: 'skill 102001213', reason: 'its wiki page has not been read yet' },
  });
  assert.equal(built.source, UMAMUSU_WIKI.listPage);
  assert.equal(built.license, 'CC BY-SA 4.0');
});

test('a new list that drops or changes many cached values is held back', () => {
  const list = parseSkillList(listFixture);
  assert.equal(listChange(undefined, list), null);
  assert.equal(listChange(list, list), null);
  const big = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [String(200000 + i), { base: 100, nameJp: 'x' }]));
  const changed = (n: number) => Object.fromEntries(Object.entries(big).map(([id, r], i) => [id, i < n ? { ...r, base: 101 } : r]));
  assert.equal(listChange(big, changed(MAX_CHANGED_VALUES)), null);
  assert.match(listChange(big, changed(MAX_CHANGED_VALUES + 1))!, /^11 of the 30 skills it shares with the cached list have a different value, more than 10 \(200000: 100 to 101/);
  const dropped = Object.fromEntries(Object.entries(big).slice(0, 26));
  assert.equal(listChange(big, dropped), 'it has 26 of the 30 skills in the cached list, fewer than 90%');
});

async function setup(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'uma-skill-ratings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = { cache: join(dir, 'cache.json'), requestRecord: join(dir, 'requests.json'), out: join(dir, 'ratings.json'),
    skillsFile: join(dir, 'skills.json'), rawSkillsFile: join(dir, 'raw-skills.json') };
  await writeFile(files.skillsFile, JSON.stringify(skills));
  await writeFile(files.rawSkillsFile, JSON.stringify(rawSkills));
  let clock = Date.parse('2026-12-06T00:00:00.000Z');
  let ticks = 0;
  const monotonic = { now: () => ticks, sleep: async (ms: number) => { ticks += ms; } };
  const asked: string[] = [], times: number[] = [];
  let answer: (url: string) => Answer = (url) => (pages[url] ? { kind: 'page', html: pages[url] } : { kind: 'missing', reason: 'the wiki has no page for it (HTTP 404)' });
  const run = async (extra: RefreshOptions = {}) => {
    const warnings: string[] = [], logs: string[] = [];
    const before = asked.length;
    const wrote = await refreshSkillRatings({ ...files, now: () => clock, clock: monotonic, log: (m) => logs.push(m), warn: (m) => warnings.push(m),
      request: async (url) => { asked.push(url); times.push(ticks); return answer(url); }, ...extra });
    return { wrote, warnings, logs, asked: asked.slice(before) };
  };
  const json = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
  return { files, run, json, times, monotonic, advance: (days: number) => { clock += days * 86_400_000; }, setAnswer: (f: typeof answer) => { answer = f; } };
}

const skillUrl = (id: number) => UMAMUSU_WIKI.skillPage(String(id));

test('a refresh reads the list once, then evolved pages it has no value for, up to the cap, resuming where it stopped', async (t) => {
  const { files, run, json } = await setup(t);
  const first = await run({ skillPages: 2 });
  assert.deepEqual(first.asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY), skillUrl(102001212)], 'released evolved skills by id, two of three');
  assert.deepEqual(first.warnings, []);
  assert.ok(first.logs.includes('Skill ratings: 1 evolved skill pages are left for later runs (at most 2 a run).'));
  const cache = validateCache(await json(files.cache));
  assert.deepEqual(Object.keys(cache.evolved), [String(BREAKAWAY), '102001212']);
  assert.equal((await json(files.out)).ratings[BREAKAWAY].base, 633);
  const second = await run({ skillPages: 2 });
  assert.deepEqual(second.asked, [UMAMUSU_WIKI.listPage, skillUrl(102001213)], 'no page is asked twice');
  const third = await run();
  assert.deepEqual(third.asked, [UMAMUSU_WIKI.listPage], 'with every value cached, only the list');
  assert.deepEqual(Object.keys((await json(files.out)).ratings).filter((id) => id.length === 9), [String(BREAKAWAY), '102001212', '102001213']);
  assert.deepEqual((await run({ offline: true })).asked, [], 'offline');
  assert.deepEqual((await run({ skillPages: 0 })).asked, [UMAMUSU_WIKI.listPage]);
});

test('a refusal is recorded at once and stops every later request, while the ratings are still rebuilt from the cache', async (t) => {
  const { files, run, json, advance, setAnswer } = await setup(t);
  await run({ skillPages: 1 });
  setAnswer((url) => (url === UMAMUSU_WIKI.listPage ? { kind: 'page', html: listFixture } : { kind: 'refused', reason: 'the wiki refused the request (HTTP 429, Retry-After 600)', retryAfter: '600' }));
  const refused = await run({ skillPages: 2 });
  assert.deepEqual(refused.asked, [UMAMUSU_WIKI.listPage, skillUrl(102001212)], 'the pass stops at the refusal');
  assert.deepEqual(await json(files.requestRecord), { refusal: { at: '2026-12-06T00:00:00.000Z', url: skillUrl(102001212),
    reason: 'the wiki refused the request (HTTP 429, Retry-After 600)', retryAfter: '600' } });
  assert.match(refused.warnings[0]!, /removed the refusal from requests\.json/);
  setAnswer(() => assert.fail('no request after a refusal'));
  advance(365);
  const held = await run({ skillPages: 5 });
  assert.equal(held.wrote, true);
  assert.deepEqual(held.asked, []);
  assert.match(held.warnings[0]!, /^umamusu\.wiki stopped requests on 2026-12-06T00:00:00\.000Z/);
  const savedPage = `${files.cache}.html`;
  await writeFile(savedPage, listFixture);
  await utimes(savedPage, new Date('2026-12-05T00:00:00Z'), new Date('2026-12-05T00:00:00Z'));
  const older = await run({ listPage: savedPage, skillPages: 5 });
  assert.deepEqual(older.asked, [], 'a saved list page does not lift it');
  assert.equal(older.warnings[1], `${savedPage} is from 2026-12-05T00:00:00.000Z, older than the cached list of 2026-12-06T00:00:00.000Z; the cached list is kept.`);
  const newer = new Date('2026-12-10T00:00:00Z');
  await utimes(savedPage, newer, newer);
  await run({ listPage: savedPage });
  assert.equal((await json(files.cache)).fetchedAt, '2026-12-10T00:00:00.000Z', 'an unchanged newer list still records its date');
  await writeFile(savedPage, listFixture.replace('<td>461</td>', '<td>462</td>'));
  await utimes(savedPage, newer, newer);
  await run({ listPage: savedPage });
  const taken = await json(files.cache);
  assert.equal(taken.ratings['200014'].base, 462, 'a newer, changed saved copy is taken');
});

test('a bot check or an unreadable page is recorded as a refusal', async (t) => {
  for (const [name, html] of [['bot check', `<title>Just a moment...</title>${listFixture}`], ['changed page', '<html>new layout</html>']] as const) {
    const { files, run, json, setAnswer } = await setup(t);
    setAnswer(() => (name === 'bot check' ? classify(200, new Headers(), html, { now: 0, skillPage: false }) : { kind: 'page', html }));
    const result = await run();
    assert.deepEqual(result.asked, [UMAMUSU_WIKI.listPage], name);
    assert.ok((await json(files.requestRecord)).refusal, name);
    assert.equal(result.wrote, false, `${name}: no cache yet, so nothing to build`);
  }
});

test('a server error waits until its time has passed, and a missing evolved page is asked again a month later', async (t) => {
  const { files, run, json, advance, setAnswer } = await setup(t);
  setAnswer(() => ({ kind: 'wait', reason: 'the wiki had a server error (HTTP 503, Retry-After 172800)', until: '2026-12-08T00:00:00.000Z', retryAfter: '172800' }));
  assert.deepEqual((await run()).asked, [UMAMUSU_WIKI.listPage]);
  assert.deepEqual((await json(files.requestRecord)).wait, { until: '2026-12-08T00:00:00.000Z', at: '2026-12-06T00:00:00.000Z', url: UMAMUSU_WIKI.listPage,
    reason: 'the wiki had a server error (HTTP 503, Retry-After 172800)', retryAfter: '172800' });
  advance(1);
  assert.deepEqual((await run()).asked, [], 'before the wait ends');
  advance(1);
  setAnswer((url) => (url === skillUrl(BREAKAWAY) ? { kind: 'missing', reason: 'the wiki has no page for it (HTTP 404)' } : { kind: 'page', html: pages[url]! }));
  const missing = await run();
  assert.deepEqual(missing.asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY)], 'the pass stops at a missing page');
  const record = await json(files.requestRecord);
  assert.equal(record.wait, undefined, 'an answered request ends the wait');
  assert.deepEqual(record.missing, { [BREAKAWAY]: { at: '2026-12-08T00:00:00.000Z', reason: 'the wiki has no page for it (HTTP 404)' } });
  assert.equal((await json(files.out)).missing[BREAKAWAY].reason, 'its wiki page has not been read yet');
  assert.deepEqual((await run()).asked, [UMAMUSU_WIKI.listPage, skillUrl(102001212), skillUrl(102001213)], 'the missing page is skipped');
  advance(31);
  setAnswer((url) => ({ kind: 'page', html: pages[url]! }));
  assert.deepEqual((await run()).asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY)]);
  assert.deepEqual((await json(files.requestRecord)).missing, undefined, 'a page found later clears its note');
});

test('a list that changes many values or a build that rates far fewer skills is held back unless accepted', async (t) => {
  const { files, run, json, setAnswer } = await setup(t);
  await run({ skillPages: 3 });
  const before = await readFile(files.cache, 'utf8');
  const reshuffled = listFixture.replace(/<td>(\d+)<\/td><td>(\d+\.\d+)<\/td><\/tr>/g, (_m, points, ratio) => `<td>${Number(points) + 1}</td><td>${ratio}</td></tr>`);
  setAnswer((url) => ({ kind: 'page', html: url === UMAMUSU_WIKI.listPage ? reshuffled : pages[url]! }));
  const held = await run();
  assert.match(held.warnings[0]!, /^The new list of skills is not used: \d+ of the 18 skills it shares with the cached list have a different value, more than 10/);
  assert.equal(await readFile(files.cache, 'utf8'), before);
  assert.equal(held.wrote, true, 'the ratings are rebuilt from the cached list');
  await run({ acceptChanges: true });
  assert.equal((await json(files.cache)).ratings['200011'].base, 175);

  const out = await readFile(files.out, 'utf8');
  await writeFile(files.skillsFile, JSON.stringify(skills.map((s) => ({ ...s, unreleasedEn: true }))));
  const thin = await run({ offline: true });
  assert.deepEqual(thin.warnings, ['The cached values rate 0 skills against 7 in ratings.json, fewer than 90%; kept it as it is. Check them, then run with --accept-changes to take them.']);
  assert.equal(await readFile(files.out, 'utf8'), out);
});

test('an unreadable cache or request record stops requests and keeps the ratings', async (t) => {
  for (const [file, content] of [['requestRecord', '{"refusal":null}'], ['requestRecord', '{"wait":{"until":"soon","at":"2026-12-06T00:00:00Z","url":"u","reason":"r"}}'],
    ['requestRecord', '{"other":1}'], ['cache', '{"source":"x"}'], ['cache', '{,']] as const) {
    const { files, run } = await setup(t);
    if (file === 'requestRecord') await run({ skillPages: 3 });
    await writeFile(files[file], content);
    const result = await run();
    assert.deepEqual(result.asked, [], content);
    assert.equal(result.wrote, false, content);
    assert.match(result.warnings[0]!, /cannot be read .* no request is made/, content);
    if (file === 'requestRecord') {
      const offline = await run({ offline: true });
      assert.equal(offline.wrote, true, `${content}: an offline rebuild needs no request record`);
      assert.match(offline.warnings[0]!, /cannot be read .*the offline rebuild leaves out the evolved values it holds/);
    }
  }
  assert.throws(() => validateRecord({ refusal: { at: '2026-12-06T00:00:00Z', url: 'u', reason: 'r', extra: 1 } }));
  assert.throws(() => validateCache({ source: UMAMUSU_WIKI.listPage, license: UMAMUSU_WIKI.license, fetchedAt: '2026-12-06T00:00:00Z', ratings: { 1: { base: '1', nameJp: 'a' } }, evolved: {} }));
});

test('every entry point checks its options, and a second refresh cannot run beside a live one', async (t) => {
  const { files, run } = await setup(t);
  await assert.rejects(run({ skillPages: UMAMUSU_WIKI.maxSkillPagesPerRun + 1 }), /skillPages must be a whole number/);
  await assert.rejects(run({ skillPages: 1.5 }), /skillPages/);
  await assert.rejects(run({ offline: true, skillPages: 3 }), /offline makes no requests/);
  await assert.rejects(run({ offline: 'yes' as unknown as boolean }), /offline must be/);
  assert.throws(() => parseArgs(['--force']), /Unknown option --force/);
  assert.throws(() => parseArgs(['--skill-pages', 'all']), /whole number/);
  assert.throws(() => parseArgs(['--skill-pages', '999']), /skillPages must be/);
  assert.throws(() => parseArgs(['--list-page']), /needs a value/);
  assert.deepEqual(parseArgs(['--list-page', 'saved.html', '--skill-pages', '236']), { listPage: 'saved.html', skillPages: 236 });
  await writeFile(`${files.cache}.lock`, `${process.pid} other-run`);
  await assert.rejects(run(), /Another skill ratings refresh \(process \d+\)/);
  await writeFile(`${files.cache}.lock`, '999999999 finished-run');
  assert.deepEqual((await run({ skillPages: 0 })).asked, [UMAMUSU_WIKI.listPage], 'a lock left by a finished process is taken over');
});

test('a page with a bot prompt, a cut-off table or a link outside its cell is not read', () => {
  const prompt = '<form action="/verify"><p>Confirm you are not a bot</p><button>Continue</button></form>';
  const withPrompt = listFixture.replace('<body', `${prompt}<body`);
  assert.equal(classify(200, new Headers(), withPrompt, { now: 0, skillPage: false }).kind, 'refused', 'a bot prompt beside the article');
  assert.throws(() => parseSkillList(withPrompt), /bot check/, 'a saved copy with a bot prompt');
  assert.throws(() => parseSkillList(listFixture.slice(0, listFixture.lastIndexOf('<table'))), /does not end/, 'a list cut off between tables');

  const link = `<a href="/Game:Skills/${ESCAPE_ARTIST}" title="Game:Skills/${ESCAPE_ARTIST}">`;
  const cut = pageFixture.slice(0, pageFixture.indexOf(link) + link.length - 10);
  assert.throws(() => parseSkillPage(cut, BREAKAWAY), /does not end/, 'cut off inside the Evolves From link');
  assert.throws(() => parseSkillPage(`${cut}</html>`, BREAKAWAY), /one complete skill info table/, 'cut off, with an end added');
  const fromRow = /<th>Evolves From<\/th>\n<td>[\s\S]*?<\/td>/.exec(pageFixture)![0];
  const later = pageFixture.replace(fromRow, '<th>Evolves From</th>\n<td>none</td>')
    .replace('<th>Evolution For</th>\n<td>', `<th>Evolution For</th>\n<td>${link}Escape Artist</a>`);
  assert.throws(() => parseSkillPage(later, BREAKAWAY), /one skill it evolves from/, 'the link only in a later row');
  assert.throws(() => parseSkillPage(pageFixture.replace('<td><b>633</b> ', '<td><b>633</b> </td><td>'), BREAKAWAY), /unfamiliar skill info row/);
});

test('evaluation points outside the plausible range are refused by the parsers and the cache', () => {
  const firstRow = /<tr><td><span typeof="mw:File">[\s\S]*?<\/td><\/tr>/.exec(listFixture)![0];
  for (const value of ['99999999', String(RATING_RANGE.max + 1), String(RATING_RANGE.min - 1)]) {
    assert.throws(() => parseSkillList(listFixture.replace(firstRow, firstRow.replace('<td>174</td>', `<td>${value}</td>`))), /evaluation value/, value);
  }
  for (const value of ['9007199254740991', '9007199254740992']) {
    assert.throws(() => parseSkillPage(pageFixture.replace('<td><b>633</b>', `<td><b>${value}</b>`), BREAKAWAY), /evaluation value/, value);
  }
  const cache = { source: UMAMUSU_WIKI.listPage, license: UMAMUSU_WIKI.license, fetchedAt: '2026-12-06T00:00:00Z', ratings: { 1: { base: 1, nameJp: 'a' } },
    evolved: { 2: { base: Number.MAX_SAFE_INTEGER, nameJp: 'b', evolvesFrom: 1, fetchedAt: '2026-12-06T00:00:00Z' } } };
  assert.throws(() => validateCache(cache), /unfamiliar evolved skill entry/);
  assert.throws(() => validateRecord({ pending: cache.evolved }), /unfamiliar pending evolved skill entry/);
});

test('an evolved page with a value outside the range stops requests instead of being asked again', async (t) => {
  const { files, run, json, setAnswer } = await setup(t);
  setAnswer((url) => ({ kind: 'page', html: url === UMAMUSU_WIKI.listPage ? listFixture : pageFixture.replace('<td><b>633</b>', '<td><b>9007199254740992</b>') }));
  const first = await run({ skillPages: 3 });
  assert.deepEqual(first.asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY)]);
  assert.match((await json(files.requestRecord)).refusal.reason, /evaluation value 9007199254740992/);
  assert.equal(first.wrote, true, 'the ratings are still built from the list');
  assert.deepEqual((await run({ skillPages: 3 })).asked, [], 'the page is not asked again');
});

test('consecutive refreshes in one checkout keep the spacing, and a dead owner\'s lock makes the next run wait it out', async (t) => {
  const { files, run, times, monotonic } = await setup(t);
  await run({ skillPages: 1 });
  await run({ skillPages: 1 });
  await run({ skillPages: 0 });
  const gaps = times.slice(1).map((time, i) => time - times[i]!);
  assert.equal(times.length, 5);
  assert.ok(gaps.every((gap) => gap >= UMAMUSU_WIKI.delayMs), `gaps ${gaps.join(', ')}`);
  await writeFile(`${files.cache}.lock`, '999999999 finished-run');
  const before = monotonic.now();
  await run({ skillPages: 0 });
  assert.ok(times.at(-1)! - before >= UMAMUSU_WIKI.delayMs, 'a run that took over a dead owner\'s lock waits a full delay first');
  assert.ok(monotonic.now() - times.at(-1)! >= UMAMUSU_WIKI.delayMs, 'and holds the lock until the delay after its last request has passed');
});

test('the lock is never taken from a live owner', async (t) => {
  const { files, run, setAnswer } = await setup(t);
  await writeFile(`${files.cache}.lock`, '');
  await assert.rejects(run(), /names no process/, 'a lock without its owner is not taken over');
  await rm(`${files.cache}.lock`);

  let enter!: () => void, leave!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const blocked = new Promise<void>((resolve) => { leave = resolve; });
  setAnswer(() => ({ kind: 'page', html: listFixture }));
  const first = run({ skillPages: 0, request: async () => { enter(); await blocked; return { kind: 'page', html: listFixture }; } });
  await entered;
  await assert.rejects(run(), /Another skill ratings refresh/);
  const lock = await readFile(`${files.cache}.lock`, 'utf8');
  assert.match(lock, new RegExp(`^${process.pid} `));
  await writeFile(`${files.cache}.lock`, `${process.pid} someone-else`);
  leave();
  await first;
  assert.equal(await readFile(`${files.cache}.lock`, 'utf8'), `${process.pid} someone-else`, 'a run removes only its own lock');
});

test('evolved pages a failed run read are not requested again', async (t) => {
  const { files, run, json } = await setup(t);
  await run({ skillPages: 0 });
  const committed = await readFile(files.cache, 'utf8');
  const read = await run({ skillPages: 2 });
  assert.deepEqual(read.asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY), skillUrl(102001212)]);
  assert.deepEqual(Object.keys((await json(files.requestRecord)).pending), [String(BREAKAWAY), '102001212'], 'the record, pushed early, holds the values');
  await writeFile(files.cache, committed);
  const next = await run({ skillPages: 3 });
  assert.deepEqual(next.asked, [UMAMUSU_WIKI.listPage, skillUrl(102001213)], 'only the page not read before');
  const cache = validateCache(await json(files.cache));
  assert.deepEqual(Object.keys(cache.evolved), [String(BREAKAWAY), '102001212', '102001213'], 'the pending values reach the cache');
  assert.equal((await json(files.out)).ratings[BREAKAWAY].base, 633);
  await run({ skillPages: 0 });
  assert.equal((await json(files.requestRecord)).pending, undefined, 'values the cache holds leave the record');
});

test('the spacing counts from the end of a slow answer, within a run and across runs', async (t) => {
  const { run, monotonic } = await setup(t);
  const spans: [number, number][] = [];
  const slow = async (url: string): Promise<Answer> => {
    const start = monotonic.now();
    await monotonic.sleep(UMAMUSU_WIKI.delayMs - 100);
    spans.push([start, monotonic.now()]);
    return pages[url] ? { kind: 'page', html: pages[url] } : { kind: 'missing', reason: 'the wiki has no page for it (HTTP 404)' };
  };
  await run({ skillPages: 2, request: slow });
  await run({ skillPages: 1, request: slow });
  assert.equal(spans.length, 5);
  const gaps = spans.slice(1).map(([start], i) => start - spans[i]![1]);
  assert.ok(gaps.every((gap) => gap >= UMAMUSU_WIKI.delayMs), `gaps after each answer ${gaps.join(', ')}`);
});
