// Tests of the harness upgrade of a project (spec C1-8, 03/12/2026): a project with a version stamp, the guards, the helpers.
// Every case works on temporary repos. Projects installed before stamps or adopted: nang-cap-chua-dau.test.mjs; the command
// line, the push and keeping Halter itself up to date: nang-cap-lenh.test.mjs (one file until 05/12/2026; spread out so that
// node --test runs them side by side, see tro-giup-test.mjs).
// harness: noi-test - tests moved unchanged to nang-cap-chua-dau.test.mjs and nang-cap-lenh.test.mjs (05/12/2026), none removed
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { claudeMdDeXuat, coThayDoi, goiYQuyen, nangCap, themKhoaThieu, THU_MUC_DE_XUAT } from './nang-cap.mjs';
import { laBanCu } from './ban-cu.mjs';
import { docPhienBan, tachKhoi, vanTay, vietPhienBan } from './phien-ban.mjs';
import { tepHook } from './tao-du-an.mjs';
import { commitNguoi, doc, duAnMoi, ENV, ghi, gitCua, khoiCu, MAU, suaJson, voiTamNangCap as voiTam } from './tro-giup-test.mjs';

test('upgrade with a stamp: replaces Halter files unchanged since install, proposes edited ones, merges JSON and lines, creates missing ones; one commit signed by the PO; nothing the second time; a proposal applied by hand is committed on the next run', () => {
  voiTam((dich) => {
    duAnMoi(dich);
    const git = gitCua(dich);
    // As if an older Halter had installed the harness:
    // - an older launcher and an older CLAUDE.md block, unchanged since (fingerprints match); the PO edited the description
    const chayCu = `${doc(dich, '.harness/chay.mjs')}// written by an older Halter\n`;
    ghi(dich, '.harness/chay.mjs', chayCu);
    const tach = tachKhoi(doc(dich, 'CLAUDE.md'));
    const khoiTruoc = khoiCu(tach.khoi);
    assert.notEqual(khoiTruoc, tach.khoi);
    ghi(dich, 'CLAUDE.md', `${tach.truoc.replace(/^# A\n\n[^\n]*/, '# A\n\nThe PO wrote this description.')}${khoiTruoc}${tach.sau}`);
    // - the PO edited a forwarding hook; an older Halter did not have post-rewrite
    ghi(dich, '.githooks/pre-push', `${doc(dich, '.githooks/pre-push')}# the PO's own line\n`);
    rmSync(join(dich, '.githooks', 'post-rewrite'));
    // - config and settings from before some keys and hooks existed; the PO's own values
    suaJson(dich, '.harness/config.json', (c) => {
      delete c.chay_agent.tu_dong_giay;
      c.lenh.test = 'npm test';
      c.quyen_sua.qa = c.quyen_sua.qa.filter((p) => !p.includes('de-xuat'));
    });
    suaJson(dich, '.claude/settings.json', (s) => {
      delete s.hooks;
    });
    ghi(dich, '.gitignore', doc(dich, '.gitignore').replace('.harness/nang-cap/\n', ''));
    const pb = docPhienBan(dich);
    pb.halter = 'aaaaaaaaaaaa';
    pb.van_tay['.harness/chay.mjs'] = vanTay(chayCu);
    pb.van_tay['CLAUDE.md'] = vanTay(khoiTruoc);
    delete pb.van_tay['.githooks/post-rewrite'];
    ghi(dich, '.harness/phien-ban.json', vietPhienBan(pb));
    git('add', '-A');
    commitNguoi(dich, 'State left by an older Halter');

    const kq = nangCap({ goc: dich, env: ENV });
    const viec = Object.fromEntries(kq.ke.filter((m) => m.viec !== 'khong-doi').map((m) => [m.rel, m.viec]));
    assert.deepEqual(viec, {
      'CLAUDE.md': 'thay',
      '.githooks/pre-push': 'de-xuat',
      '.githooks/post-rewrite': 'tao',
      '.harness/config.json': 'gop',
      '.claude/settings.json': 'gop',
      '.gitignore': 'gop',
      '.harness/chay.mjs': 'thay',
    });
    // Replaced: the launcher; in CLAUDE.md only the block, the PO's description stays
    assert.equal(doc(dich, '.harness/chay.mjs'), MAU['.harness/chay.mjs']);
    const md = doc(dich, 'CLAUDE.md');
    assert.match(md, /^# A\n\nThe PO wrote this description\./);
    assert.equal(tachKhoi(md).khoi, tachKhoi(MAU['CLAUDE.md']).khoi);
    // Edited by the PO: left alone, proposal written (not committed: ignored by git)
    assert.match(doc(dich, '.githooks/pre-push'), /the PO's own line/);
    assert.equal(doc(dich, `${THU_MUC_DE_XUAT}/.githooks/pre-push`), MAU['.githooks/pre-push']);
    assert.deepEqual(kq.deXuat, ['.githooks/pre-push']);
    // Merged without touching what the PO set; permissions only suggested
    const cfg = JSON.parse(doc(dich, '.harness/config.json'));
    assert.equal(cfg.chay_agent.tu_dong_giay, 300);
    assert.equal(cfg.lenh.test, 'npm test');
    assert.ok(!cfg.quyen_sua.qa.some((p) => p.includes('de-xuat')));
    assert.deepEqual(kq.ke.find((m) => m.rel === '.harness/config.json').goiY, [{ vai: 'qa', thieu: ['.harness/viec/*/de-xuat/**'] }]);
    assert.deepEqual(JSON.parse(doc(dich, '.claude/settings.json')).hooks.SessionStart[0].hooks[0].command, 'node .harness/chay.mjs kiem-noi --hook');
    assert.match(doc(dich, '.gitignore'), /\.harness\/nang-cap\//);
    assert.ok(existsSync(join(dich, '.githooks', 'post-rewrite')));
    // One commit, signed by the PO, holding exactly what it wrote plus the stamp
    assert.ok(kq.commit, kq.loiCommit);
    assert.match(git('log', '-1', '--format=%B'), /aaaaaaaaaaaa → [\s\S]*\nAgent: nguoi/);
    assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['.claude/settings.json', '.githooks/post-rewrite', '.gitignore', '.harness/chay.mjs', '.harness/config.json', '.harness/phien-ban.json', 'CLAUDE.md']);
    assert.equal(git('status', '--porcelain'), '');
    const pbMoi = docPhienBan(dich);
    assert.notEqual(pbMoi.halter, 'aaaaaaaaaaaa');
    assert.equal(pbMoi.van_tay['.harness/chay.mjs'], vanTay(MAU['.harness/chay.mjs']));
    assert.equal(pbMoi.van_tay['.githooks/pre-push'], pb.van_tay['.githooks/pre-push']);

    // Second run: only the proposal and the suggestion remain; no commit
    const head = git('rev-parse', 'HEAD');
    const lan2 = nangCap({ goc: dich, env: ENV });
    assert.deepEqual(lan2.ke.filter((m) => m.viec !== 'khong-doi').map((m) => `${m.viec} ${m.rel}`).sort(), ['de-xuat .githooks/pre-push', 'goi-y .harness/config.json']);
    assert.equal(lan2.commit, null);
    assert.equal(git('rev-parse', 'HEAD'), head);
    // The PO accepts the proposal by copying it over; the next run commits it and records its fingerprint
    copyFileSync(join(dich, THU_MUC_DE_XUAT, '.githooks', 'pre-push'), join(dich, '.githooks', 'pre-push'));
    const lan3 = nangCap({ goc: dich, env: ENV });
    assert.deepEqual(lan3.daApDung, ['.githooks/pre-push']);
    assert.ok(lan3.commit, lan3.loiCommit);
    assert.equal(docPhienBan(dich).van_tay['.githooks/pre-push'], vanTay(MAU['.githooks/pre-push']));
    assert.equal(existsSync(join(dich, THU_MUC_DE_XUAT)), false);
    assert.equal(git('status', '--porcelain'), '');
  });
});

test('upgrade guards: only the PO (not in a Claude session or agent run, except --xem-truoc, which writes nothing); harness installed; same language; no uncommitted change in a file it would write', () => {
  voiTam((dich, tam) => {
    duAnMoi(dich);
    const git = gitCua(dich);
    suaJson(dich, '.claude/settings.json', (s) => delete s.hooks);
    commitNguoi(dich, 'Settings without hooks');
    for (const bien of [{ CLAUDECODE: '1' }, { HARNESS_AGENT: 'dev' }]) {
      assert.throws(() => nangCap({ goc: dich, env: { ...ENV, ...bien } }), /Only the PO runs the upgrade/);
    }
    const xem = nangCap({ goc: dich, xemTruoc: true, env: { ...ENV, CLAUDECODE: '1' } });
    assert.equal(xem.ke.find((m) => m.rel === '.claude/settings.json').viec, 'gop');
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(existsSync(join(dich, THU_MUC_DE_XUAT)), false);
    // Not installed
    mkdirSync(join(tam, 'trong'));
    assert.throws(() => nangCap({ goc: join(tam, 'trong'), env: ENV }), /no Halter harness yet/);
    // The project's harness files are in another language than this machine's templates
    const pb = docPhienBan(dich);
    ghi(dich, '.harness/phien-ban.json', vietPhienBan({ ...pb, ngon_ngu: 'vi' }));
    assert.throws(() => nangCap({ goc: dich, env: ENV }), /HALTER_LANG=vi/);
    git('checkout', '--', '.harness/phien-ban.json');
    // The PO is editing a file the upgrade would write
    ghi(dich, '.claude/settings.json', `${doc(dich, '.claude/settings.json')} `);
    assert.throws(() => nangCap({ goc: dich, env: ENV }), /uncommitted changes[\s\S]*\.claude\/settings\.json/);
  });
});

test('upgrade helpers: missing keys added without touching set values; permission suggestions only for harness paths; CLAUDE.md proposal for an old file', () => {
  assert.deepEqual(themKhoaThieu({ a: 1, b: { c: 2 }, d: ['x'] }, { a: 9, b: { c: 9, e: 3 }, d: ['y'], f: 4 }), { a: 1, b: { c: 2, e: 3 }, d: ['x'], f: 4 });
  assert.deepEqual(goiYQuyen({ dev: ['lib/**'], qa: ['tests/nghiem-thu/**'] }, { dev: ['src/**', '.harness/viec/*/de-xuat/**'], qa: ['tests/nghiem-thu/**', 'docs/x.md'], ba: ['docs/**'] }), [
    { vai: 'dev', thieu: ['.harness/viec/*/de-xuat/**'] },
    { vai: 'qa', thieu: ['docs/x.md'] },
  ]);
  // Fewer than two level-2 headings: the harness block goes at the end, in the merged form
  assert.match(claudeMdDeXuat('# Tiny\n\nJust text.\n', MAU['CLAUDE.md']), /^# Tiny\n\nJust text\.\n\n<!-- harness-halter:bat-dau[\s\S]*## Halter harness/);
});

test('known older versions (ban-cu): the current launcher template is listed (regenerate with node core/khoi-tao/ban-cu.mjs --ghi after editing it); the old hook form is recognized; anything else is not', () => {
  assert.ok(laBanCu('.harness/chay.mjs', MAU['.harness/chay.mjs']), 'templates/du-an/chay.mjs changed: run node core/khoi-tao/ban-cu.mjs --ghi');
  assert.equal(laBanCu('.harness/chay.mjs', `${MAU['.harness/chay.mjs']}// edited\n`), false);
  assert.ok(laBanCu('.githooks/commit-msg', '#!/bin/sh\r\n# Checks that need the commit message (K8 per-agent edit permissions) run here.\r\nnode .harness/chay.mjs gate --commit-msg "$1" || exit 1\r\n'));
  assert.equal(laBanCu('.githooks/pre-push', MAU['.githooks/pre-push']), false);
  // The hooks written from 03/12 to 07/12/2026 asked git for the old hook's folder (batch 2b: no process in the usual case)
  for (const [rel, noiDung] of Object.entries(tepHook(['pre-applypatch'], '2026-12-03'))) {
    assert.ok(laBanCu(rel, noiDung.replace(/\n/g, '\r\n')), rel);
    assert.notEqual(noiDung, MAU[rel] ?? tepHook(['pre-applypatch'])[rel], rel);
    assert.equal(laBanCu(rel, `${noiDung}echo edited\n`), false, rel);
  }
  assert.equal(laBanCu('.harness/chay.mjs', null), false);
});

test('files with uncommitted changes are found in one git call: staged, not staged, not tracked yet, renamed; clean, ignored and missing ones are not', () => {
  voiTam((dich) => {
    mkdirSync(join(dich, 'moi', 'sau'), { recursive: true });
    const git = gitCua(dich);
    git('init', '-q');
    for (const rel of ['sach.txt', 'sua.txt', 'da-add.txt', 'doi-ten.txt']) ghi(dich, rel, `${rel}\n`);
    ghi(dich, '.gitignore', 'bo-qua.txt\n');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', 'Start');
    ghi(dich, 'sua.txt', 'changed\n');
    ghi(dich, 'da-add.txt', 'changed and staged\n');
    git('add', 'da-add.txt');
    git('mv', 'doi-ten.txt', 'ten-moi.txt');
    ghi(dich, 'bo-qua.txt', 'ignored\n');
    ghi(dich, 'moi/sau/tep.txt', 'not tracked yet, in a folder not tracked yet\n');
    // The answer keeps the order asked
    const hoi = ['moi/sau/tep.txt', 'sach.txt', 'ten-moi.txt', 'doi-ten.txt', 'bo-qua.txt', 'khong-co.txt', 'da-add.txt', 'sua.txt'];
    assert.deepEqual(coThayDoi(dich, hoi), ['moi/sau/tep.txt', 'ten-moi.txt', 'doi-ten.txt', 'da-add.txt', 'sua.txt']);
    assert.deepEqual(coThayDoi(dich, ['doi-ten.txt']), ['doi-ten.txt']);
    assert.deepEqual(coThayDoi(dich, ['sach.txt', 'bo-qua.txt']), []);
    assert.deepEqual(coThayDoi(dich, []), []);
  });
});
