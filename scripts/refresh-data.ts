import { appendFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { RECORDED_HASHES, REFRESH_PATHS, changedSources, snapshotDigest } from './data-refresh.ts';
import { GAMETORA, GAMETORA_MANIFEST } from './source-request.ts';
import { jsonFile, openGameTora, requestGameTora } from './gametora-request.ts';
import { holdSourceRun, runMain, withSourceRun } from './source-switch.ts';

const root = resolve(import.meta.dirname, '..');
/** A refresh step's command and arguments, and whether it sends requests to the data sources. */
export type RefreshStep = [string, string[], 'sources'?];
/** The commands of a refresh, in order; each runs only when the one before it succeeded. */
export const REFRESH_STEPS: RefreshStep[] = [
  ['node', ['scripts/fetch-gametora.ts'], 'sources'],
  ['node', ['scripts/fetch-skill-ratings.ts'], 'sources'],
  ['npm', ['run', 'fit']],
  ['npm', ['run', 'check:data']],
];

/**
 * Runs `steps` in order, each only when the one before it succeeded, as one source run: the switch goes off before the
 * first step and back on only when every step succeeded and no request failed. The source steps join that run.
 */
export async function runRefreshSteps(steps: RefreshStep[], { cwd = root, file }: { cwd?: string; file?: string } = {}) {
  await holdSourceRun(async (held) => {
    for (const [command, commandArgs, sources] of steps) {
      const child = spawn(command, commandArgs, { cwd, stdio: 'inherit', env: sources ? { ...process.env, ...held } : process.env });
      await new Promise<void>((done, fail) => {
        child.once('error', fail);
        child.once('exit', (code, signal) => (code === 0 ? done() : fail(new Error(`${[command, ...commandArgs].join(' ')} exited ${code ?? signal}`))));
      });
    }
  }, { file });
}

const USAGE = `Usage: node scripts/refresh-data.ts [--due | --paths]
Without an option, refreshes the game data (${REFRESH_STEPS.map(([command, args]) => [command, ...args].join(' ')).join(', then ')}) and reports changed=true when the snapshot changed in substance. Requests stay switched off from the first step until every step has succeeded.
--due    asks for GameTora's manifest (${GAMETORA_MANIFEST}), in at most ${GAMETORA.dueRequests} requests, and reports due=true when a source file recorded in ${RECORDED_HASHES} has a different hash there; GITHUB_EVENT_NAME=workflow_dispatch makes every refresh due.
--paths  lists the snapshot paths a refresh writes, one per line.
Each request goes through the source switch (node scripts/source-switch.ts --help). Outputs also go to GITHUB_OUTPUT when set.`;

async function output(key: string, value: boolean) {
  console.log(`${key}=${value}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

if (import.meta.main) {
  await runMain(async () => {
    const args = process.argv.slice(2);
    if (args.length > 1 || args.some((a) => !['--help', '--paths', '--due'].includes(a))) throw new Error('Unknown option. Run with --help for the options.');
    if (args[0] === '--help') console.log(USAGE);
    else if (args[0] === '--paths') for (const path of REFRESH_PATHS) console.log(path);
    else if (args[0] === '--due') {
      const recorded = JSON.parse(await readFile(resolve(root, RECORDED_HASHES), 'utf8'));
      const changed = await withSourceRun(async (run) => {
        const manifest = await requestGameTora(openGameTora(run, { purpose: 'due' }), GAMETORA_MANIFEST, 'json', jsonFile('object'));
        if (!manifest.found) throw new Error('GameTora has no manifest');
        return changedSources(manifest.value, recorded);
      });
      console.log(changed.length ? `Changed on GameTora: ${changed.join(', ')}` : 'No GameTora source file has changed since the last refresh.');
      await output('due', process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' || changed.length > 0);
    } else {
      const before = await snapshotDigest(root);
      await runRefreshSteps(REFRESH_STEPS);
      await output('changed', before !== await snapshotDigest(root));
    }
  });
}
