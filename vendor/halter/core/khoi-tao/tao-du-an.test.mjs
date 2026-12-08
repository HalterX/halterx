// Tests of the scaffolder on a new project (spec C1-1..C1-4, C9-1; stage 5): one command scaffolds it, gate green right after;
// the version stamp. Adopting into a project that already has code: tao-du-an-co-san.test.mjs; the link to Halter and the
// project's old git hooks: tao-du-an-noi.test.mjs (one file until 05/12/2026; spread out so that node --test runs them side by
// side, see tro-giup-test.mjs).
// harness: noi-test - tests moved unchanged to tao-du-an-co-san.test.mjs and tao-du-an-noi.test.mjs (05/12/2026), none removed
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cachCapNhat, commitCua, docPhienBan, phanCuaHalter, tachKhoi, vanTay } from './phien-ban.mjs';
import { CODEX, khoiHarness, THU_MUC, taoDuAn, tepSinh } from './tao-du-an.mjs';
import { bam, duAnCoSan, duAnMoi, GATE, voiTam } from './tro-giup-test.mjs';

test('C1-1, C1-3, C1-4, C9-1: one command scaffolds the whole tree of section 4.3, CLAUDE.md ≤ 100 lines, gate green right after', () => {
  voiTam((dich) => {
    const kq = taoDuAn({ dich, ten: 'Small notes', moTa: 'A notes web page that runs locally.' });
    // C1-1: all folders and files
    for (const t of THU_MUC) assert.ok(statSync(join(dich, t)).isDirectory(), t);
    for (const rel of Object.keys(tepSinh({ ten: 'x', moTa: 'y' }))) assert.ok(existsSync(join(dich, rel)), rel);
    assert.ok(existsSync(join(dich, '.git')));
    // The configuration has the edit permissions of the 7 agents and how agents run
    const cfg = JSON.parse(readFileSync(join(dich, '.harness', 'config.json'), 'utf8'));
    assert.deepEqual(Object.keys(cfg.quyen_sua).sort(), ['architect', 'ba', 'dev', 'pm', 'qa', 'retro', 'reviewer']);
    assert.equal(cfg.chay_agent.che_do, 'terminal');
    // D13: blocking rules in settings.json (committed); Claude hooks pointing absolutely at Halter only in settings.local.json
    // (not committed); git hooks call Halter through .harness/chay.mjs
    const st = JSON.parse(readFileSync(join(dich, '.claude', 'settings.json'), 'utf8'));
    assert.ok(st.permissions.deny.includes('Read(./.secrets.env)'));
    // The only committed hook: the link check at session start (debt 18), through the launcher, no path to Halter
    assert.deepEqual(Object.keys(st.hooks), ['SessionStart']);
    assert.deepEqual(st.hooks.SessionStart.flatMap((h) => h.hooks.map((x) => x.command)), ['node .harness/chay.mjs kiem-noi --hook']);
    assert.equal(spawnSync(process.execPath, ['.harness/chay.mjs', 'kiem-noi'], { cwd: dich, encoding: 'utf8' }).status, 0);
    const stLocal = JSON.parse(readFileSync(join(dich, '.claude', 'settings.local.json'), 'utf8'));
    assert.match(stLocal.hooks.PreToolUse[0].hooks[0].command, /core\/hooks\/chan-lenh\.mjs/);
    assert.equal(readFileSync(join(dich, '.harness', 'halter.local'), 'utf8').trim(), CODEX.replace(/\\/g, '/'));
    assert.match(readFileSync(join(dich, '.githooks', 'pre-commit'), 'utf8'), /node \.harness\/chay\.mjs gate --nhanh/);
    assert.equal(execFileSync('git', ['-C', dich, 'config', 'core.hooksPath'], { encoding: 'utf8' }).trim(), '.githooks');
    // No committed file contains this machine's path to Halter
    const daCommit = execFileSync('git', ['-C', dich, 'ls-files'], { encoding: 'utf8' }).trim().split('\n');
    assert.ok(!daCommit.includes('.harness/halter.local') && !daCommit.includes('.claude/settings.local.json'));
    const duongCodex = CODEX.replace(/\\/g, '/').toLowerCase();
    for (const rel of daCommit) assert.ok(!readFileSync(join(dich, rel), 'utf8').replace(/\\/g, '/').toLowerCase().includes(duongCodex), rel);
    // The root commit exists (through the pre-commit hook, so the gate ran at commit time)
    assert.ok(kq.commit);
    // C1-4: CLAUDE.md ≤ 100 lines, placeholders filled
    const md = readFileSync(join(dich, 'CLAUDE.md'), 'utf8');
    assert.ok(md.split('\n').length <= 100);
    assert.ok(!md.includes('{{'));
    assert.match(md, /# Small notes/);
    // Progress file: present, the PM may write it; CLAUDE.md only points to it and does not tell every session to read it
    // (every agent loads CLAUDE.md)
    assert.match(readFileSync(join(dich, 'docs', 'tien-do.md'), 'utf8'), /## Where we are[\s\S]*## First thing to do in a new session/);
    assert.ok(existsSync(join(dich, 'docs', 'tien-do-luu.md')));
    assert.ok(cfg.quyen_sua.pm.includes('docs/tien-do.md') && cfg.quyen_sua.pm.includes('docs/tien-do-luu.md'));
    assert.match(md, /`docs\/tien-do\.md`/);
    assert.doesNotMatch(md, /new session: read/i);
    // The Status line points to the progress file, so nobody has to edit CLAUDE.md after each work item (debt 7)
    assert.match(md, /## Status\n[^\n]*`docs\/tien-do\.md`/);
    // The English template says documents and messages are written in English
    assert.match(md, /Documents and messages are written in English\./);
    // Every role may write proposals, exactly as rule 3 of CLAUDE.md says (debt 5)
    for (const [vai, vung] of Object.entries(cfg.quyen_sua)) assert.ok(vung.includes('.harness/viec/*/de-xuat/**'), vai);
    assert.match(md, /\.harness\/viec\/<ma>\/de-xuat\//);
    // C1-3, C9-1: gate green right after scaffolding
    const r = spawnSync(process.execPath, [GATE, '--nhanh'], { cwd: dich, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /RESULT: GREEN/);
  });
});

test('C1-2: a second run overwrites no existing file and makes no new commit', () => {
  voiTam((dich) => {
    duAnMoi(dich);
    const tep = Object.keys(tepSinh({ ten: 'x', moTa: 'y' }));
    const truoc = Object.fromEntries(tep.map((rel) => [rel, bam(join(dich, rel))]));
    const headTruoc = execFileSync('git', ['-C', dich, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const lan2 = taoDuAn({ dich, ten: 'A completely different name', moTa: 'Another description' });
    assert.deepEqual(lan2.daTao, []);
    assert.equal(lan2.daCo.length, tep.length);
    assert.equal(lan2.commit, null);
    for (const rel of tep) assert.equal(bam(join(dich, rel)), truoc[rel], rel);
    assert.equal(execFileSync('git', ['-C', dich, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), headTruoc);
  });
});

test('version stamp (new project): records Halter, language, the CLAUDE.md kind and a fingerprint of each replaceable file; committed; CLAUDE.md block is marked', () => {
  voiTam((dich) => {
    taoDuAn({ dich, ten: 'A' });
    const pb = docPhienBan(dich);
    assert.match(pb.halter, /^[0-9a-f]{12}(\+sua)?$/);
    assert.equal(pb.ngon_ngu, 'en');
    assert.equal(pb.claude_md, 'moi');
    assert.match(pb.plugin, /^\d+\.\d+\.\d+$/);
    // Every Halter-owned file has a fingerprint equal to what is on disk (CLAUDE.md: only the marked block)
    const thay = Object.keys(tepSinh({ ten: 'x', moTa: 'y' })).filter((rel) => ['thay', 'khoi'].includes(cachCapNhat(rel))).sort();
    assert.deepEqual(Object.keys(pb.van_tay).sort(), thay);
    assert.ok(thay.includes('.harness/chay.mjs') && thay.includes('.githooks/pre-push') && thay.includes('CLAUDE.md'));
    for (const rel of thay) assert.equal(pb.van_tay[rel], vanTay(phanCuaHalter(rel, readFileSync(join(dich, rel), 'utf8'))), rel);
    // The block is the map and the rules, as level-2 headings; the title, description and status stay outside it
    const { truoc, khoi } = tachKhoi(readFileSync(join(dich, 'CLAUDE.md'), 'utf8'));
    assert.match(truoc, /^# A\n[\s\S]*## Status\n/);
    assert.match(khoi, /^<!-- harness-halter:bat-dau[^\n]*\n## Map\n[\s\S]*## Mandatory rules[\s\S]*\n<!-- harness-halter:ket-thuc -->$/);
    const daCommit = execFileSync('git', ['-C', dich, 'ls-files'], { encoding: 'utf8' }).split('\n');
    assert.ok(daCommit.includes('.harness/phien-ban.json'));
    // A re-link does not rewrite the stamp
    const truocLan2 = bam(join(dich, '.harness', 'phien-ban.json'));
    taoDuAn({ dich });
    assert.equal(bam(join(dich, '.harness', 'phien-ban.json')), truocLan2);
  });
});

test('version stamp (existing project): merged CLAUDE.md block fingerprinted; a file that was the project\'s own before install gets no fingerprint', () => {
  voiTam((dich) => {
    const git = duAnCoSan(dich);
    // The project already had its own .githooks/pre-commit (not active): kept as is, so an upgrade must never replace it
    mkdirSync(join(dich, '.githooks'));
    writeFileSync(join(dich, '.githooks', 'pre-commit'), '#!/bin/sh\necho mine\n');
    const kq = taoDuAn({ dich });
    assert.ok(kq.commit, kq.loiCommit);
    const pb = docPhienBan(dich);
    assert.equal(pb.claude_md, 'gop');
    const md = readFileSync(join(dich, 'CLAUDE.md'), 'utf8');
    assert.equal(pb.van_tay['CLAUDE.md'], vanTay(tachKhoi(md).khoi));
    assert.match(tachKhoi(md).khoi, /## Halter harness[\s\S]*### Map/);
    assert.equal(pb.van_tay['.githooks/pre-commit'], null);
    assert.equal(pb.van_tay['.harness/chay.mjs'], vanTay(readFileSync(join(dich, '.harness', 'chay.mjs'), 'utf8')));
    assert.ok(git('show', '--name-only', '--format=', 'HEAD').split('\n').includes('.harness/phien-ban.json'));
  });
});

test('version stamp helpers: block found with the old codeX marker and CRLF; fingerprint ignores line endings; how each file is upgraded', () => {
  const md = '# App\r\n\r\n<!-- harness-codex:bat-dau (old) -->\r\n## Harness\r\n<!-- harness-codex:ket-thuc -->\r\nAfter.\r\n';
  const k = tachKhoi(md);
  assert.equal(k.truoc, '# App\n\n');
  assert.equal(k.khoi, '<!-- harness-codex:bat-dau (old) -->\n## Harness\n<!-- harness-codex:ket-thuc -->');
  assert.equal(k.sau, '\nAfter.\n');
  assert.equal(tachKhoi('# App\n<!-- harness-halter:bat-dau -->\nno end\n'), null);
  assert.equal(vanTay('a\r\nb\r\n'), vanTay('a\nb\n'));
  assert.deepEqual(
    ['.harness/chay.mjs', '.githooks/post-merge', 'CLAUDE.md', '.harness/config.json', '.claude/settings.json', '.gitignore', 'docs/tien-do.md', '.gitattributes'].map(cachCapNhat),
    ['thay', 'thay', 'khoi', 'json', 'json', 'dong', 'tao', 'tao'],
  );
  // The merged block and a CLAUDE.md written whole come from the same template part; markers in the template are not doubled
  const mau = tepSinh({ ten: 'x', moTa: 'y' })['CLAUDE.md'];
  assert.equal(khoiHarness(mau, 'gop').split('harness-halter:ket-thuc').length, 2);
  assert.equal(tachKhoi(mau).khoi, khoiHarness(mau, 'moi'));
});

test('the commit a folder is at is read once per process, and reading it never takes that folder\'s index lock', () => {
  const lenh = [];
  const docGia = (thuMuc, ...a) => {
    lenh.push(a.join(' '));
    return a[0] === 'rev-parse' ? '0123456789ab' : ' M core/gate.mjs';
  };
  assert.equal(commitCua('/thu-muc-gia/halter', { coSua: true, doc: docGia }), '0123456789ab+sua');
  assert.equal(commitCua('/thu-muc-gia/halter', { coSua: true, doc: docGia }), '0123456789ab+sua');
  assert.deepEqual(lenh, ['rev-parse --short=12 HEAD', '--no-optional-locks status --porcelain --untracked-files=no']);
  // A language pack: the commit only. Not a git folder: null, remembered too
  assert.equal(commitCua('/thu-muc-gia/goi', { doc: docGia }), '0123456789ab');
  let lan = 0;
  const hong = () => {
    lan += 1;
    throw new Error('not a git repository');
  };
  assert.equal(commitCua('/thu-muc-gia/khong-git', { doc: hong }), null);
  assert.equal(commitCua('/thu-muc-gia/khong-git', { doc: hong }), null);
  assert.equal(lan, 1);
  // On the real Halter: the form the stamp records
  assert.match(commitCua(CODEX, { coSua: true }), /^[0-9a-f]{12}(\+sua)?$/);
});

test('does not scaffold on top of Halter itself', () => {
  assert.throws(() => taoDuAn({ dich: CODEX }), /Halter itself/);
});
