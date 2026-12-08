// Tests of C8 (spec section 5): AC C8-1 "the script computes all 7 metrics from sample data and matches hand-computed numbers".
// The sample data is built in a temp folder; the expected numbers, computed by hand, are written next to each comparison.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tinhBangDo, tyLeCanThiep } from './bang-do.mjs';

test('shared checkpoint: a lesson counts only for the earliest-created work item; stepping in while an agent runs is listed, not counted in the rate (01/12)', () => {
  voiTam((goc) => {
    // VIEC-002 shares Checkpoint 1 (same YC-009) with VIEC-001: L-1 is an "edited by the PO" only at VIEC-001.
    // The step text is free text: data written so far says "Điểm dừng 1: …"; an English "Checkpoint 1: …" must work too.
    const baiHoc = [{ id: 'L-1', loai: 'sua-dac-ta', nguon: 'diem-dung-1/YC-009' }];
    const viec = (ma, taoLuc, diemDung) => ({ viec: { ma, tao_luc: taoLuc, cac_buoc: [{ ten: 'y-tuong', trang_thai: 'xong', ghi_chu: 'YC-009' }, { ten: 'dac-ta', diem_dung: diemDung, trang_thai: 'xong' }] } });
    ghi(goc, '.harness/chi-phi.jsonl', jsonl([
      { ma_viec: 'VIEC-002', agent: 'dev', loi_nhan_nguoi: 2 },
      { ma_viec: 'VIEC-002', agent: 'qa', che_do: 'tuong-tac', nguoi_go: 1, nguoi_ngat: 1 },
      { ma_viec: 'VIEC-001', agent: 'dev', chi_phi_usd: 1 },
    ]));
    const kq = tyLeCanThiep([viec('VIEC-002', '2026-11-29T00:00:00Z', 'Checkpoint 1: …'), viec('VIEC-001', '2026-11-28T00:00:00Z', 'Điểm dừng 1: …')], baiHoc, goc);
    assert.deepEqual([kq.tu, kq.mau], [1, 2]); // before the fix: 2/2 (double-counted)
    assert.ok(kq.chi_tiet.some((d) => /VIEC-001 checkpoint 1: edited by the PO \(L-1\)/.test(d)));
    assert.ok(kq.chi_tiet.some((d) => /VIEC-002 checkpoint 1: approved by the PO, no edits/.test(d)));
    assert.ok(kq.chi_tiet.some((d) => /VIEC-002: the PO stepped in while the agent was running 4 time\(s\) \(mailbox 2, typed in the terminal 1, interrupted 1\)/.test(d)));
    assert.ok(!kq.chi_tiet.some((d) => /VIEC-001: the PO stepped in/.test(d)));
  });
});
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

function voiTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-bang-do-'));
  try {
    return fn(goc);
  } finally {
    xoaThuMucTam(goc); // Windows: git may still hold files (transient EBUSY; the synchronous rmSync does not retry by itself)
  }
}

const ghi = (goc, p, s) => {
  mkdirSync(join(goc, p, '..'), { recursive: true });
  writeFileSync(join(goc, p), typeof s === 'string' ? s : JSON.stringify(s, null, 2));
};
const jsonl = (ds) => ds.map((x) => JSON.stringify(x)).join('\n') + '\n';
const buoc = (ten, diemDung, trangThai = 'xong') => ({ ten, ...(diemDung ? { diem_dung: `Điểm dừng ${diemDung}: …` } : {}), trang_thai: trangThai });

function dungDuLieuMau(goc) {
  // --- git: 1 old commit 60 days ago (outside the period) + 4 commits inside, one of which reverts commit B ---
  const git = (args, env = {}) => spawnSync('git', ['-C', goc, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  git(['init', '-q']);
  git(['config', 'user.email', 't@t']);
  git(['config', 'user.name', 't']);
  const commit = (ten, env) => {
    ghi(goc, `src/${ten}.txt`, ten);
    git(['add', '-A']);
    git(['commit', '-qm', ten], env);
    return git(['rev-parse', 'HEAD']).stdout.trim();
  };
  const cu = new Date(Date.now() - 60 * 864e5).toISOString();
  const cuHoanTac = commit('cu', { GIT_AUTHOR_DATE: cu, GIT_COMMITTER_DATE: cu });
  commit('A');
  const b = commit('B');
  commit('C');
  git(['revert', '--no-edit', b]); // standard message: "This reverts commit <b>."
  // Reverting an old commit outside the period does not count the old commit (it is not within the 30 days)
  assert.ok(cuHoanTac);

  // --- learning log: 4 lessons, L-2 updated through 2 event lines ---
  ghi(goc, '.harness/so-hoc.jsonl', jsonl([
    { id: 'L-1', loai: 'loi-ky-thuat', so_lan: 2, trang_thai: 'cho-duyet', nguon: 'diem-dung-3/VIEC-002', mo_ta: 'repeated bug, not a check yet' },
    { id: 'L-2', loai: 'loi-ky-thuat', so_lan: 2, trang_thai: 'cho-duyet', nguon: 'cham/VIEC-001', mo_ta: 'repeated bug' },
    { id: 'L-2', trang_thai: 'da-duyet' },
    { id: 'L-2', trang_thai: 'da-thanh-tram-kiem', noi_cat: 'core/checks/x.mjs' },
    { id: 'L-3', loai: 'sua-dac-ta', so_lan: 1, trang_thai: 'da-vao-mau', nguon: 'diem-dung-1/YC-009', mo_ta: 'PO edited the spec' },
    { id: 'L-4', loai: 'quyet-dinh-san-pham', so_lan: 1, trang_thai: 'da-vao-nhat-ky', nguon: 'diem-dung-3/VIEC-001', mo_ta: 'PO chose a direction' },
  ]));

  // --- work items ---
  ghi(goc, '.harness/viec/VIEC-001/trang-thai.json', {
    ma: 'VIEC-001',
    cac_buoc: [{ ...buoc('y-tuong'), ghi_chu: 'YC-009' }, buoc('dac-ta', 1), buoc('xay'), buoc('nghiem-thu', 3)],
    nghiem_thu: { nguoi: 'PO', ket_luan: 'chap-nhan', tieu_chi: { 'AC-02': { ket_qua: 'dat', cach: 'by eye' } } },
  });
  ghi(goc, '.harness/viec/VIEC-001/danh-gia.json', {
    tieu_chi: [{ ma: 'AC-01', ket_qua: 'dat' }, { ma: 'AC-02', ket_qua: 'chua-chung-minh' }, { ma: 'AC-03', ket_qua: 'dat' }, { ma: 'AC-04', ket_qua: 'dat' }],
  });
  ghi(goc, '.harness/viec/VIEC-002/trang-thai.json', {
    ma: 'VIEC-002',
    // "YC-0091" must not be mistaken for L-3's source "YC-009"
    cac_buoc: [{ ...buoc('y-tuong'), ghi_chu: 'YC-0091' }, buoc('dac-ta', 1), buoc('nghiem-thu', 3)],
    nghiem_thu: { nguoi: 'PO', ket_luan: 'tu-choi', tieu_chi: { 'AC-01': { ket_qua: 'chua-dat', cach: 'clicked it' } } },
  });
  ghi(goc, '.harness/viec/VIEC-002/danh-gia.json', { tieu_chi: [{ ma: 'AC-01', ket_qua: 'dat' }, { ma: 'AC-02', ket_qua: 'dat' }] });
  ghi(goc, '.harness/viec/VIEC-003/trang-thai.json', { ma: 'VIEC-003', cac_buoc: [buoc('dac-ta', 1, 'dang-lam')] });

  // --- cost log ---
  ghi(goc, '.harness/chi-phi.jsonl', jsonl([
    { ma_viec: 'VIEC-001', agent: 'dev', chi_phi_usd: 0.5 },
    { ma_viec: 'VIEC-001', agent: 'qa', chi_phi_usd: 0.25 },
    { ma_viec: 'VIEC-002', agent: 'dev', chi_phi_usd: 1 },
    { ma_viec: 'VIEC-002', agent: 'qa', chi_phi_usd: null },
  ]));
}

test('C8-1: compute all 7 metrics from sample data, matching hand-computed numbers', () => {
  voiTam((goc) => {
    dungDuLieuMau(goc);
    const c = Object.fromEntries(tinhBangDo(goc).map((x) => [x.ma, x]));
    assert.equal(Object.keys(c).length, 7);

    // 1. Within 30 days there are 4 commits (A, B, C, revert B); commit "cu" 60 days ago is outside. B is reverted → 1/4.
    assert.deepEqual([c['hoan-tac'].tu, c['hoan-tac'].mau, c['hoan-tac'].gia_tri], [1, 4, 0.25]);
    // 2. Technical bugs with so_lan ≥ 2: L-1 and L-2; L-2 already became a check → only L-1 remains.
    assert.equal(c['loi-lap-lai'].gia_tri, 1);
    // 3. Turned into checks: L-2 out of 4 lessons → 1/4.
    assert.deepEqual([c['thanh-tram-kiem'].tu, c['thanh-tram-kiem'].mau], [1, 4]);
    // 4. Work items accepted: VIEC-001, VIEC-002. VIEC-002 was rejected, AC-01 failed, has L-1 → 1/2.
    assert.deepEqual([c['xanh-gia'].gia_tri, c['xanh-gia'].mau], [1, 2]);
    // 5. Checkpoints passed: VIEC-001 #1 (L-3 edited the spec via YC-009: EDITED), VIEC-001 #3 (L-4 is a decision: no edit),
    //    VIEC-002 #1 (no: YC-0091 is not YC-009), VIEC-002 #3 (L-1, rejected: EDITED). VIEC-003 #1 not done. → 2/4.
    assert.deepEqual([c['can-thiep'].tu, c['can-thiep'].mau], [2, 4]);
    // 6. VIEC-001 accepted: AC-01, AC-03, AC-04 follow the Reviewer (same); AC-02 PO "dat" ≠ "chua-chung-minh" (differs).
    //    VIEC-002 rejected: AC-01 PO "chua-dat" ≠ "dat" (differs); AC-02 the PO said nothing → not counted. → 3/5.
    assert.deepEqual([c['dong-thuan'].tu, c['dong-thuan'].mau, c['dong-thuan'].gia_tri], [3, 5, 0.6]);
    // 7. VIEC-001: 0.5 + 0.25 = 0.75; VIEC-002: 1 (one call with unknown cost, not added).
    assert.deepEqual(c['chi-phi'].gia_tri, { 'VIEC-001': 0.75, 'VIEC-002': 1 });
    assert.ok(c['chi-phi'].chi_tiet.some((d) => /1 call\(s\) with unknown cost/.test(d)));
  });
});

test('project without data: reports "no data yet", never invents a 0', () => {
  voiTam((goc) => {
    const c = Object.fromEntries(tinhBangDo(goc).map((x) => [x.ma, x]));
    for (const ma of ['hoan-tac', 'loi-lap-lai', 'thanh-tram-kiem', 'xanh-gia', 'can-thiep', 'dong-thuan', 'chi-phi']) {
      assert.equal(c[ma].gia_tri, null, `${ma} must be null when there is no data`);
    }
  });
});
