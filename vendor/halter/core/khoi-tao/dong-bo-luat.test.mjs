// Tests of the AI rules and tools a project already has, at adopt (spec C1-10, 03/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { taoDuAn, xemTruocCaiDat } from './tao-du-an.mjs';
import { TEP_YEU_CAU_DONG_BO } from './dong-bo-luat.mjs';
import { lapKeHoach } from './nang-cap.mjs';
import { tachKhoi } from './phien-ban.mjs';
import { phanLan } from '../dieu-phoi/phan-lan.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

function voiTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-dong-bo-'));
  try {
    fn(join(goc, 'du-an'));
  } finally {
    xoaThuMucTam(goc);
  }
}

/** An existing project with these files, committed. */
function duAnCu(dich, tep) {
  for (const [rel, noiDung] of Object.entries({ 'src/app.js': 'export {};\n', ...tep })) {
    mkdirSync(join(dich, rel, '..'), { recursive: true });
    writeFileSync(join(dich, rel), noiDung);
  }
  const git = (...a) => execFileSync('git', ['-C', dich, ...a], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', 'Existing code');
  return git;
}

const doc = (dich, rel) => readFileSync(join(dich, rel), 'utf8');

test('C1-10: adopt into a project with other AI rules and tools: a pointer line above the harness block, and a draft request listing them, committed', () => {
  voiTam((dich) => {
    const git = duAnCu(dich, {
      'CLAUDE.md': '# Old app\n\nNotes for Claude.\n',
      'AGENTS.md': '# Rules for agents\n',
      '.cursor/rules/style.mdc': 'Use tabs.\n',
      '.claude/agents/dev.md': '---\nname: dev\n---\n',
      '.claude/agents/translator.md': '---\nname: translator\n---\n',
      '.claude/commands/deploy.md': 'Deploy.\n',
      '.github/workflows/ci.yml': 'on: push\n',
    });
    const kq = taoDuAn({ dich });
    assert.equal(kq.loiCommit, null, kq.loiCommit);
    assert.deepEqual(kq.dongBo, { yeuCau: TEP_YEU_CAU_DONG_BO, conTro: true });
    // The pointer: in the project's part of CLAUDE.md, just above the block (an upgrade keeps it), naming both rule files
    const claude = doc(dich, 'CLAUDE.md');
    const { truoc, khoi } = tachKhoi(claude);
    assert.match(truoc, /^# Old app\n\nNotes for Claude\.\n\nRules this project already had for other AI tools: `AGENTS\.md`, `\.cursor\/rules`\. .*`docs\/yeu-cau\/YC-000-dong-bo-luat\.md`.*\n\n$/);
    assert.doesNotMatch(khoi, /AGENTS\.md/);
    // The request: a normal request, lane chinh-nho chosen by the request itself, listing what was found
    const yc = doc(dich, TEP_YEU_CAU_DONG_BO);
    for (const y of [/^Want: /m, /^For whom: /m, /^Done when:\n- /m, /^Out of scope: /m, /`AGENTS\.md`, `\.cursor\/rules`/, /agents.*: dev, translator/, /harness role: dev\./, /commands.*: deploy\.md/, /CI: `\.github\/workflows\/ci\.yml`/]) assert.match(yc, y);
    assert.doesNotMatch(yc, /Skills|hook managers/i);
    const lan = phanLan(yc);
    assert.deepEqual([lan.lan, lan.nguon], ['chinh-nho', 'nguoi-chi-dinh']);
    assert.ok(git('ls-files', TEP_YEU_CAU_DONG_BO), 'the request is in the install commit');
    // Upgrade: CLAUDE.md is current, the pointer stays; the request is not the template's, the upgrade does not touch it
    const ke = lapKeHoach(dich);
    assert.equal(ke.find((m) => m.rel === 'CLAUDE.md').viec, 'khong-doi');
    assert.equal(ke.some((m) => m.rel === TEP_YEU_CAU_DONG_BO), false);
    // Running the scaffolder again changes nothing
    writeFileSync(join(dich, TEP_YEU_CAU_DONG_BO), `${yc}\nProposal written by an agent.\n`);
    const lan2 = taoDuAn({ dich });
    assert.equal(doc(dich, 'CLAUDE.md'), claude);
    assert.match(doc(dich, TEP_YEU_CAU_DONG_BO), /Proposal written by an agent/);
    assert.equal(lan2.dongBo.yeuCau, null);
  });
});

test('C1-10: no CLAUDE.md but an AGENTS.md: the CLAUDE.md written whole points to it above the block; nothing found: no pointer, no request', () => {
  voiTam((dich) => {
    duAnCu(dich, { 'AGENTS.md': '# Rules\n' });
    taoDuAn({ dich, commit: false });
    const { truoc, khoi } = tachKhoi(doc(dich, 'CLAUDE.md'));
    assert.match(truoc, /Rules this project already had for other AI tools: `AGENTS\.md`\..*\n\n$/);
    assert.doesNotMatch(khoi, /AGENTS\.md/);
    assert.equal(existsSync(join(dich, TEP_YEU_CAU_DONG_BO)), true);
  });
  voiTam((dich) => {
    duAnCu(dich, { 'CLAUDE.md': '# Old app\n' });
    const kq = taoDuAn({ dich, commit: false });
    assert.deepEqual(kq.dongBo, { yeuCau: null, conTro: false });
    assert.doesNotMatch(doc(dich, 'CLAUDE.md'), /other AI tools/);
    assert.equal(existsSync(join(dich, TEP_YEU_CAU_DONG_BO)), false);
  });
});

test('C1-10: only Claude Code commands or a hook manager, no other rule file: a request, but no pointer line', () => {
  voiTam((dich) => {
    duAnCu(dich, { '.claude/skills/review/SKILL.md': '---\nname: review\n---\n', '.pre-commit-config.yaml': 'repos: []\n' });
    const kq = taoDuAn({ dich, commit: false });
    assert.deepEqual(kq.dongBo, { yeuCau: TEP_YEU_CAU_DONG_BO, conTro: false });
    const yc = doc(dich, TEP_YEU_CAU_DONG_BO);
    assert.match(yc, /Skills.*: review/);
    assert.match(yc, /hook managers: `\.pre-commit-config\.yaml`/);
    assert.doesNotMatch(doc(dich, 'CLAUDE.md'), /other AI tools/);
  });
});

test('C1-10: the preview counts the pointer line in the length of CLAUDE.md, as the install does', async () => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-dong-bo-'));
  try {
    const dich = join(goc, 'du-an');
    duAnCu(dich, { 'CLAUDE.md': '# Old app\n', 'AGENTS.md': '# Rules\n' });
    const bc = await xemTruocCaiDat(dich);
    taoDuAn({ dich, commit: false });
    assert.equal(bc.claudeMd.lines, doc(dich, 'CLAUDE.md').replace(/\n+$/, '').split('\n').length);
  } finally {
    xoaThuMucTam(goc);
  }
});
