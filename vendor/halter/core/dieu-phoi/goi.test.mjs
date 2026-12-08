// Tests of slices as data and verification by risk (spec C6, criterion C6-8; aspect kiem_chung of section 7.3): the risk of
// a slice (plan and diff), what each level goes through, the next thing `tiep` names, the slice commands on a real repo
// (gate red and green, QA alone or grouped, the Reviewer per slice, the runner check), lowering the switch, carrying on
// from the files after a lost session (C6-2), and a work item without a slice table running as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chuoiGoi, themGoi, viecGoiTiep } from './goi.mjs';
import { mucRuiRoGoi } from './rui-ro.mjs';
import { capNhatBuoc, docViec, ghiNghiemThuDot, ghiSuKien, lenhGoi, taoViec, tiepTheo } from './viec.mjs';
import { lapPhieu } from '../review/lap-phieu.mjs';
import { sinhKhoi } from './tien-do.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

process.env.HALTER_LANG = 'en';
const VIEC_JS = join(dirname(fileURLToPath(import.meta.url)), 'viec.mjs');
const THEO_RUI_RO = { tu_chu: { kiem_chung: 'theo-rui-ro' }, rui_ro_cao: ['src/thanh-toan/**'], rui_ro_trung_binh: ['src/luu/**'] };
const congXanh = () => ({ xanh: true, giay: 1, cuoi: 'gate green' });
const congDo = () => ({ xanh: false, giay: 1, cuoi: 'gate red' });
/** A few milliseconds, so that a run recorded next is strictly later than the step before it. */
const cho = () => {
  const t = Date.now();
  while (Date.now() - t < 3);
};
const trangThaiGoi = (goc, ma = 'VIEC-001') => Object.fromEntries(docViec(goc, ma).goi.map((g) => [g.ma, g.trang_thai]));

/** A git project with the given config, committed once; fn gets helpers. */
function voiDuAn(cauHinh, fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-goi-'));
  const git = (...a) => spawnSync('git', ['-C', goc, ...a], { encoding: 'utf8' });
  const ghi = (p, s) => {
    mkdirSync(dirname(join(goc, p)), { recursive: true });
    writeFileSync(join(goc, p), s);
  };
  const commit = (m) => {
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', m);
    return git('rev-parse', 'HEAD').stdout.trim();
  };
  const chay = (agent, ma = 'VIEC-001') => {
    cho();
    ghiSuKien(goc, ma, { loai: 'agent-xong', agent, ok: true, nhat_ky: `nk/${agent}-${Date.now()}.jsonl` });
  };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'core.autocrlf', 'false');
    ghi('CLAUDE.md', '# Test project\n');
    ghi('.harness/config.json', JSON.stringify(cauHinh));
    ghi('src/app.mjs', 'export const a = 1;\n');
    commit('Start');
    return fn({ goc, git, ghi, commit, chay });
  } finally {
    xoaThuMucTam(goc);
  }
}

/** A feature work item at its build step, with the given slices ([code, criteria, planned risk]). */
function denXay(goc, cacGoi, ma = 'VIEC-001') {
  taoViec(goc, { ma, lan: 'tinh-nang', tieuDe: 'Feature', ac: ['AC-01', 'AC-02', 'AC-03', 'AC-04'], dieuKien: 'AC-01..AC-04 Pass' });
  for (const ten of ['y-tuong', 'dac-ta', 'kien-truc']) capNhatBuoc(goc, ma, { ten, trangThai: 'xong', boQuaRunner: 'test' });
  for (const [g, ac, ruiRo] of cacGoi) lenhGoi(goc, ma, 'them', { goi: [g], ac, ruiRo });
}

/** Builds one slice through the Dev: start, a Dev run, a commit, then `goi xong` with the given gate. */
function xayGoi({ goc, ghi, commit, chay }, g, tep, { chayCong = congXanh } = {}) {
  lenhGoi(goc, 'VIEC-001', 'bat-dau', { goi: [g] });
  for (const [p, s] of Object.entries(tep)) ghi(p, s);
  commit(`Slice ${g}`);
  chay('dev');
  return lenhGoi(goc, 'VIEC-001', 'xong', { goi: [g], chayCong });
}

const ghiManifest = (ghi, ketQua) => ghi('.harness/viec/VIEC-001/manifest.json', JSON.stringify({ viec: 'VIEC-001', tieu_chi: Object.entries(ketQua).map(([ma, ket_qua_tu_dong]) => ({ ma, bang_chung: [], ket_qua_tu_dong })) }));
const ghiDanhGia = (ghi, ketQua) => ghi('.harness/viec/VIEC-001/danh-gia.json', JSON.stringify({ viec: 'VIEC-001', tieu_chi: Object.entries(ketQua).map(([ma, ket_qua]) => ({ ma, ket_qua, ly_do: '' })), muc_rui_ro: 'cao' }));

test('the risk of a slice is the higher of the plan and its diff: high file, medium file, size, dependencies', () => {
  const cauHinh = { rui_ro_cao: ['src/thanh-toan/**'], rui_ro_trung_binh: ['src/luu/**'] };
  const doi = (tep, them = 5) => tep.map((p) => ({ tep: p, them, xoa: 0 }));
  const bang = [
    [{ keHoach: 'thap', doi: doi(['src/a.mjs', 'tests/a.test.mjs']) }, 'thap', 'thap'],
    [{ keHoach: 'cao', doi: doi(['src/a.mjs']) }, 'cao', 'thap'],
    [{ keHoach: 'thap', doi: doi(['src/thanh-toan/tra.mjs']) }, 'cao', 'cao'],
    [{ keHoach: 'thap', doi: doi(['src/luu/kho.mjs']) }, 'trung-binh', 'trung-binh'],
    [{ keHoach: 'thap', doi: doi(['src/a.mjs'], 401) }, 'trung-binh', 'trung-binh'],
    [{ keHoach: 'thap', doi: doi(Array.from({ length: 11 }, (_, i) => `src/f${i}.mjs`), 1) }, 'trung-binh', 'trung-binh'],
    [{ keHoach: 'thap', doi: doi(['src/a.mjs', 'package-lock.json']), thuVien: ['package-lock.json'] }, 'trung-binh', 'trung-binh'],
    // Tests and .harness/ do not count towards the size, and an unknown planned level counts as high
    [{ keHoach: 'thap', doi: [...doi(['tests/big.test.mjs'], 900), ...doi(['.harness/viec/V/trang-thai.json'], 900)] }, 'thap', 'thap'],
    [{ keHoach: 'la', doi: doi(['src/a.mjs']) }, 'cao', 'thap'],
  ];
  for (const [vao, muc, theoDiff] of bang) {
    const kq = mucRuiRoGoi({ cauHinh, ...vao });
    assert.equal(kq.muc, muc, JSON.stringify(vao));
    assert.equal(kq.theo_diff, theoDiff, JSON.stringify(vao));
  }
  assert.match(mucRuiRoGoi({ keHoach: 'cao', doi: doi(['src/a.mjs']) }).ly_do[0], /the Architect planned it cao/);
  assert.match(mucRuiRoGoi({ keHoach: 'thap', doi: doi(['src/luu/kho.mjs']), cauHinh }).ly_do.join(), /medium-risk file \(rui_ro_trung_binh\): src\/luu\/kho\.mjs/);
});

test('what each level goes through, and the next thing to do: low slices wait to be measured together, medium and high are measured alone, high is graded alone, level 1 checks every slice', () => {
  assert.deepEqual(chuoiGoi('thap', 'theo-rui-ro'), { qa: 'gop', cham: false });
  assert.deepEqual(chuoiGoi('trung-binh', 'theo-rui-ro'), { qa: 'tung-goi', cham: false });
  assert.deepEqual(chuoiGoi('cao', 'theo-rui-ro'), { qa: 'tung-goi', cham: true });
  for (const muc of ['thap', 'trung-binh', 'cao']) assert.deepEqual(chuoiGoi(muc, 'day-du'), { qa: 'tung-goi', cham: true });

  const viec = { ma: 'V', ac: [] };
  for (const [ma, ruiRo] of [['1', 'thap'], ['2', 'thap'], ['3', 'thap'], ['4', 'thap'], ['5', 'trung-binh']]) themGoi(viec, { ma, ac: ['AC-01'], ruiRo });
  const dat = (ma, trang_thai, rui_ro) => Object.assign(viec.goi.find((g) => g.ma === ma), { trang_thai, ...(rui_ro ? { rui_ro } : {}) });
  assert.deepEqual(viecGoiTiep(viec, 'theo-rui-ro'), { vai: 'dev', lenh: 'bat-dau', goi: ['1'] });
  dat('1', 'cho-qa', 'thap');
  // Slice 2 is planned low too: build it before measuring 1
  assert.deepEqual(viecGoiTiep(viec, 'theo-rui-ro'), { vai: 'dev', lenh: 'bat-dau', goi: ['2'] });
  assert.deepEqual(viecGoiTiep(viec, 'day-du'), { vai: 'qa', lenh: 'qa', goi: ['1'] });
  dat('2', 'cho-qa', 'thap');
  dat('3', 'cho-qa', 'thap');
  // Three low slices wait: measure them together, before slice 4 is started
  assert.deepEqual(viecGoiTiep(viec, 'theo-rui-ro'), { vai: 'qa', lenh: 'qa', goi: ['1', '2', '3'] });
  for (const m of ['1', '2', '3']) dat(m, 'xong');
  dat('4', 'cho-qa', 'thap');
  // The next slice is planned medium: measure the low one now
  assert.deepEqual(viecGoiTiep(viec, 'theo-rui-ro'), { vai: 'qa', lenh: 'qa', goi: ['4'] });
  dat('4', 'xong');
  dat('5', 'dang-xay');
  assert.deepEqual(viecGoiTiep(viec, 'theo-rui-ro'), { vai: 'dev', lenh: 'xong', goi: ['5'] });
  dat('5', 'cho-cham', 'cao');
  assert.deepEqual(viecGoiTiep(viec, 'theo-rui-ro'), { vai: 'reviewer', lenh: 'cham', goi: ['5'] });
  dat('5', 'xong');
  assert.equal(viecGoiTiep(viec, 'theo-rui-ro'), null);
  assert.equal(viecGoiTiep({ ma: 'V' }, 'theo-rui-ro'), null);
});

test('the slice list: codes, criteria from the work item list, planned risk; changed only before the build is done', () => {
  voiDuAn(THEO_RUI_RO, ({ goc }) => {
    denXay(goc, [['1', ['AC-01'], 'thap']]);
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'them', { goi: ['1'], ac: ['AC-02'], ruiRo: 'thap' }), /already has slice 1/);
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'them', { goi: ['2'], ac: ['AC-02'], ruiRo: 'low' }), /must be one of: thap, trung-binh, cao/);
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'them', { goi: ['2'], ac: ['AC-09'], ruiRo: 'thap' }), /AC-09 are not in the criteria list of VIEC-001/);
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'them', { goi: ['2'], ac: [], ruiRo: 'thap' }), /needs its criteria/);
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'them', { goi: ['a b'], ac: ['AC-02'], ruiRo: 'thap' }), /is not a slice code/);
    lenhGoi(goc, 'VIEC-001', 'them', { goi: ['2'], ac: ['AC-02'], ruiRo: 'cao', tieuDe: 'Payment' });
    lenhGoi(goc, 'VIEC-001', 'bo', { goi: ['2'] });
    assert.deepEqual(trangThaiGoi(goc), { 1: 'cho' });
    // The build step cannot be marked done while a slice is open
    assert.throws(() => capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong', boQuaRunner: 'test' }), /still open: 1/);
    assert.equal(docViec(goc, 'VIEC-001').tran_goi.tep, 10);
  });
});

test('slices on a real repo with verification by risk: two low slices measured together, a high slice red then green, graded alone, sent back once; the build is done with the last slice', () => {
  voiDuAn(THEO_RUI_RO, (duAn) => {
    const { goc, ghi, commit, chay } = duAn;
    denXay(goc, [['1', ['AC-01'], 'thap'], ['2', ['AC-02'], 'thap'], ['3', ['AC-03', 'AC-04'], 'thap']]);
    assert.deepEqual(tiepTheo(goc, 'VIEC-001').buoc.ten, 'xay');
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'bat-dau', { goi: ['2'] }), /slice 2 is not next: the Dev starts slice 1/);

    // Slice 1: refused without a Dev run, refused without a commit, green gate: waits for QA
    lenhGoi(goc, 'VIEC-001', 'bat-dau', { goi: ['1'] });
    assert.equal(docViec(goc, 'VIEC-001').cac_buoc.find((b) => b.ten === 'xay').trang_thai, 'dang-lam');
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['1'], chayCong: congXanh }), /has not run dev for slice\(s\) 1/);
    chay('dev');
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['1'], chayCong: congXanh }), /slice 1 has no commit since it started/);
    ghi('src/a.mjs', 'export const a = 2;\n');
    commit('Slice 1');
    ghi('src/app.mjs', 'export const a = 3;\n');
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['1'], chayCong: congXanh }), /not committed: src\/app\.mjs/);
    commit('Slice 1 more');
    const r1 = lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['1'], chayCong: congXanh }).ra;
    assert.equal(r1.ket_qua, 'xanh');
    assert.equal(r1.ruiRo.muc, 'thap');
    assert.match(readFileSync(join(goc, '.harness/viec/VIEC-001/giao/goi-1.txt'), 'utf8'), /full gate green[\s\S]*Risk thap: 2 file\(s\)/);

    // Slice 2 is planned low: the Dev builds it before QA measures 1
    assert.deepEqual(viecGoiTiep(docViec(goc, 'VIEC-001'), 'theo-rui-ro'), { vai: 'dev', lenh: 'bat-dau', goi: ['2'] });
    xayGoi(duAn, '2', { 'src/b.mjs': 'export const b = 1;\n' });
    // Slice 3 is planned low too, but its diff touches a high-risk file: it is graded alone
    xayGoi(duAn, '3', { 'src/thanh-toan/tra.mjs': 'export const tra = 1;\n' }, { chayCong: congDo });
    let v = docViec(goc, 'VIEC-001');
    assert.equal(v.goi[2].trang_thai, 'dang-xay');
    assert.deepEqual(v.su_kien.filter((s) => s.loai === 'vong-sua').map((s) => `${s.lat}:${s.ket_qua}`), ['3:do']);
    // The red gate sends the slice back: a new Dev run is needed
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['3'], chayCong: congXanh }), /has not run dev/);
    chay('dev');
    assert.equal(lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['3'], chayCong: congXanh }).ra.ruiRo.muc, 'cao');
    v = docViec(goc, 'VIEC-001');
    assert.deepEqual(v.su_kien.filter((s) => s.loai === 'vong-sua').map((s) => `${s.lat}:${s.ket_qua}`), ['3:do', '3:xanh']);
    assert.equal(v.goi[2].rui_ro, 'cao');
    assert.equal(v.goi[2].rui_ro_ke_hoach, 'thap');

    // QA: the high slice alone first (a group with it is refused), then the two low ones together
    assert.deepEqual(viecGoiTiep(v, 'theo-rui-ro'), { vai: 'qa', lenh: 'qa', goi: ['3'] });
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['3'] }), /has not run qa/);
    chay('qa');
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['1', '3'] }), /at most 3 low slices/);
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['3'] }), /manifest\.json has no QA result for AC-03, AC-04/);
    ghiManifest(ghi, { 'AC-03': 'dat', 'AC-04': 'chua-chung-minh' });
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['3'] }), /QA left AC-04 unproven/);
    ghiManifest(ghi, { 'AC-01': 'dat', 'AC-02': 'dat', 'AC-03': 'dat', 'AC-04': 'dat' });
    lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['3'] });
    assert.equal(trangThaiGoi(goc)['3'], 'cho-cham');
    // The Reviewer: Fail sends it to the Dev, then Unproven back to QA, then Pass
    chay('reviewer');
    ghiDanhGia(ghi, { 'AC-03': 'dat', 'AC-04': 'chua-dat' });
    assert.equal(lenhGoi(goc, 'VIEC-001', 'cham', { goi: ['3'] }).ra.ket_qua, 'chua-dat');
    assert.equal(trangThaiGoi(goc)['3'], 'dang-xay');
    chay('dev');
    lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['3'], chayCong: congXanh });
    chay('qa');
    lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['3'] });
    chay('reviewer');
    ghiDanhGia(ghi, { 'AC-03': 'dat', 'AC-04': 'chua-chung-minh' });
    assert.equal(lenhGoi(goc, 'VIEC-001', 'cham', { goi: ['3'] }).ra.ket_qua, 'chua-chung-minh');
    assert.equal(trangThaiGoi(goc)['3'], 'cho-qa');
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['3'] }), /has not run qa/);
    chay('qa');
    lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['3'] });
    chay('reviewer');
    ghiDanhGia(ghi, { 'AC-03': 'dat', 'AC-04': 'dat' });
    lenhGoi(goc, 'VIEC-001', 'cham', { goi: ['3'] });

    assert.deepEqual(viecGoiTiep(docViec(goc, 'VIEC-001'), 'theo-rui-ro'), { vai: 'qa', lenh: 'qa', goi: ['1', '2'] });
    chay('qa');
    const qa = lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['1', '2'] }).ra;
    assert.deepEqual(qa.map((r) => r.trang_thai), ['xong', 'xong']);
    v = docViec(goc, 'VIEC-001');
    assert.deepEqual(trangThaiGoi(goc), { 1: 'xong', 2: 'xong', 3: 'xong' });
    assert.equal(v.cac_buoc.find((b) => b.ten === 'xay').trang_thai, 'xong');
    assert.equal(tiepTheo(goc, 'VIEC-001').buoc.ten, 'kiem-chung');
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'them', { goi: ['4'], ac: ['AC-01'], ruiRo: 'thap' }), /already done/);
    // The Reviewer graded only the high slice (three rounds); the low slices wait for the grading at the end
    assert.deepEqual(v.su_kien.filter((s) => s.loai === 'goi' && s.buoc === 'cham').map((s) => s.goi), ['3', '3', '3']);
  });
});

test('level 1 (day-du) checks every slice alone, and lowering the switch reaches an open work item at once', () => {
  voiDuAn({ rui_ro_cao: [] }, (duAn) => {
    const { goc, ghi, chay } = duAn;
    denXay(goc, [['1', ['AC-01'], 'thap'], ['2', ['AC-02'], 'thap']]);
    xayGoi(duAn, '1', { 'src/a.mjs': 'export const a = 2;\n' });
    assert.deepEqual(viecGoiTiep(docViec(goc, 'VIEC-001'), 'day-du'), { vai: 'qa', lenh: 'qa', goi: ['1'] });
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'bat-dau', { goi: ['2'] }), /QA measures slice\(s\) 1/);
    chay('qa');
    ghiManifest(ghi, { 'AC-01': 'dat' });
    lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['1'] });
    assert.equal(trangThaiGoi(goc)['1'], 'cho-cham');
  });
  voiDuAn(THEO_RUI_RO, (duAn) => {
    const { goc, ghi, chay } = duAn;
    denXay(goc, [['1', ['AC-01'], 'thap']]);
    xayGoi(duAn, '1', { 'src/a.mjs': 'export const a = 2;\n' });
    // The PO lowers kiem_chung: the low slice now goes to the Reviewer as well
    ghi('.harness/config.json', JSON.stringify({ ...THEO_RUI_RO, tu_chu: { kiem_chung: 'day-du' } }));
    chay('qa');
    ghiManifest(ghi, { 'AC-01': 'dat' });
    lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['1'] });
    assert.equal(trangThaiGoi(goc)['1'], 'cho-cham');
  });
});

test('C6-2 and the CLI: after a lost session `tiep` still names the next slice from the files; harness-only events are refused; a work item without slices runs as before', () => {
  voiDuAn(THEO_RUI_RO, (duAn) => {
    const { goc } = duAn;
    const cli = (...a) => spawnSync(process.execPath, [VIEC_JS, ...a, '--goc', goc], { encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });
    denXay(goc, [['1', ['AC-01'], 'thap'], ['2', ['AC-02'], 'cao']]);
    xayGoi(duAn, '1', { 'src/a.mjs': 'export const a = 2;\n' });
    const r = cli('tiep', '--ma', 'VIEC-001');
    assert.equal(r.status, 0, r.stderr);
    const dong = JSON.parse(r.stdout.trim().split('\n').at(-1));
    assert.equal(dong.ten, 'xay');
    assert.deepEqual(dong.goi, { vai: 'qa', lenh: 'qa', goi: ['1'] });
    assert.match(r.stderr, /viec\.mjs goi qa --ma VIEC-001 --goi 1/);
    const xem = cli('goi', 'xem', '--ma', 'VIEC-001');
    assert.equal(xem.status, 0, xem.stderr);
    assert.match(xem.stdout, /Q 1 \[waiting for QA\] thap; AC-01; QA with other low slices/);
    assert.match(xem.stdout, /· 2 \[not started\] planned cao; AC-02; QA on its own, Reviewer on its own/);
    assert.match(sinhKhoi(goc), /\*\*Slices\*\* \(verification theo-rui-ro\):\n- Q 1/);
    const sk = cli('su-kien', '--ma', 'VIEC-001', '--loai', 'goi');
    assert.equal(sk.status, 1);
    assert.match(sk.stderr, /written by the harness only/);

    taoViec(goc, { ma: 'VIEC-002', lan: 'sua-loi', tieuDe: 'Fix', dieuKien: 'XK-1' });
    capNhatBuoc(goc, 'VIEC-002', { ten: 'y-tuong', trangThai: 'xong' });
    const cu = cli('tiep', '--ma', 'VIEC-002');
    assert.equal(JSON.parse(cu.stdout.trim().split('\n').at(-1)).goi, undefined);
    duAn.chay('dev', 'VIEC-002');
    assert.equal(capNhatBuoc(goc, 'VIEC-002', { ten: 'xay', trangThai: 'xong' }).cac_buoc[1].trang_thai, 'xong');
  });
});

test('parallel runs (batch 7a): the Reviewer may grade one slice while the Dev builds the next; QA never runs next to anyone', () => {
  const g = (ma, trang_thai, them = {}) => ({ ma, ac: [`AC-${ma}`], rui_ro_ke_hoach: 'cao', trang_thai, ...them });
  assert.deepEqual(viecGoiTiep({ goi: [g('1', 'cho-cham'), g('2', 'cho')] }, 'day-du'), { vai: 'reviewer', lenh: 'cham', goi: ['1'], cung_luc: [{ vai: 'dev', lenh: 'bat-dau', goi: ['2'] }] });
  assert.deepEqual(viecGoiTiep({ goi: [g('1', 'cho-cham'), g('2', 'dang-xay')] }, 'day-du'), { vai: 'dev', lenh: 'xong', goi: ['2'], cung_luc: [{ vai: 'reviewer', lenh: 'cham', goi: ['1'] }] });
  // QA waiting: QA first and alone; the Reviewer's slice does not run next to QA
  assert.deepEqual(viecGoiTiep({ goi: [g('1', 'cho-qa'), g('2', 'cho')] }, 'day-du'), { vai: 'qa', lenh: 'qa', goi: ['1'] });
  assert.deepEqual(viecGoiTiep({ goi: [g('1', 'cho-cham'), g('2', 'cho-qa')] }, 'day-du'), { vai: 'reviewer', lenh: 'cham', goi: ['1'] });
  // A slice sent back comes before QA and before any new slice
  assert.deepEqual(viecGoiTiep({ goi: [g('1', 'cho-sua'), g('2', 'cho-qa'), g('3', 'cho')] }, 'day-du'), { vai: 'dev', lenh: 'bat-dau', goi: ['1'] });

  voiDuAn({}, (duAn) => {
    const { goc, ghi, commit, chay } = duAn;
    const cli = (...a) => spawnSync(process.execPath, [VIEC_JS, ...a, '--goc', goc], { encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });
    denXay(goc, [['1', ['AC-01'], 'cao'], ['2', ['AC-02'], 'cao']]);
    xayGoi(duAn, '1', { 'src/a.mjs': 'export const a = 2;\n' });
    ghiManifest(ghi, { 'AC-01': 'dat' });
    chay('qa');
    lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['1'] });
    // tiep names what may run at once, and says how the switch decides (level 1: ask the PO, then --song-song)
    const r = cli('tiep', '--ma', 'VIEC-001');
    assert.equal(r.status, 0, r.stderr);
    const dong = JSON.parse(r.stdout.trim().split('\n').at(-1));
    assert.deepEqual(dong.goi, { vai: 'reviewer', lenh: 'cham', goi: ['1'], cung_luc: [{ vai: 'dev', lenh: 'bat-dau', goi: ['2'] }] });
    assert.deepEqual(dong.cung_luc, [{ vai: 'dev', lenh: 'bat-dau', goi: ['2'] }]);
    assert.match(r.stderr, /may run at the same time as the next step: the Dev starts slice 2\. song_song is nguoi-duyet: ask the PO first/);
    assert.match(cli('goi', 'xem', '--ma', 'VIEC-001').stdout, /Next: the Reviewer grades slice 1.*\n {2}At the same time: the Dev starts slice 2\./);
    // The Dev starts slice 2 while the Reviewer grades slice 1, which fails: slice 1 waits for the Dev (one slice built at a time)
    const head2 = duAn.git('rev-parse', 'HEAD').stdout.trim();
    lenhGoi(goc, 'VIEC-001', 'bat-dau', { goi: ['2'] });
    ghiDanhGia(ghi, { 'AC-01': 'chua-dat' });
    chay('reviewer');
    assert.equal(lenhGoi(goc, 'VIEC-001', 'cham', { goi: ['1'] }).ra.trang_thai, 'cho-sua');
    assert.deepEqual(trangThaiGoi(goc), { 1: 'cho-sua', 2: 'dang-xay' });
    assert.match(cli('goi', 'xem', '--ma', 'VIEC-001').stdout, /↺ 1 \[sent back, waiting for the Dev\]/);
    ghi('src/b.mjs', 'export const b = 1;\n');
    commit('Slice 2');
    chay('dev');
    lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['2'], chayCong: congXanh });
    // Slice 1 is taken up again before QA measures slice 2; its diff still starts where it first started
    assert.deepEqual(viecGoiTiep(docViec(goc, 'VIEC-001'), 'day-du'), { vai: 'dev', lenh: 'bat-dau', goi: ['1'] });
    const truoc = docViec(goc, 'VIEC-001').goi[0].commit_truoc;
    lenhGoi(goc, 'VIEC-001', 'bat-dau', { goi: ['1'] });
    const g1 = docViec(goc, 'VIEC-001').goi[0];
    assert.equal(g1.trang_thai, 'dang-xay');
    assert.equal(g1.commit_truoc, truoc);
    assert.notEqual(g1.commit_truoc, head2);
    // The Dev run that fixed it must come after it was taken up again (C6-4)
    ghi('src/a.mjs', 'export const a = 3;\n');
    commit('Fix slice 1');
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['1'], chayCong: congXanh }), /not run through the runner|runner/);
    chay('dev');
    assert.equal(lenhGoi(goc, 'VIEC-001', 'xong', { goi: ['1'], chayCong: congXanh }).ra.ket_qua, 'xanh');
  });
});

test('acceptance in waves (batch 7): slices grouped into waves, a report per wave, the PO\'s verdict per wave; the final report lists them', () => {
  voiDuAn({}, (duAn) => {
    const { goc, ghi, chay } = duAn;
    const cli = (...a) => spawnSync(process.execPath, [VIEC_JS, ...a, '--goc', goc], { encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });
    // More than 30 criteria: tao warns, and so does ac
    const tao = cli('tao', '--ma', 'VIEC-009', '--lan', 'tinh-nang', '--tieu-de', 'Big', '--ac', 'AC-01..AC-31', '--dieu-kien', 'all');
    assert.equal(tao.status, 0, tao.stderr);
    assert.match(tao.stderr, /VIEC-009 has 31 criteria, more than 30: .*group the slices into waves \(goi them --dot n\)/);
    assert.match(cli('ac', '--ma', 'VIEC-009', '--them', 'AC-32').stderr, /32 criteria, more than 30/);
    assert.doesNotMatch(cli('ac', '--ma', 'VIEC-009', '--bo', 'AC-02..AC-32').stderr, /more than 30/);

    taoViec(goc, { ma: 'VIEC-001', lan: 'tinh-nang', tieuDe: 'Feature', ac: ['AC-01', 'AC-02'], dieuKien: 'AC-01..AC-02 Pass' });
    for (const ten of ['y-tuong', 'dac-ta', 'kien-truc']) capNhatBuoc(goc, 'VIEC-001', { ten, trangThai: 'xong', boQuaRunner: 'test' });
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'them', { goi: ['1'], ac: ['AC-01'], ruiRo: 'thap', dot: 0 }), /The wave must be a whole number from 1/);
    lenhGoi(goc, 'VIEC-001', 'them', { goi: ['1'], ac: ['AC-01'], ruiRo: 'thap', dot: 1 });
    lenhGoi(goc, 'VIEC-001', 'them', { goi: ['2'], ac: ['AC-02'], ruiRo: 'thap', dot: 2 });
    assert.match(cli('goi', 'xem', '--ma', 'VIEC-001').stdout, /· 1 \[not started\] wave 1; planned thap/);
    assert.throws(() => lapPhieu({ goc, ma: 'VIEC-001', dot: 1 }), /Wave 1 of VIEC-001 still has slices that are not done: 1 \(cho\)/);
    assert.throws(() => lapPhieu({ goc, ma: 'VIEC-001', dot: 3 }), /VIEC-001 has no wave 3 \(waves: 1, 2\)/);
    // Wave 1 through the Dev, QA and the Reviewer (level 1)
    xayGoi(duAn, '1', { 'src/a.mjs': 'export const a = 2;\n' });
    ghiManifest(ghi, { 'AC-01': 'dat' });
    chay('qa');
    lenhGoi(goc, 'VIEC-001', 'qa', { goi: ['1'] });
    ghiDanhGia(ghi, { 'AC-01': 'dat' });
    chay('reviewer');
    lenhGoi(goc, 'VIEC-001', 'cham', { goi: ['1'] });
    assert.match(cli('tiep', '--ma', 'VIEC-001').stderr, /every slice of wave 1 is done and the PO has not accepted it yet \(AC-01\)/);
    assert.throws(() => ghiNghiemThuDot(goc, 'VIEC-001', 1, { nguoi: 'PO', ketLuan: 'chap-nhan' }), /Wave 1 of VIEC-001 has no report yet/);
    const p = lapPhieu({ goc, ma: 'VIEC-001', dot: 1 });
    assert.deepEqual(p.tieu_chi.map((x) => x.ma), ['AC-01']);
    const thuMuc = join(goc, '.harness', 'viec', 'VIEC-001', 'dot-1');
    assert.match(readFileSync(join(thuMuc, 'phieu.md'), 'utf8'), /^# Acceptance report VIEC-001, wave 1\n<!-- ket_luan: [A-Z-]+ -->\n\nFeature\n\nWave 1: slices 1\./);
    assert.match(readFileSync(join(thuMuc, 'phieu.html'), 'utf8'), /<title>Acceptance report VIEC-001, wave 1<\/title>/);
    const anh = readFileSync(join(thuMuc, 'manifest.json'), 'utf8');
    assert.equal(anh, readFileSync(join(goc, '.harness', 'viec', 'VIEC-001', 'manifest.json'), 'utf8'), 'the snapshot is the manifest at that moment');
    // The verdict: only the wave's criteria; recorded per wave, the work item itself is not accepted
    assert.throws(() => ghiNghiemThuDot(goc, 'VIEC-001', 1, { nguoi: 'PO', ketLuan: 'chap-nhan', tieuChi: { 'AC-02': { ket_qua: 'dat', cach: 'eye' } } }), /AC-02: not criteria of wave 1 \(AC-01\)/);
    const nt = cli('nghiem-thu', '--ma', 'VIEC-001', '--dot', '1', '--ket-luan', 'chap-nhan');
    assert.equal(nt.status, 0, nt.stderr);
    assert.match(nt.stdout, /Recorded the PO's verdict on wave 1 of VIEC-001: chap-nhan/);
    const viec = docViec(goc, 'VIEC-001');
    assert.equal(viec.nghiem_thu_dot[1].ket_luan, 'chap-nhan');
    assert.deepEqual(viec.nghiem_thu_dot[1].ac, ['AC-01']);
    assert.equal(viec.nghiem_thu, undefined);
    assert.throws(() => lenhGoi(goc, 'VIEC-001', 'them', { goi: ['3'], ac: ['AC-02'], ruiRo: 'thap', dot: 1 }), /Wave 1 of VIEC-001 has already been accepted/);
    // Drawn again after the verdict: the snapshot is not written again, whatever the manifest holds now
    ghiManifest(ghi, { 'AC-01': 'dat', 'AC-02': 'dat' });
    lapPhieu({ goc, ma: 'VIEC-001', dot: 1, lapLai: true });
    assert.equal(readFileSync(join(thuMuc, 'manifest.json'), 'utf8'), anh);
    assert.match(readFileSync(join(thuMuc, 'phieu.md'), 'utf8'), /PO: accept/);
    // The final report covers every criterion and lists the waves
    const cuoi = lapPhieu({ goc, ma: 'VIEC-001' });
    assert.deepEqual(cuoi.tieu_chi.map((x) => x.ma), ['AC-01', 'AC-02']);
    assert.deepEqual(cuoi.dot_nghiem_thu.map((d) => [d.dot, d.goi, d.ac]), [['1', '1', 'AC-01'], ['2', '2', 'AC-02']]);
    assert.match(cuoi.dot_nghiem_thu[0].nghiem_thu, /^PO: accept/);
    assert.equal(cuoi.dot_nghiem_thu[1].nghiem_thu, 'being built');
    assert.match(readFileSync(join(goc, '.harness', 'viec', 'VIEC-001', 'phieu.md'), 'utf8'), /## Waves \(accepted one by one\)\n\n\| Wave \| Slices \| AC \| PO's verdict \|/);
  });
});
