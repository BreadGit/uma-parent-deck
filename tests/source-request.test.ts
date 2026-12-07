import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GAMETORA, GAMETORA_MANIFEST, UMAMUSU_WIKI, createThrottle, requestOnce } from '../scripts/source-request.ts';
import { SourceStopped, commandText, summaryText } from '../scripts/source-host.ts';
import { buildIdSegment, hashSegment, idSegment, jsonFile, openGameTora, pngFile, requestGameTora, slugSegment } from '../scripts/gametora-request.ts';
import { imageJobs } from '../scripts/fetch-gametora.ts';

const AT = '2026-12-06T00:00:00.000Z';
const NOW = Date.parse(AT);
const DAY = 86_400_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const FILE = `${GAMETORA.base}/data/umamusume/skills.0123abcd.json`;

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
 * GameTora requests in a temporary checkout, sent to a loopback server in place of gametora.com: the transport maps
 * every GameTora address onto it, so the addresses the code checks are the real ones.
 */
async function gametora(t: import('node:test').TestContext, server: { url: string }, { realClock = false, maxBytes = 4096, timeoutMs = 300 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'uma-gametora-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const recordFile = join(dir, 'requests', 'gametora.json');
  let wall = NOW, ticks = 0;
  const sleeps: number[] = [], sent: string[] = [];
  const clock = { now: () => ticks, sleep: async (ms: number) => { sleeps.push(ms); ticks += ms; } };
  const open = (purpose: 'due' | 'fetch' = 'fetch') => openGameTora({ purpose, recordFile, now: () => wall, ...(realClock ? {} : { clock }),
    transport: (url, onHead) => { sent.push(url); return requestOnce(url.replace(/^https:\/\/(?:[a-z]+\.)?gametora\.com/, server.url), { ...GAMETORA, maxBytes, timeoutMs }, onHead); } });
  /** Opens a run, requests one file and closes the run, returning what the request returned or threw. */
  const once = async (url: string, options: { allowMissing?: boolean; read?: (bytes: Buffer) => unknown } = {}) => {
    const host = await open();
    try { return await requestGameTora(host, url, options.read ?? ((bytes) => bytes.toString('utf8')), options); }
    catch (error) { return error as Error; }
    finally { await host.close(); }
  };
  const record = async () => JSON.parse(await readFile(recordFile, 'utf8').catch(() => '{}'));
  return { open, once, record, recordFile, sleeps, sent, advance: (ms: number) => { wall += ms; } };
}

test('a plain server error or no answer is retried within the attempts, then waits a day, also across runs', async (t) => {
  const server = await serve(t, (req, res, n) => {
    if (req.url!.startsWith('/hang')) return;
    res.writeHead(req.url!.startsWith('/data/umamusume/flaky') && n > 1 ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end('[]');
  });
  const g = await gametora(t, server);
  assert.deepEqual(await g.once(`${GAMETORA.base}/data/umamusume/flaky.json`), { found: true, value: '[]' });
  assert.deepEqual([server.count(), g.sleeps.filter((ms) => ms !== GAMETORA.delayMs)], [2, []], 'one retry after the backoff');
  const failed = await g.once(`${GAMETORA.base}/data/umamusume/always.json`);
  assert.ok(failed instanceof SourceStopped);
  assert.match(failed.message, /server error the retries did not clear \(HTTP 503\)\. No request to GameTora is made before 2026-12-07T00:00:00\.000Z/);
  assert.equal(server.count(), 5, 'three attempts');
  assert.deepEqual((await g.record()).wait, { until: '2026-12-07T00:00:00.000Z', at: AT, url: `${GAMETORA.base}/data/umamusume/always.json`,
    reason: 'GameTora had a server error the retries did not clear (HTTP 503)' });
  const next = await g.open();
  assert.match(next.stop!, /wait until 2026-12-07/);
  await assert.rejects(requestGameTora(next, FILE, String), SourceStopped);
  await next.close();
  assert.equal(server.count(), 5, 'the next run makes no request before the wait ends');
  g.advance(DAY);
  const hung = await g.once(`${GAMETORA.base}/hang`) as Error;
  assert.match(hung.message, /did not answer \(no complete answer within 300 ms\)\. No request to GameTora is made before 2026-12-08/);
  assert.equal(server.count(), 8);
});

test('a refusal or bot check is recorded and holds until someone removes it, and its Retry-After stays as a wait', async (t) => {
  const answers: Record<string, (res: ServerResponse) => void> = {
    '/429': (res) => { res.writeHead(429, { 'Retry-After': '600' }); res.end(); },
    '/403': (res) => { res.writeHead(403); res.end(); },
    '/challenge-header': (res) => { res.writeHead(503, { 'cf-mitigated': 'challenge' }); res.end(); },
    '/challenge-page': (res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><title>Just a moment...</title></html>'); },
  };
  const server = await serve(t, (req, res) => answers[req.url!]!(res));
  for (const path of Object.keys(answers)) {
    const g = await gametora(t, server);
    const before = server.count();
    const stopped = await g.once(`${GAMETORA.base}${path}`);
    assert.ok(stopped instanceof SourceStopped, path);
    assert.match(stopped.message, /removed the refusal from gametora\.json/, path);
    assert.equal(server.count() - before, 1, `${path}: no retry`);
    const record = await g.record();
    assert.equal(record.refusal.url, `${GAMETORA.base}${path}`, path);
    if (path === '/429') assert.equal(record.wait.until, '2026-12-06T00:10:00.000Z');
    g.advance(365 * DAY);
    const later = await g.open();
    assert.match(later.stop!, /until someone removes the refusal/, `${path}: held a year later`);
    await later.close();
  }
});

test('an answer not read whole stops requests, whatever its status, and so does a redirect cut short', async (t) => {
  const server = await serve(t, (req, res) => {
    const [status, kind] = req.url!.slice(1).split('-') as [string, string];
    res.writeHead(Number(status), { 'Content-Length': '100', 'Content-Type': 'application/json', ...(status === '302' ? { Location: '/file' } : {}) });
    if (kind === 'cut') { res.write('{'); setTimeout(() => res.destroy(), 10); }
    else if (kind === 'stall') res.write('{');
    else res.end('x'.repeat(5000));
  });
  for (const path of ['/404-cut', '/503-cut', '/503-stall', '/404-oversized', '/500-oversized', '/302-cut', '/200-cut']) {
    const g = await gametora(t, server, { maxBytes: 1000, timeoutMs: 200 });
    const before = server.count();
    const stopped = await g.once(`${GAMETORA.base}${path}`, { allowMissing: true });
    assert.ok(stopped instanceof SourceStopped, path);
    assert.match(stopped.message, /the answer was not read whole/, path);
    assert.equal(server.count() - before, 1, `${path}: no retry and no redirect`);
    assert.ok((await g.record()).refusal, path);
  }
});

test('a bot check is found in a page with a missing or unexpected media type', async (t) => {
  const challenge = '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body></body></html>';
  const types: Record<string, [string, string][]> = { '/none': [], '/plain': [['Content-Type', 'text/plain']], '/octet': [['Content-Type', 'application/octet-stream']],
    '/two': [['Content-Type', 'application/json'], ['Content-Type', 'text/html']], '/json-html': [['Content-Type', 'application/jsonx']] };
  const server = await serve(t, (req, res) => {
    if (req.url === '/data') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end('{"text":"I am not a robot"}'); return; }
    res.writeHead(200, types[req.url!]!);
    res.end(challenge);
  });
  for (const path of Object.keys(types)) {
    const g = await gametora(t, server);
    const stopped = await g.once(`${GAMETORA.base}${path}`);
    assert.ok(stopped instanceof SourceStopped, path);
    assert.match(stopped.message, /bot check/, path);
  }
  const g = await gametora(t, server);
  assert.deepEqual(await g.once(`${GAMETORA.base}/data`), { found: true, value: '{"text":"I am not a robot"}' }, 'a JSON file is data, not a page');
});

test('only a whole HTTP 404 means an image does not exist; a partial or other answer stops requests', async (t) => {
  const server = await serve(t, (req, res) => {
    if (req.url === '/206') { res.writeHead(206, { 'Content-Type': 'image/png', 'Content-Range': 'bytes 0-10/100' }); res.end(PNG); }
    else if (req.url === '/404') { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); }
    else if (req.url === '/404-later') { res.writeHead(404, { 'Retry-After': '60' }); res.end(); }
    else if (req.url === '/410') { res.writeHead(410); res.end(); }
    else if (req.url === '/html') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><body>Our servers are busy</body></html>'); }
    else { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(PNG); }
  });
  const g = await gametora(t, server);
  const image = (path: string) => g.once(`${GAMETORA.base}${path}`, { allowMissing: true, read: pngFile });
  assert.deepEqual(await image('/404'), { found: false });
  assert.deepEqual(await image('/ok'), { found: true, value: PNG });
  for (const [path, why] of [['/206', /did not serve the file \(HTTP 206\)/], ['/410', /HTTP 410/], ['/html', /not a PNG image/], ['/404-later', /asked to wait/]] as const) {
    const fresh = await gametora(t, server);
    const stopped = await fresh.once(`${GAMETORA.base}${path}`, { allowMissing: true, read: pngFile });
    assert.ok(stopped instanceof SourceStopped, path);
    assert.match(stopped.message, why, path);
  }
  const data = await gametora(t, server);
  assert.ok(await data.once(`${GAMETORA.base}/404`) instanceof SourceStopped, 'a data file that is missing is a refusal');
});

test('redirects within GameTora count as attempts; anything else that is not the file stops requests', async (t) => {
  const server = await serve(t, (req, res) => {
    const moves: Record<string, string> = { '/moved': '/file', '/away': 'https://example.invalid/file', '/loop': '/loop', '/media': 'https://media.gametora.com/file' };
    if (moves[req.url!]) { res.writeHead(302, { Location: moves[req.url!] }); res.end(); }
    else if (req.url === '/421') { res.writeHead(421); res.end(); }
    else { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('"file"'); }
  });
  const g = await gametora(t, server);
  assert.deepEqual(await g.once(`${GAMETORA.base}/moved`), { found: true, value: '"file"' });
  assert.deepEqual(g.sent.slice(-2), [`${GAMETORA.base}/moved`, `${GAMETORA.base}/file`], 'a followed redirect is another spaced, counted request');
  assert.deepEqual(await g.once(`${GAMETORA.base}/media`), { found: true, value: '"file"' });
  for (const [path, requests] of [['/away', 1], ['/loop', GAMETORA.attempts], ['/421', 1]] as const) {
    const fresh = await gametora(t, server);
    const before = server.count();
    assert.ok(await fresh.once(`${GAMETORA.base}${path}`) instanceof SourceStopped, path);
    assert.equal(server.count() - before, requests, path);
    assert.ok((await fresh.record()).refusal, path);
  }
  const host = await g.open();
  await assert.rejects(requestGameTora(host, `${server.url}/file`, String), /is not a GameTora address/, 'no request leaves GameTora');
  await host.close();
});

test('an answer that is not readable HTTP is a refusal without a retry', async (t) => {
  for (const raw of ['HTTP/1.1 429 Too Many Requests\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nx', 'HTTP/1.1 429 Too Many Requests\r\nRetry-After: 3600\r\n']) {
    const server = createServer();
    let requests = 0;
    server.on('connection', (socket) => socket.once('data', () => { requests++; socket.end(raw); }));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const g = await gametora(t, { url: `http://127.0.0.1:${(server.address() as { port: number }).port}` });
    assert.ok(await g.once(FILE) instanceof SourceStopped, raw);
    assert.equal(requests, 1, raw);
    assert.match((await g.record()).refusal.reason, /not readable HTTP/);
  }
});

test('every answer is recorded at least as strictly as its headers give, and only a whole HTTP 200 or 404 is used', async (t) => {
  const bodies: Record<string, (res: ServerResponse) => void> = {
    whole: (res) => res.end('{}'),
    cut: (res) => { res.write('{'); setTimeout(() => res.destroy(), 10); },
    challenge: (res) => res.end('<title>Just a moment...</title>'),
  };
  for (const status of [200, 204, 206, 301, 304, 400, 404, 410, 429, 500, 503]) {
    for (const retry of [undefined, '3600']) {
      for (const [name, send] of Object.entries(bodies)) {
        const label = `${status} ${retry ?? ''} ${name}`;
        const server = await serve(t, (_req, res) => {
          res.writeHead(status, { 'Content-Type': 'application/json', ...(retry ? { 'Retry-After': retry } : {}), ...(name === 'cut' ? { 'Content-Length': '50' } : {}) });
          res.flushHeaders();
          send(res);
        });
        const g = await gametora(t, server);
        const result = await g.once(FILE, { allowMissing: true, read: jsonFile('object') });
        const record = await g.record();
        const usable = !retry && name === 'whole' && (status === 200 || status === 404);
        assert.equal(!(result instanceof Error), usable, `${label}: ${result instanceof Error ? result.message : 'used'}`);
        if (!usable) assert.ok(result instanceof SourceStopped && (record.refusal || record.wait), `${label}: recorded`);
        if (retry) assert.ok(Date.parse(record.wait?.until) >= NOW + 3_600_000, `${label}: the wait is at least the Retry-After`);
      }
    }
  }
});

test('a run\'s first request waits the full delay, so separate runs are spaced on the real clock', async (t) => {
  const server = await serve(t, (_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('[]'); });
  const g = await gametora(t, server, { realClock: true });
  for (const purpose of ['due', 'fetch'] as const) {
    const host = await g.open(purpose);
    await requestGameTora(host, FILE, String);
    await host.close();
  }
  const [first, second] = server.arrivals;
  assert.ok(second! - first! >= GAMETORA.delayMs - 5, `the two runs reached the server ${Math.round(second! - first!)} ms apart`);
});

test('one cap covers a workflow run: the --due check may make the attempts of one file, and the fetch the rest', async (t) => {
  const server = await serve(t, (_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); });
  const g = await gametora(t, server);
  const due = await g.open('due'), fetch = await g.open('fetch').catch((error: Error) => error);
  assert.match((fetch as Error).message, /gametora\.json\.lock exists/, 'one GameTora run at a time');
  assert.equal(due.cap, GAMETORA.attempts);
  for (let i = 0; i < GAMETORA.attempts; i++) await requestGameTora(due, GAMETORA_MANIFEST, jsonFile('object'));
  await assert.rejects(requestGameTora(due, GAMETORA_MANIFEST, jsonFile('object')), /made its 3 requests/);
  assert.equal(server.count(), GAMETORA.attempts);
  await due.close();
  assert.deepEqual((await g.record()).wait, { until: '2026-12-07T00:00:00.000Z', at: AT, url: GAMETORA_MANIFEST, reason: 'this run has made its 3 requests (request cap)' },
    'a run that reaches its cap waits a day, so the next run does not repeat it at once');
  const rest = await g.open('fetch');
  assert.equal(due.cap + rest.cap, GAMETORA.requestsPerRun);
  assert.match(rest.stop!, /wait until 2026-12-07/);
  await rest.close();
});

test('when the record cannot be written after a request was sent, the lock stays so the next run stops', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'uma-gametora-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const recordFile = join(dir, 'requests', 'gametora.json');
  let ticks = 0;
  const clock = { now: () => ticks, sleep: async (ms: number) => { ticks += ms; } };
  const host = await openGameTora({ purpose: 'fetch', recordFile, clock, transport: async (_url, onHead) => {
    await rm(recordFile);
    await mkdir(recordFile);
    const head = { status: 200, headers: [['content-type', 'application/json']] as [string, string][] };
    await onHead(head);
    return { ...head, bytes: Buffer.from('{}'), complete: true };
  } });
  await assert.rejects(requestGameTora(host, FILE, (bytes) => bytes));
  await host.close();
  await access(`${recordFile}.lock`);
  await rm(recordFile, { recursive: true });
  await assert.rejects(openGameTora({ purpose: 'fetch', recordFile }), /gametora\.json\.lock exists/);
});

test('fetched text printed as a workflow command stays on one line', () => {
  assert.equal(commandText('a\r\n::stop-commands::x\n100%'), 'a%0D%0A::stop-commands::x%0A100%25');
  assert.equal(summaryText('a\n\n## b'), 'a ## b');
});

test('a GameTora file must hold the expected JSON shape or PNG signature before it is cached', () => {
  const bytes = (text: string) => Buffer.from(text);
  assert.throws(() => jsonFile('array')(bytes('<html>Error page</html>')), SyntaxError);
  assert.throws(() => jsonFile('array')(bytes('{"error":"unavailable"}')), /not a JSON array/);
  for (const text of ['null', '[]', '1']) assert.throws(() => jsonFile('object')(bytes(text)), /not a JSON object/, text);
  assert.deepEqual(jsonFile('array')(bytes('[{"id":1}]')), [{ id: 1 }]);
  assert.throws(() => pngFile(bytes('<html>')), /not a PNG image/);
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

test('an answer that asks for a wait of more than seven days stops requests until someone has checked it', async (t) => {
  const server = await serve(t, (req, res) => {
    res.writeHead(req.url!.includes('busy') ? 503 : 200, { 'Content-Type': 'application/json', 'Retry-After': req.url!.includes('week') ? '604800' : '2592000' });
    res.end('{}');
  });
  const g = await gametora(t, server);
  const week = await g.once(`${GAMETORA.base}/data/umamusume/busy-week.json`);
  assert.match((week as Error).message, /No request to GameTora is made before 2026-12-13/);
  assert.equal((await g.record()).refusal, undefined, 'seven days is still a wait');
  g.advance(7 * DAY);
  for (const name of ['busy', 'page']) {
    await rm(g.recordFile, { force: true });
    const stopped = await g.once(`${GAMETORA.base}/data/umamusume/${name}.json`);
    assert.ok(stopped instanceof SourceStopped, name);
    const record = await g.record();
    assert.match(record.refusal?.reason, /asked to wait until 2027-01-12T00:00:00\.000Z, more than 7 days/, name);
    assert.equal(record.wait?.until, '2027-01-12T00:00:00.000Z', `${name}: the wait stays too`);
  }
});
