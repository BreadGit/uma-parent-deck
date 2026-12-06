// Pushes the umamusu.wiki request record onto origin's main when this run changed it, so the next run keeps a refusal
// or wait even if the rest of this run fails. The cache is not pushed here: it changes the ratings and lands with the
// validated data commit. A record main changed since the run's base commit is not overwritten; a refusal of this run
// is added to it, since that only stops more requests. Either way the checkout then holds main's record, so the data
// commit rebases onto main cleanly. Uses the repository's Git identity.
//
// Usage: node scripts/keep-wiki-state.ts <base commit>
import { execFileSync } from 'node:child_process';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { REQUEST_RECORD, validateRecord } from './fetch-skill-ratings.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
export const RECORD_FILE = path.relative(ROOT, REQUEST_RECORD);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const succeeds = (cwd: string, ...args: string[]) => { try { git(cwd, ...args); return true; } catch { return false; } };
const atCommit = (root: string, rev: string, file: string) => { try { return git(root, 'show', `${rev}:${file}`); } catch { return null; } };

async function writeSummary(message: string) {
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${message}\n\n`);
}

/**
 * The record to push: this run's, or when main changed the record since `base`, main's with this run's refusal added.
 * Null when there is nothing to push.
 */
export function recordToPush(run: string, base: string | null, main: string | null): { text: string; merged: boolean } | null {
  if (run === base) return null;
  if (main === base) return { text: run, merged: false };
  const ours = validateRecord(JSON.parse(run));
  if (!ours.refusal) return null;
  const theirs = main === null ? {} : validateRecord(JSON.parse(main));
  if (theirs.refusal) return null;
  return { text: `${JSON.stringify({ ...theirs, refusal: ours.refusal }, null, 1)}\n`, merged: true };
}

/** Returns whether a record was pushed; throws when the push keeps failing. */
export async function keepWikiState({ root = ROOT, base, file = RECORD_FILE, attempts = 3, log = console.log, summary = writeSummary }:
  { root?: string; base: string; file?: string; attempts?: number; log?: (message: string) => void; summary?: (message: string) => unknown }): Promise<boolean> {
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new Error('attempts must be a whole number from 1');
  if (!succeeds(root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`)) throw new Error(`${base} is not a commit in ${root}`);
  const local = path.join(root, file);
  const run = existsSync(local) ? readFileSync(local, 'utf8') : null;
  if (run === null || run === atCommit(root, base, file)) { log('The umamusu.wiki request record is unchanged.'); return false; }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    git(root, 'fetch', '--quiet', 'origin', 'main');
    const main = atCommit(root, 'origin/main', file);
    if (main === run) { log(`main already has this run's ${file}.`); return false; }
    const push = recordToPush(run, atCommit(root, base, file), main);
    if (!push) {
      const message = `main changed ${file} during this run, so this run's copy was not pushed. Compare it by hand; this run's copy:\n\n\`\`\`json\n${run.trim()}\n\`\`\``;
      log(message);
      await summary(message);
      if (main === null) await rm(local); else await writeFile(local, main);
      return false;
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'wiki-state-'));
    const tree = path.join(dir, 'tree');
    try {
      git(root, 'worktree', 'add', '--quiet', '--detach', tree, 'origin/main');
      await writeFile(path.join(tree, file), push.text);
      git(tree, 'add', '--', file);
      git(tree, 'commit', '--quiet', '-m', push.merged ? 'Add a umamusu.wiki refusal to the request record' : 'Record umamusu.wiki requests');
      const commit = git(tree, 'rev-parse', 'HEAD').trim();
      if (succeeds(root, 'push', '--quiet', 'origin', `${commit}:refs/heads/main`)) {
        log(push.merged ? `Added this run's refusal to ${file} on main.` : `Pushed ${file} to main.`);
        if (push.merged) await writeFile(local, push.text);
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
