// Tests of the HalterX gate (core/gate.mjs) and its bridge to the Halter core (core/lib/halter.mjs).
// Break tests prove each check; these tests prove the gate itself: config translation, which Halter checks run where,
// warnings, duplicate codes, the K7 rule for HalterX checks, and the exit code of the CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { englishSource, runBreakTests, runChecks, SOURCES, sourcesFor } from './gate.mjs';
import { generateCodeowners } from './codeowners.mjs';
import { addHalterKeys, HALTERX_ROOT } from './lib/halter.mjs';
import { parseTeam } from './lib/team.mjs';
import { cleanTemp } from './lib/test-helpers.mjs';

const GATE = join(dirname(fileURLToPath(import.meta.url)), 'gate.mjs');
// A string K1 (secret scan) recognizes as an AWS access key id, same as Halter's break test quet-bi-mat/lo-mau-khoa.
const FAKE_KEY = `const k = '${'AKIA'}ABCDEFGHIJKLMNOP';\n`;

function write(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
}

/** A git repo in a temp folder, with files committed (commit: true) or only staged. Deterministic on every machine. */
function repo(t, files, { commit = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'halterx-gate-'));
  t.after(() => cleanTemp(root));
  const git = (...args) =>
    execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
  git('init', '-q');
  write(root, { 'CLAUDE.md': '# Map\n', ...files }); // K4 of Halter requires a map
  git('add', '-A');
  if (commit) git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init');
  return { root, git };
}

/** A folder holding one English-template check module (and optional break tests), used as an extra source. */
function checkDir(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'halterx-checks-'));
  t.after(() => cleanTemp(dir));
  write(dir, files);
  return dir;
}

test('addHalterKeys: English keys get their Halter names; Halter keys already present win', () => {
  const c = addHalterKeys({
    ignore: ['a/**'],
    edit_permissions: { dev: ['src/**'] },
    commands: { test: 'npm test', test_fast: 'npm run t', test_files: 'node --test' },
    agent_run: { mode: 'terminal', auto_close_seconds: 300, auto_close_done_seconds: 20, parallel: 'on-approval' },
    tep_test: ['old/**'],
    test_files: ['new/**'],
  });
  assert.deepEqual(c.bo_qua, ['a/**']);
  assert.deepEqual(c.quyen_sua, { dev: ['src/**'] });
  assert.deepEqual(c.lenh, { test: 'npm test', test_nhanh: 'npm run t', test_tep: 'node --test' });
  assert.deepEqual(c.chay_agent, { che_do: 'terminal', tu_dong_giay: 300, tu_dong_xong_giay: 20, song_song: 'nguoi-duyet' });
  assert.deepEqual(c.tep_test, ['old/**']);
});

test('the English "ignore" key reaches Halter checks: K1 skips an ignored folder', async (t) => {
  const plain = repo(t, { 'secret/a.js': FAKE_KEY });
  const red = await runChecks({ root: plain.root, mode: 'fast' });
  assert.equal(red.exitCode, 1);
  assert.match(red.text, /✗ K1 /);

  const ignored = repo(t, { 'secret/a.js': FAKE_KEY, '.harness/config.json': '{ "ignore": ["secret/**"] }\n' });
  const green = await runChecks({ root: ignored.root, mode: 'fast' });
  assert.equal(green.exitCode, 0, green.text);
});

test('the English "edit_permissions" key reaches K8, read from the committed config', async (t) => {
  const r = repo(t, { '.harness/config.json': '{ "edit_permissions": { "dev": ["src/**"] } }\n' }, { commit: true });
  write(r.root, { 'docs/x.md': 'x\n' });
  r.git('add', '-A');
  const msg = join(r.root, '.git', 'MSG');
  writeFileSync(msg, 'Edit docs\n\nAgent: dev\n');
  const red = await runChecks({ root: r.root, mode: 'commit-msg', commitMsgFile: msg });
  assert.equal(red.exitCode, 1);
  assert.match(red.text, /✗ K8 /);
  writeFileSync(msg, 'Edit docs\n\nAgent: nguoi\n');
  const green = await runChecks({ root: r.root, mode: 'commit-msg', commitMsgFile: msg });
  assert.equal(green.exitCode, 0, green.text);
});

test('core checks speak HalterX: K8 names "Agent: <role>", "human" and the work item proposals, never the core\'s own names', async (t) => {
  const before = process.env.HALTER_LANG; // set when the gate's K5 runs this suite inside a core check
  const r = repo(t, { '.harness/config.json': '{ "edit_permissions": { "dev": ["src/**"] } }\n' }, { commit: true });
  write(r.root, { 'docs/x.md': 'x\n' });
  r.git('add', '-A');
  const msg = join(r.root, '.git', 'MSG');
  writeFileSync(msg, 'Edit docs\n');
  const missing = await runChecks({ root: r.root, mode: 'commit-msg', commitMsgFile: msg });
  assert.match(missing.text, /"Agent: <role>"/);
  assert.match(missing.text, /"human" when a person commits/);
  writeFileSync(msg, 'Edit docs\n\nAgent: dev\n');
  const outside = await runChecks({ root: r.root, mode: 'commit-msg', commitMsgFile: msg });
  assert.match(outside.text, /\.harness\/work-items\/<item>\/proposals\//);
  for (const text of [missing.text, outside.text]) assert.doesNotMatch(text, /nguoi|<ten>|\.harness\/viec|de-xuat/);
  assert.equal(process.env.HALTER_LANG, before, 'the core language is set only while a core check runs');
});

test('on a product repo, Halter self-checks K7 and K10 do not run (they would read the product\'s core/checks)', async (t) => {
  const r = repo(t, { 'core/checks/app-rule.mjs': 'export default {};\n' });
  const result = await runChecks({ root: r.root, mode: 'fast' });
  assert.equal(result.exitCode, 0, result.text);
  assert.doesNotMatch(result.text, /K7 |K10 /);
});

test('a warning is shown but keeps the gate green; an error makes it red', async (t) => {
  const check = (level) => `export default { code: 'X1', name: 'demo', modes: ['fast'],
    async check() { return [{ file: 'a', reason: 'r', fix: 'f'${level ? `, level: '${level}'` : ''} }]; } };\n`;
  const sources = (dir) => [englishSource('test', dir)];
  const warnDir = checkDir(t, { 'demo.mjs': check('warning'), 'break-tests/demo/red/CASE.md': 'x\n' });
  const r = repo(t, { 'a.txt': 'a\n' });
  const warned = await runChecks({ root: r.root, mode: 'fast', sources: sources(warnDir) });
  assert.equal(warned.exitCode, 0, warned.text);
  assert.match(warned.text, /! X1 demo/);

  const errDir = checkDir(t, { 'demo.mjs': check(null), 'break-tests/demo/red/CASE.md': 'x\n' });
  const failed = await runChecks({ root: r.root, mode: 'fast', sources: sources(errDir) });
  assert.equal(failed.exitCode, 1);
  assert.match(failed.text, /✗ X1 demo/);
});

test('a note a core check gives through ctx.canhBao is shown once on a "!" line and keeps the gate green', async (t) => {
  // Halter's context keeps notes in ctx.cacCanhBao (K5 tells it ran a command again after a machine error); one context is
  // shared by every check of a source, so each note must be shown once, after the check that gave it.
  const dir = checkDir(t, {
    'a-noisy.mjs': "export default { code: 'X1', name: 'a-noisy', modes: ['fast'], async check(ctx) { ctx.canhBao('ran again once'); return []; } };\n",
    'b-quiet.mjs': "export default { code: 'X2', name: 'b-quiet', modes: ['fast'], async check() { return []; } };\n",
    'break-tests/a-noisy/red/CASE.md': 'x\n',
    'break-tests/b-quiet/red/CASE.md': 'x\n',
  });
  const source = { ...englishSource('test', dir), context: () => {
    const notes = [];
    return { cacCanhBao: notes, canhBao: (m) => notes.push(String(m)) };
  } };
  const r = repo(t, { 'a.txt': 'a\n' });
  const result = await runChecks({ root: r.root, mode: 'fast', sources: [source] });
  assert.equal(result.exitCode, 0, result.text);
  assert.equal(result.text.match(/! X1 a-noisy: ran again once/g)?.length, 1, result.text);
  assert.doesNotMatch(result.text, /X2 b-quiet: ran again/);
});

test('a non-Halter check without a red break-test case turns the gate red (rule of K7)', async (t) => {
  const dir = checkDir(t, {
    'demo.mjs': "export default { code: 'X1', name: 'demo', modes: ['fast'], async check() { return []; } };\n",
    'break-tests/demo/green-ok/CASE.md': 'x\n',
  });
  const r = repo(t, { 'a.txt': 'a\n' });
  const result = await runChecks({ root: r.root, mode: 'fast', sources: [englishSource('test', dir)] });
  assert.equal(result.exitCode, 1);
  assert.match(result.text, /K7 every-check-has-break-tests/);
  const bt = await runBreakTests({ sources: [englishSource('test', dir)] });
  assert.equal(bt.exitCode, 1);
});

test('two sources with the same check code stop the gate (error, not red)', async (t) => {
  const dir = checkDir(t, {
    'vendor-pinned.mjs': "export default { code: 'T7', name: 'vendor-pinned', modes: ['fast'], async check() { return []; } };\n",
  });
  const r = repo(t, { 'a.txt': 'a\n' });
  await assert.rejects(runChecks({ root: r.root, mode: 'fast', sources: [...SOURCES, englishSource('test', dir)] }), /used by two check sources/);
});

test('CLI: exit code 1 on red, 0 on green, 2 when the gate itself fails', (t) => {
  const red = repo(t, { 'secret/a.js': FAKE_KEY });
  assert.equal(spawnSync(process.execPath, [GATE, '--fast', '--root', red.root], { encoding: 'utf8' }).status, 1);
  const green = repo(t, { 'a.txt': 'a\n' });
  assert.equal(spawnSync(process.execPath, [GATE, '--fast', '--root', green.root], { encoding: 'utf8' }).status, 0);
  const broken = repo(t, { '.harness/config.json': '{ not json' });
  const r = spawnSync(process.execPath, [GATE, '--fast', '--root', broken.root], { encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
});

test('A12-2: a check in the project\'s .harness/checks/ is loaded, runs, and is break-tested like a shared check', async (t) => {
  const check = `export default { code: 'P1', name: 'no-todo', modes: ['fast', 'full'],
    async check(ctx) {
      return ctx.trackedFiles('P1').filter((f) => f.endsWith('.js') && ctx.readFile(f).includes('TODO'))
        .map((file) => ({ file, reason: 'TODO left in code', fix: 'Finish it or open a ticket' }));
    } };\n`;
  const project = {
    '.harness/config.json': '{ "ignore": [".harness/checks/break-tests/**"] }\n',
    '.harness/checks/no-todo.mjs': check,
    '.harness/checks/break-tests/no-todo/todo-left/CASE.md': '# TODO left\n',
    '.harness/checks/break-tests/no-todo/todo-left/src/a.js': '// TODO\n',
    '.harness/checks/break-tests/no-todo/green-clean/CASE.md': '# clean\n',
    '.harness/checks/break-tests/no-todo/green-clean/src/a.js': 'x\n',
  };
  const red = repo(t, { ...project, 'src/a.js': '// TODO later\n' });
  const result = await runChecks({ root: red.root, mode: 'fast' });
  assert.equal(result.exitCode, 1);
  assert.match(result.text, /✗ P1 no-todo/);
  const green = repo(t, { ...project, 'src/a.js': 'done\n' });
  assert.equal((await runChecks({ root: green.root, mode: 'fast' })).exitCode, 0);
  const projectOnly = sourcesFor(green.root).filter((s) => s.id === 'project');
  const bt = await runBreakTests({ root: green.root, sources: projectOnly });
  assert.equal(bt.exitCode, 0, bt.text);
  assert.match(bt.text, /P1 no-todo \/ todo-left/);
});

test('--against checks every commit of the range one by one (T8 and T4): a bad commit in the middle is found', async (t) => {
  const person = (id, roles) => ({ id, roles, git_email: [`${id}@example.com`], agent_git_email: [`${id}-agent@example.com`] });
  const config = { role_zones: [{ path: 'src/**', write: ['dev'] }, { path: 'tests/acceptance/**', write: ['qa'], approve: ['qa'] }],
    codeowners: { group: '@acme/abc-{role}' } };
  const team = { members: [person('dev-2', ['dev']), person('qa-1', ['qa'])] };
  const r = repo(t, {
    '.harness/config.json': JSON.stringify(config),
    '.harness/team.json': JSON.stringify(team),
    CODEOWNERS: generateCodeowners(config, parseTeam(JSON.stringify(team)).team).text,
  }, { commit: true });
  const commit = (email, file, message) => {
    write(r.root, { [file]: `${message}\n` });
    r.git('add', '-A');
    r.git('-c', 'user.name=t', '-c', `user.email=${email}`, 'commit', '-q', '-m', message);
    return r.git('rev-parse', 'HEAD').toString().trim();
  };
  const base = r.git('rev-parse', 'HEAD').toString().trim();
  commit('dev-2@example.com', 'src/a.js', 'Code\n\nAgent: human');
  const bad = commit('dev-2@example.com', 'tests/acceptance/ac01.test.js', 'Make it pass\n\nAgent: human');
  const noModel = commit('dev-2-agent@example.com', 'src/b.js', 'Agent code\n\nAgent: dev\nOn-behalf-of: dev-2');
  commit('dev-2-agent@example.com', 'src/c.js', 'Agent code\n\nAgent: dev\nOn-behalf-of: dev-2\nModel: anthropic/claude-sonnet-5-5');
  commit('qa-1@example.com', 'tests/acceptance/ac02.test.js', 'AC-02\n\nAgent: human');
  const halterx = SOURCES.filter((s) => s.id === 'halterx');
  const result = await runChecks({ root: r.root, mode: 'full', against: base, sources: halterx });
  assert.equal(result.exitCode, 1);
  assert.match(result.text, /✗ T8 role-permissions/);
  assert.match(result.text, new RegExp(bad.slice(0, 8)));
  assert.match(result.text, /✗ T4 agent-supervisor/);
  assert.match(result.text, new RegExp(noModel.slice(0, 8)));
  assert.equal(result.text.match(/Reason:/g).length, 2, result.text);
});

test('T14 in CI: an agent commit outside its zone is red even when its zone is widened on the branch itself', async (t) => {
  const zones = { dev: ['src/**'], ba: ['docs/prd/**'] };
  const r = repo(t, { '.harness/config.json': JSON.stringify({ edit_permissions: zones }) }, { commit: true });
  const base = r.git('rev-parse', 'HEAD').toString().trim();
  const commit = (files, agent) => {
    write(r.root, files);
    r.git('add', '-A');
    const message = `Work\n\nAgent: ${agent}\nOn-behalf-of: dev-2\nModel: anthropic/claude-sonnet-5-5`;
    r.git('-c', 'user.name=t', '-c', 'user.email=dev-2-agent@example.com', 'commit', '-q', '--no-verify', '-m', message);
    return r.git('rev-parse', 'HEAD').toString().trim();
  };
  commit({ 'src/a.js': 'ok\n' }, 'dev');
  // The agent widens its own zone in the config, then edits the spec: the zones come from the target, not from the branch.
  const grant = commit({ '.harness/config.json': JSON.stringify({ edit_permissions: { ...zones, dev: ['src/**', 'docs/**'] } }) }, 'dev');
  const spec = commit({ 'docs/prd/form.md': 'changed by the dev agent\n' }, 'dev');
  commit({ 'docs/prd/other.md': 'by the ba agent\n' }, 'ba');
  const only = (codes) => runChecks({ root: r.root, mode: 'full', against: base, only: codes, sources: SOURCES.filter((s) => s.id === 'halterx') });
  const result = await only(['T14']);
  assert.equal(result.exitCode, 1, result.text);
  assert.match(result.text, /✗ T14 agent-zones/);
  assert.match(result.text, new RegExp(grant.slice(0, 8)));
  assert.match(result.text, new RegExp(spec.slice(0, 8)));
  assert.equal(result.text.match(/Reason:/g).length, 2, result.text);
  const fast = await runChecks({ root: r.root, mode: 'fast', only: ['T14'], sources: SOURCES.filter((s) => s.id === 'halterx') });
  assert.doesNotMatch(fast.text, /✗ T14/, 'at commit time the same rule is K8\'s: T14 runs in full mode only');
});

test('a "warn-" break-test case fails when the check reports an error instead of a warning', async (t) => {
  const dir = checkDir(t, {
    'demo.mjs': "export default { code: 'X1', name: 'demo', modes: ['fast'], async check() { return [{ file: 'a', reason: 'r', fix: 'f' }]; } };\n",
    'break-tests/demo/red/CASE.md': 'x\n',
    'break-tests/demo/warn-only/CASE.md': 'x\n',
  });
  const bt = await runBreakTests({ sources: [englishSource('test', dir)] });
  assert.equal(bt.exitCode, 1);
  assert.match(bt.text, /✗ X1 demo \/ warn-only/);
});

test('--skip leaves out the named checks and runs the rest (CI: the project runs its test commands itself, K5)', async (t) => {
  const r = repo(t, { '.harness/config.json': JSON.stringify({ commands: { test: 'node -e "process.exit(3)"' } }) });
  const all = await runChecks({ root: r.root, mode: 'full' });
  assert.match(all.text, /✗ K5 /, 'the failing test command is red with K5');
  const skipped = await runChecks({ root: r.root, mode: 'full', skip: ['K5'] });
  assert.doesNotMatch(skipped.text, / K5 /);
  assert.match(skipped.text, /✓ K1 /, 'the other checks still run');
  assert.equal(skipped.exitCode, 0, skipped.text);
});

test('K14 in a HalterX project: a line with the path to HalterX is red once, with HalterX\'s message', async (t) => {
  // The pinned core lies inside the HalterX that runs the gate: a line naming it is red, reported once. (A path of one
  // segment, such as /work in the Linux check, is too short for K14 to tell from ordinary text: the core skips it.)
  const halterx = HALTERX_ROOT.replace(/\\/g, '/');
  const r = repo(t, { 'tests/qa/shot.mjs': `import 'file:///${halterx}/vendor/halter/core/evidence/screenshot.mjs';\n` });
  const red = await runChecks({ root: r.root, mode: 'fast', only: ['K14'] });
  assert.equal(red.exitCode, 1, red.text);
  assert.equal(red.text.match(/ {2}File: tests\/qa\/shot\.mjs:1/g)?.length, 1, red.text);

  // HALTERX_HOME names a HalterX the core's K14 does not know: found by HalterX's part alone, with HalterX's message
  const home = 'E:/Shared Tools/halterx-copy';
  const saved = process.env.HALTERX_HOME;
  process.env.HALTERX_HOME = home;
  t.after(() => (saved === undefined ? delete process.env.HALTERX_HOME : (process.env.HALTERX_HOME = saved)));
  const viaHome = repo(t, { 'README.md': '# P\n\nRun `node /e/shared tools/halterx-copy/core/cli.mjs gate`\n' });
  const homeRed = await runChecks({ root: viaHome.root, mode: 'fast', only: ['K14'] });
  assert.equal(homeRed.exitCode, 1, homeRed.text);
  assert.match(homeRed.text, /E:\/Shared Tools\/halterx-copy/);
  assert.match(homeRed.text, /node \.harness\/run\.mjs <command>/);
  assert.match(homeRed.text, /ignore_by_check\.K14/);

  const launcher = repo(t, { 'README.md': '# P\n\nRun `node .harness/run.mjs gate`\n' });
  assert.equal((await runChecks({ root: launcher.root, mode: 'fast', only: ['K14'] })).exitCode, 0);
});

test('HalterX\'s own break-test cases of a core check run next to Halter\'s (K14: a line found by both parts counts once)', async () => {
  const bt = await runBreakTests({ sources: [SOURCES[0]] });
  assert.equal(bt.exitCode, 0, bt.text);
  assert.match(bt.text, /K14 machine-paths \/ xanh-tep-rieng-may: green/);
  assert.match(bt.text, /K14 machine-paths \/ halterx-local-path: caught \(1 failures\)/);
  assert.match(bt.text, /K14 machine-paths \/ vendored-core-import: caught \(1 failures\)/);
  assert.match(bt.text, /K14 machine-paths \/ green-evidence-record: green/);
});
