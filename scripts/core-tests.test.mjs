// ci/core-tests.mjs: the Halter core tests on Linux are green only when the failures are exactly the known ones (DEC 0005).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareFailures, coreTestEnv, failedTests, knownOn } from '../ci/core-tests.mjs';
import { HALTERX_ROOT } from '../core/lib/halter.mjs';

const TAP = [
  'TAP version 13',
  '# Subtest: a passes',
  'ok 1 - a passes',
  '# Subtest: b hardcodes a Windows path',
  'not ok 2 - b hardcodes a Windows path',
  '    not ok 1 - nested failure',
  'not ok 3 - skipped one # SKIP not on Linux',
  '# tests 3',
].join('\n');

test('failedTests reads every "not ok" line of TAP, nested ones too', () => {
  assert.deepEqual([...failedTests(TAP)].sort(), ['b hardcodes a Windows path', 'nested failure', 'skipped one']);
});

test('compareFailures: a new failure and a known one that now passes are both reported', () => {
  const known = [{ test: 'b hardcodes a Windows path', reason: 'x' }, { test: 'old one', reason: 'y' }];
  assert.deepEqual(compareFailures(new Set(['b hardcodes a Windows path', 'new one']), known), { unexpected: ['new one'], fixed: ['old one'] });
  assert.deepEqual(compareFailures(new Set(['b hardcodes a Windows path', 'old one']), known), { unexpected: [], fixed: [] });
});

test('compareFailures: a flaky known failure may pass or fail, and is never reported as fixed', () => {
  const known = [{ test: 'timing', reason: 'x', flaky: true }, { test: 'steady', reason: 'y' }];
  assert.deepEqual(compareFailures(new Set(['timing', 'steady']), known), { unexpected: [], fixed: [] });
  assert.deepEqual(compareFailures(new Set(['steady']), known), { unexpected: [], fixed: [] });
  assert.deepEqual(compareFailures(new Set(), known), { unexpected: [], fixed: ['steady'] });
});

test('knownOn keeps the entries of the platform, and those without platforms', () => {
  const list = [{ test: 'a', platforms: ['linux'] }, { test: 'b', platforms: ['linux', 'win32'] }, { test: 'c' }];
  assert.deepEqual(knownOn(list, 'win32').map((k) => k.test), ['b', 'c']);
  assert.deepEqual(knownOn(list, 'linux').map((k) => k.test), ['a', 'b', 'c']);
});

test('every known core failure names its file, test, platforms and reason', () => {
  const { failures } = JSON.parse(readFileSync(join(HALTERX_ROOT, 'ci', 'known-core-failures.json'), 'utf8'));
  assert.ok(Array.isArray(failures) && failures.length > 0);
  for (const f of failures) {
    assert.ok(f.test && f.reason && f.file, JSON.stringify(f));
    assert.ok(Array.isArray(f.platforms) && f.platforms.every((p) => ['linux', 'darwin', 'win32'].includes(p)), JSON.stringify(f));
    assert.ok(existsSync(join(HALTERX_ROOT, f.file)), `${f.file} exists`);
    assert.ok(f.flaky === undefined || f.flaky === true, `flaky is true or absent: ${JSON.stringify(f)}`);
  }
});

test('ci/self-check.mjs: the steps run without the variables of a CI run, so HalterX CI is not read as a product repo run', async () => {
  const { STEPS, withoutCi } = await import('../ci/self-check.mjs');
  const env = withoutCi({ PATH: '/bin', HOME: '/h', CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_EVENT_PATH: '/e.json', GITLAB_CI: 'true', CI_COMMIT_BRANCH: 'main', RUNNER_OS: 'Linux' });
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h' });
  assert.deepEqual(STEPS.map(([, args]) => args[0]), ['core/gate.mjs', 'core/gate.mjs', 'core/gate.mjs', '--test', 'ci/core-tests.mjs']);
});

test('every known core failure names macOS too when it names Linux: the reasons hold on every non-Windows OS', () => {
  const { failures } = JSON.parse(readFileSync(join(HALTERX_ROOT, 'ci', 'known-core-failures.json'), 'utf8'));
  for (const f of failures) if (f.platforms?.includes('linux')) assert.ok(f.platforms.includes('darwin'), f.test);
});

test('coreTestEnv: outside Windows the core tests get TMPDIR as a real path (macOS: /var is a link to /private/var); on Windows the environment is unchanged', () => {
  const env = { PATH: '/bin', TMPDIR: '/var/folders/x/T' };
  assert.deepEqual(coreTestEnv(env, 'darwin', '/private/var/folders/x/T'), { PATH: '/bin', TMPDIR: '/private/var/folders/x/T' });
  assert.deepEqual(coreTestEnv({ PATH: '/bin' }, 'linux', '/tmp'), { PATH: '/bin', TMPDIR: '/tmp' });
  assert.deepEqual(coreTestEnv({ TEMP: 'C:/t' }, 'win32', 'C:/t'), { TEMP: 'C:/t' });
  assert.equal(env.TMPDIR, '/var/folders/x/T', 'the given environment is not changed');
});
