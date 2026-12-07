import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { GAMETORA, GAMETORA_MANIFEST, UMAMUSU_WIKI, createThrottle, isBotCheck, mediaTypeProblem, requestOnce, type Expect } from '../scripts/source-request.ts';
import { SourceRun, SourceStopped } from '../scripts/source-switch.ts';
import { judge } from '../scripts/source-host.ts';
import { buildIdSegment, hashSegment, idSegment, jsonFile, openGameTora, pngFile, requestGameTora, slugSegment } from '../scripts/gametora-request.ts';
import { fetchImages, imageJobs } from '../scripts/fetch-gametora.ts';

const AT = '2026-12-06T00:00:00.000Z';
const NOW = Date.parse(AT);
const FILE = `${GAMETORA.base}/data/umamusume/skills.0123abcd.json`;
const PNG = await readFile(new URL('../public/assets/icons/hint.png', import.meta.url));
const JSON_TYPE = { 'Content-Type': 'application/json; charset=utf-8' };

async function serve(t: import('node:test').TestContext, handler: (req: IncomingMessage, res: ServerResponse, count: number) => void) {
  let count = 0;
  const arrivals: number[] = [];
  const server = createServer((req, res) => { arrivals.push(performance.now()); handler(req, res, ++count); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { url: `http://127.0.0.1:${address.port}`, count: () => count, arrivals };
}

/**
 * GameTora requests in a temporary source run, sent to a loopback server in place of gametora.com: the transport maps
 * every GameTora address onto it, so the addresses the code checks are the real ones.
 */
async function gametora(t: import('node:test').TestContext, server: { url: string }, { realClock = false, maxBytes = 4096, timeoutMs = 300 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'uma-gametora-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const switchFile = join(dir, 'source-requests-off.json');
  let ticks = 0;
  const sleeps: number[] = [], sent: string[] = [];
  const clock = { now: () => ticks, sleep: async (ms: number) => { sleeps.push(ms); ticks += ms; } };
  const start = async (purpose: 'due' | 'fetch' = 'fetch') => {
    const run = await SourceRun.start({ file: switchFile, now: () => NOW });
    const host = openGameTora(run, { purpose, now: () => NOW, ...(realClock ? {} : { clock }),
      transport: (url, expect) => { sent.push(url); return requestOnce(url.replace(/^https:\/\/(?:[a-z]+\.)?gametora\.com/, server.url), { ...GAMETORA, maxBytes: Math.min(maxBytes, GAMETORA.maxBytes[expect]), timeoutMs }); } });
    return { run, host };
  };
  /** Starts a run, requests one file and finishes the run, returning what the request returned or threw. */
  const once = async (url: string, { expect = 'json', allowMissing = false, read = (bytes: Buffer) => bytes.toString('utf8') }:
    { expect?: Expect; allowMissing?: boolean; read?: (bytes: Buffer) => unknown } = {}) => {
    const { run, host } = await start();
    try {
      const result = await requestGameTora(host, url, expect, read, { allowMissing });
      await run.finish();
      return result;
    } catch (error) { return error as Error; }
  };
  const switchState = async () => JSON.parse(await readFile(switchFile, 'utf8').catch(() => 'null'));
  const resume = () => rm(switchFile, { force: true });
  return { start, once, switchState, resume, sleeps, sent };
}

test('a whole HTTP 200 of the media type asked for is used, and a clean run switches requests back on', async (t) => {
  const server = await serve(t, (req, res) => {
    if (req.url === '/page') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<html>"buildId":"abc"</html>'); }
    else if (req.url === '/image.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(PNG); }
    else { res.writeHead(200, JSON_TYPE); res.end('{"text":"I am not a robot"}'); }
  });
  const g = await gametora(t, server, { maxBytes: 1024 * 1024 });
  assert.deepEqual(await g.once(FILE, { read: jsonFile('object') }), { found: true, value: { text: 'I am not a robot' } }, 'a JSON file is data, not a page');
  assert.deepEqual(await g.once(`${GAMETORA.base}/page`, { expect: 'html' }), { found: true, value: '<html>"buildId":"abc"</html>' });
  assert.deepEqual(await g.once(`${GAMETORA.base}/image.png`, { expect: 'png', read: pngFile }), { found: true, value: PNG });
  assert.equal(await g.switchState(), null);
  assert.equal(server.count(), 3);
});

test('any other status, a Retry-After or a body not read whole is unexpected: one request, no retry, and the switch stays off', async (t) => {
  const bodies: Record<string, (res: ServerResponse) => void> = {
    whole: (res) => res.end('{}'),
    cut: (res) => { res.write('{'); setTimeout(() => res.destroy(), 10); },
    challenge: (res) => res.end('<title>Just a moment...</title>'),
  };
  for (const status of [200, 204, 206, 301, 302, 304, 400, 401, 403, 404, 410, 421, 429, 500, 502, 503]) {
    for (const retry of [undefined, '3600']) {
      for (const [name, send] of Object.entries(bodies)) {
        for (const allowMissing of [false, true]) {
          const label = `${status} ${retry ?? ''} ${name}${allowMissing ? ' image' : ''}`;
          const server = await serve(t, (_req, res) => {
            res.writeHead(status, { ...JSON_TYPE, ...(retry ? { 'Retry-After': retry } : {}), ...(name === 'cut' ? { 'Content-Length': '50' } : {}),
              ...(status >= 300 && status < 400 ? { Location: 'https://example.invalid/elsewhere' } : {}) });
            res.flushHeaders();
            send(res);
          });
          const g = await gametora(t, server);
          const result = await g.once(FILE, { allowMissing, read: jsonFile('object') });
          const off = await g.switchState();
          const usable = !retry && name === 'whole' && (status === 200 || (status === 404 && allowMissing));
          assert.equal(!(result instanceof Error), usable, `${label}: ${result instanceof Error ? result.message : 'used'}`);
          assert.equal(server.count(), 1, `${label}: one request`);
          if (!usable) {
            assert.ok(result instanceof SourceStopped, `${label}: ${(result as Error).message}`);
            assert.equal(off?.failedAt, AT, `${label}: the switch stays off`);
          } else assert.equal(off, null, label);
          if (retry) assert.equal(off.retryAfter, '2026-12-06T01:00:00.000Z', `${label}: the Retry-After is kept`);
        }
      }
    }
  }
});

test('a bot check is unexpected whatever the status', async (t) => {
  const answers: Record<string, (res: ServerResponse) => void> = {
    '/page': (res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><title>Just a moment...</title></html>'); },
    '/header': (res) => { res.writeHead(503, { 'cf-mitigated': 'challenge' }); res.end(); },
    '/503-page': (res) => { res.writeHead(503, { 'Content-Type': 'text/html' }); res.end('<html><title>Just a moment...</title></html>'); },
    '/turnstile': (res) => { res.writeHead(403, { 'Content-Type': 'text/html' }); res.end('<div class="main cf-turnstile"></div>'); },
  };
  const server = await serve(t, (req, res) => answers[req.url!]!(res));
  for (const path of Object.keys(answers)) {
    const g = await gametora(t, server);
    const stopped = await g.once(`${GAMETORA.base}${path}`, { expect: 'html' });
    assert.ok(stopped instanceof SourceStopped, path);
    assert.match(stopped.message, /GameTora answered with a bot check/, path);
    assert.match((await g.switchState()).reason, /bot check/, path);
  }
});

test('a corrupt payload, a wrong media type or a coding that was not asked for is unexpected', async (t) => {
  const flipped = Buffer.from(PNG);
  flipped[40] = flipped[40]! ^ 0xff;
  const cases: [string, Expect, Record<string, string | string[]>, Buffer | string][] = [
    ['a PNG signature alone', 'png', { 'Content-Type': 'image/png' }, PNG.subarray(0, 11)],
    ['a PNG with a wrong checksum', 'png', { 'Content-Type': 'image/png' }, flipped],
    ['a PNG cut short', 'png', { 'Content-Type': 'image/png' }, PNG.subarray(0, PNG.length - 20)],
    ['bytes after IEND', 'png', { 'Content-Type': 'image/png' }, Buffer.concat([PNG, Buffer.from('x')])],
    ['a PNG sent as another type', 'png', { 'Content-Type': 'application/octet-stream' }, PNG],
    ['invalid UTF-8', 'json', JSON_TYPE, Buffer.from([0x5b, 0x22, 0xff, 0x22, 0x5d])],
    ['JSON sent as HTML', 'json', { 'Content-Type': 'text/html' }, '[]'],
    ['two media types', 'json', { 'Content-Type': ['application/json', 'text/html'] }, '[]'],
    ['an unexpected parameter', 'json', { 'Content-Type': 'application/json; charset=latin1' }, '[]'],
    ['no media type', 'json', {}, '[]'],
    ['a chunked content coding', 'json', { ...JSON_TYPE, 'Content-Encoding': 'chunked' }, '[]'],
    ['gzip', 'json', { ...JSON_TYPE, 'Content-Encoding': 'gzip' }, gzipSync('[]')],
  ];
  const server = await serve(t, (req, res) => {
    const [, , headers, body] = cases[Number(req.url!.slice(1))]!;
    res.writeHead(200, headers);
    res.end(body);
  });
  for (const [i, [name, expect]] of cases.entries()) {
    const g = await gametora(t, server, { maxBytes: 1024 * 1024 });
    const stopped = await g.once(`${GAMETORA.base}/${i}`, { expect, read: expect === 'png' ? pngFile : jsonFile('array') });
    assert.ok(stopped instanceof SourceStopped, `${name}: ${stopped instanceof Error ? '' : 'used'}`);
    assert.ok((await g.switchState())?.failedAt, name);
  }
});

test('no answer, a stalled or oversized body, or an answer that is not readable HTTP is unexpected', async (t) => {
  const server = await serve(t, (req, res) => {
    if (req.url === '/hang') return;
    res.writeHead(200, { ...JSON_TYPE, 'Content-Length': '5000' });
    if (req.url === '/stall') res.write('[');
    else res.end('x'.repeat(5000));
  });
  for (const [path, why] of [['/hang', /GameTora did not answer \(no complete answer within 200 ms\)/], ['/stall', /not read whole: no complete answer within 200 ms/],
    ['/big', /not read whole: the body is larger than 1000 bytes/]] as const) {
    const g = await gametora(t, server, { maxBytes: 1000, timeoutMs: 200 });
    const stopped = await g.once(`${GAMETORA.base}${path}`);
    assert.match((stopped as Error).message, why, path);
    assert.ok((await g.switchState())?.failedAt, path);
  }
  const raw = createServer();
  raw.on('connection', (socket) => socket.once('data', () => socket.end('HTTP/1.1 429 Too Many Requests\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nx')));
  await new Promise<void>((resolve) => raw.listen(0, '127.0.0.1', resolve));
  t.after(() => raw.close());
  const g = await gametora(t, { url: `http://127.0.0.1:${(raw.address() as { port: number }).port}` });
  assert.match((await g.once(FILE) as Error).message, /not readable HTTP/);
});

test(`a redirect within GameTora is followed at most ${GAMETORA.redirects} times; any other is unexpected`, async (t) => {
  const moves: Record<string, string> = { '/moved': '/file', '/one': '/two', '/two': '/three', '/three': '/file', '/away': 'https://example.invalid/file',
    '/media': 'https://media.gametora.com/file' };
  const server = await serve(t, (req, res) => {
    if (moves[req.url!]) { res.writeHead(302, { Location: moves[req.url!] }); res.end(); }
    else { res.writeHead(200, JSON_TYPE); res.end('"file"'); }
  });
  const g = await gametora(t, server);
  assert.deepEqual(await g.once(`${GAMETORA.base}/moved`), { found: true, value: '"file"' });
  assert.deepEqual(g.sent.slice(-2), [`${GAMETORA.base}/moved`, `${GAMETORA.base}/file`], 'a followed redirect is another spaced, counted request');
  assert.deepEqual(await g.once(`${GAMETORA.base}/media`), { found: true, value: '"file"' });
  for (const [path, requests] of [['/one', GAMETORA.redirects + 1], ['/away', 1]] as const) {
    const fresh = await gametora(t, server);
    const before = server.count();
    assert.ok(await fresh.once(`${GAMETORA.base}${path}`) instanceof SourceStopped, path);
    assert.equal(server.count() - before, requests, path);
    assert.ok((await fresh.switchState())?.failedAt, path);
  }
  const { host } = await g.start();
  await assert.rejects(requestGameTora(host, `${server.url}/file`, 'json', String), /is not a GameTora address/, 'no request leaves GameTora');
});

test('a missing image is a whole HTTP 404, and the run goes on', async (t) => {
  const server = await serve(t, (req, res) => {
    if (req.url === '/404') { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); }
    else { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(PNG); }
  });
  const g = await gametora(t, server, { maxBytes: 1024 * 1024 });
  const { run, host } = await g.start();
  assert.deepEqual(await requestGameTora(host, `${GAMETORA.base}/404`, 'png', pngFile, { allowMissing: true }), { found: false });
  assert.deepEqual(await requestGameTora(host, `${GAMETORA.base}/ok`, 'png', pngFile, { allowMissing: true }), { found: true, value: PNG });
  assert.equal(await run.finish(), true);
  const data = await gametora(t, server);
  assert.ok(await data.once(`${GAMETORA.base}/404`) instanceof SourceStopped, 'a data file that is missing is unexpected');
});

test('the --due check reaches its cap at its share of a workflow run\'s requests, and the cap leaves the switch off', async (t) => {
  const server = await serve(t, (_req, res) => { res.writeHead(200, JSON_TYPE); res.end('{}'); });
  const g = await gametora(t, server);
  const { run, host } = await g.start('due');
  assert.equal(host.cap + openGameTora(run, { purpose: 'fetch' }).cap, GAMETORA.requestsPerRun);
  assert.ok(1 + GAMETORA.redirects < GAMETORA.dueRequests, 'a manifest redirected the most times stays below the cap');
  for (let i = 0; i < GAMETORA.dueRequests; i++) await requestGameTora(host, GAMETORA_MANIFEST, 'json', jsonFile('object'));
  await assert.rejects(requestGameTora(host, GAMETORA_MANIFEST, 'json', jsonFile('object')), SourceStopped);
  assert.equal(server.count(), GAMETORA.dueRequests);
  assert.equal(await run.finish(), false);
  assert.equal((await g.switchState()).reason, `this run reached its cap of ${GAMETORA.dueRequests} requests to GameTora`);
});

test('a run\'s first request waits the full delay, so separate runs are spaced on the real clock', async (t) => {
  const server = await serve(t, (_req, res) => { res.writeHead(200, JSON_TYPE); res.end('[]'); });
  const g = await gametora(t, server, { realClock: true });
  for (let i = 0; i < 2; i++) assert.deepEqual(await g.once(FILE), { found: true, value: '[]' });
  const [first, second] = server.arrivals;
  assert.ok(second! - first! >= GAMETORA.delayMs - 5, `the two runs reached the server ${Math.round(second! - first!)} ms apart`);
});

test('a stop while downloading images keeps the images already saved, sends nothing more and leaves the switch off', async (t) => {
  const server = await serve(t, (req, res) => {
    if (req.url === '/b.png') { res.writeHead(503, { 'Content-Type': 'text/html' }); res.end('busy'); return; }
    res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(PNG);
  });
  const g = await gametora(t, server, { maxBytes: 1024 * 1024 });
  const assets = await mkdtemp(join(tmpdir(), 'uma-assets-'));
  t.after(() => rm(assets, { recursive: true, force: true }));
  const { run, host } = await g.start();
  await fetchImages(host, [['/a.png', 'a.png'], ['/b.png', 'b.png'], ['/c.png', 'c.png']], { assets });
  assert.deepEqual(await readFile(join(assets, 'a.png')), PNG);
  assert.equal(server.count(), 2, 'no request after the stop');
  assert.equal(await run.finish(), false);
  assert.match((await g.switchState()).reason, /^GameTora did not serve the file \(HTTP 503\) at https:\/\/gametora\.com\/b\.png$/);
});

test('only a redirect status is followed, not another 3xx with a Location', () => {
  const reply = (status: number) => ({ status, headers: [['location', `${GAMETORA.base}/file`]] as [string, string][], bytes: Buffer.alloc(0), complete: true });
  const follow = (to: string) => to;
  for (const status of [301, 302, 303, 307, 308]) assert.equal(judge('GameTora', reply(status), { expect: 'json', follow }, NOW).kind, 'follow', String(status));
  for (const status of [300, 304, 305, 306]) assert.equal(judge('GameTora', reply(status), { expect: 'json', follow }, NOW).kind, 'unexpected', String(status));
});

test('the judge keeps the latest readable Retry-After and still stops on one it cannot read', () => {
  const reply = (headers: [string, string][]) => ({ status: 200, headers: [['content-type', 'application/json'], ...headers] as [string, string][], bytes: Buffer.from('{}'), complete: true });
  assert.deepEqual(judge('GameTora', reply([['retry-after', '5'], ['retry-after', '259200']]), { expect: 'json' }, NOW),
    { kind: 'unexpected', why: 'GameTora asked to wait (HTTP 200, Retry-After 5, Retry-After 259200)', retryAfter: NOW + 259_200_000 });
  assert.deepEqual(judge('GameTora', reply([['retry-after', 'soon']]), { expect: 'json' }, NOW), { kind: 'unexpected', why: 'GameTora asked to wait (HTTP 200, Retry-After soon)' });
  assert.deepEqual(judge('GameTora', reply([]), { expect: 'json' }, NOW), { kind: 'file' });
  assert.equal(mediaTypeProblem(reply([]), 'json'), undefined);
  assert.equal(mediaTypeProblem({ status: 200, headers: [['content-type', 'Application/JSON; Charset="UTF-8"']] }, 'json'), undefined);
});

test('a GameTora file must be valid UTF-8 JSON of the expected shape, or a whole PNG image, before it is cached', () => {
  const bytes = (text: string) => Buffer.from(text);
  assert.throws(() => jsonFile('array')(bytes('<html>Error page</html>')), SyntaxError);
  assert.throws(() => jsonFile('array')(bytes('{"error":"unavailable"}')), /not a JSON array/);
  assert.throws(() => jsonFile('array')(Buffer.from([0x5b, 0x22, 0xc3, 0x22, 0x5d])), /not valid UTF-8/);
  for (const text of ['null', '[]', '1']) assert.throws(() => jsonFile('object')(bytes(text)), /not a JSON object/, text);
  assert.deepEqual(jsonFile('array')(bytes('[{"id":1}]')), [{ id: 1 }]);
  assert.throws(() => pngFile(bytes('<html>')), /no PNG signature/);
  assert.throws(() => pngFile(PNG.subarray(0, 33)), /no IHDR or no IEND/);
  assert.equal(pngFile(PNG), PNG);
});

test('ids, names and hashes from GameTora\'s data are checked before they name a file or an address', async () => {
  for (const bad of ['1', '../1', 1.5, -1, 0, Number.MAX_SAFE_INTEGER + 1, '__proto__', null]) assert.throws(() => idSegment(bad, 'card id'), /is not a positive whole number/, String(bad));
  assert.equal(idSegment(30028, 'card id'), '30028');
  for (const bad of ['../x', 'a/b', 'A', '', 'a b', 'a--b', '-a', 'a%2f', 5]) assert.throws(() => slugSegment(bad, 'page'), /is not a page name/, String(bad));
  assert.equal(slugSegment('kitasan-black', 'page'), 'kitasan-black');
  for (const bad of ['0123abc', '0123abcde', '../12345', '0123ABCD']) assert.throws(() => hashSegment(bad, 'hash'), /is not a manifest hash/, bad);
  for (const bad of ['a/b', '..', '', 'x'.repeat(65), 'a?b']) assert.throws(() => buildIdSegment(bad), /is not a build id/, bad);
  for (const bad of ['../Special:UserLogout', '1/2', '01', '1?action=raw', '1#x', '', '1.5']) assert.throws(() => UMAMUSU_WIKI.skillPage(bad), /is not a skill id/, bad);
  assert.equal(UMAMUSU_WIKI.skillPage('102001211'), 'https://umamusu.wiki/Game:Skills/102001211');
  const card = { id: 30028, rarity: 'SSR', hintSkills: [], eventSkills: [] };
  const character = { charId: 1001, cardId: 100101, innateSkills: [], awakeningSkills: [], eventSkills: [] };
  const skill = { id: 200011, iconId: 10011, unreleasedEn: false, rarity: 1 };
  const jobs = (over: { card?: object; character?: object; skill?: object }) =>
    imageJobs({ cards: [{ ...card, ...over.card }], characters: [{ ...character, ...over.character }], skills: [{ ...skill, ...over.skill }] } as never);
  assert.ok(jobs({}).some(([, file]) => file === 'skills/10011.png'));
  for (const over of [{ card: { id: '../../x' } }, { character: { cardId: '1/2' } }, { character: { charId: 1.5 } }, { skill: { iconId: '../../../etc/x' } }]) {
    assert.throws(() => jobs(over), /is not a positive whole number/, JSON.stringify(over));
  }
});

test('the bot check takes linear time on hostile markup', () => {
  for (const hostile of ['class="'.repeat(200_000), `<div class="${'a '.repeat(500_000)}`, '&#x'.repeat(200_000), '<script>'.repeat(100_000)]) {
    const started = performance.now();
    isBotCheck(hostile);
    assert.ok(performance.now() - started < 2_000, `${hostile.slice(0, 12)}: ${Math.round(performance.now() - started)} ms`);
  }
  assert.ok(isBotCheck('<div class="x cf-turnstile" data-sitekey="k"></div>'));
  assert.ok(!isBotCheck('<p>The class cf-turnstile is mentioned in text.</p>'));
});

test('a throttle starts as if a request had just ended, then spaces and counts requests', async () => {
  const throttle = createThrottle(40);
  const start = performance.now();
  for (let i = 0; i < 3; i++) await throttle.wait();
  assert.ok(performance.now() - start >= 115, 'three requests wait three delays');
  assert.equal(throttle.count, 3);
});

test('the source throttle spaces requests by a clock a wall-clock step does not move', async (t) => {
  const throttle = createThrottle(200);
  await throttle.wait();
  const start = performance.now();
  const realNow = Date.now;
  Date.now = () => realNow() + 3_600_000;
  t.after(() => { Date.now = realNow; });
  await throttle.wait();
  Date.now = realNow;
  assert.ok(performance.now() - start >= 190, `waited ${performance.now() - start} ms`);
});
