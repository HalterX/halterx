// Tests of the look before installing (spec C1-9, 03/12/2026) and of the command guessing the real install uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODEX, taoDuAn, xemTruocCaiDat } from './tao-du-an.mjs';
import { duAnMoi } from './tro-giup-test.mjs';
import { doanLenh, inBaoCao } from './xem-truoc.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

async function voiTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-xem-truoc-'));
  try {
    return await fn(join(goc, 'du-an'));
  } finally {
    xoaThuMucTam(goc);
  }
}

/** Write files (path → content) under dich, creating folders. */
function viet(dich, tep) {
  for (const [rel, noiDung] of Object.entries(tep)) {
    mkdirSync(join(dich, rel, '..'), { recursive: true });
    writeFileSync(join(dich, rel), noiDung);
  }
}

/** Every path under dich except .git/, sorted: to prove nothing was written. */
const anh = (dich) => readdirSync(dich, { recursive: true }).map((p) => p.replace(/\\/g, '/')).filter((p) => !p.startsWith('.git/') && p !== '.git').sort();

test('C1-9: --xem-truoc on an existing project reports hooks, commands, other AI rules and tools, CI, code zones, CLAUDE.md length and K1/K3 on the old repo, and writes nothing', async () => {
  await voiTam(async (dich) => {
    viet(dich, {
      'package.json': JSON.stringify({ scripts: { test: 'vitest run', lint: 'eslint .', typecheck: 'tsc --noEmit' } }),
      'pnpm-lock.yaml': '',
      'src/app.ts': 'export {};\n',
      'CLAUDE.md': '# Old app\n\nNotes.\n',
      'AGENTS.md': '# Rules for agents\n',
      '.cursorrules': 'Use tabs.\n',
      '.claude/agents/dev.md': '---\nname: dev\n---\n',
      '.claude/agents/translator.md': '---\nname: translator\n---\n',
      '.claude/commands/deploy.md': 'Deploy.\n',
      '.github/workflows/ci.yml': 'on: push\n',
      '.pre-commit-config.yaml': 'repos: []\n',
      'docs/old.md': 'See the [diagram](missing.png).\n',
    });
    const git = (...a) => execFileSync('git', ['-C', dich, ...a], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', 'Existing code');
    writeFileSync(join(dich, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 0\n');
    const truoc = anh(dich);
    const status = git('status', '--porcelain');

    const bc = await xemTruocCaiDat(dich);
    assert.equal(bc.trangThai, 'co-san');
    assert.deepEqual(bc.hook, { hooksPath: '', hookCu: ['pre-commit'], khung: ['.pre-commit-config.yaml'] });
    assert.deepEqual(bc.lenh, {
      test: { lenh: 'pnpm test', nguon: 'package.json' },
      lint: { lenh: 'pnpm run lint', nguon: 'package.json' },
      typecheck: { lenh: 'pnpm run typecheck', nguon: 'package.json' },
      test_tep: { lenh: 'pnpm exec vitest run', nguon: 'package.json' },
    });
    assert.deepEqual(bc.luatKhac, ['AGENTS.md', '.cursorrules']);
    assert.deepEqual(bc.claude, { agents: ['dev', 'translator'], trungVai: ['dev'], commands: ['deploy.md'], skills: [] });
    assert.deepEqual(bc.ci, ['.github/workflows/ci.yml']);
    assert.deepEqual(bc.vungCode, ['package.json', 'pnpm-lock.yaml', 'src/**']);
    assert.deepEqual(bc.tepGop, ['CLAUDE.md']);
    assert.equal(bc.claudeMd.vuot, false);
    assert.deepEqual(bc.loiRepo.map((l) => `${l.ma} ${l.tep}`), ['K3 docs/old.md']);
    // The printed report names each finding; nothing was written, the repo is unchanged
    const in1 = inBaoCao(bc).join('\n');
    for (const y of [/old hooks in \.git\/hooks\/ \(pre-commit\)/, /Test command: pnpm test/, /Tests at every commit: pnpm exec vitest run <the test files related to the change>[^\n]*lenh\.test_tep/, /Lint command: pnpm run lint .*suggestion only/, /other AI tools: AGENTS\.md, \.cursorrules/, /name of a harness role[^\n]*: dev/, /CI: \.github\/workflows\/ci\.yml/, /K3 docs\/old\.md/, /nothing was written/]) assert.match(in1, y);
    assert.deepEqual(anh(dich), truoc);
    assert.equal(git('status', '--porcelain'), status);
    assert.equal(existsSync(join(dich, '.harness')), false);
  });
});

test('C1-9: --xem-truoc on a project whose own hooks path is set says the install would stop; on an installed project it points to the upgrade; on an empty folder it says a new project; CLI writes nothing', async () => {
  await voiTam(async (dich) => {
    viet(dich, { 'app.js': '1;\n', 'CLAUDE.md': `# Long\n${'- line\n'.repeat(90)}` });
    execFileSync('git', ['-C', dich, 'init', '-q']);
    execFileSync('git', ['-C', dich, 'config', 'core.hooksPath', '.husky']);
    const bc = await xemTruocCaiDat(dich);
    const txt = inBaoCao(bc).join('\n');
    assert.match(txt, /core\.hooksPath = \.husky\)\. The install would STOP/);
    assert.match(txt, /over the ceiling of 100 lines, 8 KB\. The install would STOP/);
    const r = spawnSync(process.execPath, [join(CODEX, 'core', 'khoi-tao', 'tao-du-an.mjs'), dich, '--xem-truoc'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Before installing the Halter harness into/);
    assert.equal(existsSync(join(dich, '.harness')), false);
  });
  await voiTam(async (dich) => {
    assert.match(inBaoCao(await xemTruocCaiDat(dich)).join('\n'), /a new project would be scaffolded/);
    assert.equal(existsSync(dich), false);
    duAnMoi(dich);
    assert.match(inBaoCao(await xemTruocCaiDat(dich)).join('\n'), /already installed here[\s\S]*nang-cap --xem-truoc/);
  });
});

test('command guessing: Python (pytest, ruff, mypy), Go, Rust, Makefile targets, yarn; npm placeholder test script ignored', () => {
  return voiTam((dich) => {
    const voi = (tep, fn) => {
      xoaThuMucTam(dich);
      viet(dich, tep);
      fn(doanLenh(dich));
    };
    voi({ 'pyproject.toml': '[tool.pytest.ini_options]\n[tool.ruff]\n[tool.mypy]\n' }, (l) => assert.deepEqual([l.test.lenh, l.lint.lenh, l.typecheck.lenh], ['pytest', 'ruff check .', 'mypy .']));
    voi({ 'go.mod': 'module x\n' }, (l) => assert.deepEqual([l.test.lenh, l.lint.lenh, l.typecheck], ['go test ./...', 'go vet ./...', null]));
    voi({ 'Cargo.toml': '[package]\n' }, (l) => assert.deepEqual([l.test.lenh, l.lint.lenh], ['cargo test', 'cargo clippy']));
    voi({ Makefile: 'build:\n\tcc x.c\ntest:\n\t./t\nlint: build\n\t./l\n' }, (l) => assert.deepEqual([l.test.lenh, l.lint.lenh, l.typecheck], ['make test', 'make lint', null]));
    voi({ 'package.json': JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1', lint: 'eslint .' } }), 'yarn.lock': '', 'tsconfig.json': '{}' }, (l) =>
      assert.deepEqual([l.test, l.lint.lenh, l.typecheck.lenh], [null, 'yarn lint', 'npx tsc --noEmit']),
    );
  });
});

test('command guessing, the per-file form for lenh.test_tep: node --test with its options, vitest, jest, mocha through the project\'s package manager, pytest; none for a runner that takes no file names or is not known', () => {
  return voiTam((dich) => {
    const tep = (kichBan, them = {}) => {
      xoaThuMucTam(dich);
      viet(dich, { 'package.json': JSON.stringify({ scripts: { test: kichBan } }), ...them });
      return doanLenh(dich).test_tep?.lenh ?? null;
    };
    assert.equal(tep('node --test'), 'node --test');
    assert.equal(tep('node --import tsx  --test "src/**/*.test.ts"'), 'node --import tsx --test');
    assert.equal(tep('vitest run'), 'npx vitest run');
    assert.equal(tep('eslint . && jest --coverage', { 'yarn.lock': '' }), 'yarn jest');
    assert.equal(tep('mocha test/', { 'bun.lock': '' }), 'bunx mocha');
    assert.equal(tep('vitest', { 'pnpm-lock.yaml': '' }), 'pnpm exec vitest run');
    // Not a runner that is known to take file names: left empty, the PO declares it
    assert.equal(tep('node scripts/run-tests.js'), null);
    assert.equal(tep('echo "Error: no test specified" && exit 1'), null);
    // A JS test script of an unknown runner next to pytest: lenh.test is the JS one, so pytest is not offered for test_tep
    assert.equal(tep('node scripts/run-tests.js', { 'pytest.ini': '[pytest]\n' }), null);
    xoaThuMucTam(dich);
    viet(dich, { 'pytest.ini': '[pytest]\n' });
    assert.equal(doanLenh(dich).test_tep.lenh, 'pytest');
    xoaThuMucTam(dich);
    viet(dich, { 'go.mod': 'module x\n' });
    assert.equal(doanLenh(dich).test_tep, null);
  });
});

test('adopt into an existing Python project: lenh.test is filled from the guessed command (before, only an npm test script counted)', () => {
  return voiTam((dich) => {
    viet(dich, { 'app.py': 'print(1)\n', 'pytest.ini': '[pytest]\n' });
    const git = (...a) => execFileSync('git', ['-C', dich, ...a], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', 'Existing code');
    const kq = taoDuAn({ dich, commit: false });
    assert.equal(kq.coSan, true);
    assert.equal(JSON.parse(readFileSync(join(dich, '.harness', 'config.json'), 'utf8')).lenh.test, 'pytest');
    assert.equal(JSON.parse(readFileSync(join(dich, '.harness', 'config.json'), 'utf8')).lenh.test_tep, 'pytest');
  });
});
