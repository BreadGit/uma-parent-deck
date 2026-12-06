// Pushes the umamusu.wiki request record and cache onto origin's main when they differ from the run's base commit, so
// the next run keeps a refusal or wait and does not request the same pages again even if the rest of this run fails.
// A file main changed since the base commit is never overwritten. Uses the repository's Git identity.
//
// Usage: node scripts/keep-wiki-state.ts <base commit>
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CACHE, REQUEST_RECORD } from './fetch-skill-ratings.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const STATE_FILES = [REQUEST_RECORD, CACHE].map((file) => path.relative(ROOT, file));

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const succeeds = (cwd: string, ...args: string[]) => { try { git(cwd, ...args); return true; } catch { return false; } };

/** Returns the files pushed; throws when main changed one of them since `base` or the push keeps failing. */
export async function keepWikiState({ root = ROOT, base, files = STATE_FILES, attempts = 3, log = console.log }:
  { root?: string; base: string; files?: string[]; attempts?: number; log?: (message: string) => void }): Promise<string[]> {
  const changed = files.filter((file) => existsSync(path.join(root, file))
    && (!succeeds(root, 'cat-file', '-e', `${base}:${file}`) || !succeeds(root, 'diff', '--quiet', base, '--', file)));
  if (!changed.length) { log('The umamusu.wiki request record and cache are unchanged.'); return []; }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    git(root, 'fetch', '--quiet', 'origin', 'main');
    const moved = changed.filter((file) => !succeeds(root, 'diff', '--quiet', base, 'origin/main', '--', file));
    if (moved.length) throw new Error(`main changed ${moved.join(' and ')} since ${base.slice(0, 7)}; not overwriting it. Merge the two by hand.`);
    const dir = await mkdtemp(path.join(tmpdir(), 'wiki-state-'));
    const tree = path.join(dir, 'tree');
    try {
      git(root, 'worktree', 'add', '--quiet', '--detach', tree, 'origin/main');
      for (const file of changed) {
        await mkdir(path.dirname(path.join(tree, file)), { recursive: true });
        await copyFile(path.join(root, file), path.join(tree, file));
      }
      git(tree, 'add', '--', ...changed);
      git(tree, 'commit', '--quiet', '-m', 'Record umamusu.wiki requests');
      if (succeeds(tree, 'push', '--quiet', 'origin', 'HEAD:main')) { log(`Pushed ${changed.join(' and ')} to main.`); return changed; }
    } finally {
      git(root, 'worktree', 'remove', '--force', tree);
      await rm(dir, { recursive: true, force: true });
    }
  }
  throw new Error(`Could not push ${changed.join(' and ')} to main after ${attempts} attempts.`);
}

if (import.meta.main) {
  const [base, ...rest] = process.argv.slice(2);
  if (!base || rest.length) throw new Error('Usage: node scripts/keep-wiki-state.ts <base commit>');
  await keepWikiState({ base });
}
