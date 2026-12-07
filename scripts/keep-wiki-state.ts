// Pushes the umamusu.wiki request record onto origin's main when this run changed it, combined with main's record so
// that every stop on either side stays, and returns the checkout's copy to the base commit's. Uses the repository's Git
// identity.
//
// Usage: node scripts/keep-wiki-state.ts <base commit>
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CACHE, REQUEST_RECORD, formatRecord, sameValue, validateCache, validateRecord, type RequestRecord, type WikiEvolved } from './fetch-skill-ratings.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const RECORD_FILE = path.relative(ROOT, REQUEST_RECORD);
const CACHE_FILE = path.relative(ROOT, CACHE);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const succeeds = (cwd: string, ...args: string[]) => { try { git(cwd, ...args); return true; } catch { return false; } };
const atCommit = (root: string, rev: string, file: string) => { try { return git(root, 'show', `${rev}:${file}`); } catch { return null; } };
const parse = (text: string | null): RequestRecord => (text === null ? {} : validateRecord(JSON.parse(text)));

/**
 * Both records' stops, either refusal and the later wait, and every pending value `cached` does not hold, main's where
 * both hold one. A run writes its record only when it makes a request, so neither side holds a stop the other removed.
 */
export function combine(run: RequestRecord, main: RequestRecord, cached: Record<string, WikiEvolved> = {}): RequestRecord {
  const wait = !run.wait || (main.wait && Date.parse(main.wait.until) > Date.parse(run.wait.until)) ? main.wait : run.wait;
  const pending = Object.fromEntries(Object.entries({ ...run.pending, ...main.pending }).filter(([id, entry]) => !cached[id] || !sameValue(cached[id], entry)));
  return { refusal: run.refusal ?? main.refusal, wait, pending };
}
const evolvedOn = (text: string | null) => { try { return text === null ? {} : validateCache(JSON.parse(text)).evolved; } catch { return {}; } };

/** Returns whether a record was pushed; throws when main's record cannot be read or the push keeps failing. */
export async function keepWikiState({ root = ROOT, base, file = RECORD_FILE, attempts = 3, log = console.log }:
  { root?: string; base: string; file?: string; attempts?: number; log?: (message: string) => void }): Promise<boolean> {
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new Error('attempts must be a whole number from 1');
  if (!succeeds(root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`)) throw new Error(`${base} is not a commit in ${root}`);
  const local = path.join(root, file);
  const run = existsSync(local) ? readFileSync(local, 'utf8') : null;
  const before = atCommit(root, base, file);
  const restore = () => (before === null ? rm(local, { force: true }) : writeFile(local, before));
  if (run === null || run === before || formatRecord(parse(run)) === formatRecord(parse(before))) {
    log('The umamusu.wiki request record is unchanged.');
    if (run !== before) await restore();
    return false;
  }
  const ours = parse(run);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    git(root, 'fetch', '--quiet', 'origin', 'main');
    const theirs = parse(atCommit(root, 'origin/main', file));
    const text = formatRecord(combine(ours, theirs, evolvedOn(atCommit(root, 'origin/main', CACHE_FILE))));
    if (text === formatRecord(theirs)) {
      log(`main already holds this run's ${file}.`);
      await restore();
      return false;
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'wiki-state-'));
    const tree = path.join(dir, 'tree');
    try {
      git(root, 'worktree', 'add', '--quiet', '--detach', tree, 'origin/main');
      await mkdir(path.dirname(path.join(tree, file)), { recursive: true });
      await writeFile(path.join(tree, file), text);
      git(tree, 'add', '--', file);
      git(tree, 'commit', '--quiet', '-m', 'Record umamusu.wiki requests');
      const commit = git(tree, 'rev-parse', 'HEAD').trim();
      if (succeeds(root, 'push', '--quiet', 'origin', `${commit}:refs/heads/main`)) {
        log(text === run ? `Pushed ${file} to main.` : `Pushed ${file} to main, combined with main's record.`);
        await restore();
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
