// Tests of lowering autonomy by itself (spec 7.3 rule 5; batch 8): reading the lowering log with the config, the three
// triggers (a fast lane false green, a false green under verification by risk, too many flipped provisional decisions),
// that only an aspect above its first value is written and never twice, and that nothing reaches config.json.
// The failed review afterwards through ghiSoat itself: lan-nhanh.test.mjs. The guards: K6 break tests and the hook lists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deXuatHa, duyetTamGanNhat, inHaMuc, lyDoXanhGiaNghiemThu, NGUONG_LAT, xetHaMuc } from './ha-muc.mjs';
import { docTuChu, tuChuCuaViec } from './tu-chu.mjs';
import { docCauHinh, docHaMuc, TEP_HA } from './tu-dung.mjs';
import { duyetTam, ghiNghiemThu } from './viec.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

process.env.HALTER_LANG = 'en';

function voiDuAn(cauHinh, fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-ha-muc-'));
  const ghi = (p, s) => {
    mkdirSync(dirname(join(goc, p)), { recursive: true });
    writeFileSync(join(goc, p), typeof s === 'string' ? s : JSON.stringify(s, null, 2));
  };
  const viec = (ma, v) => ghi(`.harness/viec/${ma}/trang-thai.json`, { ma, lan: 'tinh-nang', ac: ['AC-01', 'AC-02'], cac_buoc: [], su_kien: [], ...v });
  try {
    ghi('.harness/config.json', cauHinh);
    return fn({ goc, ghi, viec });
  } finally {
    xoaThuMucTam(goc);
  }
}
const dongHa = (goc) => (existsSync(join(goc, TEP_HA)) ? readFileSync(join(goc, TEP_HA), 'utf8').trim().split('\n').map((d) => JSON.parse(d)) : []);

test('the lowering log rides along with the config without ever being written back; a broken line lowers every aspect', () => {
  voiDuAn({ muc_tu_chu: 2 }, ({ goc, ghi }) => {
    assert.equal(docHaMuc(goc), null);
    assert.equal(docCauHinh(goc).tu_chu_ha, undefined);
    ghi(TEP_HA, '{"luc":"2026-12-06T08:00:00.000Z","mat":"cau_hoi","ly_do":"flips","nguon":"duyet-tam/VIEC-001"}\n');
    const cauHinh = docCauHinh(goc);
    assert.deepEqual(cauHinh.tu_chu_ha, { mat: { cau_hoi: [{ luc: '2026-12-06T08:00:00.000Z', ly_do: 'flips', nguon: 'duyet-tam/VIEC-001' }] }, hong: false });
    assert.deepEqual(JSON.parse(JSON.stringify(cauHinh)), { muc_tu_chu: 2 }, 'not enumerable: nothing writes it into config.json');
    assert.equal(docTuChu(cauHinh).mat.cau_hoi.gia_tri, 'dung-hoi');
    assert.equal(docTuChu(cauHinh).mat.lan_nhanh.gia_tri, 'tu-hoan-thanh');
    ghi(TEP_HA, '{"luc":"x","mat":"cau_hoi"}\nnot json\n');
    const hong = docCauHinh(goc);
    assert.equal(hong.tu_chu_ha.hong, true);
    for (const m of Object.values(docTuChu(hong).mat)) assert.equal(m.giu, m.yeu_cau === m.gia_tri ? undefined : 'ha');
    assert.equal(docTuChu(hong).mat.lan_nhanh.gia_tri, 'nguoi-nghiem-thu');
  });
});

test('a false green at acceptance lowers kiem_chung for a work item verified by risk, and lan_nhanh for a fast-lane one; a clean acceptance lowers nothing', () => {
  assert.deepEqual(lyDoXanhGiaNghiemThu({ ket_luan: 'chap-nhan', tieu_chi: {} }), []);
  assert.deepEqual(lyDoXanhGiaNghiemThu({ ket_luan: 'tu-choi', tieu_chi: { 'AC-02': { ket_qua: 'chua-dat' } } }), ['the PO refused the acceptance', 'the PO graded AC-02=chua-dat']);
  voiDuAn({ muc_tu_chu: 2 }, ({ goc, viec }) => {
    viec('VIEC-001', { tu_chu: { kiem_chung: 'theo-rui-ro' } });
    viec('VIEC-002', { tu_chu: { kiem_chung: 'theo-rui-ro' } });
    viec('VIEC-003', { lan: 'sua-loi', chuoi: 'lan-nhanh', tu_chu: { lan_nhanh: 'tu-hoan-thanh', kiem_chung: 'day-du' } });
    // Accepted with every criterion met: nothing
    const tot = ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'chap-nhan' });
    assert.deepEqual(tot.ha_muc, []);
    assert.equal(existsSync(join(goc, TEP_HA)), false);
    // The PO graded a criterion not met: kiem_chung goes back to day-du, at once in every open work item
    const xau = ghiNghiemThu(goc, 'VIEC-002', { nguoi: 'PO', ketLuan: 'tu-choi', tieuChi: { 'AC-02': { ket_qua: 'chua-dat', cach: 'by eye' } } });
    assert.deepEqual(xau.ha_muc.map((d) => [d.mat, d.nguon]), [['kiem_chung', 'nghiem-thu/VIEC-002']]);
    assert.match(xau.ha_muc[0].ly_do, /VIEC-002 was a false green at acceptance: the PO refused the acceptance; the PO graded AC-02=chua-dat/);
    assert.equal(Object.keys(JSON.parse(readFileSync(join(goc, '.harness/viec/VIEC-002/trang-thai.json'), 'utf8'))).includes('ha_muc'), false, 'never saved in the work item');
    assert.equal(tuChuCuaViec({ tu_chu: { kiem_chung: 'theo-rui-ro' } }, docCauHinh(goc), 'kiem_chung'), 'day-du');
    // A fast-lane work item the PO caught after its review passed: lan_nhanh (kiem_chung is lowered already: not written again)
    const nhanh = ghiNghiemThu(goc, 'VIEC-003', { nguoi: 'PO', ketLuan: 'tu-choi' });
    assert.deepEqual(nhanh.ha_muc.map((d) => d.mat), ['lan_nhanh']);
    assert.deepEqual(dongHa(goc).map((d) => d.mat), ['kiem_chung', 'lan_nhanh']);
    assert.match(inHaMuc(nhanh.ha_muc), /Autonomy lowered by the harness \(written to \.harness\/tu-chu-ha\.jsonl\):\n {2}- lan_nhanh is back at "nguoi-nghiem-thu": [\s\S]*Only the PO lifts it/);
  });
});

test('an aspect already at its first value is not written: at level 1 a false green lowers nothing', () => {
  voiDuAn({}, ({ goc, viec }) => {
    viec('VIEC-001', { tu_chu: { kiem_chung: 'theo-rui-ro' } });
    assert.equal(deXuatHa(goc, { loai: 'nghiem-thu', cacMa: ['VIEC-001'] }).length, 0, 'not accepted yet');
    const v = ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'tu-choi' });
    assert.deepEqual(deXuatHa(goc, { loai: 'nghiem-thu', cacMa: ['VIEC-001'] }).map((d) => d.mat), ['kiem_chung'], 'the evidence is there');
    assert.deepEqual(v.ha_muc, [], 'but kiem_chung is day-du already');
    assert.equal(existsSync(join(goc, TEP_HA)), false);
  });
});

test('more than 2 flips among the last 10 reviewed provisional decisions, across work items, lowers cau_hoi; keeping lowers nothing', () => {
  assert.deepEqual(NGUONG_LAT, { so: 10, toi_da: 2 });
  const cau = (ids) => ids.map((id, i) => ({ loai: 'cau-hoi', id, noi_dung: `q${id}`, de_xuat: 'p', tam: true, luc: `2026-12-06T08:0${i}:00.000Z` }));
  voiDuAn({ tu_chu: { cau_hoi: 'theo-de-xuat' } }, ({ goc, viec }) => {
    viec('VIEC-001', { su_kien: cau(['Q-1', 'Q-2', 'Q-3']), tu_chu: { cau_hoi: 'theo-de-xuat' } });
    viec('VIEC-002', { su_kien: cau(['Q-1', 'Q-2', 'Q-3']), tu_chu: { cau_hoi: 'theo-de-xuat' } });
    // Two flips: at the ceiling, not above it
    let v = duyetTam(goc, 'VIEC-001', { duyet: { 'Q-1': { ket_qua: 'lat', ly_do: 'a' }, 'Q-2': { ket_qua: 'lat', ly_do: 'b' } }, giuHet: true });
    assert.deepEqual(v.ha_muc, []);
    v = duyetTam(goc, 'VIEC-002', { duyet: { 'Q-1': { ket_qua: 'giu' } } });
    assert.deepEqual(v.ha_muc, [], 'keeping never lowers');
    assert.equal(duyetTamGanNhat(goc).length, 4);
    // The third flip, in another work item
    v = duyetTam(goc, 'VIEC-002', { duyet: { 'Q-2': { ket_qua: 'lat', ly_do: 'c' } } });
    assert.deepEqual(v.ha_muc.map((d) => [d.mat, d.nguon]), [['cau_hoi', 'duyet-tam/VIEC-002']]);
    assert.match(v.ha_muc[0].ly_do, /the PO flipped 3 of the last 5 provisional decisions they reviewed \(VIEC-001\/Q-1, VIEC-001\/Q-2, VIEC-002\/Q-2\); the ceiling is 2 of 10/);
    assert.equal(docTuChu(docCauHinh(goc)).mat.cau_hoi.giu, 'ha');
    // Already lowered: a fourth flip writes nothing more
    v = duyetTam(goc, 'VIEC-002', { duyet: { 'Q-3': { ket_qua: 'lat', ly_do: 'd' } } });
    assert.deepEqual(v.ha_muc, []);
    assert.equal(dongHa(goc).length, 1);
  });
});

test('a failed review afterwards proposes lan_nhanh; the same event read twice writes one line', () => {
  voiDuAn({ muc_tu_chu: 2 }, ({ goc, viec }) => {
    viec('VIEC-004', { lan: 'sua-loi', su_kien: [{ loai: 'soat-sau', ket_qua: 'truot', tieu_chi_truot: ['XK-2'], xanh_gia: true, luc: '2026-12-06T08:00:00.000Z' }] });
    viec('VIEC-005', { lan: 'sua-loi', su_kien: [{ loai: 'soat-sau', ket_qua: 'dat', tieu_chi_truot: [], xanh_gia: false }] });
    assert.deepEqual(deXuatHa(goc, { loai: 'soat', cacMa: ['VIEC-005'] }), []);
    const bayGio = new Date('2026-12-06T09:00:00.000Z');
    assert.deepEqual(xetHaMuc(goc, { loai: 'soat', cacMa: ['VIEC-004', 'VIEC-005'] }, { bayGio }), [
      { luc: '2026-12-06T09:00:00.000Z', mat: 'lan_nhanh', ly_do: 'VIEC-004 completed by itself in the fast lane and failed its review afterwards (XK-2): a false green', nguon: 'soat-sau/VIEC-004' },
    ]);
    assert.deepEqual(xetHaMuc(goc, { loai: 'soat', cacMa: ['VIEC-004'] }), []);
    assert.equal(dongHa(goc).length, 1);
  });
});
