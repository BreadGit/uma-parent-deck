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
  assert.equal(page.skillDatas.length, 11);
  assert.deepEqual(page.evoSkillDatas[0], { sa: '脱出大作戦', sb: '脱出術', sp: 633, r: '7', r2: '' });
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

async function serve(handler: (count: number, res: import('node:http').ServerResponse) => void) {
  let count = 0;
  const server = createServer((_req, res) => handler(++count, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { url: `http://127.0.0.1:${address.port}/`, count: () => count, close: () => { server.closeAllConnections(); server.close(); } };
}

test('the page request: one request, one retry after a server error and its Retry-After, and a stop on refusals and bot checks', async (t) => {
  const waits: number[] = [];
  const get = (url: string) => downloadSkillPage(url, { delayMs: 5, wait: async (ms) => { waits.push(ms); } });
  const cases: [string, (n: number, res: import('node:http').ServerResponse) => void, (d: PageDownload) => void, number][] = [
    ['page', (_n, res) => res.end(fixture), (d) => assert.ok('html' in d && d.html === fixture), 1],
    ['server error, then the page', (n, res) => { res.writeHead(n === 1 ? 503 : 200, n === 1 ? { 'Retry-After': '2' } : {}); res.end(n === 1 ? '' : fixture); },
      (d) => { assert.ok('html' in d); assert.deepEqual(waits.splice(0), [2000]); }, 2],
    ['two server errors', (_n, res) => { res.writeHead(500); res.end(); }, (d) => assert.deepEqual(d, { failure: 'HTTP 500', stop: false, requests: 2 }), 2],
    ['a long Retry-After', (_n, res) => { res.writeHead(503, { 'Retry-After': '3600' }); res.end(); }, (d) => assert.ok('failure' in d && !d.stop), 1],
    ['rate limited', (_n, res) => { res.writeHead(429, { 'Retry-After': '120' }); res.end(); },
      (d) => assert.deepEqual(d, { failure: 'GameWith refused the request (HTTP 429, Retry-After 120)', stop: true, requests: 1 }), 1],
    ['forbidden', (_n, res) => { res.writeHead(403); res.end(); }, (d) => assert.ok('failure' in d && d.stop), 1],
    ['bot check', (_n, res) => res.end('<title>Just a moment...</title><div id="challenge-platform"></div>'),
      (d) => assert.deepEqual(d, { failure: 'GameWith answered with a bot check instead of the page', stop: true, requests: 1 }), 1],
  ];
  for (const [name, handler, check, requests] of cases) {
    const server = await serve(handler);
    t.after(server.close);
    waits.length = 0;
    check(await get(server.url));
    assert.equal(server.count(), requests, name);
  }
});

test('the refresh requests at most weekly, keeps the saved page and ratings when the page fails, and rebuilds offline', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'uma-skill-ratings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = { rawPage: join(dir, 'page.json'), refusalFile: join(dir, 'refusal.json'), out: join(dir, 'ratings.json'), skillsFile: join(dir, 'skills.json'), rawSkillsFile: join(dir, 'raw-skills.json') };
  await writeFile(files.skillsFile, JSON.stringify(skills));
  await writeFile(files.rawSkillsFile, JSON.stringify(rawSkills));
  const fetchedAt = Date.parse('2026-12-06T00:00:00.000Z');
  const day = 86_400_000;
  const run = async (download: (() => Promise<PageDownload>) | null, now: number, extra: { offline?: boolean; force?: boolean } = {}) => {
    const warnings: string[] = [];
    let requested = false;
    const wrote = await refreshSkillRatings({ ...files, ...extra, now: () => now, log: () => {}, warn: (m) => warnings.push(m),
      download: async () => { requested = true; assert.ok(download, 'no request expected'); return download(); } });
    return { wrote, warnings, requested };
  };
  const page = async () => JSON.parse(await readFile(files.rawPage, 'utf8'));
  const ratings = async () => JSON.parse(await readFile(files.out, 'utf8'));

  const missing = await run(async () => ({ failure: 'HTTP 500', stop: false, requests: 2 }), fetchedAt);
  assert.deepEqual(missing, { wrote: false, warnings: ['HTTP 500. Kept the saved page.', 'No saved GameWith page; kept ratings.json as it is.'], requested: true });

  const first = await run(async () => ({ html: fixture, requests: 1 }), fetchedAt);
  assert.deepEqual(first, { wrote: true, warnings: [], requested: true });
  assert.equal((await page()).fetchedAt, '2026-12-06T00:00:00.000Z');
  assert.deepEqual(await ratings(), { source: GAMEWITH.skillsPage, fetchedAt: '2026-12-06T00:00:00.000Z', ratings: buildRatings(fixturePage(), skills, rawSkills) });

  assert.equal((await run(null, fetchedAt + 6 * day)).requested, false, 'a page under a week old is not requested again');
  assert.equal((await run(null, fetchedAt + 30 * day, { offline: true })).requested, false, 'offline');
  assert.equal((await run(async () => ({ html: fixture, requests: 1 }), fetchedAt + day, { force: true })).requested, true, 'forced');
  await writeFile(files.rawPage, JSON.stringify(fixturePage()));

  const refused = await run(async () => ({ failure: 'GameWith refused the request (HTTP 429)', stop: true, requests: 1 }), fetchedAt + 8 * day);
  assert.equal(refused.wrote, true, 'the ratings are rebuilt from the saved page');
  assert.deepEqual(refused.warnings, ['GameWith refused the request (HTTP 429). Kept the saved page from 2026-12-06T00:00:00.000Z. No further request is made until someone has checked this and removed refusal.json.']);
  assert.equal((await page()).fetchedAt, '2026-12-06T00:00:00.000Z');
  assert.deepEqual(JSON.parse(await readFile(files.refusalFile, 'utf8')), { at: new Date(fetchedAt + 8 * day).toISOString(), reason: 'GameWith refused the request (HTTP 429)' });
  const held = await run(null, fetchedAt + 30 * day);
  assert.equal(held.requested, false, 'a recorded refusal stops later requests');
  assert.match(held.warnings[0]!, /^GameWith refused a request on .* no request is made until someone has checked it and removed refusal\.json or run with --force/);
  assert.equal((await run(async () => ({ html: fixture, requests: 1 }), fetchedAt + 30 * day, { force: true })).requested, true, 'forced after a refusal');
  await assert.rejects(readFile(files.refusalFile), 'a successful request clears the refusal');
  await writeFile(files.rawPage, JSON.stringify(fixturePage()));

  const reshaped = await run(async () => ({ html: '<html>new layout</html>', requests: 1 }), fetchedAt + 8 * day);
  assert.match(reshaped.warnings[0]!, /^The GameWith page has changed shape \(The page no longer assigns window\.skillDatas\)\. Kept the saved page from 2026-12-06/);
  assert.equal((await page()).fetchedAt, '2026-12-06T00:00:00.000Z');

  const before = await readFile(files.out, 'utf8');
  const sparse = fixturePage();
  sparse.skillDatas = sparse.skillDatas.filter((row) => row.c !== '1');
  await writeFile(files.rawPage, JSON.stringify(sparse));
  const dropped = await run(null, fetchedAt, { offline: true });
  assert.deepEqual(dropped, { wrote: false, warnings: ['The saved page rates 2 skills against 8 now; kept ratings.json as it is.'], requested: false });
  assert.equal(await readFile(files.out, 'utf8'), before);
  const sparseHtml = fixture.replace(/\{'n':'[^']*','k':'[^']*','c':'1'[^}]*\},/g, '');
  const thin = await run(async () => ({ html: sparseHtml, requests: 1 }), fetchedAt + 8 * day);
  assert.deepEqual(thin.warnings, ['The new page rates 2 skills against 8 now; kept the saved page and ratings.json as they are.']);
  assert.deepEqual(await page(), sparse, 'a refused new page does not replace the saved one');
  assert.equal(await readFile(files.out, 'utf8'), before);
});
