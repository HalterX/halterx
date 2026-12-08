#!/usr/bin/env node
// Runs every check of the HalterX repository itself, on any OS: the gate as before a commit and as in CI, the break
// tests, HalterX's tests, the Halter core's tests. Every step runs even when an earlier one fails; the summary lists each
// step and the exit code is 1 if any failed.
// Called by ci/linux-check.sh (Linux, in Docker) and .github/workflows/ci.yml (Linux, macOS, Windows).
//
// The steps run without the CI platform's variables (GITHUB_*, GITLAB_CI, CI_*): those describe a run of HalterX's own
// CI, and the gate and the tests would read them as a product repo's change request or push (core/platform).
//
// Usage: node ci/self-check.mjs [--root <HalterX repo>]
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The steps, in order: [name, node arguments]. */
export const STEPS = [
  ['gate --fast (as pre-commit)', ['core/gate.mjs', '--fast']],
  ['gate --full --against HEAD (as CI)', ['core/gate.mjs', '--full', '--against', 'HEAD']],
  ['gate --break-tests', ['core/gate.mjs', '--break-tests']],
  ['HalterX tests', ['--test', 'core/**/*.test.mjs', 'scripts/**/*.test.mjs']],
  ['Halter core tests (vendor/halter, known failures listed in ci/known-core-failures.json)', ['ci/core-tests.mjs']],
];

/** env without the variables of a CI platform's run. */
export function withoutCi(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !/^(GITHUB_|CI_|RUNNER_)/.test(key) && !['CI', 'GITLAB_CI', 'GITHUB_ACTIONS'].includes(key)));
}

function main() {
  const i = process.argv.indexOf('--root');
  const root = i > 0 ? resolve(process.argv[i + 1]) : resolve(HERE, '..');
  const env = withoutCi(process.env);
  const summary = [];
  for (const [name, args] of STEPS) {
    console.log(`=== ${name}`);
    const r = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
    summary.push(`${r.status === 0 ? 'OK  ' : 'FAIL'}  ${name}`);
  }
  console.log(`=== Summary (${process.platform}, node ${process.version})\n${summary.join('\n')}`);
  process.exit(summary.some((l) => l.startsWith('FAIL')) ? 1 : 0);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
