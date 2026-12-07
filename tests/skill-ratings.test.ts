import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { constants as h2, createSecureServer } from 'node:http2';
import { access, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { buildRatings, classifyWiki, entryProblem, evolvedRoster, htmlText, listChange, parseArgs, parseSkillList, parseSkillPage,
  refreshSkillRatings, validateCache, validateRecord, MAX_CHANGED_VALUES, RATING_RANGE, type RefreshOptions, type WikiCache } from '../scripts/fetch-skill-ratings.ts';
import { NoAnswer, UMAMUSU_WIKI, isBotCheck, requestOnce, visibleText, type Body, type Head, type Transport } from '../scripts/source-request.ts';
import { uniqueEffectText } from '../scripts/page-cache.ts';
import type { Outcome } from '../scripts/source-host.ts';
import type { Skill } from '../src/types.ts';

const listFixture = await readFile(new URL('fixtures/umamusu-wiki-list-of-skills.html', import.meta.url), 'utf8');
const pageFixture = await readFile(new URL('fixtures/umamusu-wiki-skill-102001211.html', import.meta.url), 'utf8');
const hashPageFixture = await readFile(new URL('fixtures/umamusu-wiki-skill-103801111.html', import.meta.url), 'utf8');
const BREAKAWAY = 102001211, ESCAPE_ARTIST = 200541;
const AT = '2026-12-06T00:00:00.000Z';
const NOW = Date.parse(AT);
const DAY = 86_400_000;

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

const firstRow = /<tr><td><span typeof="mw:File">[\s\S]*?<\/td><\/tr>/.exec(listFixture)![0];

test('the list parser refuses a page that is not the list of skills or has a changed table', () => {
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
    ['an inherited entity name', listFixture.replace(firstRow, firstRow.replace('右回り◎', '右回り&constructor;')), /entity/],
    ['an unfinished table', listFixture.replace('</tbody></table>', '</tbody>'), /does not end/],
    ['no tables', listFixture.split('<table')[0]! + listFixture.slice(listFixture.lastIndexOf('</table>') + 8), /no skill table/],
    ['a page name only inside a comment', listFixture.replace('"wgPageName":"Game:List_of_Skills"', '"wgPageName":"Main_Page"').replace('<body', '<!-- "wgPageName":"Game:List_of_Skills" --><body'), /not Game:List_of_Skills/],
  ];
  for (const [name, html, error] of changes) assert.throws(() => parseSkillList(html), error, name);
  assert.deepEqual(parseSkillList(listFixture.replace(firstRow, firstRow + firstRow))['200011'], { base: 174, nameJp: '右回り◎' }, 'an agreeing repeat');
  assert.equal(htmlText('<i>a&amp;b&#39;c&#x41;&nbsp;</i>'), "a&b'cA");
});

test('an evolved skill\'s page gives its evaluation points, Japanese name and the skill it evolves from', () => {
  assert.deepEqual(parseSkillPage(pageFixture, BREAKAWAY, AT), { base: 633, nameJp: '脱出大作戦', evolvesFrom: ESCAPE_ARTIST, fetchedAt: AT });
  assert.deepEqual(parseSkillPage(hashPageFixture, 103801111, AT), { base: 394, nameJp: '#カワイイかく乱♪', evolvesFrom: 201371, fetchedAt: AT },
    'a name starting with # turns the English line into a list, and the Japanese name is still the header\'s italic line');
  assert.throws(() => parseSkillPage(hashPageFixture.replace('<i>#カワイイかく乱♪</i>', '<i></i>'), 103801111, AT), /name is empty/);
  assert.throws(() => parseSkillPage(pageFixture.replace('<i>脱出大作戦</i>', '<i>a</i><i>b</i>'), BREAKAWAY, AT), /more than one Japanese name/);
  assert.throws(() => parseSkillPage(pageFixture, 100101111, AT), /not Game:Skills\/100101111/);
  assert.throws(() => parseSkillPage(pageFixture.replace('<td><b>633</b>', '<td><b>?</b>'), BREAKAWAY, AT), /one evaluation value/);
  assert.throws(() => parseSkillPage(pageFixture.replace('>Evaluation Points<', '>Evaluation Points<x>Evaluation Points<'), BREAKAWAY, AT), /one evaluation value/);
  assert.throws(() => parseSkillPage(pageFixture.replace('<th>Evolves From</th>', '<th>Evolves</th>'), BREAKAWAY, AT), /evolves from/);
  assert.throws(() => parseSkillPage(pageFixture.replaceAll(UMAMUSU_WIKI.licenseUrl, ''), BREAKAWAY, AT), /licence/);
});

test('a parser takes exactly one visible score and one visible parent link', () => {
  assert.throws(() => parseSkillPage(pageFixture.replace('<td><b>633</b>', '<td><b>345</b> <b>633</b>'), BREAKAWAY, AT), /one evaluation value/, 'two bold numbers');
  const link = `<a href="/Game:Skills/${ESCAPE_ARTIST}" title="Game:Skills/${ESCAPE_ARTIST}">Escape Artist</a>`;
  assert.throws(() => parseSkillPage(pageFixture.replace(link, `<!-- ${link} -->Escape Artist`), BREAKAWAY, AT), /one skill it evolves from/,
    'the only parent link is inside a comment');
  assert.throws(() => parseSkillPage(pageFixture.replace(link, `${link}<a href="/Game:Skills/200011" title="Game:Skills/200011">x</a>`), BREAKAWAY, AT), /one skill it evolves from/);
  assert.equal(parseSkillPage(pageFixture.replace('<td><b>633</b>', '<td><!-- <b>345</b> --><b>633</b>'), BREAKAWAY, AT).base, 633, 'a commented-out value is not seen');
});

test('a bold value in <strong> counts, and a link or value inside a script is not seen', () => {
  assert.throws(() => parseSkillPage(pageFixture.replace('<td><b>633</b> ', '<td><b>633</b> <strong>700</strong> '), BREAKAWAY, AT), /one evaluation value/);
  const link = `<a href="/Game:Skills/${ESCAPE_ARTIST}" title="Game:Skills/${ESCAPE_ARTIST}">Escape Artist</a>`;
  assert.throws(() => parseSkillPage(pageFixture.replace(link, `<script>document.write('${link}')</script>Escape Artist`), BREAKAWAY, AT), /one skill it evolves from/,
    'the only parent link is inside a script');
  assert.throws(() => parseSkillPage(pageFixture.replace('<td><b>633</b>', '<td><script>"<b>345</b>"</script><b>633</b>'), BREAKAWAY, AT), /one evaluation value/,
    'a script before the value');
  const row = firstRow.replace(/<a href="\/Game:Skills\/200011" title="Game:Skills\/200011">([\s\S]*?)<\/a>/, '<script>"<a href=\\"/Game:Skills/200011\\" title=\\"Game:Skills/200011\\">$1</a>"</script>');
  assert.notEqual(row, firstRow);
  assert.throws(() => parseSkillList(listFixture.replace(firstRow, row)), /unfamiliar row/, 'a list row whose link is inside a script');
});

test('the page parsers take linear time on hostile pages', () => {
  const hostile = ['<'.repeat(60_000), `<a href="/Game:Skills/1" title="Game:Skills/1">${'x'.repeat(10)}`.repeat(3_000), '<i>'.repeat(30_000),
    '<div class="skill-page-header">'.repeat(3_000), '<div class="skill-info-container"><table class="wikitable uma-theme"><caption>Skill Info</caption><tbody>'.repeat(1_000),
    '<script'.repeat(10_000), '<span class="text">'.repeat(5_000), `${'<tr><th>'.repeat(3_000)}${'</th><td>'.repeat(3_000)}`, '<p><b>'.repeat(10_000), '<div'.repeat(15_000)];
  const parses: [string, (h: string) => unknown][] = [
    ['bot check', isBotCheck], ['visible text', visibleText], ['fragment text', htmlText], ['unique effect', uniqueEffectText],
    ['list row', (h) => parseSkillList(listFixture.replace(firstRow, firstRow.replace('<i>', `${h}<i>`)))],
    ['skill header', (h) => parseSkillPage(pageFixture.replace('<p><b>', `${h}<p><b>`), BREAKAWAY, AT)],
    ['skill info', (h) => parseSkillPage(pageFixture.replace('<th>Evolves From</th>', `${h}<th>Evolves From</th>`), BREAKAWAY, AT)],
    ['page end', (h) => parseSkillPage(pageFixture.replace('</body>', `${h}</body>`), BREAKAWAY, AT)],
  ];
  for (const [name, parse] of parses) {
    for (const h of hostile) {
      const started = performance.now();
      try { parse(h); } catch { /* refusing the page is fine */ }
      const ms = performance.now() - started;
      assert.ok(ms < 500, `${name} took ${Math.round(ms)} ms on ${JSON.stringify(h.slice(0, 40))}… (${h.length} characters)`);
    }
  }
});

test('a parent id beyond the safe integers stops the parser', () => {
  const page = pageFixture.replaceAll(`Game:Skills/${ESCAPE_ARTIST}`, 'Game:Skills/9007199254740992');
  assert.throws(() => parseSkillPage(page, BREAKAWAY, AT), /not a skill id/);
});

test('bot prompts are matched on visible text, and challenge products on their markup', () => {
  assert.equal(isBotCheck(listFixture) || isBotCheck(pageFixture) || isBotCheck(hashPageFixture), false, 'the real pages, which name captchas in their scripts');
  const above = (html: string) => listFixture.replace('<body', `${html}<body`);
  for (const prompt of ['<p>Confirm you are not <strong>a</strong> bot</p>', '<p>Verify that you are&nbsp;human</p>', '<p>Complete the CAPTCHA</p>',
    '<p>Verify you are</p><p>human</p>', '<p>Are you a robot?</p>', '<div>Checking your browser before accessing</div>', '<p>Verifying you&#39;re human</p>']) {
    assert.equal(isBotCheck(above(prompt)), true, prompt);
  }
  for (const markup of ['<title>Just a moment...</title>', '<script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script>', '<div class="cf-turnstile"></div>',
    '<div class="g-recaptcha" data-sitekey="x"></div>', '<script src="https://js.hcaptcha.com/1/api.js"></script>', '<script id="anubis_challenge" type="application/json">{}</script>',
    '<script>window._cf_chl_opt={}</script>', '<script>var s = "https:\\/\\/challenges.cloudflare.com\\/turnstile\\/v0\\/api.js";</script>',
    "<script>load('https://www.google.com/recaptcha/api.js')</script>", '<p>Confirm you are not&NonBreakingSpace;a bot</p>']) {
    assert.equal(isBotCheck(above(markup)), true, markup);
  }
  for (const ordinary of ['<!-- served without Anubis -->', '<p>The wiki has bot protection notes.</p>', '<!-- <p>not a bot</p> -->',
    '<script>var t = "Confirm you are not a bot";</script>', '<p>This skill helps a runner who is not about to bother.</p>']) {
    assert.equal(isBotCheck(above(ordinary)), false, ordinary);
  }
});

const headOf = (status: number, headers: [string, string][] = []): Head => ({ status, headers });
const body = (text: string, complete = true, problem?: string) => ({ bytes: Buffer.from(text), complete, ...(problem ? { problem } : {}) });
const RANK: Record<string, number> = { page: 0, missing: 0, wait: 1, refused: 2 };
const classifyHead = (head: Head, now: number, allowMissing = false) => classifyWiki({ head }, now, { allowMissing });
const classifyWhole = (head: Head, b: Body, allowMissing = false) => classifyWiki({ head, body: b }, NOW, { allowMissing });

test('the headers decide a server error\'s wait, a refusal, or a page that may be read', () => {
  const at = (status: number, headers: [string, string][] = []) => classifyHead(headOf(status, headers), NOW);
  assert.deepEqual(at(503), { kind: 'wait', why: 'the wiki had a server error', detail: 'HTTP 503', until: NOW + DAY });
  assert.deepEqual(at(503, [['retry-after', String(3 * 86_400)]]),
    { kind: 'wait', why: 'the wiki had a server error', detail: 'HTTP 503, Retry-After 259200', retryAfter: '259200', until: NOW + 3 * DAY });
  assert.equal(at(502, [['retry-after', 'Thu, 10 Dec 2026 00:00:00 GMT']]).until, Date.parse('2026-12-10T00:00:00Z'));
  assert.deepEqual(at(429, [['retry-after', '120']]), { kind: 'refused', why: 'the wiki refused the request', detail: 'HTTP 429, Retry-After 120', retryAfter: '120', until: NOW + 120_000 });
  assert.deepEqual(at(403), { kind: 'refused', why: 'the wiki refused the request', detail: 'HTTP 403' });
  assert.deepEqual(at(301, [['location', '/elsewhere']]), { kind: 'refused', why: 'the wiki did not serve the page', detail: 'HTTP 301, to /elsewhere' });
  for (const status of [101, 204, 304, 404, 410, 421]) assert.equal(at(status).kind, 'refused', String(status));
  assert.deepEqual(at(200), { kind: 'page', why: 'the wiki served the page', detail: 'HTTP 200' });
  assert.equal(at(200, [['cf-mitigated', 'challenge']]).kind, 'refused', 'a challenge header');
  for (const value of ['soon', '5, 259200', '-5', '9'.repeat(20), 'Thursday, 10-Dec-26 00:00:00 GMT']) {
    assert.equal(at(503, [['retry-after', value]]).kind, 'refused', `a Retry-After that cannot be read or recorded: ${value}`);
  }
});

test('an encoded answer is a refusal that keeps its status\'s Retry-After', () => {
  const encoded = classifyHead(headOf(429, [['content-encoding', '__proto__'], ['retry-after', '600']]), NOW);
  assert.deepEqual([encoded.kind, encoded.until], ['refused', NOW + 600_000]);
  assert.match(encoded.why, /encoded answer \(__proto__\)/);
  const gzip = classifyHead(headOf(200, [['content-encoding', 'gzip']]), NOW);
  assert.equal(gzip.kind, 'refused');
  assert.equal(classifyWhole(headOf(200, [['content-encoding', 'gzip']]), body(`<title>Just a moment...</title>`)).kind, 'refused', 'its body cannot make it more lenient');
  assert.equal(classifyHead(headOf(200, [['content-encoding', 'identity']]), NOW).kind, 'page');
});

test('every Retry-After line counts, on every status, and a cut-short body cannot shorten it', () => {
  for (const lines of [['5', '259200'], ['259200', '5']]) {
    const outcome = classifyHead(headOf(503, lines.map((v) => ['retry-after', v] as [string, string])), NOW);
    assert.equal(outcome.until, NOW + 3 * DAY, lines.join(' then '));
  }
  const cut = classifyWhole(headOf(200, [['retry-after', '259200']]), body('<html>', false, 'the body was cut short'));
  assert.deepEqual([cut.kind, cut.until], ['refused', NOW + 3 * DAY], 'a truncated 200 with three days');
  const sixty = classifyHead(headOf(404, [['retry-after', String(60 * 86_400)]]), NOW);
  assert.deepEqual([sixty.kind, sixty.until], ['refused', NOW + 60 * DAY], 'an evolved page\'s 404 asking for 60 days');
  assert.equal(classifyWhole(headOf(404), body('', false, 'cut')).kind, 'refused', 'a truncated 404');
  assert.equal(classifyWhole(headOf(404), body('', false, 'cut'), true).kind, 'refused', 'a truncated 404 of an evolved page');
  const missing = classifyWhole(headOf(404, [['retry-after', '600']]), body('<html></html>'), true);
  assert.deepEqual([missing.kind, missing.until], ['missing', NOW + 600_000], 'a missing evolved page keeps its Retry-After for the whole wiki');
});

test('the body can only make the outcome stricter', () => {
  const heads: Head[] = [200, 204, 302, 403, 404, 429, 500, 503].flatMap((status) =>
    [[], [['retry-after', '259200']] as [string, string][]].map((headers) => headOf(status, headers)));
  const bodies = [body(pageFixture), body('<html>', false, 'cut short'), body('', false, 'the body is larger than 3 bytes'), body('<div class="cf-turnstile"></div>')];
  for (const allowMissing of [false, true]) {
    for (const head of heads) {
      const early: Outcome = classifyHead(head, NOW, allowMissing);
      for (const b of bodies) {
        const after = classifyWhole(head, b, allowMissing);
        assert.ok(RANK[after.kind]! >= RANK[early.kind]!, `${early.detail}: ${early.kind} became ${after.kind}`);
        assert.ok(after.until === undefined ? early.until === undefined : after.until >= (early.until ?? 0), early.detail);
      }
    }
  }
});

async function serve(handler: (count: number, res: ServerResponse) => void) {
  let count = 0;
  const headers: IncomingHttpHeaders[] = [];
  const server = createServer((req, res) => { headers.push(req.headers); handler(++count, res); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { url: `http://127.0.0.1:${address.port}/`, count: () => count, headers, close: () => { server.closeAllConnections(); server.close(); } };
}
const options = { userAgent: UMAMUSU_WIKI.userAgent, timeoutMs: 2_000, maxBytes: UMAMUSU_WIKI.maxBytes };

test('one call sends one plain request with nothing identifying, and reads every header line', async (t) => {
  const server = await serve((_n, res) => { res.writeHead(503, [['Retry-After', '5'], ['Retry-After', '259200']]); res.end(); });
  t.after(server.close);
  const reply = await requestOnce(server.url, options);
  assert.deepEqual(reply.headers.filter(([name]) => name === 'retry-after'), [['retry-after', '5'], ['retry-after', '259200']]);
  assert.equal(server.count(), 1);
  const [sent] = server.headers;
  assert.equal(sent!['user-agent'], UMAMUSU_WIKI.userAgent);
  assert.equal(sent!['accept-encoding'], 'identity');
  for (const identifying of ['cookie', 'referer', 'from', 'authorization']) assert.equal(sent![identifying], undefined, identifying);
});

test('a request settles by its deadline on every kind of answer, and bounds the body', async (t) => {
  const upgrade = createServer();
  upgrade.on('request', (req) => req.socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n'));
  await new Promise<void>((resolve) => upgrade.listen(0, '127.0.0.1', resolve));
  t.after(() => { upgrade.closeAllConnections(); upgrade.close(); });
  const started = performance.now();
  const switched = await requestOnce(`http://127.0.0.1:${(upgrade.address() as { port: number }).port}/`, { ...options, timeoutMs: 300 });
  assert.deepEqual([switched.status, switched.complete], [101, false], 'HTTP 101');
  assert.ok(performance.now() - started < 1_000);

  const hang = await serve(() => {});
  t.after(hang.close);
  await assert.rejects(requestOnce(hang.url, { ...options, timeoutMs: 100 }), NoAnswer, 'no status line');
  const endless = await serve((_n, res) => { res.writeHead(200); res.write('<html>'); });
  t.after(endless.close);
  const late = await requestOnce(endless.url, { ...options, timeoutMs: 200 });
  assert.deepEqual([late.complete, late.problem], [false, 'no complete answer within 200 ms']);

  const big = await serve((_n, res) => res.end(`<html>${'x'.repeat(4 * 1024 * 1024)}</html>`));
  t.after(big.close);
  const oversized = await requestOnce(big.url, options);
  assert.equal(oversized.complete, false);
  assert.ok(oversized.bytes.length <= UMAMUSU_WIKI.maxBytes);
  const gzip = await serve((_n, res) => { res.writeHead(200, { 'Content-Encoding': 'gzip' }); res.end(gzipSync(`<html>${'x'.repeat(4 * 1024 * 1024)}</html>`)); });
  t.after(gzip.close);
  const encoded = await requestOnce(gzip.url, options);
  assert.ok(encoded.bytes.length < 1024 * 1024, 'an encoded body is not decoded');
  assert.equal(classifyHead(encoded, NOW).kind, 'refused');
});

test('an answer that is not readable HTTP is a refusal that is not mistaken for no answer', async (t) => {
  const answers: [string, boolean][] = [['HTTP/1.1 429 Too Many Requests\r\nRetry-After: 259200\r\nRetry-After : 259200\r\n\r\n', true],
    [`HTTP/1.1 403 Forbidden\r\nContent-Security-Policy: ${'x'.repeat(20_000)}\r\n\r\n`, true], ['SSH-2.0-OpenSSH\r\n', true],
    ['HTTP/1.1 429 Too Many Requests\r\nRetry-After: 2592000\r\n', true], ['HTTP/1.1 429 Too Many Requests\r\nRetry-After: 2592000\r\n', false]];
  for (const [raw, close] of answers) {
    const server = createServer();
    server.on('connection', (socket) => socket.once('data', () => (close ? socket.end(raw) : socket.write(raw))));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const { files, run, json } = await setup(t);
    t.after(() => server.closeAllConnections());
    await run({ skillPages: 0, request: (_url, onHead) => requestOnce(`http://127.0.0.1:${(server.address() as { port: number }).port}/`, { ...options, timeoutMs: 300 }, onHead) });
    const record = await json(files.requestRecord);
    assert.match(record.refusal?.reason ?? 'none', /^the answer is not readable HTTP/, `${raw.slice(0, 40)} ${close ? 'closed' : 'stalled'}`);
  }
  const early = createServer();
  early.on('connection', (socket) => socket.once('data', () => socket.end('HTTP/1.1 103 Early Hints\r\nRetry-After: 2592000\r\n\r\nHTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n')));
  await new Promise<void>((resolve) => early.listen(0, '127.0.0.1', resolve));
  t.after(() => early.close());
  const hinted = await requestOnce(`http://127.0.0.1:${(early.address() as { port: number }).port}/`, options);
  assert.deepEqual([hinted.status, classifyHead(hinted, NOW).until], [503, NOW + 30 * DAY], 'an interim answer\'s Retry-After counts');
  assert.equal(classifyHead(headOf(200, [['transfer-encoding', 'gzip, chunked']]), NOW).kind, 'refused', 'a compressed transfer coding');
  assert.equal(classifyHead(headOf(200, [['transfer-encoding', 'chunked']]), NOW).kind, 'page');
});

test('one call sends one request on one connection, even when the server asks to retry or answers in HTTP/2', async (t) => {
  let connections = 0, requests = 0;
  const plain = createServer((_req, res) => { requests++; res.writeHead(421); res.end(); });
  plain.on('connection', () => connections++);
  await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve));
  t.after(() => { plain.closeAllConnections(); plain.close(); });
  assert.equal((await requestOnce(`http://127.0.0.1:${(plain.address() as { port: number }).port}/`, options)).status, 421);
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
  assert.equal((await requestOnce(`https://127.0.0.1:${(tls.address() as { port: number }).port}/`, { ...options, ca: cert })).status, 421);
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
const roster = evolvedRoster(skills, rawSkills);
const evolvedPage = (id: number, base = 633, nameJp = '脱出大作戦', from = ESCAPE_ARTIST) => pageFixture.replaceAll(String(BREAKAWAY), String(id))
  .replace('<td><b>633</b>', `<td><b>${base}</b>`).replace('<i>脱出大作戦</i>', `<i>${nameJp}</i>`).replaceAll(`Game:Skills/${ESCAPE_ARTIST}"`, `Game:Skills/${from}"`);
const pages: Record<string, string> = {
  [UMAMUSU_WIKI.listPage]: listFixture,
  [UMAMUSU_WIKI.skillPage(String(BREAKAWAY))]: pageFixture,
  [UMAMUSU_WIKI.skillPage('102001212')]: evolvedPage(102001212, 700, '二番目', 200014),
  [UMAMUSU_WIKI.skillPage('102001213')]: evolvedPage(102001213, 500, '三番目', 200011),
};

test('one entry check covers the id, every field, and with the roster GameTora\'s name and parent', () => {
  const entry = { base: 633, nameJp: '脱出大作戦', evolvesFrom: ESCAPE_ARTIST, fetchedAt: AT };
  assert.equal(entryProblem(String(BREAKAWAY), entry, 'evolved', roster), null);
  const problems: [string, unknown, RegExp][] = [
    ['019', entry, /not a skill id/], ['19', entry, /not a released evolved skill/], [String(BREAKAWAY), { ...entry, base: 1001 }, /evaluation value/],
    [String(BREAKAWAY), { ...entry, evolvesFrom: 9007199254740992 }, /not a skill id to evolve from/], [String(BREAKAWAY), { ...entry, extra: 1 }, /exactly the fields/],
    [String(BREAKAWAY), { ...entry, nameJp: '別名' }, /names it 別名, GameTora 脱出大作戦/], [String(BREAKAWAY), { ...entry, evolvesFrom: 200011 }, /evolve from skill 200011, GameTora from 200541/],
  ];
  for (const [id, value, error] of problems) assert.match(entryProblem(id, value, 'evolved', roster) ?? 'none', error, `${id} ${JSON.stringify(value)}`);
  assert.equal(entryProblem('19', entry, 'evolved'), null, 'without the roster, only the shape');
  assert.throws(() => parseSkillPage(pageFixture.replace('<i>脱出大作戦</i>', '<i>別名</i>'), BREAKAWAY, AT, roster), /names it 別名/, 'the parser applies it');
});

test('the ratings take each released skill\'s wiki value when its name and origin agree with GameTora, and list the rest', () => {
  const cache: WikiCache = { source: UMAMUSU_WIKI.listPage, license: UMAMUSU_WIKI.license, fetchedAt: AT, ratings: parseSkillList(listFixture),
    evolved: { [BREAKAWAY]: parseSkillPage(pageFixture, BREAKAWAY, AT), 102001212: { base: 700, nameJp: '二番目', evolvesFrom: 200011, fetchedAt: AT } } };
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

/** An answer for the fake transport: a status, a body, header lines, and whether the body arrived whole. */
interface Spec { status: number; body?: string; headers?: [string, string][]; complete?: boolean }
const page = (html: string): Spec => ({ status: 200, body: html });
const fake = (spec: (url: string) => Spec): Transport => async (url, onHead) => {
  const { status, body: text = '', headers = [], complete = true } = spec(url);
  await onHead({ status, headers });
  return { status, headers, bytes: Buffer.from(text), complete, ...(complete ? {} : { problem: 'the body was cut short' }) };
};

async function setup(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'uma-skill-ratings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = { cache: join(dir, 'cache.json'), requestRecord: join(dir, 'requests', 'wiki.json'), out: join(dir, 'ratings.json'),
    skillsFile: join(dir, 'skills.json'), rawSkillsFile: join(dir, 'raw-skills.json') };
  await writeFile(files.skillsFile, JSON.stringify(skills));
  await writeFile(files.rawSkillsFile, JSON.stringify(rawSkills));
  let clock = NOW;
  let ticks = 0;
  const monotonic = { now: () => ticks, sleep: async (ms: number) => { ticks += ms; } };
  const asked: string[] = [], times: number[] = [];
  let answer: (url: string) => Spec = (url) => (pages[url] ? page(pages[url]) : { status: 404 });
  const run = async (extra: RefreshOptions = {}) => {
    const warnings: string[] = [], logs: string[] = [];
    const before = asked.length;
    const inner = extra.request ?? fake((url) => answer(url));
    const wrote = await refreshSkillRatings({ ...files, now: () => clock, clock: monotonic, log: (m) => logs.push(m), warn: (m) => warnings.push(m), ...extra,
      request: (url, onHead) => { asked.push(url); times.push(ticks); return inner(url, onHead); } });
    return { wrote, warnings, logs, asked: asked.slice(before) };
  };
  const json = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
  return { dir, files, run, json, times, monotonic, advance: (days: number) => { clock += days * DAY; }, setAnswer: (f: typeof answer) => { answer = f; } };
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
  assert.deepEqual(await json(files.requestRecord), {}, 'answered requests leave no stop');
});

test('a refusal is recorded at once and stops every later request, while the ratings are still rebuilt from the cache', async (t) => {
  const { files, run, json, advance, setAnswer } = await setup(t);
  await run({ skillPages: 1 });
  setAnswer((url) => (url === UMAMUSU_WIKI.listPage ? page(listFixture) : { status: 429, headers: [['retry-after', '600']] }));
  const refused = await run({ skillPages: 2 });
  assert.deepEqual(refused.asked, [UMAMUSU_WIKI.listPage, skillUrl(102001212)], 'the pass stops at the refusal');
  const stop = { at: AT, url: skillUrl(102001212), reason: 'the wiki refused the request (HTTP 429, Retry-After 600)', retryAfter: '600' };
  assert.deepEqual(await json(files.requestRecord), { refusal: stop, wait: { until: '2026-12-06T00:10:00.000Z', ...stop } }, 'the Retry-After also stays as a wait');
  assert.match(refused.warnings[0]!, /removed the refusal from wiki\.json/);
  setAnswer(() => assert.fail('no request after a refusal'));
  advance(365);
  const held = await run({ skillPages: 5 });
  assert.equal(held.wrote, true);
  assert.deepEqual(held.asked, []);
  assert.match(held.warnings[0]!, /^umamusu\.wiki stopped requests on 2026-12-06T00:00:00\.000Z/);
  const savedPage = join(files.cache, '..', 'saved.html');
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
  assert.equal((await json(files.cache)).ratings['200014'].base, 462, 'a newer, changed saved copy is taken');
});

test('a bot check, an unreadable page or a missing page is recorded as a refusal', async (t) => {
  const cases: [string, Spec][] = [['bot check', page(`<title>Just a moment...</title>${listFixture}`)], ['changed page', page('<html>new layout</html>')],
    ['missing list', { status: 404 }], ['challenge header', { status: 200, body: listFixture, headers: [['cf-mitigated', 'challenge']] }]];
  for (const [name, spec] of cases) {
    const { files, run, json, setAnswer } = await setup(t);
    setAnswer(() => spec);
    const result = await run();
    assert.deepEqual(result.asked, [UMAMUSU_WIKI.listPage], name);
    assert.ok((await json(files.requestRecord)).refusal, name);
    assert.equal(result.wrote, false, `${name}: no cache yet, so nothing to build`);
  }
  const { files, run, json, setAnswer } = await setup(t);
  await run({ skillPages: 0 });
  setAnswer((url) => (url === UMAMUSU_WIKI.listPage ? page(listFixture) : { status: 404 }));
  assert.deepEqual((await run()).asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY)]);
  assert.match((await json(files.requestRecord)).refusal.reason, /^the answer cannot be used \(the page does not end\)/, 'an evolved page\'s 404 that is not the wiki\'s missing page stops requests too');
  assert.deepEqual((await run()).asked, []);
});

test('a server error or no answer waits until its time has passed', async (t) => {
  const { files, run, json, advance, setAnswer } = await setup(t);
  setAnswer(() => ({ status: 503, headers: [['retry-after', '172800']] }));
  assert.deepEqual((await run()).asked, [UMAMUSU_WIKI.listPage]);
  assert.deepEqual(await json(files.requestRecord), { wait: { until: '2026-12-08T00:00:00.000Z', at: AT, url: UMAMUSU_WIKI.listPage,
    reason: 'the wiki had a server error (HTTP 503, Retry-After 172800)', retryAfter: '172800' } });
  advance(1);
  assert.deepEqual((await run()).asked, [], 'before the wait ends');
  advance(1);
  const failed = await run({ request: async () => { throw new NoAnswer('connect ECONNREFUSED'); } });
  assert.deepEqual(failed.asked, [UMAMUSU_WIKI.listPage]);
  assert.deepEqual((await json(files.requestRecord)).wait, { until: '2026-12-09T00:00:00.000Z', at: '2026-12-08T00:00:00.000Z', url: UMAMUSU_WIKI.listPage,
    reason: 'the request had no answer (connect ECONNREFUSED) (no answer)' });
  advance(1);
  setAnswer((url) => page(pages[url]!));
  assert.deepEqual((await run()).asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY), skillUrl(102001212), skillUrl(102001213)]);
  const record = await json(files.requestRecord);
  assert.deepEqual([record.wait, record.refusal], [undefined, undefined], 'an answered request ends the wait');
});

const missingPage = (id: number) => pageFixture.replaceAll(String(BREAKAWAY), String(id)).replace(/"wgArticleId":\d+/, '"wgArticleId":0')
  .replace('<div class="skill-page-header">', '<div class="noarticletext mw-content-ltr"><p>There is currently no text in this page.</p></div><div class="skill-page-header">');

test('a cleanly missing evolved page skips that skill for 30 days without stopping the others', async (t) => {
  const { files, run, json, advance, setAnswer } = await setup(t);
  await run({ skillPages: 0 });
  setAnswer((url) => (url === skillUrl(BREAKAWAY) ? { status: 404, body: missingPage(BREAKAWAY) } : page(pages[url]!)));
  const first = await run();
  assert.deepEqual(first.asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY), skillUrl(102001212), skillUrl(102001213)]);
  assert.deepEqual(first.warnings, []);
  const record = await json(files.requestRecord);
  assert.deepEqual(record.skipped, { [BREAKAWAY]: { at: AT, until: '2027-01-05T00:00:00.000Z' } });
  assert.deepEqual([record.refusal, record.wait], [undefined, undefined]);
  assert.equal((await json(files.out)).missing[BREAKAWAY].reason, 'its wiki page has not been read yet');
  advance(29);
  assert.deepEqual((await run()).asked, [UMAMUSU_WIKI.listPage], 'not asked again within 30 days');
  advance(2);
  setAnswer((url) => page(pages[url]!));
  assert.deepEqual((await run()).asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY)], 'asked again once the skip ends');
  assert.equal((await json(files.requestRecord)).skipped, undefined, 'and the skip leaves the record once the value is cached');

  const unrecognised: [string, Spec][] = [['another page', { status: 404, body: missingPage(102001212) }], ['an article', { status: 404, body: pageFixture }],
    ['a challenge', { status: 404, body: `<title>Just a moment...</title>${missingPage(BREAKAWAY)}` }],
    ['cut short', { status: 404, body: missingPage(BREAKAWAY), complete: false }], ['a list page', { status: 404, body: missingPage(BREAKAWAY) }]];
  for (const [name, spec] of unrecognised) {
    const second = await setup(t);
    await second.run({ skillPages: 0 });
    second.setAnswer((url) => (url === (name === 'a list page' ? UMAMUSU_WIKI.listPage : skillUrl(BREAKAWAY)) ? spec : page(pages[url]!)));
    const result = await second.run();
    assert.equal(result.asked.at(-1), name === 'a list page' ? UMAMUSU_WIKI.listPage : skillUrl(BREAKAWAY), `${name}: the run stops there`);
    const stopped = await second.json(second.files.requestRecord);
    assert.ok(stopped.refusal, `${name} is a refusal`);
    assert.equal(stopped.skipped, undefined, name);
  }

  const third = await setup(t);
  await third.run({ skillPages: 0 });
  third.setAnswer((url) => (url === skillUrl(BREAKAWAY) ? { status: 404, body: missingPage(BREAKAWAY), headers: [['retry-after', '600']] } : page(pages[url]!)));
  assert.deepEqual((await third.run()).asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY)], 'a Retry-After on a missing page holds the whole wiki');
  const held = await third.json(third.files.requestRecord);
  assert.equal(held.wait.until, '2026-12-06T00:10:00.000Z');
  assert.ok(held.skipped[BREAKAWAY]);
});

test('a Retry-After on a good page is honoured: the page is used and no further request follows', async (t) => {
  const { files, run, json, setAnswer } = await setup(t);
  setAnswer((url) => ({ status: 200, body: pages[url], headers: [['retry-after', '3600']] }));
  const result = await run();
  assert.deepEqual(result.asked, [UMAMUSU_WIKI.listPage]);
  assert.equal(validateCache(await json(files.cache)).ratings['200011']!.base, 174);
  const record = await json(files.requestRecord);
  assert.equal(record.refusal, undefined);
  assert.equal(record.wait.until, '2026-12-06T01:00:00.000Z');
  assert.deepEqual((await run()).asked, [], 'the next run waits too');
});

test('every status and body is recorded at least as strictly as its headers alone give', async (t) => {
  const bodies: [string, (res: ServerResponse) => void][] = [
    ['complete', (res) => res.end(listFixture)],
    ['truncated', (res) => { res.write('<html>'); setTimeout(() => res.destroy(), 10); }],
    ['oversized', (res) => res.end(`<html>${'x'.repeat(UMAMUSU_WIKI.maxBytes)}</html>`)],
    ['never-ending', (res) => res.write('<html>')],
    ['bot check', (res) => res.end(`<title>Just a moment...</title>${listFixture}`)],
  ];
  for (const status of [200, 204, 301, 403, 404, 429, 500, 503]) {
    for (const retry of [undefined, '259200']) {
      for (const encoding of [undefined, 'gzip']) {
        for (const [name, send] of bodies) {
          const headers: [string, string][] = [...(retry ? [['Retry-After', retry]] as [string, string][] : []), ...(encoding ? [['Content-Encoding', encoding]] as [string, string][] : [])];
          const label = `${status} ${headers.map((h) => h.join(': ')).join(', ')} ${name}`;
          const server = await serve((_n, res) => { res.writeHead(status, [...headers, ...(name === 'truncated' ? [['Content-Length', '100000']] : [])]); res.flushHeaders(); send(res); });
          const { files, run, json } = await setup(t);
          await run({ skillPages: 0, request: (_url, onHead) => requestOnce(server.url, { ...options, timeoutMs: 200 }, onHead) });
          server.close();
          const record = await json(files.requestRecord);
          const head = classifyHead({ status, headers: headers.map(([n, v]) => [n.toLowerCase(), v] as [string, string]) }, NOW);
          const recorded = record.refusal ? 'refused' : record.wait ? 'wait' : 'page';
          assert.ok(RANK[recorded]! >= RANK[head.kind]!, `${label}: headers give ${head.kind}, recorded ${recorded}`);
          if (head.until !== undefined) assert.ok(Date.parse(record.wait.until) >= head.until, `${label}: the wait is shorter than the headers ask`);
          const usable = status === 200 && !retry && !encoding && name === 'complete';
          assert.equal(recorded === 'page', usable, `${label}: only a whole, expected 200 lifts every stop`);
          if (status >= 500 && !encoding && name !== 'bot check') assert.equal(recorded, 'wait', `${label}: a plain server error waits`);
        }
      }
    }
  }
});

test('the record holds the outcome of no answer before a request, and the headers\' before the body is read', async (t) => {
  const { files, run, json } = await setup(t);
  let before: unknown;
  await run({ skillPages: 0, request: async (url, onHead) => {
    before = await json(files.requestRecord);
    return fake(() => page(listFixture))(url, onHead);
  } });
  assert.match((before as { wait: { reason: string } }).wait.reason, /answer was not recorded/);
  assert.equal((before as { wait: { until: string } }).wait.until, '2026-12-07T00:00:00.000Z');

  let open!: ServerResponse;
  const server = await serve((_n, res) => { res.writeHead(429, { 'Retry-After': '600', 'Content-Length': '100' }); res.write('<html>'); open = res; });
  t.after(server.close);
  const second = await setup(t);
  const running = second.run({ skillPages: 0, request: (_url, onHead) => requestOnce(server.url, options, onHead) });
  let seen: { refusal?: { reason: string } } = {};
  for (let i = 0; i < 100 && !seen.refusal; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    seen = await second.json(second.files.requestRecord).catch(() => ({}));
  }
  assert.equal(seen.refusal?.reason, 'the wiki refused the request (HTTP 429, Retry-After 600)', 'written while the body is still open');
  open.destroy();
  await running;
  assert.equal((await second.json(second.files.requestRecord)).refusal.reason, 'the wiki refused the request (HTTP 429, Retry-After 600)');
});

test('a list that changes many values or a build that rates far fewer skills is held back unless accepted', async (t) => {
  const { files, run, json, setAnswer } = await setup(t);
  await run({ skillPages: 3 });
  const before = await readFile(files.cache, 'utf8');
  const reshuffled = listFixture.replace(/<td>(\d+)<\/td><td>(\d+\.\d+)<\/td><\/tr>/g, (_m, points, ratio) => `<td>${Number(points) + 1}</td><td>${ratio}</td></tr>`);
  setAnswer((url) => page(url === UMAMUSU_WIKI.listPage ? reshuffled : pages[url]!));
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

test('an unreadable cache stops requests and keeps the ratings; an unusable request record stops requests and rebuilds them from the cache', async (t) => {
  for (const [file, content] of [['requestRecord', '{"refusal":null}'], ['requestRecord', '{"wait":{"until":"soon","at":"2026-12-06T00:00:00Z","url":"u","reason":"r"}}'],
    ['requestRecord', '{"missing":{}}'], ['cache', '{"source":"x"}'], ['cache', '{,']] as const) {
    const { files, run } = await setup(t);
    await run({ skillPages: 3 });
    await writeFile(files[file], content);
    if (file === 'requestRecord') {
      await writeFile(files.out, '{}\n');
      const online = await run();
      assert.deepEqual(online.asked, [], content);
      assert.equal(online.wrote, true, `${content}: the ratings follow the new skill data, so a wiki stop does not fail the data check`);
      assert.match(online.warnings[0]!, /cannot be used .*no request is made, and the rebuild from the cache leaves out the evolved values it holds/, content);
      const rebuilt = await readFile(files.out, 'utf8');
      const offline = await run({ offline: true });
      assert.equal(offline.wrote, true, `${content}: an offline rebuild needs no request record`);
      assert.match(offline.warnings[0]!, /cannot be used .*the offline rebuild leaves out the evolved values it holds/);
      assert.equal(await readFile(files.out, 'utf8'), rebuilt, `${content}: the same ratings as offline`);
    } else {
      const result = await run();
      assert.deepEqual(result.asked, [], content);
      assert.equal(result.wrote, false, content);
      assert.match(result.warnings[0]!, /cannot be read .* no request is made/, content);
    }
  }
  assert.throws(() => validateRecord({ refusal: { at: AT, url: 'u', reason: 'r', extra: 1 } }));
  assert.throws(() => validateCache({ source: UMAMUSU_WIKI.listPage, license: UMAMUSU_WIKI.license, fetchedAt: AT, ratings: { 1: { base: '1', nameJp: 'a' } }, evolved: {} }));
});

test('every entry point checks its options', async (t) => {
  const { run } = await setup(t);
  await assert.rejects(run({ skillPages: UMAMUSU_WIKI.skillPagesPerRun + 1 }), /skillPages must be a whole number from 0 to 20/);
  await assert.rejects(run({ skillPages: 1.5 }), /skillPages/);
  await assert.rejects(run({ offline: true, skillPages: 3 }), /offline makes no requests/);
  await assert.rejects(run({ offline: 'yes' as unknown as boolean }), /offline must be/);
  assert.throws(() => parseArgs(['--force']), /Unknown option --force/);
  assert.throws(() => parseArgs(['--skill-pages', 'all']), /whole number/);
  assert.throws(() => parseArgs(['--skill-pages', '21']), /skillPages must be/, 'no option raises the cap');
  assert.throws(() => parseArgs(['--skill-pages', '250']), /skillPages must be/);
  assert.throws(() => parseArgs(['--all-pages']), /Unknown option/);
  assert.throws(() => parseArgs(['--list-page']), /needs a value/);
  assert.deepEqual(parseArgs(['--list-page', 'saved.html', '--skill-pages', '5']), { listPage: 'saved.html', skillPages: 5 }, 'the cap can be lowered');
});

test('an existing lock stops the run whoever left it, and two runs at once make one run\'s requests', async (t) => {
  const { files, run, json } = await setup(t);
  const lock = `${files.requestRecord}.lock`;
  await run({ skillPages: 0 });
  await assert.rejects(access(lock), 'a finished run removes its lock');
  for (const content of ['999999999\n', `${process.pid}\n`, '']) {
    await writeFile(lock, content);
    await assert.rejects(run(), /wiki\.json\.lock exists: .*check wiki\.json and remove the lock/, JSON.stringify(content));
    assert.equal(await readFile(lock, 'utf8'), content, 'nothing takes a lock over');
  }
  await rm(lock);
  const both = await Promise.allSettled([run({ skillPages: 0 }), run({ skillPages: 0 })]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  await assert.rejects(run({ request: async () => { throw new Error('the transport broke'); } }), /the transport broke/);
  await access(lock);
  assert.match((await json(files.requestRecord)).wait.reason, /answer was not recorded/, 'a request whose answer was not recorded keeps its lock and the wait it wrote before');
  await assert.rejects(run({ skillPages: 0 }), /wiki\.json\.lock exists/, 'so the next run stops');
  await rm(lock);
  await assert.rejects(run({ skillsFile: join(files.cache, '..', 'none.json') }), /ENOENT/);
  await assert.rejects(access(lock), 'a run that throws before any request does not take or keep the lock');

  await rm(files.requestRecord);
  let enter!: () => void, leave!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const blocked = new Promise<void>((resolve) => { leave = resolve; });
  const first = run({ skillPages: 0, request: async (url, onHead) => { enter(); await blocked; return fake(() => page(listFixture))(url, onHead); } });
  await entered;
  await writeFile(lock, 'someone else\n');
  leave();
  await first;
  assert.equal(await readFile(lock, 'utf8'), 'someone else\n', 'a run removes only its own lock');
});

test('when the record cannot be written after a request was sent, the lock stays so the next run stops', async (t) => {
  for (const when of ['headers', 'body'] as const) {
    const { files, run, json } = await setup(t);
    const lock = `${files.requestRecord}.lock`;
    const failing: Transport = async (url, onHead) => {
      const head = { status: 200, headers: [] as [string, string][] };
      const blockRecord = async () => { await rm(files.requestRecord); await mkdir(files.requestRecord); };
      if (when === 'headers') await blockRecord();
      await onHead(head);
      if (when === 'body') await blockRecord();
      return { ...head, bytes: Buffer.from(pages[url]!), complete: true };
    };
    await assert.rejects(run({ skillPages: 0, request: failing }), /EISDIR|EEXIST|ENOTEMPTY|illegal operation/, when);
    await access(lock);
    await rm(files.requestRecord, { recursive: true });
    await assert.rejects(run(), /wiki\.json\.lock exists/, `${when}: the next run makes no request`);
    assert.equal(await json(files.requestRecord).catch(() => null), null);
  }
});

test('a requested list is taken even when the cached list is dated later', async (t) => {
  const { files, run, json, advance } = await setup(t);
  await run({ skillPages: 0 });
  advance(-1);
  const result = await run({ skillPages: 0 });
  assert.deepEqual(result.warnings, []);
  assert.equal((await json(files.cache)).fetchedAt, '2026-12-05T00:00:00.000Z');
});

test('a page with a bot prompt, a cut-off table or a link outside its cell is not read', () => {
  const withPrompt = listFixture.replace('<body', '<form action="/verify"><p>Confirm you are not a bot</p><button>Continue</button></form><body');
  assert.throws(() => parseSkillList(withPrompt), /bot check/, 'a saved copy with a bot prompt');
  assert.throws(() => parseSkillList(listFixture.slice(0, listFixture.lastIndexOf('<table'))), /does not end/, 'a list cut off between tables');
  assert.throws(() => parseSkillList(listFixture.replace(/<\/html>\s*$/, '<!--</html>')), /does not end/, 'a comment left open hides the end');

  const link = `<a href="/Game:Skills/${ESCAPE_ARTIST}" title="Game:Skills/${ESCAPE_ARTIST}">`;
  const cut = pageFixture.slice(0, pageFixture.indexOf(link) + link.length - 10);
  assert.throws(() => parseSkillPage(cut, BREAKAWAY, AT), /does not end/, 'cut off inside the Evolves From link');
  assert.throws(() => parseSkillPage(`${cut}</html>`, BREAKAWAY, AT), /one complete skill info table/, 'cut off, with an end added');
  const fromRow = /<th>Evolves From<\/th>\n<td>[\s\S]*?<\/td>/.exec(pageFixture)![0];
  const later = pageFixture.replace(fromRow, '<th>Evolves From</th>\n<td>none</td>')
    .replace('<th>Evolution For</th>\n<td>', `<th>Evolution For</th>\n<td>${link}Escape Artist</a>`);
  assert.throws(() => parseSkillPage(later, BREAKAWAY, AT), /one skill it evolves from/, 'the link only in a later row');
  assert.throws(() => parseSkillPage(pageFixture.replace('<td><b>633</b> ', '<td><b>633</b> </td><td>'), BREAKAWAY, AT), /unfamiliar skill info row/);
});

test('evaluation points outside the plausible range are refused by the parsers and the cache', () => {
  for (const value of ['99999999', String(RATING_RANGE.max + 1), String(RATING_RANGE.min - 1)]) {
    assert.throws(() => parseSkillList(listFixture.replace(firstRow, firstRow.replace('<td>174</td>', `<td>${value}</td>`))), /evaluation value/, value);
  }
  for (const value of ['9007199254740991', '9007199254740992']) {
    assert.throws(() => parseSkillPage(pageFixture.replace('<td><b>633</b>', `<td><b>${value}</b>`), BREAKAWAY, AT), /evaluation value/, value);
  }
  const cache = { source: UMAMUSU_WIKI.listPage, license: UMAMUSU_WIKI.license, fetchedAt: AT, ratings: { 1: { base: 1, nameJp: 'a' } },
    evolved: { 2: { base: Number.MAX_SAFE_INTEGER, nameJp: 'b', evolvesFrom: 1, fetchedAt: AT } } };
  assert.throws(() => validateCache(cache), /unfamiliar evolved skill entry/);
  assert.throws(() => validateRecord({ pending: cache.evolved }), /unfamiliar pending evolved skill entry/);
});

test('a malformed or mismatched evolved page stops requests and never reaches the record or the cache', async (t) => {
  const bad: [string, string][] = [['value out of range', pageFixture.replace('<td><b>633</b>', '<td><b>9007199254740992</b>')],
    ['unsafe parent id', pageFixture.replaceAll(`Game:Skills/${ESCAPE_ARTIST}`, 'Game:Skills/9007199254740992')],
    ['another parent', pageFixture.replaceAll(`Game:Skills/${ESCAPE_ARTIST}"`, 'Game:Skills/200011"')]];
  for (const [name, html] of bad) {
    const { files, run, json, setAnswer } = await setup(t);
    setAnswer((url) => page(url === UMAMUSU_WIKI.listPage ? listFixture : html));
    const first = await run({ skillPages: 3 });
    assert.deepEqual(first.asked, [UMAMUSU_WIKI.listPage, skillUrl(BREAKAWAY)], name);
    const record = await json(files.requestRecord);
    assert.match(record.refusal.reason, /^the answer cannot be used/, name);
    assert.equal(record.pending, undefined, name);
    assert.deepEqual(validateCache(await json(files.cache)).evolved, {}, name);
    assert.equal(first.wrote, true, `${name}: the ratings are still built from the list`);
    assert.deepEqual((await run({ skillPages: 3 })).asked, [], `${name}: the page is not asked again`);
    assert.equal((await run({ offline: true })).warnings.length, 0, `${name}: the record stays readable`);
  }
});

test('evolved pages a failed run read are not requested again, and leave the record once the cache holds them', async (t) => {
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
  assert.deepEqual(Object.keys((await json(files.requestRecord)).pending), [String(BREAKAWAY), '102001212', '102001213'],
    'values the cache did not hold when the run began stay pending');
  const record = await readFile(files.requestRecord, 'utf8');
  await run({ offline: true });
  assert.equal(await readFile(files.requestRecord, 'utf8'), record, 'a run without requests leaves the record as it is');
  await run({ skillPages: 0 });
  assert.equal((await json(files.requestRecord)).pending, undefined, 'a run that makes a request drops what the cache held from its start');
});

test('pending values off the roster or against the cache are reported, never used', async (t) => {
  const entry = { base: 633, nameJp: '脱出大作戦', evolvesFrom: ESCAPE_ARTIST, fetchedAt: AT };
  const { files, run, json } = await setup(t);
  await run({ skillPages: 1 });
  const cache = await readFile(files.cache, 'utf8');
  const cases: [string, object, RegExp][] = [
    ['an id off the roster', { 19: entry }, /skill 19 is not a released evolved skill/],
    ['a value against the cache', { [BREAKAWAY]: { ...entry, base: 700 } }, /pending skill 102001211 \(700, 脱出大作戦, from 200541\) differs from the cache's \(633/],
    ['another name', { 102001212: { ...entry, nameJp: '別名', evolvesFrom: 200014 } }, /names it 別名, GameTora 二番目/],
  ];
  for (const [name, pending, problem] of cases) {
    await writeFile(files.requestRecord, JSON.stringify({ pending }));
    const offline = await run({ offline: true });
    assert.match(offline.warnings[0]!, problem, name);
    assert.equal(await readFile(files.cache, 'utf8'), cache, `${name}: the cache is unchanged`);
    const online = await run();
    assert.deepEqual(online.asked, [], `${name}: no request while the record cannot be used`);
    assert.equal(await readFile(files.cache, 'utf8'), cache, name);
  }
  assert.equal(validateCache(await json(files.cache)).evolved[BREAKAWAY]!.base, 633);

  await writeFile(files.skillsFile, JSON.stringify(skills.map((s) => (s.id === BREAKAWAY ? { ...s, nameJp: '脱出大作戦!' } : s))));
  await writeFile(files.requestRecord, JSON.stringify({ pending: { [BREAKAWAY]: entry } }));
  const settled = await run();
  assert.deepEqual(settled.asked, [UMAMUSU_WIKI.listPage, skillUrl(102001212), skillUrl(102001213)], 'a pending value the cache holds is not checked again');
  assert.equal((await json(files.requestRecord)).pending?.[BREAKAWAY], undefined, 'and leaves the record');
});

test('consecutive refreshes in one checkout keep the spacing, counted from the end of each answer', async (t) => {
  const { run, times } = await setup(t);
  await run({ skillPages: 1 });
  await run({ skillPages: 1 });
  await run({ skillPages: 0 });
  const gaps = times.slice(1).map((time, i) => time - times[i]!);
  assert.equal(times.length, 5);
  assert.ok(gaps.every((gap) => gap >= UMAMUSU_WIKI.delayMs), `gaps ${gaps.join(', ')}`);
  assert.ok(times[0]! >= UMAMUSU_WIKI.delayMs, 'a run\'s first request waits the delay, since another process may just have made one');

  const second = await setup(t);
  const spans: [number, number][] = [];
  const slow: Transport = async (url, onHead) => {
    const start = second.monotonic.now();
    await second.monotonic.sleep(UMAMUSU_WIKI.delayMs - 100);
    spans.push([start, second.monotonic.now()]);
    return fake((u) => (pages[u] ? page(pages[u]) : { status: 404 }))(url, onHead);
  };
  await second.run({ skillPages: 2, request: slow });
  await second.run({ skillPages: 1, request: slow });
  assert.equal(spans.length, 5);
  const after = spans.slice(1).map(([start], i) => start - spans[i]![1]);
  assert.ok(after.every((gap) => gap >= UMAMUSU_WIKI.delayMs), `gaps after each answer ${after.join(', ')}`);
});
