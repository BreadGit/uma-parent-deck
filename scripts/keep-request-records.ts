// Pushes the source request records onto origin's main when this run changed them, combined with main's so that every
// stop on either side stays, and returns the checkout's copies to the base commit's, also when it fails. A lock a fetch
// left behind, or a record that cannot be read, becomes a refusal for its source. Then reports what needs someone's attention: a refusal, a wait this run recorded, a
// pending value this run and main hold differently, or a wiki cache or pending value that stops requests. With GITHUB_OUTPUT set, writes attention=true or attention=false there as its last act.
// Uses the repository's Git identity.
//
// Usage: node scripts/keep-request-records.ts <base commit>
import { execFileSync } from 'node:child_process';
import { appendFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CACHE, REQUEST_RECORD, mergeRecords, storedProblem, validateCache, validateRecord, type RequestRecord, type WikiEvolved } from './fetch-skill-ratings.ts';
import { GAMETORA_RECORD } from './gametora-request.ts';
import { combineStops, commandText, formatRecord, lockFile, summaryText, validateStops, type Stops } from './source-host.ts';
import { errorMessage } from '../src/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const CACHE_FILE = path.relative(ROOT, CACHE);

/** A source's request record: where it lives, how it is read, and how this run's copy combines with main's. */
export interface RecordSpec {
  name: string;
  file: string;
  validate: (value: unknown) => Stops;
  merge: (run: Stops, main: Stops, mainCache: Record<string, WikiEvolved>) => { record: Stops; conflicts: string[] };
  /** Why the checkout's files stop every request to the source though the record holds no stop, or null. */
  problem?: (root: string, record: Stops) => Promise<string | null>;
}
export const RECORDS: RecordSpec[] = [
  { name: 'GameTora', file: path.relative(ROOT, GAMETORA_RECORD), validate: (value) => validateStops(value),
    merge: (run, main) => ({ record: combineStops(run, main), conflicts: [] }) },
  { name: 'umamusu.wiki', file: path.relative(ROOT, REQUEST_RECORD), validate: validateRecord,
    merge: (run, main, cache) => mergeRecords(run as RequestRecord, main as RequestRecord, cache),
    problem: (root, record) => storedProblem(record as RequestRecord, { cache: path.join(root, CACHE_FILE),
      skillsFile: path.join(root, 'data', 'skills.json'), rawSkillsFile: path.join(root, 'data', 'raw', 'skills.json') }) },
];

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const succeeds = (cwd: string, ...args: string[]) => { try { git(cwd, ...args); return true; } catch { return false; } };
const atCommit = (root: string, rev: string, file: string) => { try { return git(root, 'show', `${rev}:${file}`); } catch { return null; } };
const evolvedOn = (text: string | null) => { try { return text === null ? {} : validateCache(JSON.parse(text)).evolved; } catch { return {}; } };

/** A record from its text; one that cannot be read becomes a refusal for its source alone. */
function readRecord(spec: RecordSpec, text: string | null, where: string, now: () => number): { record: Stops; readable: boolean } {
  if (text === null) return { record: {}, readable: true };
  try { return { record: spec.validate(JSON.parse(text)), readable: true }; }
  catch (error) {
    return { record: { refusal: { at: new Date(now()).toISOString(), url: spec.file, reason: `the record ${where} cannot be read (${errorMessage(error)})` } }, readable: false };
  }
}

/** What needs someone's attention in a record: a refusal, or a wait that the record at the base commit does not hold. */
function attention(spec: RecordSpec, record: Stops, before: Stops): string[] {
  const notes: string[] = [];
  if (record.refusal) notes.push(`${spec.name}: requests stopped on ${record.refusal.at} (${record.refusal.reason}); none is made until someone has checked it and removed the refusal from ${spec.file}.`);
  if (record.wait && record.wait.at !== before.wait?.at) notes.push(`${spec.name}: requests wait until ${record.wait.until} (${record.wait.reason}).`);
  return notes;
}

/**
 * Pushes changed records and returns whether it pushed and what needs attention. Throws when main cannot be fetched
 * or the push keeps failing.
 */
export async function keepRequestRecords({ root = ROOT, base, records = RECORDS, attempts = 3, now = Date.now, log = console.log }:
  { root?: string; base: string; records?: RecordSpec[]; attempts?: number; now?: () => number; log?: (message: string) => void }): Promise<{ pushed: boolean; attention: string[] }> {
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new Error('attempts must be a whole number from 1');
  if (!succeeds(root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`)) throw new Error(`${base} is not a commit in ${root}`);
  const read = (spec: RecordSpec, text: string | null, where: string) => readRecord(spec, text, where, now);
  const runs = records.map((spec) => {
    const local = path.join(root, spec.file);
    const text = existsSync(local) ? readFileSync(local, 'utf8') : null;
    const beforeText = atCommit(root, base, spec.file);
    const before = read(spec, beforeText, `at ${base}`);
    let ours = read(spec, text, 'this run left');
    const lock = lockFile(spec.file);
    if (existsSync(path.join(root, lock)) && !ours.record.refusal) {
      ours = { ...ours, record: { ...ours.record, refusal: { at: new Date(now()).toISOString(), url: ours.record.wait?.url ?? lock, reason: `a fetch stopped before it recorded an answer and left ${lock}` } } };
    }
    const restore = () => (beforeText === null ? rm(local, { force: true }) : writeFile(local, beforeText));
    return { spec, local, text, beforeText, before, ours, restore, changed: !before.readable || formatRecord(ours.record) !== formatRecord(before.record) };
  });
  const changed = runs.filter((r) => r.changed).map((r) => ({ spec: r.spec, ours: r.ours.record }));
  let outcome: { pushed: boolean; finals: Map<RecordSpec, Stops>; conflicts: string[] };
  try {
    outcome = await push(root, changed, attempts, log, read);
  } finally {
    await Promise.all(runs.map((r) => (r.text !== r.beforeText ? r.restore() : undefined)));
  }
  const notes = [...outcome.conflicts];
  for (const r of runs) {
    const record = outcome.finals.get(r.spec) ?? r.ours.record;
    notes.push(...attention(r.spec, record, r.before.record));
    const problem = record.refusal ? null : await r.spec.problem?.(root, record);
    if (problem) notes.push(`${r.spec.name}: ${problem}; no request is made until it is fixed.`);
  }
  return { pushed: outcome.pushed, attention: notes };
}

/** Pushes the changed records onto main, combined with main's; returns the combined records and any conflicts. */
async function push(root: string, changed: { spec: RecordSpec; ours: Stops }[], attempts: number, log: (message: string) => void,
  read: (spec: RecordSpec, text: string | null, where: string) => { record: Stops; readable: boolean }) {
  if (!changed.length) {
    log('The source request records are unchanged.');
    return { pushed: false, finals: new Map<RecordSpec, Stops>(), conflicts: [] };
  }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    git(root, 'fetch', '--quiet', 'origin', 'main');
    const mainCache = evolvedOn(atCommit(root, 'origin/main', CACHE_FILE));
    const finals = new Map<RecordSpec, Stops>(), conflicts: string[] = [], writes: [string, string][] = [];
    for (const r of changed) {
      const theirsText = atCommit(root, 'origin/main', r.spec.file);
      const { record: theirs, readable } = read(r.spec, theirsText, 'on main');
      const merged = r.spec.merge(r.ours, theirs, mainCache);
      finals.set(r.spec, merged.record);
      conflicts.push(...merged.conflicts.map((c) => `${r.spec.name}: ${c}.`));
      const text = formatRecord(merged.record);
      if (!readable || text !== formatRecord(theirs)) writes.push([r.spec.file, text]);
    }
    if (!writes.length) {
      log('main already holds this run\'s request records.');
      return { pushed: false, finals, conflicts };
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'request-records-'));
    const tree = path.join(dir, 'tree');
    try {
      git(root, 'worktree', 'add', '--quiet', '--detach', tree, 'origin/main');
      for (const [file, text] of writes) {
        await mkdir(path.dirname(path.join(tree, file)), { recursive: true });
        await writeFile(path.join(tree, file), text);
        git(tree, 'add', '--', file);
      }
      git(tree, 'commit', '--quiet', '-m', 'Record source requests');
      const commit = git(tree, 'rev-parse', 'HEAD').trim();
      if (succeeds(root, 'push', '--quiet', 'origin', `${commit}:refs/heads/main`)) {
        log(`Pushed ${writes.map(([file]) => file).join(' and ')} to main.`);
        return { pushed: true, finals, conflicts };
      }
    } finally {
      git(root, 'worktree', 'remove', '--force', tree);
      await rm(dir, { recursive: true, force: true });
    }
  }
  throw new Error(`Could not push ${changed.map((r) => r.spec.file).join(' and ')} to main after ${attempts} attempts.`);
}

if (import.meta.main) {
  const [base, ...rest] = process.argv.slice(2);
  if (!base || rest.length) throw new Error('Usage: node scripts/keep-request-records.ts <base commit>');
  const { attention: notes } = await keepRequestRecords({ base });
  for (const note of notes) console.error(process.env.GITHUB_ACTIONS ? `::error title=Source requests::${commandText(note)}` : note);
  if (process.env.GITHUB_STEP_SUMMARY && notes.length) await appendFile(process.env.GITHUB_STEP_SUMMARY, notes.map((n) => `**Source requests:** ${summaryText(n)}\n\n`).join(''));
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `attention=${notes.length > 0}\n`);
}
