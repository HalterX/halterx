// Tests of khoa-git.mjs (07/12/2026, creature-hunter-x lesson L-0009): an index lock is removed only when abandoned (old
// enough and no git process), and the removal is recorded in the work item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tienTrinhGitLau, TUOI_BO_LAI_PHUT, xetKhoaGit, xoaKhoaBoLai } from './khoa-git.mjs';
import { docViec, taoViec } from './viec.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const KHOA_GIT_JS = join(dirname(fileURLToPath(import.meta.url)), 'khoa-git.mjs');

function voiRepo(fn) {
  return () => {
    const goc = mkdtempSync(join(tmpdir(), 'harness-khoa-git-'));
    try {
      mkdirSync(join(goc, '.git'));
      fn(goc);
    } finally {
      xoaThuMucTam(goc);
    }
  };
}

/** Puts an index lock that is `phut` minutes old. */
function datKhoa(goc, phut) {
  const tep = join(goc, '.git', 'index.lock');
  writeFileSync(tep, '');
  const luc = new Date(Date.now() - phut * 60000);
  utimesSync(tep, luc, luc);
  return tep;
}

test('what the lock is: none, too young, a git process runs, process list unreadable, abandoned', voiRepo((goc) => {
  assert.equal(xetKhoaGit(goc, { tienTrinhGit: () => [] }).trang_thai, 'khong-co');
  datKhoa(goc, TUOI_BO_LAI_PHUT - 1);
  assert.equal(xetKhoaGit(goc, { tienTrinhGit: () => [] }).trang_thai, 'moi');
  datKhoa(goc, TUOI_BO_LAI_PHUT + 1);
  assert.equal(xetKhoaGit(goc, { tienTrinhGit: () => [4242] }).trang_thai, 'dang-dung');
  assert.equal(xetKhoaGit(goc, { tienTrinhGit: () => null }).trang_thai, 'khong-ro');
  const kq = xetKhoaGit(goc, { tienTrinhGit: () => [] });
  assert.deepEqual([kq.trang_thai, kq.tuoi_phut], ['bo-lai', TUOI_BO_LAI_PHUT + 1]);
}));

test('only an abandoned lock is removed, and the removal is recorded in the work item', voiRepo((goc) => {
  taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix', dieuKien: 'AC-01 Pass' });
  const tep = datKhoa(goc, TUOI_BO_LAI_PHUT + 5);
  for (const tienTrinhGit of [() => [4242], () => null]) {
    assert.equal(xoaKhoaBoLai(goc, 'VIEC-001', { tienTrinhGit }).da_xoa, false);
    assert.ok(existsSync(tep));
  }
  datKhoa(goc, 2);
  assert.equal(xoaKhoaBoLai(goc, 'VIEC-001', { tienTrinhGit: () => [] }).da_xoa, false, 'too young');
  assert.equal((docViec(goc, 'VIEC-001').su_kien ?? []).length, 0);
  datKhoa(goc, TUOI_BO_LAI_PHUT + 5);
  assert.equal(xoaKhoaBoLai(goc, 'VIEC-001', { tienTrinhGit: () => [] }).da_xoa, true);
  assert.equal(existsSync(tep), false);
  const sk = docViec(goc, 'VIEC-001').su_kien.filter((s) => s.loai === 'khoa-git');
  assert.deepEqual(sk.map((s) => [s.tuoi_phut, s.tep]), [[TUOI_BO_LAI_PHUT + 5, '.git/index.lock']]);
}));

test('the command: read only by default; --xoa needs a work item; an agent cannot record the event itself', voiRepo((goc) => {
  taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix', dieuKien: 'AC-01 Pass' });
  const chay = (...a) => spawnSync(process.execPath, [KHOA_GIT_JS, '--goc', goc, ...a], { encoding: 'utf8' });
  assert.equal(chay().status, 0, 'no lock');
  const tep = datKhoa(goc, 1);
  assert.equal(chay().status, 1, 'a young lock stays');
  assert.ok(existsSync(tep));
  assert.equal(chay('--xoa').status, 2, '--xoa without --ma');
  assert.ok(existsSync(tep));
  const viecJs = join(dirname(KHOA_GIT_JS), 'viec.mjs');
  const r = spawnSync(process.execPath, [viecJs, 'su-kien', '--goc', goc, '--ma', 'VIEC-001', '--loai', 'khoa-git'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'the event is written by the harness only');
}));

test('a git process counts only when it is still there at the second reading (an editor starts short ones all the time)', () => {
  const lan = [[11, 22], [22, 33]];
  assert.deepEqual(tienTrinhGitLau({ doc: () => lan.shift(), choMs: 0 }), [22]);
  let goi = 0;
  assert.deepEqual(tienTrinhGitLau({ doc: () => (goi++, []), choMs: 0 }), []);
  assert.equal(goi, 1, 'no second reading when none runs');
  const loi = [[11], null];
  assert.equal(tienTrinhGitLau({ doc: () => loi.shift(), choMs: 0 }), null);
});
