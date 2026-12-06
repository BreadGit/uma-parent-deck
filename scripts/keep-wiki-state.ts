// Pushes the umamusu.wiki request record and cache onto origin's main when their content differs from the run's base
// commit, so the next run keeps a refusal or wait and does not request the same pages again even if the rest of this run
// fails. A file main changed since the base commit is never overwritten. Uses the repository's Git identity.
//
// Usage: node scripts/keep-wiki-state.ts <base commit>
import { execFileSync } from 'node:child_process';
import { appendFile, copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CACHE, REQUEST_RECORD } from './fetch-skill-ratings.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const STATE_FILES = [REQUEST_RECORD, CACHE].map((file) => path.relative(ROOT, file));

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const succeeds = (cwd: string, ...args: string[]) => { try { git(cwd, ...args); return true; } catch { return false; } };

/** A state file's content without the cache's check time, which alone is no reason to push; null when absent. */
export function stateContent(text: string | null): string | null {
  if (text === null) return null;
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) delete value.fetchedAt;
    return JSON.stringify(value);
  } catch { return text; }
}
const atCommit = (root: string, rev: string, file: string) => { try { return git(root, 'show', `${rev}:${file}`); } catch { return null; } };
const inTree = (root: string, file: string) => (existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), 'utf8') : null);

async function writeSummary(message: string) {
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${message}\n\n`);
}

/**
 * Pushes the state files whose content differs from `base`, except one main also changed since `base`: that one is
 * left for a person, with this run's copy in the log and step summary, and the call throws after pushing the rest.
 */
export async function keepWikiState({ root = ROOT, base, files = STATE_FILES, attempts = 3, log = console.log, summary = writeSummary }:
  { root?: string; base: string; files?: string[]; attempts?: number; log?: (message: string) => void; summary?: (message: string) => unknown }): Promise<string[]> {
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new Error('attempts must be a whole number from 1');
  if (!succeeds(root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`)) throw new Error(`${base} is not a commit in ${root}`);
  const changed = files.filter((file) => {
    const now = inTree(root, file);
    return now !== null && stateContent(now) !== stateContent(atCommit(root, base, file));
  });
  if (!changed.length) { log('The umamusu.wiki request record and cache are unchanged.'); return []; }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    git(root, 'fetch', '--quiet', 'origin', 'main');
    const moved = changed.filter((file) => stateContent(atCommit(root, 'origin/main', file)) !== stateContent(atCommit(root, base, file)));
    const pushing = changed.filter((file) => !moved.includes(file));
    let pushed = pushing.length === 0;
    if (pushing.length) {
      const dir = await mkdtemp(path.join(tmpdir(), 'wiki-state-'));
      const tree = path.join(dir, 'tree');
      try {
        git(root, 'worktree', 'add', '--quiet', '--detach', tree, 'origin/main');
        for (const file of pushing) {
          await mkdir(path.dirname(path.join(tree, file)), { recursive: true });
          await copyFile(path.join(root, file), path.join(tree, file));
        }
        git(tree, 'add', '--', ...pushing);
        git(tree, 'commit', '--quiet', '-m', 'Record umamusu.wiki requests');
        pushed = succeeds(tree, 'push', '--quiet', 'origin', 'HEAD:main');
        if (pushed) log(`Pushed ${pushing.join(' and ')} to main.`);
      } finally {
        git(root, 'worktree', 'remove', '--force', tree);
        await rm(dir, { recursive: true, force: true });
      }
    }
    if (!pushed) continue;
    if (moved.length) {
      for (const file of moved) {
        const text = inTree(root, file)!;
        const message = `main changed ${file} since ${base.slice(0, 7)}, so this run's copy was not pushed. Merge it by hand${text.length <= 4096 ? `; this run's copy:\n\n\`\`\`json\n${text.trim()}\n\`\`\`` : '.'}`;
        log(message);
        await summary(message);
      }
      throw new Error(`main changed ${moved.join(' and ')} since ${base.slice(0, 7)}; not overwriting it.`);
    }
    return pushing;
  }
  throw new Error(`Could not push ${changed.join(' and ')} to main after ${attempts} attempts.`);
}

if (import.meta.main) {
  const [base, ...rest] = process.argv.slice(2);
  if (!base || rest.length) throw new Error('Usage: node scripts/keep-wiki-state.ts <base commit>');
  await keepWikiState({ base });
}
