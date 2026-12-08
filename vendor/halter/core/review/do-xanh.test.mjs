// Tests of the red-then-green proof (core/review/do-xanh.mjs; spec C6, aspect lan_nhanh): on a temporary git repo, the tests a
// work item added must fail at its base commit and pass at HEAD; an empty test, a test still red after the fix, no test,
// no test_tep; the project's node_modules is linked into the worktree and is still whole afterwards; no worktree is left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chungMinhDoXanh } from './do-xanh.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

process.env.HALTER_LANG = 'en';
const DAU_TEST = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n";

/** A repo whose first commit has a bug in src/tinh.mjs; returns helpers and the base commit. */
function voiRepo(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-do-xanh-'));
  const git = (...a) => spawnSync('git', ['-C', goc, ...a], { encoding: 'utf8' });
  const ghi = (p, s) => {
    mkdirSync(dirname(join(goc, p)), { recursive: true });
    writeFileSync(join(goc, p), s);
  };
  const commit = (m) => {
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', m);
    return git('rev-parse', 'HEAD').stdout.trim();
  };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'core.autocrlf', 'false');
    ghi('.gitignore', 'node_modules/\n');
    ghi('src/tinh.mjs', 'export const cong = (a, b) => a - b;\n');
    const commitGoc = commit('Start, with the bug');
    return fn({ goc, git, ghi, commit, commitGoc });
  } finally {
    xoaThuMucTam(goc);
  }
}

test('red then green: the test of the fix fails at the base commit and passes at HEAD; no worktree is left behind', () => {
  voiRepo(({ goc, git, ghi, commit, commitGoc }) => {
    ghi('src/tinh.mjs', 'export const cong = (a, b) => a + b;\n');
    ghi('tests/tinh.test.mjs', `${DAU_TEST}import { cong } from '../src/tinh.mjs';\ntest('adds', () => assert.equal(cong(2, 3), 5));\n`);
    commit('Fix, with a test');
    const kq = chungMinhDoXanh({ goc, commitGoc, testTep: 'node --test', tepTest: ['tests/tinh.test.mjs'] });
    assert.equal(kq.ket_qua, 'dat', JSON.stringify(kq));
    assert.match(kq.cuoi_goc, /fail|not ok/i);
    assert.deepEqual(git('worktree', 'list').stdout.trim().split('\n').length, 1);
  });
});

test('a test that passes before the fix proves nothing; a test still red at HEAD is refused; no test, no test_tep, no base commit say so', () => {
  voiRepo(({ goc, ghi, commit, commitGoc }) => {
    ghi('src/tinh.mjs', 'export const cong = (a, b) => a + b;\n');
    ghi('tests/rong.test.mjs', `${DAU_TEST}test('empty', () => assert.ok(true));\n`);
    ghi('tests/van-do.test.mjs', `${DAU_TEST}import { cong } from '../src/tinh.mjs';\ntest('still wrong', () => assert.equal(cong(2, 3), 6));\n`);
    commit('Fix, with an empty test and a wrong one');
    const chay = (tepTest, them = {}) => chungMinhDoXanh({ goc, commitGoc, testTep: 'node --test', tepTest, ...them });
    assert.equal(chay(['tests/rong.test.mjs']).ket_qua, 'khong-do');
    const vanDo = chay(['tests/van-do.test.mjs']);
    assert.equal(vanDo.ket_qua, 'do-o-head');
    assert.match(vanDo.ly_do, /exit code/);
    assert.equal(chay([]).ket_qua, 'khong-co-test');
    assert.equal(chay(['tests/rong.test.mjs'], { testTep: '' }).ket_qua, 'khong-khai');
    assert.equal(chay(['tests/rong.test.mjs'], { commitGoc: null }).ket_qua, 'khong-dung-duoc');
    assert.equal(chay(['tests/a&b.test.mjs']).ket_qua, 'khong-dung-duoc');
    // A commit that does not exist: the worktree cannot be built, and the reason says so
    const sai = chay(['tests/rong.test.mjs'], { commitGoc: '0123456789abcdef0123456789abcdef01234567' });
    assert.equal(sai.ket_qua, 'khong-dung-duoc');
    assert.match(sai.ly_do, /worktree at 0123456 could not be built/);
  });
});

test('node_modules of the project is linked into the worktree, and is still whole after the worktree is removed', () => {
  voiRepo(({ goc, ghi, commit, commitGoc }) => {
    ghi('node_modules/goi-thu/package.json', '{"name":"goi-thu","type":"module","main":"index.js"}\n');
    ghi('node_modules/goi-thu/index.js', 'export const muoi = 10;\n');
    ghi('src/tinh.mjs', 'export const cong = (a, b) => a + b;\n');
    ghi('tests/tinh.test.mjs', `${DAU_TEST}import { muoi } from 'goi-thu';\nimport { cong } from '../src/tinh.mjs';\ntest('adds', () => assert.equal(cong(muoi, 1), 11));\n`);
    commit('Fix, with a test that imports an installed package');
    const kq = chungMinhDoXanh({ goc, commitGoc, testTep: 'node --test', tepTest: ['tests/tinh.test.mjs'] });
    assert.equal(kq.ket_qua, 'dat', JSON.stringify(kq));
    assert.equal(readFileSync(join(goc, 'node_modules', 'goi-thu', 'index.js'), 'utf8'), 'export const muoi = 10;\n');
    assert.ok(existsSync(join(goc, 'node_modules', 'goi-thu', 'package.json')));
  });
});
