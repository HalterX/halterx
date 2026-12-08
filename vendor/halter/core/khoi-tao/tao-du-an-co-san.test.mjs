// Tests of the scaffolder adopting the harness into a project that already has code (added 02/12/2026): what is merged, when
// it stops before writing, what happens when the gate is red on the old repo. Moved unchanged from tao-du-an.test.mjs on
// 05/12/2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CODEX, gopCaiDatClaude, gopClaudeMd, hookHarness, taoDuAn, tepSinh } from './tao-du-an.mjs';
import { duAnCoSan, voiTam } from './tro-giup-test.mjs';

test('adopt into an existing project: merge CLAUDE.md, .gitignore; edit permissions follow real folders; existing test command; commit holds only harness files', () => {
  voiTam((dich) => {
    const git = duAnCoSan(dich);
    writeFileSync(join(dich, 'app.js'), 'console.log(2); // work in progress, not committed\n');
    const kq = taoDuAn({ dich });
    assert.equal(kq.coSan, true);
    assert.equal(kq.loiCommit, null, kq.loiCommit);
    assert.ok(kq.commit);
    // The old CLAUDE.md is kept, with the harness section added and all placeholders filled
    const md = readFileSync(join(dich, 'CLAUDE.md'), 'utf8');
    assert.ok(md.startsWith('# Old app\n\nNotes of the team.\n'));
    assert.match(md, /<!-- harness-halter:bat-dau[\s\S]*## Halter harness[\s\S]*### Map[\s\S]*### Mandatory rules[\s\S]*<!-- harness-halter:ket-thuc -->/);
    assert.doesNotMatch(md, /\{\{/);
    // The status section of the template is not part of the merged section
    assert.doesNotMatch(md, /### Status/);
    // The old .gitignore is kept, with .secrets.env added
    const gi = readFileSync(join(dich, '.gitignore'), 'utf8');
    assert.ok(gi.startsWith('node_modules/\n'));
    assert.match(gi, /\.secrets\.env/);
    // Dev's edit permissions follow the real folders, not the template's src/**; the test command comes from package.json
    const cfg = JSON.parse(readFileSync(join(dich, '.harness', 'config.json'), 'utf8'));
    assert.deepEqual(cfg.quyen_sua.dev, ['app.js', 'lib/**', 'package.json', 'tests/unit/**', '.harness/viec/*/de-xuat/**']);
    assert.equal(cfg.lenh.test, 'npm test');
    assert.deepEqual(kq.daSua.sort(), ['.gitignore', 'CLAUDE.md']);
    // The install commit does not sweep in the user's work in progress
    const trongCommit = git('show', '--name-only', '--format=', 'HEAD').split('\n');
    assert.ok(!trongCommit.includes('app.js'));
    assert.ok(trongCommit.includes('CLAUDE.md') && trongCommit.includes('.harness/config.json'));
    assert.match(git('status', '--porcelain'), /^\s?M app\.js$/m); // the test's git helper trims leading whitespace
    assert.equal(git('config', 'core.hooksPath'), '.githooks');
    // Running again: no second harness section, no new commit
    const head = git('rev-parse', 'HEAD');
    const lan2 = taoDuAn({ dich });
    assert.equal(lan2.coSan, false);
    assert.deepEqual(lan2.daTao, []);
    assert.equal(readFileSync(join(dich, 'CLAUDE.md'), 'utf8').split('harness-halter:bat-dau').length, 2);
    assert.equal(git('rev-parse', 'HEAD'), head);
  });
});

test('merged harness section does not depend on the template language: it starts at the second level-2 heading (the map)', () => {
  const mauVi = ['# {{TEN}}', '', 'Giới thiệu.', '', '## Trạng thái', 'Dựng ngày X.', '', '## Bản đồ', '| a | b |', '', '## Luật bắt buộc', '1. Luật.', ''].join('\n');
  const gop = gopClaudeMd('# App\n', mauVi);
  assert.match(gop, /<!-- harness-halter:bat-dau[\s\S]*### Bản đồ\n\| a \| b \|[\s\S]*### Luật bắt buộc\n1\. Luật\.\n<!-- harness-halter:ket-thuc -->\n$/);
  assert.doesNotMatch(gop, /Trạng thái|Dựng ngày X/);
});

test('adopt into an existing project: merge .claude/settings.json (keep old rules and hooks, add the harness blocking rules, no duplicates, no machine path)', () => {
  const cu = { permissions: { allow: ['Bash(npm test)'], deny: ['Read(./.secrets.env)', 'Bash(rm -rf:*)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node cu.mjs' }] }] } };
  const harness = JSON.parse(tepSinh({ ten: 'x', moTa: 'y' })['.claude/settings.json']);
  const gop = gopCaiDatClaude(cu, harness);
  assert.deepEqual(gop.permissions.allow, ['Bash(npm test)']);
  assert.ok(gop.permissions.deny.includes('Bash(rm -rf:*)') && gop.permissions.deny.includes('Bash(git push --force:*)'));
  assert.equal(gop.permissions.deny.filter((d) => d === 'Read(./.secrets.env)').length, 1);
  // Committed file: keep the project's old hooks, add only the link check (debt 18), no hook pointing at Halter (those are in
  // settings.local.json, D13)
  assert.deepEqual(gop.hooks, { ...cu.hooks, SessionStart: harness.hooks.SessionStart });
  assert.ok(!JSON.stringify(gop).replace(/\\/g, '/').toLowerCase().includes(CODEX.replace(/\\/g, '/').toLowerCase()));
  // Merging hooks (shared with the local file): added after the old hooks; merging twice does not duplicate
  const coHook = gopCaiDatClaude(cu, { hooks: hookHarness() });
  assert.equal(coHook.hooks.PreToolUse[0].hooks[0].command, 'node cu.mjs');
  assert.ok(coHook.hooks.PreToolUse.some((h) => /chan-lenh\.mjs/.test(h.hooks[0].command)));
  assert.deepEqual(gopCaiDatClaude(coHook, { hooks: hookHarness() }), coHook);
});

test('adopt into an existing project: stop before writing anything when the project has its own git hooks (husky) or CLAUDE.md is too long', () => {
  voiTam((dich) => {
    const git = duAnCoSan(dich);
    git('config', 'core.hooksPath', '.husky');
    assert.throws(() => taoDuAn({ dich }), /own git hooks \(core\.hooksPath = \.husky/);
    assert.equal(existsSync(join(dich, '.harness')), false);
    assert.equal(git('status', '--porcelain'), '');
    // The PO has merged the gate into their own hooks: --giu-hook, the project's hooks are not changed
    const kq = taoDuAn({ dich, giuHook: true, commit: false });
    assert.equal(kq.coSan, true);
    assert.equal(git('config', 'core.hooksPath'), '.husky');
    // The project's own hooks count as active git hooks: the session-start check stays silent (debt 18)
    const r = spawnSync(process.execPath, ['.harness/chay.mjs', 'kiem-noi'], { cwd: dich, encoding: 'utf8', env: { ...process.env, HALTER_HOME: '', HARNESS_CODEX: '' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
  voiTam((dich) => {
    duAnCoSan(dich, { claudeMd: `# Long\n${'- a note line\n'.repeat(90)}` });
    assert.throws(() => taoDuAn({ dich }), /over the ceiling of check K4/);
    assert.equal(existsSync(join(dich, '.harness')), false);
  });
});

test('adopt into an existing project: gate red on the old repo means no commit, the gate output is returned, harness files are staged', () => {
  voiTam((dich) => {
    const git = duAnCoSan(dich);
    mkdirSync(join(dich, 'tai-lieu-cu'));
    writeFileSync(join(dich, 'tai-lieu-cu', 'huong-dan.md'), 'See the [diagram](so-do-da-xoa.png).\n');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', 'Old docs with a broken link');
    const head = git('rev-parse', 'HEAD');
    const kq = taoDuAn({ dich });
    assert.equal(kq.commit, null);
    assert.match(kq.loiCommit, /K3[\s\S]*so-do-da-xoa\.png/);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.match(git('diff', '--cached', '--name-only'), /\.harness\/config\.json/);
  });
});

test('rename of codeX to Halter (D15): if CLAUDE.md already has a harness section with the old marker, no second section is added', () => {
  const cu = ['# App', '', '<!-- harness-codex:bat-dau (bộ khởi tạo thêm) -->', '## Harness', '<!-- harness-codex:ket-thuc -->', ''].join('\n');
  assert.equal(gopClaudeMd(cu, tepSinh({ ten: 'x', moTa: 'y' })['CLAUDE.md']), cu);
  assert.match(gopClaudeMd('# App\n', tepSinh({ ten: 'x', moTa: 'y' })['CLAUDE.md']), /<!-- harness-halter:bat-dau/);
});
