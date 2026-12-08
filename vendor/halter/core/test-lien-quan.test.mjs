// Tests of K5's fast mode with lenh.test_tep (05/12/2026): which tests are related to a change, the command built from them,
// when it goes back to test_nhanh, the warnings; then the gate itself on a temporary git repo (related tests only, the "!"
// line, the duration log). The red and green cases of K5 in full mode are break tests (checks/be-thu/lenh-du-an/).
// This file is not in core/checks/: the gate loads every .mjs there as a check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CANH_BAO_TU_GIAY, khoaCanhBaoCham, lenhTestLienQuan, SO_TEST_LIEN_QUAN_TOI_DA, testChuaKhai, testLienQuan } from './checks/lenh-du-an.mjs';
import { docThoiGianCong, ghiThoiGianCong, tepThoiGian, thuMucGit } from './lib/thoi-gian-cong.mjs';
import { xoaThuMucTam } from './lib/xoa-thu-muc-tam.mjs';

const GATE = join(dirname(fileURLToPath(import.meta.url)), 'gate.mjs');
const MAU_TEST = ['tests/**', '**/*.test.*', '**/*.spec.*'];

test('related tests: a changed test file itself; tests named after a changed file (.test, .spec, test_, _test); acceptance tests and unrelated tests are left out', () => {
  const tep = [
    'src/tinh.mjs',
    'src/tinh.test.mjs',
    'src/luu/kho.ts',
    'tests/don-vi/kho.spec.ts',
    'tests/don-vi/khac.test.mjs',
    'tests/nghiem-thu/tinh.test.mjs',
    'app/gia.py',
    'tests/test_gia.py',
    'tests/so_test.go',
    'pkg/so.go',
    'src/gio.js',
    'src/__tests__/gio.js',
    'tests/tro-giup.mjs',
    'docs/tinh.md',
  ];
  const lq = (doi) => testLienQuan({ doi, tep, mauTest: [...MAU_TEST, '**/__tests__/**'] });
  assert.deepEqual(lq(['src/tinh.mjs']), ['src/tinh.test.mjs']);
  assert.deepEqual(lq(['src/luu/kho.ts', 'app/gia.py', 'pkg/so.go', 'src/gio.js']), ['src/__tests__/gio.js', 'tests/don-vi/kho.spec.ts', 'tests/so_test.go', 'tests/test_gia.py']);
  // A changed test runs itself; a helper under tests/ whose name does not say "test" is not handed to the runner
  assert.deepEqual(lq(['tests/don-vi/khac.test.mjs', 'tests/tro-giup.mjs']), ['tests/don-vi/khac.test.mjs']);
  // Same base name, not code: a doc named like a module still finds that module's test; nothing related: nothing to run
  assert.deepEqual(lq(['docs/tinh.md']), ['src/tinh.test.mjs']);
  assert.deepEqual(lq(['README.md', 'src/khong-co-test.mjs']), []);
  // QA's acceptance tests overwrite evidence: never run at a commit, changed or not
  assert.deepEqual(lq(['tests/nghiem-thu/tinh.test.mjs']), []);
  assert.deepEqual(lq(['src/tinh.mjs', 'src/tinh.test.mjs']), ['src/tinh.test.mjs']);
});

test('the command for the related tests: quoted file names after test_tep; empty when nothing is related; back to test_nhanh over the limit or for a name not safe in a shell', () => {
  const tep = ['src/a.mjs', 'src/a.test.mjs', 'src/b c.test.mjs', '-la.test.mjs'];
  const lenh = (doi, them = []) => lenhTestLienQuan({ testTep: 'node --test', doi, tep: [...tep, ...them], mauTest: MAU_TEST });
  assert.deepEqual(lenh(['src/a.mjs', 'src/b c.test.mjs']), { cmd: 'node --test "src/a.test.mjs" "src/b c.test.mjs"', so: 2 });
  assert.deepEqual(lenh(['README.md']), { cmd: '', so: 0 });
  // A name that starts with "-" must not read as an option of the runner
  assert.equal(lenh(['-la.test.mjs']).cmd, 'node --test "./-la.test.mjs"');
  for (const xau of ['a$(calc).test.mjs', 'a&b.test.mjs', 'a%PATH%.test.mjs', 'a`b`.test.mjs', 'a";x.test.mjs', "a'b.test.mjs", 'a|b.test.mjs', 'a=b.test.mjs']) {
    assert.deepEqual(lenh([xau], [xau]), { quayVe: 'ten', so: 1 }, xau);
  }
  const nhieu = Array.from({ length: SO_TEST_LIEN_QUAN_TOI_DA + 1 }, (_, i) => `src/t${i}.test.mjs`);
  assert.deepEqual(lenh(nhieu, nhieu), { quayVe: 'nhieu', so: SO_TEST_LIEN_QUAN_TOI_DA + 1 });
  assert.equal(lenh(nhieu.slice(1), nhieu).so, SO_TEST_LIEN_QUAN_TOI_DA);
});

test('slow tests at a commit get a warning, not a failure: only in fast mode, only the test commands, only past the limit', () => {
  const k = (o) => khoaCanhBaoCham({ cheDo: 'nhanh', ten: 'test_nhanh', giay: CANH_BAO_TU_GIAY + 1, coTestTep: false, ...o });
  assert.equal(k({}), 'k5.slowFastTests');
  assert.equal(k({ coTestTep: true }), 'k5.slowFastTestsFallback');
  assert.equal(k({ ten: 'test_tep', coTestTep: true }), 'k5.slowRelatedTests');
  assert.equal(k({ giay: CANH_BAO_TU_GIAY }), null);
  assert.equal(k({ ten: 'lint' }), null);
  assert.equal(k({ cheDo: 'day-du', ten: 'test' }), null);
  assert.equal(k({ cheDo: 'day-du' }), null);
});

test('test_tep counts as the tests at every commit: with it, an empty test_nhanh is no longer reported as not declared', () => {
  const tep = ['tests/don-vi/a.test.mjs'];
  const thieu = (lenh) => testChuaKhai({ goc: tmpdir(), cauHinh: { lenh }, tep })?.thieu ?? null;
  assert.deepEqual(thieu({ test: '', test_nhanh: '' }), ['test', 'test_nhanh']);
  assert.deepEqual(thieu({ test: '', test_nhanh: '', test_tep: 'node --test' }), ['test']);
  assert.equal(thieu({ test: 'npm test', test_nhanh: '', test_tep: 'node --test' }), null);
  assert.deepEqual(thieu({ test: 'npm test', test_nhanh: '', test_tep: '  ' }), ['test_nhanh']);
});

test('the duration log lives in the git directory, also of a linked worktree; nothing is recorded outside a working tree; broken lines are skipped', (t) => {
  const tam = mkdtempSync(join(tmpdir(), 'harness-thoi-gian-'));
  t.after(() => xoaThuMucTam(tam));
  // Not a working tree
  assert.equal(thuMucGit(tam), null);
  assert.equal(ghiThoiGianCong(tam, { giay: 1 }), null);
  assert.deepEqual(docThoiGianCong(tam), []);
  // A normal repo: .git is a directory
  mkdirSync(join(tam, 'a', '.git'), { recursive: true });
  assert.equal(thuMucGit(join(tam, 'a')), join(tam, 'a', '.git'));
  const tep = ghiThoiGianCong(join(tam, 'a'), { luc: '2026-12-05T01:00:00.000Z', che_do: 'nhanh', giay: 2.5, xanh: true, tram: {}, canh_bao: 0 });
  assert.equal(tep, tepThoiGian(join(tam, 'a')));
  ghiThoiGianCong(join(tam, 'a'), { luc: '2026-12-05T01:01:00.000Z', che_do: 'day-du', giay: 300, xanh: false, tram: { K5: 298.2 }, canh_bao: 1 });
  writeFileSync(tep, '{"cut short\n', { flag: 'a' });
  assert.deepEqual(docThoiGianCong(join(tam, 'a')).map((d) => [d.che_do, d.giay, d.xanh]), [['nhanh', 2.5, true], ['day-du', 300, false]]);
  // A linked worktree: .git is a file that names the directory
  mkdirSync(join(tam, 'b'));
  mkdirSync(join(tam, 'a', '.git', 'worktrees', 'b'), { recursive: true });
  writeFileSync(join(tam, 'b', '.git'), 'gitdir: ../a/.git/worktrees/b\n');
  assert.equal(thuMucGit(join(tam, 'b')), join(tam, 'a', '.git', 'worktrees', 'b'));
});

test('the gate in fast mode with test_tep: a commit runs only the tests related to what it changes; a warning is a "!" line that leaves the result green; every run is logged with its duration', (t) => {
  const tam = mkdtempSync(join(tmpdir(), 'harness-test-tep-'));
  t.after(() => xoaThuMucTam(tam));
  const git = (...a) => spawnSync('git', ['-C', tam, ...a], { encoding: 'utf8' });
  const ghi = (p, s) => {
    mkdirSync(dirname(join(tam, p)), { recursive: true });
    writeFileSync(join(tam, p), s);
  };
  // Under the Node test runner a nested "node --test" runs nothing (NODE_TEST_CONTEXT): the gate is started as a person
  // would start it, with English forced (without that variable the machine's language pack would apply)
  const env = { ...process.env, HALTER_LANG: 'en' };
  delete env.NODE_TEST_CONTEXT;
  const cong = (...a) => spawnSync(process.execPath, [GATE, '--goc', tam, ...a], { cwd: tam, encoding: 'utf8', env });
  const cauHinh = (lenh) => ghi('.harness/config.json', JSON.stringify({ lenh }));
  const dat = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('ok', () => assert.equal(1, 1));\n";
  const hong = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('red on purpose', () => assert.equal(1, 2));\n";
  ghi('CLAUDE.md', '# Test project\n');
  cauHinh({ test: '', test_nhanh: '', test_tep: 'node --test' });
  ghi('src/tinh.mjs', 'export const cong = (a, b) => a + b;\n');
  ghi('src/khac.mjs', 'export const tru = (a, b) => a - b;\n');
  ghi('tests/don-vi/tinh.test.mjs', dat);
  ghi('tests/don-vi/khac.test.mjs', hong);
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', 'Start');

  // A change in tinh.mjs: only tinh.test.mjs runs, so the red khac.test.mjs does not stop this commit
  ghi('src/tinh.mjs', 'export const cong = (a, b) => b + a;\n');
  git('add', '-A');
  let r = cong('--nhanh');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /^!/m);
  // A change in khac.mjs: its test runs and is red, with the command in the reason
  ghi('src/khac.mjs', 'export const tru = (a, b) => a - b - 0;\n');
  git('add', '-A');
  r = cong('--nhanh');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /✗ K5 lenh-du-an[\s\S]*test_tep "node --test "tests\/don-vi\/khac\.test\.mjs" "tests\/don-vi\/tinh\.test\.mjs""[\s\S]*red on purpose/);
  git('reset', '-q', '--hard');

  // A change with no related test: nothing runs (the red test is still there)
  ghi('docs/ghi-chu.md', 'A note.\n');
  git('add', '-A');
  r = cong('--nhanh');
  assert.equal(r.status, 0, r.stdout + r.stderr);

  // A test file whose name cannot go to a shell: test_tep is not used, and the gate says so without turning red
  ghi('tests/don-vi/a&b.test.mjs', hong);
  git('add', '-A');
  r = cong('--nhanh');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /✓ K5 lenh-du-an\n! K5 lenh-du-an: A test file related to this change has a name[\s\S]*lenh\.test_nhanh is empty, so no test ran at this commit/);
  // With test_nhanh declared, it runs instead (and here it is red)
  cauHinh({ test: '', test_nhanh: 'node --test tests/don-vi/khac.test.mjs', test_tep: 'node --test' });
  r = cong('--nhanh');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /Command test_nhanh "node --test tests\/don-vi\/khac\.test\.mjs"[\s\S]*! K5 lenh-du-an: [^\n]*lenh\.test_nhanh runs instead\./);

  // Full mode does not use test_tep: it runs lenh.test (here empty, with unit tests present: red, as before)
  r = cong('--day-du');
  assert.match(r.stdout, /lenh\.test is empty/);

  // Every run left one line: mode, duration, result, warnings
  const so = docThoiGianCong(tam);
  assert.deepEqual(so.map((d) => [d.che_do, d.xanh, d.canh_bao]), [['nhanh', true, 0], ['nhanh', false, 0], ['nhanh', true, 0], ['nhanh', true, 1], ['nhanh', false, 1], ['day-du', false, 0]]);
  assert.ok(so.every((d) => typeof d.giay === 'number' && !Number.isNaN(Date.parse(d.luc)) && typeof d.tram === 'object'));
  // The log sits in the git directory: git never offers it for a commit
  assert.match(tepThoiGian(tam).replace(/\\/g, '/'), /\/\.git\/harness-gate-thoi-gian\.jsonl$/);
  assert.doesNotMatch(git('status', '--porcelain', '--untracked-files=all').stdout, /harness-gate/);
});
