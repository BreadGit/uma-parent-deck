import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { GAMETORA, SourceBlocked, createThrottle, requestSource } from '../scripts/source-request.ts';

async function serve(t: import('node:test').TestContext, handler: (req: IncomingMessage, res: ServerResponse, count: number) => void) {
  let count = 0;
  const server = createServer((req, res) => handler(req, res, ++count));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { url: `http://127.0.0.1:${address.port}`, count: () => count };
}
function counted() {
  const waits: number[] = [];
  let calls = 0;
  return { waits, calls: () => calls, before: async () => { calls++; }, wait: async (ms: number) => { waits.push(ms); } };
}

test('GameTora requests retry a plain server error or no answer, each retry spaced and counted', async (t) => {
  const server = await serve(t, (req, res, n) => {
    if (req.url === '/hang') return;
    res.writeHead(req.url === '/missing' ? 404 : n === 1 ? 503 : 200);
    res.end('source');
  });
  const c = counted();
  const answer = await requestSource(server.url, c.before, { wait: c.wait });
  assert.deepEqual([answer.status, answer.text()], [200, 'source']);
  assert.deepEqual([server.count(), c.calls(), c.waits], [2, 2, [GAMETORA.delayMs]]);
  assert.equal((await requestSource(`${server.url}/missing`, c.before, { wait: c.wait })).status, 404, 'a missing file is the caller\'s to judge');
  await assert.rejects(requestSource(`${server.url}/hang`, c.before, { wait: c.wait, attempts: 2, timeoutMs: 50 }), /no complete answer within 50 ms/);
  assert.equal(c.calls(), 5);
});

test('attempts bounds every request a call makes, including redirects and HTTP 421', async (t) => {
  const server = await serve(t, (req, res) => {
    if (req.url === '/421') { res.writeHead(421); res.end(); } else if (req.url === '/moved') { res.writeHead(302, { Location: '/file' }); res.end(); } else res.end('file');
  });
  const c = counted();
  assert.equal((await requestSource(`${server.url}/421`, c.before, { attempts: 1 })).status, 421);
  assert.deepEqual([server.count(), c.calls()], [1, 1], 'one request for HTTP 421');
  assert.equal((await requestSource(`${server.url}/moved`, c.before, { attempts: 1 })).status, 302);
  assert.deepEqual([server.count(), c.calls()], [2, 2], 'a redirect is not followed past the budget');
  const followed = await requestSource(`${server.url}/moved`, c.before, { attempts: 2 });
  assert.deepEqual([followed.status, followed.text(), server.count(), c.calls()], [200, 'file', 4, 4], 'a followed redirect is another spaced, counted request');
  const elsewhere = await serve(t, (_req, res) => { res.writeHead(302, { Location: 'https://example.invalid/file' }); res.end(); });
  assert.equal((await requestSource(elsewhere.url, c.before)).status, 302, 'a redirect off GameTora is not followed');
  assert.equal(elsewhere.count(), 1);
});

test('a refusal or bot check stops the run at the first request, and so does an encoded or cut-short file', async (t) => {
  const answers: Record<string, (res: ServerResponse) => void> = {
    '/429': (res) => { res.writeHead(429, { 'Retry-After': '1' }); res.end(); },
    '/403': (res) => { res.writeHead(403); res.end(); },
    '/challenge-header': (res) => { res.writeHead(503, { 'cf-mitigated': 'challenge' }); res.end(); },
    '/challenge-page': (res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><title>Just a moment...</title></html>'); },
  };
  const server = await serve(t, (req, res) => {
    if (answers[req.url!]) answers[req.url!]!(res);
    else if (req.url === '/gzip') { res.writeHead(200, { 'Content-Encoding': 'gzip' }); res.end('x'); }
    else { res.writeHead(200, { 'Content-Length': '100' }); res.write('{'); setTimeout(() => res.destroy(), 10); }
  });
  const c = counted();
  for (const path of Object.keys(answers)) {
    const before = server.count();
    await assert.rejects(requestSource(`${server.url}${path}`, c.before, { wait: c.wait }), SourceBlocked, path);
    assert.equal(server.count() - before, 1, `${path}: no retry`);
  }
  await assert.rejects(requestSource(`${server.url}/gzip`, c.before), /encoded \(gzip\)/);
  await assert.rejects(requestSource(`${server.url}/cut`, c.before), /cut short/);
  assert.deepEqual(c.waits, []);
  const json = await serve(t, (_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"text":"I am not a robot"}'); });
  assert.equal((await requestSource(json.url, c.before)).status, 200, 'only an HTML body is read for a bot prompt');
});

test('a server error the retries did not clear, or a Retry-After not waited out, stops the run', async (t) => {
  const answers: Record<string, (res: ServerResponse) => void> = {
    '/long': (res) => { res.writeHead(503, [['Retry-After', '1'], ['Retry-After', '3600']]); res.end(); },
    '/always': (res) => { res.writeHead(503); res.end(); },
    '/missing-later': (res) => { res.writeHead(404, { 'Retry-After': '60' }); res.end(); },
    '/missing': (res) => { res.writeHead(404); res.end(); },
  };
  const server = await serve(t, (req, res) => answers[req.url!]!(res));
  const c = counted();
  await assert.rejects(requestSource(`${server.url}/long`, c.before, { wait: c.wait }), /HTTP 503 and asked to wait \(Retry-After 1, 3600\); no further request/);
  assert.deepEqual([server.count(), c.waits], [1, []], 'the longest Retry-After line counts, and is not waited out');
  await assert.rejects(requestSource(`${server.url}/always`, c.before, { wait: c.wait }), /HTTP 503; no further request/);
  assert.equal(server.count(), 4, 'three attempts, then the run stops');
  await assert.rejects(requestSource(`${server.url}/missing-later`, c.before, { wait: c.wait }), /HTTP 404 and asked to wait/);
  assert.equal((await requestSource(`${server.url}/missing`, c.before, { wait: c.wait })).status, 404);
});

test('an answer that is not readable HTTP stops the run without a retry', async (t) => {
  for (const raw of ['HTTP/1.1 429 Too Many Requests\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nx', 'HTTP/1.1 429 Too Many Requests\r\nRetry-After: 3600\r\n']) {
    const server = createServer();
    let requests = 0;
    server.on('connection', (socket) => socket.once('data', () => { requests++; socket.end(raw); }));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const c = counted();
    await assert.rejects(requestSource(`http://127.0.0.1:${(server.address() as { port: number }).port}/`, c.before, { wait: c.wait }), (error: Error) => !(error instanceof SourceBlocked), raw);
    assert.deepEqual([requests, c.waits], [1, []], raw);
  }
});

test('a redirect that asks to wait is not followed', async (t) => {
  const server = await serve(t, (req, res) => { if (req.url === '/') { res.writeHead(302, { Location: '/file', 'Retry-After': '3600' }); res.end(); } else res.end('file'); });
  const c = counted();
  await assert.rejects(requestSource(server.url, c.before, { wait: c.wait }), /HTTP 302 and asked to wait/);
  assert.equal(server.count(), 1);
});

test('the source throttle spaces and counts requests', async () => {
  const throttle = createThrottle(40);
  const start = Date.now();
  for (let i = 0; i < 3; i++) await throttle.wait();
  assert.ok(Date.now() - start >= 80, 'three requests span at least two delays');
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
