// Test C6-3 (spec section 5): "Each auto-stop case has a planted test that fires it correctly".
// Each planted test must fire EXACTLY its own case and no other; plus near-threshold cases that must NOT stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kiemTuDung } from './tu-dung.mjs';
import { docViec, ghiSuKien, taoViec, taoViecTuYeuCau, tiepTheo } from './viec.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const VIEC_JS = join(dirname(fileURLToPath(import.meta.url)), 'viec.mjs');
const viec = (suKien, them = {}) => ({ ma: 'VIEC-009', tao_luc: '2026-12-01T00:00:00Z', su_kien: suKien, ...them });
const cacTruongHop = (v, opt) => kiemTuDung(v, opt).map((d) => d.truong_hop);
const vong = (lat, ket_qua, doi_cach = false) => ({ loai: 'vong-sua', lat, ket_qua, doi_cach });

test('a clean work item with no ceiling set: no stop', () => {
  assert.deepEqual(cacTruongHop(viec([])), []);
});

test('planted test 1: a product question no experiment can answer stops; one that can be tried does not', () => {
  assert.deepEqual(cacTruongHop(viec([{ loai: 'cau-hoi', noi_dung: 'Should the mascot have a male or female voice?', thu_nghiem_duoc: false }])), [1]);
  assert.deepEqual(cacTruongHop(viec([{ loai: 'cau-hoi', noi_dung: 'Does size 120 fit?', thu_nghiem_duoc: true }])), []);
});

test('planted test 2: a slice red after 2 fix rounds and 1 change of approach stops; missing one condition does not', () => {
  assert.deepEqual(cacTruongHop(viec([vong('L1', 'do'), vong('L1', 'do'), vong('L1', 'do', true)])), [2]);
  // Approach not changed yet: change the approach first, then call the PO
  assert.deepEqual(cacTruongHop(viec([vong('L1', 'do'), vong('L1', 'do'), vong('L1', 'do')])), []);
  // A green in between resets the count
  assert.deepEqual(cacTruongHop(viec([vong('L1', 'do'), vong('L1', 'do'), vong('L1', 'xanh'), vong('L1', 'do', true)])), []);
  // Reds spread over two different slices do not add up
  assert.deepEqual(cacTruongHop(viec([vong('L1', 'do'), vong('L2', 'do'), vong('L1', 'do', true)])), []);
});

test('planted test 3: needing real resources stops', () => {
  assert.deepEqual(cacTruongHop(viec([{ loai: 'can-tai-nguyen', mo_ta: 'Needs a Gemini key' }])), [3]);
});

test('planted test 4: hits a ceiling only when the PO set one (D10)', () => {
  const v = viec([]);
  assert.deepEqual(cacTruongHop(v, { cauHinh: { tran_ngan_sach_usd: 5 }, chiPhiUsd: 5.2 }), [4]);
  assert.deepEqual(cacTruongHop(v, { cauHinh: { tran_ngan_sach_usd: 5 }, chiPhiUsd: 4.9 }), []);
  assert.deepEqual(cacTruongHop(v, { cauHinh: { tran_thoi_gian_phut: 60 }, bayGio: '2026-12-01T01:30:00Z' }), [4]);
  // No ceiling set (null): no stop however much is spent
  assert.deepEqual(cacTruongHop(v, { cauHinh: { tran_ngan_sach_usd: null, tran_thoi_gian_phut: null }, chiPhiUsd: 999, bayGio: '2027-01-01T00:00:00Z' }), []);
});

test('planted test 5: the 3rd Dev–Reviewer disagreement stops; 2 do not', () => {
  const bd = (ac) => ({ loai: 'bat-dong', ac, mo_ta: 'Dev thinks the Reviewer graded wrongly' });
  assert.deepEqual(cacTruongHop(viec([bd('AC-01'), bd('AC-02')])), []);
  assert.deepEqual(cacTruongHop(viec([bd('AC-01'), bd('AC-02'), bd('AC-01')])), [5]);
});

test('once the PO handles a case its old events stop counting, other cases stay', () => {
  const sk = [{ loai: 'can-tai-nguyen', mo_ta: 'key' }, { loai: 'cau-hoi', noi_dung: 'voice?', thu_nghiem_duoc: false }, { loai: 'nguoi-xu-ly', truong_hop: 3, ghi_chu: 'key provided' }];
  assert.deepEqual(cacTruongHop(viec(sk)), [1]);
  // A NEW resource need after the PO handled it stops again
  assert.deepEqual(cacTruongHop(viec([...sk, { loai: 'can-tai-nguyen', mo_ta: 'payment account' }])), [1, 3]);
});

function voiTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-tu-dung-'));
  try {
    return fn(goc);
  } finally {
    xoaThuMucTam(goc);
  }
}

test('through the real command: "tiep" exits with code 3 and marks the step as waiting for the PO; once the PO handles it, it carries on', () => {
  voiTam((goc) => {
    taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', dieuKien: 'AC-01 Pass' });
    for (const s of [vong('L1', 'do'), vong('L1', 'do'), vong('L1', 'do', true)]) ghiSuKien(goc, 'VIEC-001', s);
    const r = spawnSync(process.execPath, [VIEC_JS, 'tiep', '--goc', goc, '--ma', 'VIEC-001'], { encoding: 'utf8' });
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /STOP, CALL THE PO[\s\S]*\(2\)/);
    assert.equal(docViec(goc, 'VIEC-001').cac_buoc[0].trang_thai, 'cho-nguoi');
    const ghi = spawnSync(process.execPath, [VIEC_JS, 'su-kien', '--goc', goc, '--ma', 'VIEC-001', '--loai', 'nguoi-xu-ly', '--truong-hop', '2', '--ghi-chu', 'slice redesigned'], { encoding: 'utf8' });
    assert.equal(ghi.status, 0, ghi.stderr);
    assert.deepEqual(tiepTheo(goc, 'VIEC-001').dung, []);
  });
});

test('creating a work item from a request: classifies the lane; refuses when unsure; needing a key stops at the first "tiep"', () => {
  voiTam((goc) => {
    mkdirSync(join(goc, 'docs'), { recursive: true });
    const yc = (ten, s) => {
      writeFileSync(join(goc, 'docs', ten), s);
      return join(goc, 'docs', ten);
    };
    const v1 = taoViecTuYeuCau(goc, { ma: 'VIEC-001', tepYc: yc('a.md', '# Mascot sticks out of the screen\nWant: The mascot stays fully on screen.\n'), dieuKien: 'x' });
    assert.equal(v1.lan, 'sua-loi');
    assert.throws(() => taoViecTuYeuCau(goc, { ma: 'VIEC-002', tepYc: yc('b.md', '# Add a bug report button\nWant: Add a button that sends a bug report when it freezes.\n'), dieuKien: 'x' }), /Ask the PO to choose a lane/);
    // Once the PO picks the lane it can be created
    assert.equal(taoViecTuYeuCau(goc, { ma: 'VIEC-002', lan: 'tinh-nang', tepYc: join(goc, 'docs', 'b.md'), dieuKien: 'x' }).lan, 'tinh-nang');
    taoViecTuYeuCau(goc, { ma: 'VIEC-003', tepYc: yc('c.md', '# Voice\nWant: Add voice using Gemini.\n'), dieuKien: 'x' });
    assert.deepEqual(tiepTheo(goc, 'VIEC-003').dung.map((d) => d.truong_hop), [3]);
  });
});
