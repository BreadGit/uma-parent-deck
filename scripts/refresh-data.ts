import { appendFile, readFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { RECORDED_HASHES, REFRESH_PATHS, changedSources, snapshotDigest } from './data-refresh.ts';
import { GAMETORA, GAMETORA_MANIFEST } from './source-request.ts';
import { GAMETORA_RECORD, jsonFile, openGameTora, requestGameTora } from './gametora-request.ts';

const root = resolve(import.meta.dirname, '..');
async function output(key: string, value: boolean) {
  console.log(`${key}=${value}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}
if (process.argv.includes('--help')) {
  console.log(`Refresh game data (GameTora's data and umamusu.wiki's skill ratings), fit and validate it, then report changed=true only for substantive snapshot changes. --due asks for GameTora's manifest (${GAMETORA_MANIFEST}), in at most ${GAMETORA.attempts} requests counting retries and redirects, and reports true when a source file recorded in ${RECORDED_HASHES} has a different hash there; GITHUB_EVENT_NAME=workflow_dispatch forces a refresh. While a GameTora stop is in force in ${relative(root, GAMETORA_RECORD)}, --due makes no request and reports false. An answer that stops requests, or a manifest that cannot be read, fails the command. --paths lists the snapshot paths the refresh writes, one per line. Outputs also go to GITHUB_OUTPUT when set.`);
} else if (process.argv.includes('--paths')) {
  for (const path of REFRESH_PATHS) console.log(path);
} else if (process.argv.includes('--due')) {
  const recorded = JSON.parse(await readFile(resolve(root, RECORDED_HASHES), 'utf8'));
  const gametora = await openGameTora({ purpose: 'due' });
  try {
    if (gametora.stop) {
      console.log(`GameTora: ${gametora.stop}; no request is made and no refresh runs.`);
      await output('due', false);
    } else {
      const manifest = await requestGameTora(gametora, GAMETORA_MANIFEST, jsonFile('object'));
      if (!manifest.found) throw new Error('GameTora has no manifest');
      const changed = changedSources(manifest.value, recorded);
      console.log(changed.length ? `Changed on GameTora: ${changed.join(', ')}` : 'No GameTora source file has changed since the last refresh.');
      await output('due', process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' || changed.length > 0);
    }
  } finally {
    await gametora.close();
  }
} else {
  const before = await snapshotDigest(root);
  const child = spawn('npm', ['run', 'fetch'], { cwd: root, stdio: 'inherit' });
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Data refresh exited ${code}`)));
  });
  await output('changed', before !== await snapshotDigest(root));
}
