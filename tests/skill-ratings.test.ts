import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRatings, downloadSkillPage, embeddedData, pageSkillValues, parseLiteral, refreshSkillRatings, skillPageFrom,
  validateSkillPage, type PageDownload, type SkillPage } from '../scripts/fetch-skill-ratings.ts';
import { GAMEWITH } from '../scripts/source-request.ts';
import type { Skill } from '../src/types.ts';

const fixture = await readFile(new URL('fixtures/gamewith-skills-page.html', import.meta.url), 'utf8');
const fixturePage = () => skillPageFrom(fixture, GAMEWITH.skillsPage, '2026-12-06T00:00:00.000Z');

test('the literal parser reads the page\'s data and refuses anything that would need evaluating', () => {
  const text = `x=[{'n':'a\\'b','ap':'1,2'},{sa:"c\\u3000\\x41\\\nd",sp:-3,r2:''},];`;
  assert.deepEqual(parseLiteral(text, 2), { value: [{ n: "a'b", ap: '1,2' }, { sa: 'c　Ad', sp: -3, r2: '' }], end: text.length - 1 });
  for (const code of ['[alert(1)]', '[{a:b}]', '[`x`]', '[{a:1 b:2}]', "['open", '[1,2']) assert.throws(() => parseLiteral(code, 0), code);
  const own = parseLiteral(`{'__proto__':{'polluted':1}}`, 0).value as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(own), Object.prototype, 'a __proto__ key is an ordinary property');
  assert.deepEqual(Object.keys(own), ['__proto__']);
  assert.throws(() => embeddedData('<script>window.other=[]</script>', 'skillDatas'), /no longer assigns window\.skillDatas/);
  assert.throws(() => embeddedData('window.skillDatas=[];window.skillDatas=[];', 'skillDatas'), /more than once/);
});

test('the saved page keeps the skill and evolved skill tables, and a changed shape is refused', () => {
  const page = fixturePage();
  assert.equal(page.skillDatas.length, 10, 'no unique skill rows');
  assert.deepEqual(page.evoSkillDatas[0], { sa: '脱出大作戦', sb: '脱出術', sp: 633 }, 'only the fields the import reads');
  assert.deepEqual(page.skillDatas[1], { n: '右回りの鬼', c: '2', ap: '287', p: '右回り◎' });
  const changed = (edit: (page: Record<string, any>) => void) => {
    const copy = structuredClone(page) as Record<string, any>;
    edit(copy);
    return () => validateSkillPage(copy);
  };
  assert.throws(changed((p) => { p.skillDatas[0].ap = '129/45'; }), /Unfamiliar skill row/);
  assert.throws(changed((p) => { p.skillDatas[0].c = '4'; }), /Unfamiliar skill row/);
  assert.throws(changed((p) => { p.evoSkillDatas[0].sp = '633'; }), /Unfamiliar evolved skill row/);
  assert.throws(changed((p) => { p.evoSkillDatas = []; }), /no evolved skill rows/);
  assert.throws(changed((p) => { p.fetchedAt = 'yesterday'; }), /no source or date/);
  assert.throws(() => skillPageFrom(fixture.replace('window.evoSkillDatas=', 'window.evolvedSkills='), GAMEWITH.skillsPage, ''), /evoSkillDatas/);
});

test('page values: a ○ row gives both forms, a gold row adds its prerequisite\'s total, and unclear rows are left out', () => {
  const values = new Map([...pageSkillValues(fixturePage().skillDatas)].map(([key, values]) => [key, [...values]]));
  assert.deepEqual(Object.fromEntries(values), {
    'normal:右回り○': [129], 'normal:右回り◎': [174], 'normal:急ぎ足': [217], 'normal:快速': [263], 'normal:コーナー回復○': [217],
    'gold:右回りの鬼': [461], 'gold:脱出術': [508], 'gold:神速': [633], 'gold:大逃げ': [370],
  }, 'no unique skill, no normal skill with a prerequisite (聖女の試練) and no gold whose prerequisite is missing (VIP顔パス)');
});

const skill = (id: number, nameJp: string, rarity: number, unreleasedEn = false) => ({ id, nameJp, rarity, unreleasedEn }) as Skill;
const skills = [
  skill(1, '右回り○', 1), skill(2, '右回り◎', 1), skill(3, '右回りの鬼', 2), skill(4, '急ぎ足', 1), skill(5, '脱出術', 2),
  skill(6, '神速', 2), skill(7, '不屈の心', 2), skill(8, '破竹の勢い', 2), skill(9, '大逃げ', 1), skill(10, '快速', 1, true),
  skill(20, '脱出大作戦', 6), skill(21, '諦めない、ですぅ～！', 6), skill(22, '押忍ッ！気合十分っス！', 6), skill(23, '脱出大作戦', 6),
  skill(24, '脱出大作戦', 6),
];
const rawSkills = [{ id: 20, pre_evo: { old: 5 } }, { id: 21, pre_evo: { old: 7 } }, { id: 22, pre_evo: { old: 8 } }, { id: 23, pre_evo: { old: 4 } }, { id: 24 }];
const bases = (page: SkillPage) => Object.fromEntries(Object.entries(buildRatings(page, skills, rawSkills)).map(([id, r]) => [id, r.base]));

test('the import rates released normal, gold and evolved skills by Japanese name and kind, and only unambiguous values', () => {
  assert.deepEqual(bases(fixturePage()), { 1: 129, 2: 174, 3: 461, 4: 217, 5: 508, 6: 633, 20: 633, 21: 633 },
    'an evolved skill matches with the skill it evolves from (not 23, which evolves from another, or 24, which names none); '
    + 'the wave dash matches the fullwidth tilde (21) but a hiragana spelling is not the katakana one (22); a gold row does not rate '
    + 'the normal 大逃げ (9); an unreleased skill gets nothing (10)');
  const page = fixturePage();
  page.evoSkillDatas.push({ sa: '脱出大作戦', sb: '脱出術', sp: 700 });
  page.skillDatas.push({ n: '右回りの鬼', c: '2', ap: '300', p: '右回り◎' });
  const ambiguous = bases(page);
  assert.equal(ambiguous[20], undefined, 'two evolved rows that disagree');
  assert.equal(ambiguous[3], undefined, 'two gold rows that disagree');
  const repeated = fixturePage();
  repeated.evoSkillDatas.push({ ...repeated.evoSkillDatas[0]! });
  assert.equal(bases(repeated)[20], 633, 'rows that agree');
});

const headersSeen: import('node:http').IncomingHttpHeaders[] = [];
async function serve(handler: (count: number, res: import('node:http').ServerResponse) => void) {
  let count = 0;
  const server = createServer((req, res) => { headersSeen.push(req.headers); handler(++count, res); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { url: `http://127.0.0.1:${address.port}/`, count: () => count, close: () => { server.closeAllConnections(); server.close(); } };
}

test('the page request: one request, one retry after a server error and its Retry-After, and a stop on anything else that is not the page', async (t) => {
  const waits: number[] = [];
  const get = (url: string) => downloadSkillPage(url, { delayMs: 5, wait: async (ms) => { waits.push(ms); } });
  const stopped = (failure: string) => (d: PageDownload) => assert.deepEqual(d, { failure, stop: true, requests: 1 });
  const cases: [string, (n: number, res: import('node:http').ServerResponse) => void, (d: PageDownload) => void, number][] = [
    ['page', (_n, res) => res.end(fixture), (d) => assert.ok('html' in d && d.html === fixture), 1],
    ['server error, then the page', (n, res) => { res.writeHead(n === 1 ? 503 : 200, n === 1 ? { 'Retry-After': '2' } : {}); res.end(n === 1 ? '' : fixture); },
      (d) => { assert.ok('html' in d); assert.deepEqual(waits.splice(0), [2000]); }, 2],
    ['two server errors', (_n, res) => { res.writeHead(500); res.end(); },
      (d) => assert.deepEqual(d, { failure: 'GameWith had a server error (HTTP 500)', stop: false, requests: 2 }), 2],
    ['a long Retry-After', (_n, res) => { res.writeHead(503, { 'Retry-After': '3600' }); res.end(); },
      (d) => assert.deepEqual(d, { failure: 'GameWith had a server error (HTTP 503, Retry-After 3600)', stop: false, requests: 1 }), 1],
    ['rate limited', (_n, res) => { res.writeHead(429, { 'Retry-After': '120' }); res.end(); }, stopped('GameWith refused the request (HTTP 429, Retry-After 120)'), 1],
    ['forbidden', (_n, res) => { res.writeHead(403); res.end(); }, stopped('GameWith refused the request (HTTP 403)'), 1],
    ['a CAPTCHA status', (_n, res) => { res.writeHead(405); res.end(); }, stopped('GameWith did not serve the page (HTTP 405)'), 1],
    ['a missing page', (_n, res) => { res.writeHead(404); res.end(); }, stopped('GameWith did not serve the page (HTTP 404)'), 1],
    ['a redirect', (_n, res) => { res.writeHead(301, { Location: '/moved' }); res.end(); }, stopped('GameWith did not serve the page (HTTP 301, to /moved)'), 1],
    ['a challenge status', (_n, res) => { res.writeHead(202); res.end('<html>verifying</html>'); }, stopped('GameWith answered with a bot check instead of the page (HTTP 202)'), 1],
    ['bot check text', (_n, res) => res.end('<title>Just a moment...</title><div id="challenge-platform"></div>'), stopped('GameWith answered with a bot check instead of the page (HTTP 200)'), 1],
    ['a connection dropped mid-page', (_n, res) => { res.writeHead(200, { 'Content-Length': '100000' }); res.write(fixture.slice(0, 100)); setTimeout(() => res.destroy(), 20); },
      (d) => assert.ok('failure' in d && d.failure.startsWith('request failed') && !d.stop), 1],
  ];
  for (const [name, handler, check, requests] of cases) {
    const server = await serve(handler);
    t.after(server.close);
    waits.length = 0;
    check(await get(server.url));
    assert.equal(server.count(), requests, name);
  }
  for (const headers of headersSeen) {
    assert.equal(headers['user-agent'], GAMEWITH.userAgent);
    for (const identifying of ['cookie', 'referer', 'from', 'authorization']) assert.equal(headers[identifying], undefined, identifying);
  }
});

test('the refresh asks at most weekly, stops after a refusal, keeps the saved page and ratings when the page fails, and rebuilds offline', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'uma-skill-ratings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = { rawPage: join(dir, 'page.json'), requestLog: join(dir, 'requests.json'), out: join(dir, 'ratings.json'),
    skillsFile: join(dir, 'skills.json'), rawSkillsFile: join(dir, 'raw-skills.json') };
  await writeFile(files.skillsFile, JSON.stringify(skills));
  await writeFile(files.rawSkillsFile, JSON.stringify(rawSkills));
  const t0 = Date.parse('2026-12-06T00:00:00.000Z');
  const day = 86_400_000;
  const at = (days: number) => new Date(t0 + days * day).toISOString();
  const run = async (download: (() => Promise<PageDownload>) | null, days: number, extra: { offline?: boolean; force?: boolean } = {}) => {
    const warnings: string[] = [];
    let requested = false;
    const wrote = await refreshSkillRatings({ ...files, ...extra, now: () => t0 + days * day, log: () => {}, warn: (m) => warnings.push(m),
      download: async () => { requested = true; assert.ok(download, 'no request expected'); return download(); } });
    return { wrote, warnings, requested };
  };
  const json = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
  const page = () => json(files.rawPage);
  const served = async (): Promise<PageDownload> => ({ html: fixture, requests: 1 });
  const resetPage = () => writeFile(files.rawPage, JSON.stringify(fixturePage()));

  await writeFile(files.rawPage, JSON.stringify({ ...fixturePage(), fetchedAt: at(-9) }));
  assert.equal((await run(null, -9 + 6)).requested, false, 'without a request record, the saved page\'s date counts');
  await rm(files.rawPage);
  const missing = await run(async () => ({ failure: 'GameWith had a server error (HTTP 500)', stop: false, requests: 2 }), -8);
  assert.deepEqual(missing, { wrote: false, requested: true,
    warnings: ['GameWith had a server error (HTTP 500). Kept the saved page.', 'No saved GameWith page; kept ratings.json as it is.'] });

  assert.deepEqual(await run(served, 0), { wrote: true, warnings: [], requested: true });
  assert.equal((await page()).fetchedAt, at(0));
  assert.deepEqual(await json(files.requestLog), { lastRequestAt: at(0) });
  assert.deepEqual(await json(files.out), { source: GAMEWITH.skillsPage, fetchedAt: at(0), ratings: buildRatings(fixturePage(), skills, rawSkills) });

  assert.equal((await run(null, 6)).requested, false, 'asked less than a week ago');
  assert.equal((await run(null, 30, { offline: true })).requested, false, 'offline');
  assert.equal((await run(served, 1, { force: true })).requested, true, 'forced');
  await resetPage();

  const failed = await run(async () => ({ failure: 'GameWith had a server error (HTTP 500)', stop: false, requests: 2 }), 9);
  assert.deepEqual(failed.warnings, [`GameWith had a server error (HTTP 500). Kept the saved page from ${at(0)}.`]);
  assert.equal((await run(null, 10)).requested, false, 'a failed request also waits a week');

  const refused = await run(async () => ({ failure: 'GameWith refused the request (HTTP 429)', stop: true, requests: 1 }), 17);
  assert.equal(refused.wrote, true, 'the ratings are rebuilt from the saved page');
  assert.deepEqual(refused.warnings, [`GameWith refused the request (HTTP 429). Kept the saved page from ${at(0)}. No further request is made until someone has checked this and removed the refusal from requests.json.`]);
  assert.equal((await page()).fetchedAt, at(0));
  assert.deepEqual(await json(files.requestLog), { lastRequestAt: at(17), refusal: { at: at(17), reason: 'GameWith refused the request (HTTP 429)' } });
  const held = await run(null, 60);
  assert.equal(held.requested, false, 'a recorded refusal stops later requests');
  assert.match(held.warnings[0]!, /^GameWith stopped requests on .* none is made until someone has checked it and removed the refusal from requests\.json or run with --force/);
  await run(async () => ({ failure: 'request failed: timeout', stop: false, requests: 2 }), 60, { force: true });
  assert.equal((await json(files.requestLog)).refusal?.at, at(17), 'a forced request that fails keeps the refusal');
  assert.equal((await run(served, 60, { force: true })).requested, true, 'forced after a refusal');
  assert.deepEqual(await json(files.requestLog), { lastRequestAt: at(60) }, 'a successful request clears the refusal');
  await resetPage();

  for (const corrupt of ['{"lastRequestAt":"' + at(60) + '",}', '{"lastRequestAt":"soon"}', '{"lastRequestAt":"' + at(60) + '","refusal":null}']) {
    await writeFile(files.requestLog, corrupt);
    const unreadable = await run(null, 90);
    assert.equal(unreadable.requested, false, corrupt);
    assert.match(unreadable.warnings[0]!, /^requests\.json cannot be read .* no request is made until it is fixed or removed/, corrupt);
  }
  await writeFile(files.requestLog, JSON.stringify({ lastRequestAt: at(60) }));

  const reshaped = await run(async () => ({ html: '<html>new layout</html>', requests: 1 }), 68);
  assert.match(reshaped.warnings[0]!, /^The GameWith page has changed shape \(The page no longer assigns window\.skillDatas\)\. Kept the saved page from 2026-12-06/);
  assert.equal((await page()).fetchedAt, at(0));

  const before = await readFile(files.out, 'utf8');
  const sparse = fixturePage();
  sparse.skillDatas = sparse.skillDatas.filter((row) => row.c !== '1');
  await writeFile(files.rawPage, JSON.stringify(sparse));
  const dropped = await run(null, 0, { offline: true });
  assert.deepEqual(dropped, { wrote: false, warnings: ['The saved page rates 2 skills against 8 now; kept ratings.json as it is.'], requested: false });
  assert.equal(await readFile(files.out, 'utf8'), before);
  const sparseHtml = fixture.replace(/\{'n':'[^']*','k':'[^']*','c':'1'[^}]*\},/g, '');
  const thin = await run(async () => ({ html: sparseHtml, requests: 1 }), 76);
  assert.deepEqual(thin.warnings, ['The new page rates 2 skills against 8 now; kept the saved page and ratings.json as they are.']);
  assert.deepEqual(await page(), sparse, 'a refused new page does not replace the saved one');
  assert.equal(await readFile(files.out, 'utf8'), before);
});
