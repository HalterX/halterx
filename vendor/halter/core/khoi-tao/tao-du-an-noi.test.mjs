// Tests of the scaffolder's link to Halter on this machine (D13) and of the project's own git hooks kept running after install
// (C1-6, 03/12/2026). Moved unchanged from tao-du-an.test.mjs on 05/12/2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { CODEX, HOOK_CHUYEN, noiCodex, taoDuAn } from './tao-du-an.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';
import { duAnCoSan, duAnMoi, voiTam } from './tro-giup-test.mjs';

test('link to Halter (D13): settings.local.json keeps the PO\'s local settings, replaces harness hooks pointing at the old place; running again changes nothing', (t) => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-noi-'));
  t.after(() => xoaThuMucTam(goc));
  mkdirSync(join(goc, '.claude'));
  const cu = {
    permissions: { allow: ['Bash(npm run dev)'] },
    hooks: {
      PreToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "E:/cu/codeX/core/hooks/chan-lenh.mjs"' }] },
        { matcher: 'Write', hooks: [{ type: 'command', command: 'node rieng-cua-toi.mjs' }] },
      ],
    },
  };
  writeFileSync(join(goc, '.claude', 'settings.local.json'), JSON.stringify(cu));
  assert.deepEqual(noiCodex(goc).sort(), ['.claude/settings.local.json', '.harness/halter.local']);
  const st = JSON.parse(readFileSync(join(goc, '.claude', 'settings.local.json'), 'utf8'));
  assert.deepEqual(st.permissions, cu.permissions);
  const lenh = st.hooks.PreToolUse.flatMap((h) => h.hooks.map((x) => x.command));
  assert.ok(lenh.includes('node rieng-cua-toi.mjs'));
  assert.ok(!lenh.some((l) => l.includes('E:/cu/codeX')));
  assert.equal(lenh.filter((l) => l.includes(`${CODEX.replace(/\\/g, '/')}/core/hooks/chan-lenh.mjs`)).length, 1);
  assert.deepEqual(noiCodex(goc), []);
});

test('clone a project elsewhere (D13): not linked yet, the gate says how to fix it and blocks the commit; running the scaffolder again links it, no new commit', () => {
  voiTam((dich) => {
    duAnMoi(dich);
    const banSao = `${dich}-ban-sao`;
    execFileSync('git', ['clone', '-q', dich, banSao]);
    try {
      const chay = (env = {}) => spawnSync(process.execPath, ['.harness/chay.mjs', 'gate', '--nhanh'], { cwd: banSao, encoding: 'utf8', env: { ...process.env, HALTER_HOME: '', HARNESS_CODEX: '', ...env } });
      // Debt 18: right after cloning, the session-start check names all three gaps (Halter, git hooks, command-blocking hook)
      // and the command to run; a machine-wide core.hooksPath does not count as linked
      const caiChung = join(banSao, '..', `${basename(banSao)}-gitconfig`);
      writeFileSync(caiChung, '[core]\n\thooksPath = D:/somewhere-else\n');
      const kiemNoi = (...a) => spawnSync(process.execPath, ['.harness/chay.mjs', 'kiem-noi', ...a], { cwd: banSao, encoding: 'utf8', env: { ...process.env, HALTER_HOME: '', HARNESS_CODEX: '', GIT_CONFIG_GLOBAL: caiChung } });
      let r = kiemNoi('--hook');
      assert.equal(r.status, 0, r.stderr);
      const bao = JSON.parse(r.stdout);
      assert.equal(bao.hookSpecificOutput.hookEventName, 'SessionStart');
      for (const y of [/no path to Halter/, /git hooks are not active/, /command-blocking hook is missing/, /tao-du-an\.mjs/]) {
        assert.match(bao.systemMessage, y);
        assert.match(bao.hookSpecificOutput.additionalContext, y);
      }
      assert.match(bao.hookSpecificOutput.additionalContext, /do not commit/);
      r = kiemNoi();
      assert.equal(r.status, 1);
      assert.match(r.stdout, /not linked to the Halter harness on this machine/);
      rmSync(caiChung);
      r = chay();
      assert.equal(r.status, 2);
      assert.match(r.stderr, /not linked to the Halter harness on this machine[\s\S]*tao-du-an\.mjs/);
      // The HALTER_HOME variable can replace the local file; the old names from before the rename (D15) still work: the
      // HARNESS_CODEX variable and the codex.local file
      assert.equal(chay({ HALTER_HOME: CODEX }).status, 0);
      assert.equal(chay({ HALTER_HOME: '', HARNESS_CODEX: CODEX }).status, 0);
      writeFileSync(join(banSao, '.harness', 'codex.local'), `${CODEX}\n`);
      assert.equal(chay({ HALTER_HOME: '' }).status, 0);
      rmSync(join(banSao, '.harness', 'codex.local'));
      const head = execFileSync('git', ['-C', banSao, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      const kq = taoDuAn({ dich: banSao });
      assert.equal(kq.coSan, false);
      assert.deepEqual(kq.daTao, []);
      assert.deepEqual(kq.daNoi.sort(), ['.claude/settings.local.json', '.harness/halter.local']);
      assert.equal(execFileSync('git', ['-C', banSao, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), head);
      assert.equal(execFileSync('git', ['-C', banSao, 'config', 'core.hooksPath'], { encoding: 'utf8' }).trim(), '.githooks');
      r = chay();
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /RESULT: GREEN/);
      // Linked: the session-start check is silent
      r = spawnSync(process.execPath, ['.harness/chay.mjs', 'kiem-noi', '--hook'], { cwd: banSao, encoding: 'utf8', env: { ...process.env, HALTER_HOME: '', HARNESS_CODEX: '' } });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, '');
    } finally {
      xoaThuMucTam(banSao);
    }
  });
});

test('old hooks in .git/hooks/ keep running after install: pre-commit chained before the gate, other hooks forwarded, a failing old hook blocks the commit', () => {
  voiTam((dich) => {
    const git = duAnCoSan(dich);
    const thuMucHook = join(dich, '.git', 'hooks');
    const viet = (ten, than) => writeFileSync(join(thuMucHook, ten), `#!/bin/sh\n${than}\n`, { mode: 0o755 });
    // The project's own hooks of this machine (e.g. the pre-commit framework, Git LFS): each leaves a trace when it runs
    viet('pre-commit', 'echo pre-commit >> "$(git rev-parse --git-dir)/da-chay"');
    viet('pre-push', 'echo pre-push >> "$(git rev-parse --git-dir)/da-chay"');
    viet('pre-auto-gc', 'exit 0');
    const kq = taoDuAn({ dich });
    assert.equal(kq.loiCommit, null, kq.loiCommit);
    assert.ok(kq.commit);
    assert.deepEqual(kq.hookCu, ['pre-auto-gc', 'pre-commit', 'pre-push']);
    assert.deepEqual(kq.hookChuaNoi, []);
    // The install commit went through .githooks/pre-commit, which ran the old pre-commit first
    const daChay = () => readFileSync(join(dich, '.git', 'da-chay'), 'utf8').split('\n').filter(Boolean);
    assert.deepEqual(daChay(), ['pre-commit']);
    // A forwarding file for every common client hook and for the extra old hook, committed with the harness
    const trongCommit = git('show', '--name-only', '--format=', 'HEAD').split('\n');
    for (const h of [...HOOK_CHUYEN, 'pre-auto-gc']) {
      assert.match(readFileSync(join(dich, '.githooks', h), 'utf8'), new RegExp(`/hooks/${h}"`), h);
      assert.ok(trongCommit.includes(`.githooks/${h}`), h);
    }
    // The forwarding file really hands over to the old hook (stdin and arguments included); without it, it does nothing
    const r = spawnSync('sh', ['.githooks/pre-push', 'origin', 'url'], { cwd: dich, input: '', encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(daChay(), ['pre-commit', 'pre-push']);
    rmSync(join(thuMucHook, 'pre-push'));
    assert.equal(spawnSync('sh', ['.githooks/pre-push'], { cwd: dich, input: '', encoding: 'utf8' }).status, 0);
    // A failing old pre-commit blocks the commit, as it did before the harness
    viet('pre-commit', 'echo "old hook: no" >&2; exit 1');
    writeFileSync(join(dich, 'app.js'), 'console.log(3);\n');
    git('add', 'app.js');
    const c = spawnSync('git', ['-C', dich, '-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', 'Change', '-m', 'Agent: nguoi'], { encoding: 'utf8' });
    assert.notEqual(c.status, 0);
    assert.match(c.stderr, /old hook: no/);
    // Session-start link check: an old pre-commit that does not call the gate does not count as active git hooks
    git('config', '--unset', 'core.hooksPath');
    const kiemNoi = () => spawnSync(process.execPath, ['.harness/chay.mjs', 'kiem-noi'], { cwd: dich, encoding: 'utf8', env: { ...process.env, HALTER_HOME: '', HARNESS_CODEX: '' } });
    let k = kiemNoi();
    assert.equal(k.status, 1);
    assert.match(k.stdout, /git hooks are not active/);
    viet('pre-commit', 'node .harness/chay.mjs gate --nhanh || exit 1');
    k = kiemNoi();
    assert.equal(k.status, 0, k.stdout);
  });
});

test('re-link on a project installed before hook forwarding: no forwarding file is added, the old hooks git no longer runs are reported', () => {
  voiTam((dich) => {
    duAnMoi(dich);
    // .githooks/ as written before 03/12/2026: the gate only, no forwarding file
    writeFileSync(join(dich, '.githooks', 'pre-commit'), '#!/bin/sh\nnode .harness/chay.mjs gate --nhanh || exit 1\n');
    for (const h of HOOK_CHUYEN) rmSync(join(dich, '.githooks', h));
    for (const h of ['pre-commit', 'pre-push']) writeFileSync(join(dich, '.git', 'hooks', h), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const kq = taoDuAn({ dich });
    assert.deepEqual(kq.daTao, []);
    for (const h of HOOK_CHUYEN) assert.equal(existsSync(join(dich, '.githooks', h)), false, h);
    assert.deepEqual(kq.hookChuaNoi, ['pre-commit', 'pre-push']);
  });
});
