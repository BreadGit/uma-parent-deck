// Pushes the umamusu.wiki request record onto origin's main when this run changed it, merged with any change main made
// to it since the run's base commit, and leaves the merged record in the checkout. Uses the repository's Git identity.
//
// Usage: node scripts/keep-wiki-state.ts <base commit>
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { REQUEST_RECORD, formatRecord, validateRecord, type RequestRecord } from './fetch-skill-ratings.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const RECORD_FILE = path.relative(ROOT, REQUEST_RECORD);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const succeeds = (cwd: string, ...args: string[]) => { try { git(cwd, ...args); return true; } catch { return false; } };
const atCommit = (root: string, rev: string, file: string) => { try { return git(root, 'show', `${rev}:${file}`); } catch { return null; } };

const parse = (text: string | null): RequestRecord => (text === null ? {} : validateRecord(JSON.parse(text)));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** One entry merged: the side that changed it since the base, or `both` when each side changed it differently. */
function merge3<T>(ours: T | undefined, base: T | undefined, theirs: T | undefined, both: (ours: T | undefined, theirs: T | undefined) => T | undefined) {
  if (same(ours, base)) return theirs;
  if (same(theirs, base) || same(theirs, ours)) return ours;
  return both(ours, theirs);
}
function mergeEntries<T>(ours: Record<string, T> = {}, base: Record<string, T> = {}, theirs: Record<string, T> = {}) {
  const out: Record<string, T> = {};
  for (const id of new Set([...Object.keys(ours), ...Object.keys(base), ...Object.keys(theirs)])) {
    const entry = merge3(ours[id], base[id], theirs[id], (o) => o);
    if (entry !== undefined) out[id] = entry;
  }
  return out;
}

/**
 * The run's record merged with main's, entry by entry, from the base commit's: each side's changes are kept, and where
 * both changed an entry, a refusal on either side stays, the later wait stays, and the run's missing or pending note
 * wins. Null when main already holds the result.
 */
export function recordToPush(run: string, base: string | null, main: string | null): string | null {
  const ours = parse(run), old = parse(base), theirs = parse(main);
  const merged = formatRecord({
    refusal: merge3(ours.refusal, old.refusal, theirs.refusal, (o, t) => t ?? o),
    wait: merge3(ours.wait, old.wait, theirs.wait, (o, t) => (!o || (t && Date.parse(t.until) > Date.parse(o.until)) ? t : o)),
    missing: mergeEntries(ours.missing, old.missing, theirs.missing),
    pending: mergeEntries(ours.pending, old.pending, theirs.pending),
  });
  return main !== null && merged === formatRecord(theirs) ? null : merged;
}

/** Returns whether a record was pushed; throws when the push keeps failing. */
export async function keepWikiState({ root = ROOT, base, file = RECORD_FILE, attempts = 3, log = console.log }:
  { root?: string; base: string; file?: string; attempts?: number; log?: (message: string) => void }): Promise<boolean> {
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new Error('attempts must be a whole number from 1');
  if (!succeeds(root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`)) throw new Error(`${base} is not a commit in ${root}`);
  const local = path.join(root, file);
  const run = existsSync(local) ? readFileSync(local, 'utf8') : null;
  const before = atCommit(root, base, file);
  if (run === null || run === before) { log('The umamusu.wiki request record is unchanged.'); return false; }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    git(root, 'fetch', '--quiet', 'origin', 'main');
    const main = atCommit(root, 'origin/main', file);
    const text = recordToPush(run, before, main);
    if (text === null) {
      log(`main already has this run's ${file}.`);
      await writeFile(local, main!);
      return false;
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'wiki-state-'));
    const tree = path.join(dir, 'tree');
    try {
      git(root, 'worktree', 'add', '--quiet', '--detach', tree, 'origin/main');
      await writeFile(path.join(tree, file), text);
      git(tree, 'add', '--', file);
      git(tree, 'commit', '--quiet', '-m', 'Record umamusu.wiki requests');
      const commit = git(tree, 'rev-parse', 'HEAD').trim();
      if (succeeds(root, 'push', '--quiet', 'origin', `${commit}:refs/heads/main`)) {
        log(text === run ? `Pushed ${file} to main.` : `Pushed ${file} to main, merged with main's changes to it.`);
        await writeFile(local, text);
        return true;
      }
    } finally {
      git(root, 'worktree', 'remove', '--force', tree);
      await rm(dir, { recursive: true, force: true });
    }
  }
  throw new Error(`Could not push ${file} to main after ${attempts} attempts.`);
}

if (import.meta.main) {
  const [base, ...rest] = process.argv.slice(2);
  if (!base || rest.length) throw new Error('Usage: node scripts/keep-wiki-state.ts <base commit>');
  await keepWikiState({ base });
}
