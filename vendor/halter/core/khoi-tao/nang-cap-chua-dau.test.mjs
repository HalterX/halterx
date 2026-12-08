// Tests of the harness upgrade (spec C1-8) on a project installed before version stamps, and on an adopted project whose
// CLAUDE.md holds the merged harness block. Moved unchanged from nang-cap.test.mjs on 05/12/2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { nangCap, THU_MUC_DE_XUAT } from './nang-cap.mjs';
import { docPhienBan, tachKhoi, vanTay, vietPhienBan } from './phien-ban.mjs';
import { taoDuAn } from './tao-du-an.mjs';
import { commitNguoi, doc, duAnMoi, ENV, ghi, gitCua, khoiCu, MAU, voiTamNangCap as voiTam } from './tro-giup-test.mjs';

test('upgrade of a project installed before version stamps (no stamp, CLAUDE.md without markers): proposals keep the PO\'s own sections; identical files recorded; applied proposals committed', () => {
  voiTam((dich) => {
    duAnMoi(dich, 'Old');
    const git = gitCua(dich);
    // The state of a project scaffolded on 02/12/2026: no stamp, no markers, an older block, a section the PO added
    const tach = tachKhoi(doc(dich, 'CLAUDE.md'));
    const khoiKhongDauCu = khoiCu(tach.khoi).split('\n').slice(1, -1).join('\n');
    ghi(dich, 'CLAUDE.md', `${tach.truoc}${khoiKhongDauCu}\n\n## Team notes\n- Deploy on Fridays only.\n`);
    ghi(dich, '.harness/chay.mjs', `${doc(dich, '.harness/chay.mjs')}// launcher of 02/12\n`);
    // The git hook exactly as the scaffolder wrote it before hook forwarding: a known older version, nobody edited it
    ghi(dich, '.githooks/pre-commit', `#!/bin/sh\n${'# The Halter harness gate runs before every commit (spec C2-4).'}\nnode .harness/chay.mjs gate --nhanh || exit 1\n`);
    git('rm', '-q', '.harness/phien-ban.json');
    commitNguoi(dich, 'State of a project installed on 02/12');

    const kq = nangCap({ goc: dich, env: ENV });
    const viec = Object.fromEntries(kq.ke.filter((m) => m.viec !== 'khong-doi').map((m) => [m.rel, m.viec]));
    assert.deepEqual(viec, { 'CLAUDE.md': 'de-xuat', '.harness/chay.mjs': 'de-xuat', '.githooks/pre-commit': 'thay' });
    assert.match(kq.ke.find((m) => m.rel === '.githooks/pre-commit').lyDo, /older template version/);
    assert.equal(doc(dich, '.githooks/pre-commit'), MAU['.githooks/pre-commit']);
    assert.match(kq.ke.find((m) => m.rel === 'CLAUDE.md').lyDo, /before version stamps/);
    // Proposed CLAUDE.md: head as is, the new marked block, then the PO's own section
    const deXuat = doc(dich, `${THU_MUC_DE_XUAT}/CLAUDE.md`);
    assert.ok(deXuat.startsWith(tach.truoc));
    assert.equal(tachKhoi(deXuat).khoi, tachKhoi(MAU['CLAUDE.md']).khoi);
    assert.match(tachKhoi(deXuat).sau, /^\n\n## Team notes\n- Deploy on Fridays only\.\n$/);
    // Nothing of the PO's was written; files identical to the template got a fingerprint; the stamp is committed
    assert.match(doc(dich, 'CLAUDE.md'), /## Team notes/);
    const pb = docPhienBan(dich);
    assert.equal(pb.claude_md, 'moi');
    assert.equal(pb.van_tay['.githooks/pre-commit'], vanTay(MAU['.githooks/pre-commit']));
    assert.equal(pb.van_tay['CLAUDE.md'], undefined);
    assert.equal(pb.van_tay['.harness/chay.mjs'], undefined);
    assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['.githooks/pre-commit', '.harness/phien-ban.json']);

    // The PO applies both proposals; the next run commits them and records their fingerprints; then nothing is left
    copyFileSync(join(dich, THU_MUC_DE_XUAT, 'CLAUDE.md'), join(dich, 'CLAUDE.md'));
    copyFileSync(join(dich, THU_MUC_DE_XUAT, '.harness', 'chay.mjs'), join(dich, '.harness', 'chay.mjs'));
    const lan2 = nangCap({ goc: dich, env: ENV });
    assert.deepEqual(lan2.daApDung.sort(), ['.harness/chay.mjs', 'CLAUDE.md']);
    assert.ok(lan2.commit, lan2.loiCommit);
    assert.equal(docPhienBan(dich).van_tay['CLAUDE.md'], vanTay(tachKhoi(MAU['CLAUDE.md']).khoi));
    const lan3 = nangCap({ goc: dich, env: ENV });
    assert.deepEqual(lan3.ke.filter((m) => m.viec !== 'khong-doi'), []);
    assert.equal(lan3.commit, null);
  });
});

test('upgrade of an adopted project: the merged block (level-3 headings under "Halter harness") is replaced in the same form; the project\'s own text around it stays', () => {
  voiTam((dich) => {
    mkdirSync(dich, { recursive: true });
    const git = gitCua(dich);
    git('init', '-q');
    ghi(dich, 'CLAUDE.md', '# Old app\n\nNotes of the team.\n');
    ghi(dich, 'app.js', 'console.log(1);\n');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', 'Existing code');
    taoDuAn({ dich });
    const tach = tachKhoi(doc(dich, 'CLAUDE.md'));
    const khoiTruoc = tach.khoi.replace(/\n### [^\n]*\n[\s\S]*(?=\n<!-- harness-halter:ket-thuc -->)/, (m) => m.slice(0, m.lastIndexOf('\n### ')));
    ghi(dich, 'CLAUDE.md', `${tach.truoc}${khoiTruoc}${tach.sau}After the block.\n`);
    const pb = docPhienBan(dich);
    pb.van_tay['CLAUDE.md'] = vanTay(khoiTruoc);
    ghi(dich, '.harness/phien-ban.json', vietPhienBan(pb));
    commitNguoi(dich, 'Older merged block');
    const kq = nangCap({ goc: dich, env: ENV });
    assert.equal(kq.ke.find((m) => m.rel === 'CLAUDE.md').viec, 'thay');
    const md = doc(dich, 'CLAUDE.md');
    assert.ok(md.startsWith('# Old app\n\nNotes of the team.\n'));
    assert.match(tachKhoi(md).khoi, /## Halter harness[\s\S]*### Map[\s\S]*### Calling subagents/);
    assert.match(md, /ket-thuc -->\nAfter the block\.\n$/);
    assert.ok(kq.commit, kq.loiCommit);
  });
});
