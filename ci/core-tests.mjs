#!/usr/bin/env node
// Runs the tests of the pinned Halter core (vendor/halter) and compares the failures with the known list
// ci/known-core-failures.json (DEC 0005: HalterX does not wait for Halter to fix them). Each entry names the platforms it
// fails on. Green when the failures on this platform are exactly the known ones: a new failure is red, and so is a known one
// that now passes (remove it from the list, with the pin update), unless the entry is marked flaky (it depends on timing).
// Called by ci/self-check.mjs; runs on Linux, macOS and Windows.
//
// Usage: node ci/core-tests.mjs [--root <HalterX repo>]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Names of the failing tests in TAP output ("not ok <n> - <name>", at any depth). */
export function failedTests(tap) {
  const names = new Set();
  for (const line of tap.split('\n')) {
    const m = /^\s*not ok \d+ - (.+?)\s*$/.exec(line);
    if (m) names.add(m[1].replace(/\s+#\s+(SKIP|TODO)\b.*$/i, ''));
  }
  return names;
}

/** Known failures of the list that apply to a platform (an entry without platforms applies everywhere). */
export function knownOn(failures, platform) {
  return failures.filter((k) => !k.platforms || k.platforms.includes(platform));
}

/**
 * { unexpected: [name], fixed: [name] } of failures against the known list ([{ test, reason, flaky? }]). An entry with
 * flaky: true depends on timing and fails only on some runs: it is never reported as fixed.
 */
export function compareFailures(failed, known) {
  const knownNames = new Set(known.map((k) => k.test));
  return {
    unexpected: [...failed].filter((n) => !knownNames.has(n)),
    fixed: known.filter((k) => !k.flaky && !failed.has(k.test)).map((k) => k.test),
  };
}

function main() {
  const i = process.argv.indexOf('--root');
  const root = i > 0 ? resolve(process.argv[i + 1]) : resolve(HERE, '..');
  const known = knownOn(JSON.parse(readFileSync(join(HERE, 'known-core-failures.json'), 'utf8')).failures, process.platform);
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'vendor/halter/core/**/*.test.mjs'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const tap = `${r.stdout ?? ''}`;
  const summary = tap.split('\n').filter((l) => /^# (tests|pass|fail) /.test(l));
  const { unexpected, fixed } = compareFailures(failedTests(tap), known);
  console.log(summary.join('\n'));
  for (const k of known) console.log(`known failure${k.flaky ? ' (flaky)' : ''}: ${k.test} (${k.reason})`);
  for (const n of unexpected) console.log(`NEW FAILURE: ${n}`);
  for (const n of fixed) console.log(`NOW PASSES, remove it from ci/known-core-failures.json: ${n}`);
  if (unexpected.length && r.stderr) console.log(r.stderr.slice(-4000));
  const ok = unexpected.length === 0 && fixed.length === 0 && summary.length > 0;
  console.log(ok ? 'Halter core tests: only the known failures.' : 'Halter core tests: NOT as expected.');
  process.exit(ok ? 0 : 1);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
