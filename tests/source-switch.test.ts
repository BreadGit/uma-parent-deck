import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { access, mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GAMETORA, GAMETORA_MANIFEST, requestOnce } from '../scripts/source-request.ts';
import { DAY_MS, SourceRun, SourceStopped, SwitchOff, localState, oneLine, readLocalSwitch, resumeLocal, withSourceRun } from '../scripts/source-switch.ts';
import { runRefreshSteps, type RefreshStep } from '../scripts/refresh-data.ts';
import { jsonFile, openGameTora, requestGameTora } from '../scripts/gametora-request.ts';

const ROOT = join(import.meta.dirname, '..');
const AT = '2026-12-06T00:00:00.000Z';
const NOW = Date.parse(AT);
const JSON_TYPE = { 'Content-Type': 'application/json' };

async function temp(t: import('node:test').TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'uma-switch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, 'state', 'source-requests-off.json') };
}

async function serve(t: import('node:test').TestContext, handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const urls: string[] = [];
  const server = createServer((req, res) => { urls.push(req.url!); handler(req, res); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, urls };
}

/** A process run as `npm run fetch` would start it, with every outside connection refused and logged. */
function script(args: string[], env: Record<string, string>) {
  return spawnSync(process.execPath, ['--import', join(ROOT, 'tests', 'no-network.ts'), ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });
}

/**
 * One GameTora run through withSourceRun against a loopback server: `answer` serves each request and `body` runs inside
 * the run. Returns what the run returned or threw, the paths requested and the switch afterwards.
 */
async function runEnding(t: import('node:test').TestContext, answer: (req: IncomingMessage, res: ServerResponse) => void,
  body: (request: (url: string) => Promise<unknown>) => Promise<unknown> = (request) => request(GAMETORA_MANIFEST), { purpose = 'fetch' as 'due' | 'fetch' } = {}) {
  const { file } = await temp(t);
  const server = await serve(t, answer);
  let ticks = 0;
  const clock = { now: () => ticks, sleep: async (ms: number) => { ticks += ms; } };
  const result = await withSourceRun(async (run) => {
    const host = openGameTora(run, { purpose, now: () => NOW, clock,
      transport: (url, expect) => requestOnce(url.replace(GAMETORA.base, server.url), { ...GAMETORA, maxBytes: GAMETORA.maxBytes[expect], timeoutMs: 200 }) });
    return body((url) => requestGameTora(host, url, 'json', jsonFile('object')));
  }, { file, now: () => NOW }).catch((error: Error) => error);
  return { result, requested: server.urls, off: await readLocalSwitch(file), file };
}

test('the switch is off on disk before the first request is sent', async (t) => {
  const { file } = await temp(t);
  let seen: unknown;
  await withSourceRun(async (run) => {
    let ticks = 0;
    const host = openGameTora(run, { purpose: 'due', clock: { now: () => ticks, sleep: async (ms) => { ticks += ms; } }, transport: async () => {
      seen = JSON.parse(await readFile(file, 'utf8'));
      return { status: 200, headers: [['content-type', 'application/json']], bytes: Buffer.from('{}'), complete: true };
    } });
    await requestGameTora(host, GAMETORA_MANIFEST, 'json', jsonFile('object'));
  }, { file, now: () => NOW });
  assert.deepEqual(seen, { since: AT, reason: `a fetch started at ${AT} (process ${process.pid}) and has not finished cleanly` });
  await assert.rejects(access(file), 'and on again after a clean finish');
});

test('each way a run can end: what was requested and the switch afterwards', async (t) => {
  const ok = (_req: IncomingMessage, res: ServerResponse) => { res.writeHead(200, JSON_TYPE); res.end('{}'); };

  const clean = await runEnding(t, ok);
  assert.deepEqual([clean.result, clean.requested, clean.off], [{ found: true, value: {} }, ['/data/manifests/umamusume.json'], undefined], 'clean: switched back on');

  const status = await runEnding(t, (_req, res) => { res.writeHead(503); res.end(); }, async (request) => { await request(GAMETORA_MANIFEST); await request(GAMETORA_MANIFEST); });
  assert.ok(status.result instanceof SourceStopped);
  assert.deepEqual(status.requested, ['/data/manifests/umamusume.json'], 'unexpected status: nothing after it');
  assert.deepEqual(status.off, { since: AT, reason: `GameTora did not serve the file (HTTP 503) at ${GAMETORA_MANIFEST}`, failedAt: AT });

  const challenge = await runEnding(t, (_req, res) => { res.writeHead(403, { 'Content-Type': 'text/html' }); res.end('<title>Just a moment...</title>'); });
  assert.match(challenge.off!.reason, /^GameTora answered with a bot check/, 'challenge page');

  const corrupt = await runEnding(t, (_req, res) => { res.writeHead(200, JSON_TYPE); res.end('{"cut'); });
  assert.match(corrupt.off!.reason, /^the answer from GameTora cannot be used/, 'corrupt payload');

  const timeout = await runEnding(t, () => {});
  assert.match(timeout.off!.reason, /^GameTora did not answer \(no complete answer within 200 ms\)/, 'timeout');

  const thrown = await runEnding(t, ok, async (request) => { await request(GAMETORA_MANIFEST); throw new Error('the importer broke\n::error::injected'); });
  assert.match((thrown.result as Error).message, /the importer broke/);
  assert.deepEqual([thrown.requested.length, thrown.off!.reason], [1, 'the fetch stopped with an error: the importer broke\\u000a::error::injected'], 'thrown error, on one line');

  const capped = await runEnding(t, ok, async (request) => { for (;;) await request(GAMETORA_MANIFEST); }, { purpose: 'due' });
  assert.equal(capped.requested.length, GAMETORA.dueRequests, 'cap reached: no request past it');
  assert.equal(capped.off!.reason, `this run reached its cap of ${GAMETORA.dueRequests} requests to GameTora`);

  const after = await runEnding(t, ok, async (request) => { await request(GAMETORA_MANIFEST); });
  await writeFile(after.file, '{"not a record"');
  await assert.rejects(SourceRun.start({ file: after.file, now: () => NOW }), SwitchOff, 'switch unreadable: no run starts');
  assert.match((await readLocalSwitch(after.file))!.reason, /cannot be read/, 'and it becomes a record of when it was found');

  const { dir } = await temp(t);
  await writeFile(join(dir, 'state'), 'a file where the directory should be');
  const server = await serve(t, ok);
  await assert.rejects(withSourceRun(async () => assert.fail('no run body'), { file: join(dir, 'state', 'off.json') }), /cannot be switched off .* so no request is sent/);
  assert.deepEqual(server.urls, [], 'off write failing: nothing sent');
});

test('a process killed between switching off and on leaves the switch off, with nothing left to run', async (t) => {
  const { file } = await temp(t);
  let arrived!: () => void;
  const requested = new Promise<void>((resolve) => { arrived = resolve; });
  const server = await serve(t, () => arrived());
  const child = spawn(process.execPath, ['--import', join(ROOT, 'tests', 'no-network.ts'), '--input-type=module', '-e', `
    import { SourceRun } from ${JSON.stringify(join(ROOT, 'scripts', 'source-switch.ts'))};
    import { openGameTora, requestGameTora, jsonFile } from ${JSON.stringify(join(ROOT, 'scripts', 'gametora-request.ts'))};
    import { GAMETORA, requestOnce } from ${JSON.stringify(join(ROOT, 'scripts', 'source-request.ts'))};
    const run = await SourceRun.start();
    const host = openGameTora(run, { purpose: 'fetch',
      transport: (url, expect) => requestOnce(url.replace(GAMETORA.base, ${JSON.stringify(server.url)}), { ...GAMETORA, maxBytes: 1000 }) });
    await requestGameTora(host, GAMETORA.base + '/file', 'json', jsonFile('array'));
    await run.finish();
  `], { env: { ...process.env, UMA_SOURCE_SWITCH: file }, stdio: 'inherit' });
  await requested;
  child.kill('SIGKILL');
  const signal = await new Promise((resolve) => child.once('exit', (_code, s) => resolve(s)));
  assert.equal(signal, 'SIGKILL');
  assert.deepEqual(server.urls, ['/file']);
  const left = (await readLocalSwitch(file))!;
  assert.match(left.reason, /has not finished cleanly/);
  assert.equal(left.failedAt, undefined, 'the killed run recorded no failure time');

  await assert.rejects(SourceRun.start({ file, now: () => NOW }), (error: Error) => error instanceof SwitchOff
    && error.message.includes(`To resume, run node scripts/source-switch.ts --resume at ${new Date(NOW + DAY_MS).toISOString()} or later, a day after the failure at ${AT}.`));
  assert.equal((await readLocalSwitch(file))!.failedAt, AT, 'an unknown failure time counts as the time the switch was found off');
  const early = await resumeLocal({ file, now: () => NOW + DAY_MS - 1 });
  assert.equal(early.on, false);
  assert.match(early.message, /^Not resumed: Requests to GameTora and umamusu\.wiki are switched off since .* Resume at 2026-12-07T00:00:00\.000Z or later, a day after the failure at 2026-12-06T00:00:00\.000Z\.$/);
  assert.equal((await resumeLocal({ file, now: () => NOW + DAY_MS })).on, true);
  assert.equal(await readLocalSwitch(file), undefined);
  assert.deepEqual(server.urls, ['/file'], 'nothing else was sent');
});

/** A refresh step that runs `code` as a module in a node process, with outside connections refused. */
const nodeStep = (code: string, sources = false): RefreshStep =>
  [process.execPath, ['--import', join(ROOT, 'tests', 'no-network.ts'), '--input-type=module', '-e', code], sources ? 'sources' : undefined];
const SWITCH_MODULE = JSON.stringify(join(ROOT, 'scripts', 'source-switch.ts'));
/** A source step: a fetch that finishes cleanly, or that records `fail` as its own failure and exits with `exit`. */
const fetchStep = (fail?: { reason: string; retryAfter: string; exit: number }) => nodeStep(`
  import { withSourceRun } from ${SWITCH_MODULE};
  await withSourceRun(async (run) => { ${fail ? `await run.fail(${JSON.stringify(fail.reason)}, Date.parse(${JSON.stringify(fail.retryAfter)}));` : ''} });
  process.exitCode = ${fail?.exit ?? 0};`, true);
/**
 * A step that tries to start a fetch and writes to `out` whether it could: a fetch of its own on `file`, outside the
 * refresh, or without `file` a source step's fetch within it.
 */
const startStep = (out: string, file?: string) => nodeStep(`
  import { SourceRun, SwitchOff } from ${SWITCH_MODULE};
  import { writeFileSync } from 'node:fs';
  try { await (await SourceRun.start(${file ? `{ file: ${JSON.stringify(file)} }` : ''})).finish(); writeFileSync(${JSON.stringify(out)}, 'started'); }
  catch (error) { writeFileSync(${JSON.stringify(out)}, error instanceof SwitchOff ? 'refused' : String(error)); }`, !file);

test('a refresh holds the switch off from its first step to its last, and switches it on only when every step succeeded', async (t) => {
  const { dir, file } = await temp(t);
  const probe = join(dir, 'probe');
  const failing = nodeStep('process.exitCode = 3');
  const RETRY = '2026-12-09T00:00:00.000Z';

  await assert.rejects(runRefreshSteps([fetchStep(), startStep(probe, file), failing], { file }), /exited 3$/);
  assert.equal(await readFile(probe, 'utf8'), 'refused', 'no other fetch starts between the steps');
  const failed = (await readLocalSwitch(file))!;
  assert.match(failed.reason, /^the refresh stopped with an error: .* exited 3$/, 'a failed later step leaves the switch off');
  assert.ok(failed.failedAt);

  await rm(file);
  await runRefreshSteps([fetchStep(), fetchStep(), nodeStep('')], { file });
  assert.equal(await readLocalSwitch(file), undefined, 'every step succeeded: on again');

  await runRefreshSteps([fetchStep({ reason: 'umamusu.wiki asked to wait', retryAfter: RETRY, exit: 0 }), startStep(probe), nodeStep('')], { file });
  assert.deepEqual([(await readLocalSwitch(file))?.reason, (await readLocalSwitch(file))?.retryAfter], ['umamusu.wiki asked to wait', RETRY],
    'a source step that stops its requests and lets the refresh go on leaves the switch off');
  assert.equal(await readFile(probe, 'utf8'), 'refused', 'and no later source step sends a request');

  await rm(file);
  await runRefreshSteps([nodeStep(`import { rmSync } from 'node:fs'; rmSync(${JSON.stringify(file)});`), startStep(probe)], { file });
  assert.equal(await readFile(probe, 'utf8'), 'refused', 'a source step does not run once the switch was switched on during the refresh');
  assert.equal(await readLocalSwitch(file), undefined);

  await assert.rejects(runRefreshSteps([fetchStep({ reason: 'GameTora asked to wait', retryAfter: RETRY, exit: 1 }), nodeStep('')], { file }), /exited 1$/);
  assert.deepEqual([(await readLocalSwitch(file))?.reason, (await readLocalSwitch(file))?.retryAfter], ['GameTora asked to wait', RETRY],
    'the refresh keeps the reason and Retry-After its step recorded');

  await assert.rejects(runRefreshSteps([fetchStep()], { file }), SwitchOff, 'while the switch is off no step runs');
});

test('asking for the status only reads the switch', async (t) => {
  const { file } = await temp(t);
  const status = () => script(['scripts/source-switch.ts'], { UMA_SOURCE_SWITCH: file });
  const run = await SourceRun.start({ file, now: () => NOW });
  const running = await readFile(file, 'utf8');
  const shown = await localState({ file, now: () => NOW + 1000 });
  assert.equal(shown.on, false);
  assert.match(shown.message, /a fetch started at .* has not finished cleanly\. .* at 2026-12-07T00:00:01\.000Z or later, a day after the failure at 2026-12-06T00:00:01\.000Z\. /,
    'a fetch that recorded no failure time counts as failed now');
  assert.match(shown.message, / No failure time is recorded yet, so it counts as now; the next fetch or resume records it\.$/);
  assert.equal(status().status, 1);
  assert.equal(await readFile(file, 'utf8'), running, 'a running fetch keeps its record as it wrote it');
  await run.fail('GameTora asked to wait', NOW + 3 * DAY_MS);
  const stopped = await readFile(file, 'utf8');
  assert.equal(status().status, 1);
  assert.equal((await localState({ file })).on, false);
  assert.equal(await readFile(file, 'utf8'), stopped, 'a recorded stop keeps its failure time and Retry-After');
  await writeFile(file, 'garbage');
  assert.equal(status().status, 1);
  assert.match((await localState({ file })).message, /switched off since .*: the switch .* cannot be read \(/);
  assert.equal(await readFile(file, 'utf8'), 'garbage', 'a switch that cannot be read stays as it is');
});

test('a clean run leaves a switch-off record it did not write in place', async (t) => {
  const { file } = await temp(t);
  const first = await SourceRun.start({ file, now: () => NOW });
  await rm(file);
  const second = await SourceRun.start({ file, now: () => NOW + 1 });
  assert.equal(await first.finish(), false, 'the record is the second run\'s');
  assert.equal((await readLocalSwitch(file))!.since, '2026-12-06T00:00:00.001Z');
  assert.equal(await second.finish(), true);
  assert.equal(await readLocalSwitch(file), undefined);
});

const turns = async (n: number) => { for (let i = 0; i < n; i++) await new Promise(setImmediate); };

test('of two runs started at once one is refused, and the other finishes as it would alone', async (t) => {
  const { dir } = await temp(t);
  for (let round = 0; round < 100; round++) {
    const file = join(dir, `${round}.json`);
    const results = await Promise.allSettled([0, round % 10].map((wait) => turns(wait).then(() => SourceRun.start({ file, now: () => NOW }))));
    const started = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const refused = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    assert.deepEqual([started.length, refused.length], [1, 1], `round ${round}`);
    assert.ok(refused[0] instanceof SwitchOff, `round ${round}: ${refused[0]}`);
    assert.equal(await started[0]!.finish(), true, `round ${round}`);
    assert.equal(await readLocalSwitch(file), undefined, `round ${round}`);
  }
});

test('a run refused while another is ending never changes how the other leaves the switch', async (t) => {
  const { dir } = await temp(t);
  const refusedWhile = { finishing: 0, failing: 0 };
  const refusals: number[] = [];
  for (let i = 0; i < 9; i++) {
    const file = join(dir, `timed-${i}.json`);
    await SourceRun.start({ file, now: () => NOW });
    const begun = performance.now();
    await assert.rejects(SourceRun.start({ file, now: () => NOW }), SwitchOff);
    refusals.push(performance.now() - begun);
  }
  const refusalMs = refusals.sort((a, b) => a - b)[4]!;
  for (let round = 0; round < 104; round++) {
    const file = join(dir, `${round}.json`);
    const ending = round % 2 ? 'failing' : 'finishing';
    const run = await SourceRun.start({ file, now: () => NOW });
    const other = SourceRun.start({ file, now: () => NOW }).then((started) => started, (error: unknown) => error);
    // The run ends at each twelfth of the time a refusal takes, and in the last step once the other run is refused.
    const step = (round >> 1) % 13;
    if (step === 12) await other;
    else for (const until = performance.now() + refusalMs * step / 12; performance.now() < until;) await turns(1);
    if (ending === 'failing') await run.fail('GameTora asked to wait', NOW + 3 * DAY_MS);
    assert.equal(await run.finish(), ending === 'finishing', `round ${round}`);
    const second = await other;
    if (second instanceof SourceRun) {
      assert.equal(ending, 'finishing', `round ${round}: no run starts after a failure`);
      assert.equal(await second.finish(), true, `round ${round}`);
    } else {
      assert.ok(second instanceof SwitchOff, `round ${round}: ${second}`);
      refusedWhile[ending]++;
    }
    const off = await readLocalSwitch(file);
    assert.deepEqual(off && [off.reason, off.retryAfter], ending === 'failing' ? ['GameTora asked to wait', '2026-12-09T00:00:00.000Z'] : undefined, `round ${round}`);
  }
  assert.ok(refusedWhile.finishing >= 4 && refusedWhile.failing === 52, JSON.stringify(refusedWhile));
  assert.deepEqual((await readdir(dir)).filter((name) => name.endsWith('.tmp')), []);
});

test('a run whose record is read cut short while a refused run adds a failure time still finishes', async (t) => {
  const { file } = await temp(t);
  const run = await SourceRun.start({ file, now: () => NOW });
  const before = (await readFile(file)).length;
  await assert.rejects(SourceRun.start({ file, now: () => NOW }), SwitchOff);
  const handle = await open(file, 'r');
  const cut = t.mock.method(Object.getPrototypeOf(handle), 'read', async (buffer: Buffer) => ({ buffer, bytesRead: (await readFile(file)).copy(buffer, 0, 0, before) }), { times: 1 });
  await handle.close();
  assert.equal(await run.finish(), true);
  assert.equal(cut.mock.callCount(), 1, 'its first read was cut short');
  assert.equal(await readLocalSwitch(file), undefined);
});

test('a write-protected record keeps its reason and Retry-After when a run is refused', async (t) => {
  const { file } = await temp(t);
  await mkdir(join(file, '..'), { recursive: true });
  const off = JSON.stringify({ since: AT, reason: 'GameTora asked to wait', failedAt: AT, retryAfter: new Date(NOW + 7 * DAY_MS).toISOString() });
  await writeFile(file, off, { mode: 0o444 });
  await assert.rejects(SourceRun.start({ file, now: () => NOW }), /GameTora asked to wait.* at 2026-12-13T00:00:00\.000Z or later/);
  assert.equal(await readFile(file, 'utf8'), off);
  assert.equal((await resumeLocal({ file, now: () => NOW + DAY_MS })).on, false);
});

test('resume waits a day from the failure, or for a later Retry-After, and an unknown failure time counts from now', async (t) => {
  const { file } = await temp(t);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, JSON.stringify({ since: AT, reason: 'GameTora asked to wait', failedAt: AT, retryAfter: new Date(NOW + 3 * DAY_MS).toISOString() }));
  const refused = await resumeLocal({ file, now: () => NOW + DAY_MS });
  assert.equal(refused.on, false);
  assert.match(refused.message, /at 2026-12-09T00:00:00\.000Z or later, the time 2026-12-09T00:00:00\.000Z a source asked to wait until\.$/);
  assert.deepEqual(await resumeLocal({ file, now: () => NOW + 3 * DAY_MS }), { on: true, message: 'Requests to GameTora and umamusu.wiki are on again.' });
  assert.deepEqual(await resumeLocal({ file }), { on: true, message: 'Requests to GameTora and umamusu.wiki are already on.' });

  await writeFile(file, JSON.stringify({ since: AT, reason: 'a fetch started and has not finished cleanly' }));
  assert.equal((await resumeLocal({ file, now: () => NOW + 10 * DAY_MS })).on, false, 'the failure time was unknown, so it counts from now');
  assert.equal((await readLocalSwitch(file))!.failedAt, new Date(NOW + 10 * DAY_MS).toISOString());
  assert.equal((await resumeLocal({ file, now: () => NOW + 11 * DAY_MS })).on, true);

  await writeFile(file, 'garbage');
  assert.equal((await resumeLocal({ file, now: () => NOW })).on, false, 'a switch that cannot be read');
  assert.equal((await resumeLocal({ file, now: () => NOW + DAY_MS })).on, true);
});

test('while the switch is off, every command that sends requests sends nothing and exits 1', async (t) => {
  const { dir, file } = await temp(t);
  const log = join(dir, 'network.log');
  await mkdir(join(file, '..'), { recursive: true });
  const off = JSON.stringify({ since: AT, reason: 'GameTora did not serve the file (HTTP 503)', failedAt: AT });
  for (const args of [['scripts/refresh-data.ts', '--due'], ['scripts/fetch-gametora.ts'], ['scripts/fetch-event-names.ts'], ['scripts/fetch-skill-ratings.ts'], ['scripts/source-switch.ts']]) {
    await writeFile(file, off);
    const result = script(args, { UMA_SOURCE_SWITCH: file, NO_NETWORK_LOG: log });
    assert.equal(result.status, 1, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
    assert.match(result.stderr, /Requests to GameTora and umamusu\.wiki are switched off since 2026-12-06T00:00:00\.000Z: GameTora did not serve the file \(HTTP 503\)\. No request is sent until someone resumes them\. To resume, run node scripts\/source-switch\.ts --resume at 2026-12-07T00:00:00\.000Z or later/, args.join(' '));
    assert.equal(await readFile(file, 'utf8'), off, `${args.join(' ')}: the switch is unchanged`);
  }
  await assert.rejects(access(log), 'no connection was attempted');
});

test('--help prints help and sends nothing; an unknown option sends nothing either', async (t) => {
  const { dir, file } = await temp(t);
  const log = join(dir, 'network.log');
  for (const name of ['fetch-gametora', 'fetch-event-names', 'fetch-skill-ratings', 'refresh-data', 'source-switch']) {
    const help = script([`scripts/${name}.ts`, '--help'], { UMA_SOURCE_SWITCH: file, NO_NETWORK_LOG: log });
    assert.equal(help.status, 0, `${name}: ${help.stderr}`);
    assert.match(help.stdout, /^Usage: node scripts\//, name);
    const unknown = script([`scripts/${name}.ts`, '--helpp'], { UMA_SOURCE_SWITCH: file, NO_NETWORK_LOG: log });
    assert.equal(unknown.status, 1, name);
    assert.match(unknown.stderr, /^Error: Unknown option/, name);
  }
  await assert.rejects(access(file), 'no run switched requests off');
  await assert.rejects(access(log), 'no connection was attempted');
});

test('fetched text is printed on one line, so it cannot start a workflow command', async () => {
  assert.equal(oneLine('a\r\n::error::x y\u001b[31m'), 'a\\u000d\\u000a::error::x\\u2028y\\u001b[31m');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { runMain } from ${JSON.stringify(join(ROOT, 'scripts', 'source-switch.ts'))};
    await runMain(async () => { throw new Error('the page names x\\n::error title=Injected::from the wiki'); });
  `], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.ok(!`${result.stdout}\n${result.stderr}`.split('\n').some((line) => line.trimStart().startsWith('::')), result.stderr);
  assert.match(result.stderr, /^Error: the page names x\\u000a::error title=Injected::from the wiki$/m);

  const wrapped = spawnSync('bash', [join(ROOT, 'scripts', 'no-workflow-commands.sh'), process.execPath, '-e', 'console.log("::error::x"); process.exit(3)'], { encoding: 'utf8' });
  const lines = wrapped.stdout.trimEnd().split('\n');
  const token = /^::stop-commands::([0-9a-f]{32})$/.exec(lines[0]!)?.[1];
  assert.ok(token, lines[0]!);
  assert.deepEqual([lines.slice(1, -1), lines.at(-1), wrapped.status], [['::error::x'], `::${token}::`, 3], 'commands stop around the output, and the status is kept');
});
