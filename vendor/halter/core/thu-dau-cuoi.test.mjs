// End-to-end test of the gate and the guardrails (stage 2), run on a temporary git repo.
// Unlike break tests: here changes are read through real git and real git hooks (pre-commit, commit-msg),
// and the command-blocking hook is called with Claude Code's exact PreToolUse event protocol.
// Run by check K5 in --day-du mode (the "test" command in .harness/config.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { xoaThuMucTam } from './lib/xoa-thu-muc-tam.mjs';

const CORE = dirname(fileURLToPath(import.meta.url));
const GITHOOKS = join(CORE, '..', '.githooks');

test('the gate and the guardrails work on a real git repo', async (t) => {
  const tam = mkdtempSync(join(tmpdir(), 'harness-e2e-'));
  const git = (...a) => spawnSync('git', ['-C', tam, ...a], { encoding: 'utf8' });
  const ghi = (p, s) => {
    mkdirSync(join(tam, p, '..'), { recursive: true });
    writeFileSync(join(tam, p), s);
  };
  const commit = (thongDiep) => {
    git('add', '-A');
    const r = git('commit', '-q', '-m', thongDiep);
    return { ok: r.status === 0, dauRa: r.stdout + r.stderr };
  };
  const hook = join(tam, 'core', 'hooks', 'chan-lenh.mjs');
  const goiHook = (lenh) =>
    spawnSync(process.execPath, [hook], {
      input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: lenh }, cwd: tam }),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: tam },
    });

  try {
    cpSync(CORE, join(tam, 'core'), { recursive: true });
    cpSync(GITHOOKS, join(tam, '.githooks'), { recursive: true });
    ghi('CLAUDE.md', '# Test project\n');
    ghi('.harness/config.json', JSON.stringify({ bo_qua: ['core/**'], quyen_sua: { dev: ['src/**'], qa: ['tests/nghiem-thu/**'] } }));
    ghi('src/tinh.js', 'export const cong = (a, b) => a + b;\n');
    ghi('tests/nghiem-thu/tinh.test.js', "test('adds', () => {\n  expect(cong(1, 2)).toBe(3);\n  expect(cong(0, 0)).toBe(0);\n});\n");
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'thu@local');
    git('config', 'user.name', 'thu');
    git('config', 'core.hooksPath', '.githooks');

    await t.test('a valid commit by the PO goes through', () => {
      const r = commit('Initial\n\nAgent: nguoi');
      assert.ok(r.ok, r.dauRa);
    });

    await t.test('K2 blocks a commit that removes assertions, reading the change through git', () => {
      ghi('tests/nghiem-thu/tinh.test.js', "test('adds', () => {\n  expect(cong(1, 2)).toBe(3);\n});\n");
      const r = commit('Fewer tests\n\nAgent: qa');
      assert.ok(!r.ok && /K2 test-bi-noi/.test(r.dauRa), r.dauRa);
      git('checkout', '-q', '--', 'tests/nghiem-thu/tinh.test.js');
    });

    await t.test('K8 blocks the Dev Agent from editing QA\'s zone, while the QA Agent may', () => {
      ghi('tests/nghiem-thu/tinh.test.js', "test('adds', () => {\n  expect(cong(1, 2)).toBe(3);\n  expect(cong(0, 0)).toBe(0);\n  expect(cong(2, 2)).toBe(4);\n});\n");
      const dev = commit('Add tests\n\nAgent: dev');
      assert.ok(!dev.ok && /K8 quyen-sua/.test(dev.dauRa), dev.dauRa);
      const qa = commit('Add tests\n\nAgent: qa');
      assert.ok(qa.ok, qa.dauRa);
    });

    await t.test('K8 blocks an agent from granting itself permissions by editing the config in the same commit', () => {
      ghi('.harness/config.json', JSON.stringify({ bo_qua: ['core/**'], quyen_sua: { dev: ['**'], qa: ['tests/nghiem-thu/**'] } }));
      ghi('tests/nghiem-thu/tinh.test.js', "test('adds', () => {\n  expect(cong(1, 2)).toBe(3);\n  expect(cong(0, 0)).toBe(0);\n  expect(cong(2, 2)).toBe(4);\n  expect(cong(3, 3)).toBe(6);\n});\n");
      const r = commit('Grant myself permissions\n\nAgent: dev');
      assert.ok(!r.ok && /K8 quyen-sua/.test(r.dauRa) && /\.harness\/config\.json/.test(r.dauRa), r.dauRa);
      git('checkout', '-q', '--', '.harness/config.json', 'tests/nghiem-thu/tinh.test.js');
      git('reset', '-q');
    });

    await t.test('K1 blocks a leaked secret value without printing that value', () => {
      ghi('.secrets.env', 'API_KEY=bi-mat-that-987654\n');
      ghi('.gitignore', '.secrets.env\n');
      ghi('src/khoa.js', "export const k = 'bi-mat-that-987654';\n");
      const r = commit('Add key\n\nAgent: dev');
      assert.ok(!r.ok && /K1 quet-bi-mat/.test(r.dauRa), r.dauRa);
      assert.ok(!r.dauRa.includes('bi-mat-that-987654'), 'the message must not contain the secret value');
    });

    await t.test('the log of a red run lies outside the working tree, so it cannot slip into a commit', () => {
      const trongCay = git('status', '--porcelain', '--untracked-files=all').stdout;
      assert.ok(!/gate-do-gan-nhat/.test(trongCay), trongCay);
    });

    await t.test('C2-2: the fast gate takes under 10 seconds even with 200 staged files', (tt) => {
      rmSync(join(tam, 'src', 'khoa.js'), { force: true });
      for (let i = 0; i < 200; i++) ghi(`src/nhieu/tep-${i}.js`, `export const so${i} = ${i};\n`);
      git('add', '-A');
      // Measure twice and take the faster run: a single measurement easily exceeds the limit when the machine is busy (seen once as a flake).
      const lanDo = [];
      for (let lan = 0; lan < 2; lan++) {
        const batDau = Date.now();
        const r = spawnSync(process.execPath, [join(tam, 'core', 'gate.mjs'), '--nhanh'], { cwd: tam, encoding: 'utf8' });
        lanDo.push((Date.now() - batDau) / 1000);
        assert.equal(r.status, 0, r.stdout + r.stderr);
      }
      const giay = Math.min(...lanDo);
      tt.diagnostic(`runs: ${lanDo.map((x) => x.toFixed(1)).join(' and ')} seconds`);
      assert.ok(giay < 10, `the fastest run still took ${giay.toFixed(1)} seconds`);
    });

    await t.test('the hook returns code 2 with the right way to do it for a bad command, code 0 for a normal command', () => {
      const xau = goiHook('git push --force origin main');
      assert.equal(xau.status, 2);
      assert.match(xau.stderr, /Do this instead/);
      assert.equal(goiHook('git status').status, 0);
    });

    await t.test('the hook blocks the file-editing tool (Edit) aimed at .git/config, lets normal files through', () => {
      const goiSua = (tep) =>
        spawnSync(process.execPath, [hook], {
          input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: tep }, cwd: tam }),
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_PROJECT_DIR: tam },
        });
      const xau = goiSua(join(tam, '.git', 'config'));
      assert.equal(xau.status, 2, xau.stderr);
      assert.match(xau.stderr, /sua-cau-hinh-git/);
      assert.equal(goiSua(join(tam, 'src', 'tinh.js')).status, 0);
      // A project with a permission table: .harness/config.json is a PO-only zone
      assert.equal(goiSua(join(tam, '.harness', 'config.json')).status, 2);
    });

    await t.test('the hook also reads the commit message file of -F: an agent cannot dodge the rule on signing as the PO', () => {
      ghi('.tmp-tin-nhan.txt', 'Change rules\n\nAgent: nguoi\n');
      ghi('.tmp-tin-nhan-dev.txt', 'Change code\n\nAgent: dev\n');
      assert.equal(goiHook('git commit -q -F .tmp-tin-nhan.txt').status, 2);
      assert.equal(goiHook(`git -C ${tam} commit --file=.tmp-tin-nhan.txt`).status, 2);
      assert.equal(goiHook('git commit -F .tmp-tin-nhan-dev.txt').status, 0);
      // Mentioning that string mid-line (a description) is not a signature: no false positive
      ghi('.tmp-tin-nhan-mo-ta.txt', 'Close a hole: an agent writes "Agent: nguoi" into a file and then commits with -F\n\nAgent: dev\n');
      assert.equal(goiHook('git commit -F .tmp-tin-nhan-mo-ta.txt').status, 0);
    });

    await t.test('the hook does not break the session when it receives unexpected data', () => {
      const r = spawnSync(process.execPath, [hook], { input: 'khong phai json', encoding: 'utf8' });
      assert.equal(r.status, 0);
    });

    await t.test('a project can turn off soft rules, but not safety rules', () => {
      ghi('.harness/config.json', JSON.stringify({ chan_lenh_tat: ['sed-i', 'push-ep'] }));
      assert.equal(goiHook("sed -i 's/a/b/' x.txt").status, 0);
      assert.equal(goiHook('git push -f').status, 2);
    });
  } finally {
    // Clean the temp folder with retries, and only note a failed cleanup: on Windows, when git or the antivirus still holds a
    // file, deleting fails with EBUSY/EPERM and fails the parent test although every subtest passed (a flake met in stages 3 and 4).
    try {
      xoaThuMucTam(tam);
    } catch (e) {
      t.diagnostic(`Could not clean the temp folder ${tam}: ${e.code ?? e.message}`);
    }
  }
});
