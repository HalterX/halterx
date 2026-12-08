// Tests of the fast lane that completes by itself (spec 7.2, C6, criterion C6-7; aspect lan_nhanh of section 7.3): the steps a
// work item gets from the switch, the risk screen, the machine check (sent back, escalated, passed), escalation keeping
// the steps already done, lowering the switch, the review afterwards in batches, what acceptance refuses, the batch
// report, and carrying on from the files after a lost session (C6-2). The red-then-green proof itself: core/review/do-xanh.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { choSoat, ghiSoat, inChoSoat, kiemMay } from './lan-nhanh.mjs';
import { docDiff, sangLanNhanh, thuVienDoi } from './rui-ro.mjs';
import { capNhatBuoc, docViec, ghiNghiemThu, ghiSuKien, nghiemThuNhieu, taoViec, taoViecTuYeuCau, tiepTheo } from './viec.mjs';
import { inHaMuc } from './ha-muc.mjs';
import { docTuChu } from './tu-chu.mjs';
import { docCauHinh } from './tu-dung.mjs';
import { lapPhieuLo, viecChoNghiemThuLo } from '../review/lap-phieu.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

process.env.HALTER_LANG = 'en';
const VIEC_JS = join(dirname(fileURLToPath(import.meta.url)), 'viec.mjs');
const NHANH = { tu_chu: { lan_nhanh: 'tu-hoan-thanh' } };
const DAU_TEST = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n";
const ten = (v) => v.cac_buoc.map((b) => b.ten);
const trangThai = (v) => v.cac_buoc.map((b) => `${b.ten}:${b.trang_thai}`);

/** A git project with the given config, committed once; fn gets helpers. */
function voiDuAn(cauHinh, fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-lan-nhanh-'));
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
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'core.autocrlf', 'false');
    ghi('CLAUDE.md', '# Test project\n');
    ghi('.harness/config.json', JSON.stringify(cauHinh));
    ghi('src/tinh.mjs', 'export const cong = (a, b) => a - b;\n');
    commit('Start');
    return fn({ goc, git, ghi, commit });
  } finally {
    xoaThuMucTam(goc);
  }
}

const congXanh = () => ({ xanh: true, giay: 1, cuoi: 'gate green' });
const congDo = () => ({ xanh: false, giay: 1, cuoi: 'gate red' });
/** A stand-in for the proof: red then green whenever the work item changed a test. */
const doXanhGia = (ketQua = 'dat') => ({ tepTest }) => ({ ket_qua: tepTest.length ? ketQua : 'khong-co-test', tep: tepTest, ly_do: '', giay: 0 });

/** Creates a fast-lane work item and walks it to the machine check: idea done, the Dev ran and committed `them` files. */
function denKiemMay({ goc, ghi, commit }, ma, { lan = 'sua-loi', them = { 'src/tinh.mjs': 'export const cong = (a, b) => a + b;\n', 'tests/tinh.test.mjs': `${DAU_TEST}test('x', () => assert.ok(true));\n` }, ac = ['XK-1'] } = {}) {
  taoViec(goc, { ma, lan, tieuDe: `Fix ${ma}`, ac, dieuKien: 'XK-1: adding works' });
  capNhatBuoc(goc, ma, { ten: 'y-tuong', trangThai: 'xong' });
  for (const [p, s] of Object.entries(them)) ghi(p, s);
  ghiSuKien(goc, ma, { loai: 'agent-xong', agent: 'dev', ok: true, nhat_ky: `nk/${ma}-dev.jsonl` });
  capNhatBuoc(goc, ma, { ten: 'xay', trangThai: 'xong' });
  commit(`Fix ${ma}`);
}

test('the switch decides the steps: a bug fix or tweak created with lan_nhanh at tu-hoan-thanh completes by itself; other lanes, and level 1, keep their chain', () => {
  voiDuAn({}, ({ goc }) => {
    const v = taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix', dieuKien: 'XK-1' });
    assert.deepEqual(ten(v), ['y-tuong', 'xay', 'kiem-chung', 'cham', 'nghiem-thu', 'phat-hanh', 'hoc']);
    assert.equal(v.chuoi, undefined);
    assert.equal(v.tu_chu.lan_nhanh, 'nguoi-nghiem-thu');
  });
  voiDuAn({ ...NHANH, tu_chu: { ...NHANH.tu_chu, lan_nhanh_tran_tep: 3 } }, ({ goc }) => {
    const v = taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix', dieuKien: 'XK-1' });
    assert.deepEqual(ten(v), ['y-tuong', 'xay', 'kiem-may', 'phat-hanh', 'soat-sau']);
    assert.equal(v.chuoi, 'lan-nhanh');
    assert.deepEqual(v.tran_lan_nhanh, { tep: 3, dong: 200 });
    assert.deepEqual(v.cac_buoc.find((b) => b.ten === 'kiem-may').agent, 'may');
    assert.deepEqual(ten(taoViec(goc, { ma: 'VIEC-002', lan: 'chinh-nho', tieuDe: 'Tweak', dieuKien: 'XK-1', canAnh: true })), ['y-tuong', 'xay', 'chup-anh', 'kiem-may', 'phat-hanh', 'soat-sau']);
    assert.deepEqual(ten(taoViec(goc, { ma: 'VIEC-003', lan: 'tinh-nang', tieuDe: 'Feature', dieuKien: 'AC' })), ['y-tuong', 'dac-ta', 'kien-truc', 'xay', 'kiem-chung', 'cham', 'nghiem-thu', 'phat-hanh', 'hoc']);
    assert.match(readFileSync(join(goc, '.harness/viec/VIEC-001/nhat-ky.md'), 'utf8'), /Fast lane, completes by itself[^\n]*kiem-may[^\n]*Ceilings: 3 files, 200 lines/);
  });
  // Level 2 turns it on too; a request about something on screen gets QA images before and after
  voiDuAn({ muc_tu_chu: 2 }, ({ goc, ghi }) => {
    ghi('docs/yeu-cau/YC-001.md', '# The tray icon is cut off\nWant: the tray icon is broken since the update, fix it\n');
    const v = taoViecTuYeuCau(goc, { tepYc: join(goc, 'docs/yeu-cau/YC-001.md'), ma: 'VIEC-001', tieuDe: 'Icon', dieuKien: 'XK-1' });
    assert.equal(v.lan, 'sua-loi');
    assert.deepEqual(ten(v), ['y-tuong', 'xay', 'chup-anh', 'kiem-may', 'phat-hanh', 'soat-sau']);
    assert.match(readFileSync(join(goc, '.harness/viec/VIEC-001/nhat-ky.md'), 'utf8'), /on screen \("tray", "cut off"\)/);
  });
});

test('risk screen: a small change passes; high-risk files, too many files or lines outside tests, dependencies, resources and always-stop questions escalate, each with its reason', () => {
  const tep = (n, dong = 1, dau = 'src/f') => Array.from({ length: n }, (_, i) => ({ tep: `${dau}${i}.mjs`, them: dong, xoa: 0 }));
  const sang = (them) => sangLanNhanh({ cauHinh: { rui_ro_cao: ['src/thanh-toan/**'] }, ...them });
  assert.deepEqual(sang({ doi: tep(8, 25) }), { qua: true, ly_do: [], so_tep: 8, so_dong: 200, rui_ro_cao: [], thu_vien: [] });
  // Tests and .harness/ do not count
  assert.equal(sang({ doi: [...tep(2), { tep: 'tests/a.test.mjs', them: 900, xoa: 0 }, { tep: 'src/b.spec.ts', them: 300, xoa: 0 }, { tep: '.harness/viec/V/x.md', them: 50, xoa: 0 }] }).qua, true);
  const khong = [
    [{ doi: tep(9) }, /changes 9 files outside tests, more than 8/],
    [{ doi: [{ tep: 'src/a.mjs', them: 150, xoa: 51 }] }, /changes 201 lines outside tests, more than 200/],
    [{ doi: [{ tep: 'src/thanh-toan/the.mjs', them: 1, xoa: 0 }] }, /high-risk file \(rui_ro_cao\): src\/thanh-toan\/the\.mjs/],
    [{ doi: tep(1), thuVien: ['package-lock.json'] }, /changes dependencies: package-lock\.json/],
    [{ doi: tep(1), suKien: [{ loai: 'can-tai-nguyen', mo_ta: 'an API key' }] }, /needs real resources/],
    [{ doi: tep(1), suKien: [{ loai: 'cau-hoi', id: 'Q-1', noi_dung: 'Which price?', loai_cau: 'tien' }] }, /question about money[^:]*: Q-1/],
    [{ doi: tep(1), suKien: [{ loai: 'cau-hoi', id: 'Q-2', noi_dung: 'Keep the password field?', loai_cau: 'giao-dien', tam: true }] }, /: Q-2/],
    [{ doi: tep(3), tran: { tep: 2, dong: 200 } }, /more than 2/],
  ];
  for (const [them, mau] of khong) {
    const kq = sang(them);
    assert.equal(kq.qua, false, JSON.stringify(them));
    assert.match(kq.ly_do.join('\n'), mau);
  }
  // A question an experiment answers, or an ordinary easy question, does not escalate
  assert.equal(sang({ doi: tep(1), suKien: [{ loai: 'cau-hoi', noi_dung: 'Does the payment page load?', thu_nghiem_duoc: true }, { loai: 'cau-hoi', noi_dung: 'Grey or blue?', loai_cau: 'giao-dien', tam: true }] }).qua, true);
});

test('dependencies are read from the diff: a lock file, a requirements file or a dependency section counts; a version bump or a script does not', () => {
  voiDuAn({}, ({ goc, ghi, commit }) => {
    ghi('package.json', JSON.stringify({ name: 'x', version: '1.0.0', scripts: { test: 'node --test' }, dependencies: { a: '1' } }, null, 2));
    ghi('pyproject.toml', '[project]\nname = "x"\nversion = "1"\n[project.dependencies]\nrequests = "2"\n');
    const goc0 = commit('Manifests');
    ghi('package.json', JSON.stringify({ name: 'x', version: '1.0.1', scripts: { test: 'node --test --x' }, dependencies: { a: '1' } }, null, 2));
    ghi('pyproject.toml', '[project]\nname = "x"\nversion = "2"\n[project.dependencies]\nrequests = "2"\n');
    const goc1 = commit('Version bump');
    assert.deepEqual(thuVienDoi(goc, goc0, goc1, docDiff(goc, goc0, goc1)), []);
    ghi('package.json', JSON.stringify({ name: 'x', version: '1.0.1', scripts: { test: 'node --test --x' }, dependencies: { a: '1', b: '2' } }, null, 2));
    ghi('pyproject.toml', '[project]\nname = "x"\nversion = "2"\n[project.dependencies]\nrequests = "3"\n');
    ghi('package-lock.json', '{}\n');
    ghi('requirements-dev.txt', 'pytest\n');
    const goc2 = commit('Dependencies');
    const doi = docDiff(goc, goc1, goc2);
    assert.deepEqual(doi.map((d) => d.tep).sort(), ['package-lock.json', 'package.json', 'pyproject.toml', 'requirements-dev.txt']);
    assert.deepEqual(thuVienDoi(goc, goc1, goc2, doi).sort(), ['package-lock.json', 'package.json', 'pyproject.toml', 'requirements-dev.txt']);
  });
});

test('machine check: passed goes on to the release; a red gate or a test not red before the fix reopens the build for a new Dev run; the round counts', () => {
  voiDuAn(NHANH, (duAn) => {
    const { goc, ghi } = duAn;
    taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix', dieuKien: 'XK-1' });
    assert.throws(() => kiemMay(goc, 'VIEC-001', { chayCong: congXanh }), /next step of VIEC-001 is y-tuong/);
    capNhatBuoc(goc, 'VIEC-001', { ten: 'y-tuong', trangThai: 'xong' });
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-xong', agent: 'dev', ok: true, nhat_ky: 'nk/1.jsonl' });
    capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong' });
    assert.throws(() => kiemMay(goc, 'VIEC-001', { chayCong: congXanh }), /nothing committed since the work item started/);
    ghi('src/tinh.mjs', 'export const cong = (a, b) => a + b;\n');
    duAn.commit('Fix without its test yet');
    ghi('src/tinh.mjs', 'export const cong = (a, b) => b + a;\n');
    assert.throws(() => kiemMay(goc, 'VIEC-001', { chayCong: congXanh }), /Changes not committed: src\/tinh\.mjs/);
    ghi('tests/tinh.test.mjs', `${DAU_TEST}test('x', () => assert.ok(true));\n`);
    duAn.commit('Test');

    // A red gate: back to the Dev
    let kq = kiemMay(goc, 'VIEC-001', { chayCong: congDo, doXanh: doXanhGia() });
    assert.equal(kq.ket_qua, 'sua-tiep');
    let v = docViec(goc, 'VIEC-001');
    assert.deepEqual(trangThai(v).slice(0, 3), ['y-tuong:xong', 'xay:cho', 'kiem-may:cho']);
    assert.ok(v.cac_buoc[1].mo_lai_luc);
    assert.match(v.cac_buoc[1].ghi_chu, /the full gate is red.*giao\/kiem-may\.txt/);
    assert.match(readFileSync(join(goc, '.harness/viec/VIEC-001/giao/kiem-may.txt'), 'utf8'), /gate red/);
    assert.equal(tiepTheo(goc, 'VIEC-001').buoc.ten, 'xay');
    // The Dev's earlier run does not count for the reopened step (C6-4)
    assert.throws(() => capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong' }), /runner has not run dev/);
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-xong', agent: 'dev', ok: true, nhat_ky: 'nk/2.jsonl' });
    capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong' });

    // A test that passes before the fix: back to the Dev as well
    kq = kiemMay(goc, 'VIEC-001', { chayCong: congXanh, doXanh: doXanhGia('khong-do') });
    assert.equal(kq.ket_qua, 'sua-tiep');
    assert.match(kq.ly_do.join(), /pass before the fix too.*tests\/tinh\.test\.mjs/);
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-xong', agent: 'dev', ok: true, nhat_ky: 'nk/3.jsonl' });
    capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong' });

    // Passed: the proof got the test the work item changed; the red rounds are closed by a green one
    let duocGoi = null;
    kq = kiemMay(goc, 'VIEC-001', { chayCong: congXanh, doXanh: (thamSo) => ((duocGoi = thamSo), doXanhGia()(thamSo)) });
    assert.equal(kq.ket_qua, 'qua');
    assert.deepEqual(duocGoi.tepTest, ['tests/tinh.test.mjs']);
    v = docViec(goc, 'VIEC-001');
    assert.deepEqual(trangThai(v), ['y-tuong:xong', 'xay:xong', 'kiem-may:xong', 'phat-hanh:cho', 'soat-sau:cho']);
    assert.deepEqual(v.su_kien.filter((s) => s.loai === 'vong-sua').map((s) => s.ket_qua), ['do', 'do', 'xanh']);
    const cong = v.su_kien.filter((s) => s.loai === 'cong-kiem');
    assert.deepEqual(cong.map((s) => s.ket_qua), ['sua-tiep', 'sua-tiep', 'qua']);
    assert.deepEqual(cong.at(-1).sang.tep.sort(), ['src/tinh.mjs', 'tests/tinh.test.mjs']);
    assert.throws(() => kiemMay(goc, 'VIEC-001', { chayCong: congXanh }), /next step of VIEC-001 is phat-hanh/);
  });
});

test('escalation keeps the steps already done: a failed risk screen, or a bug fix without a test, goes on through QA, the Reviewer, acceptance and the Retro; a small tweak without a test passes', () => {
  voiDuAn(NHANH, (duAn) => {
    const nhieu = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`src/m${i}.mjs`, `export const x${i} = ${i};\n`]));
    denKiemMay(duAn, 'VIEC-001', { them: { ...nhieu, 'tests/m.test.mjs': `${DAU_TEST}test('x', () => assert.ok(true));\n` } });
    let kq = kiemMay(duAn.goc, 'VIEC-001', { chayCong: congXanh, doXanh: doXanhGia() });
    assert.equal(kq.ket_qua, 'leo-thang');
    let v = docViec(duAn.goc, 'VIEC-001');
    assert.deepEqual(trangThai(v), ['y-tuong:xong', 'xay:xong', 'kiem-may:xong', 'kiem-chung:cho', 'cham:cho', 'nghiem-thu:cho', 'phat-hanh:cho', 'hoc:cho']);
    assert.equal(v.chuoi, 'leo-thang');
    assert.match(v.leo_thang[0].ly_do.join(), /9 files outside tests/);
    assert.equal(v.cac_buoc.find((b) => b.ten === 'nghiem-thu').diem_dung !== undefined, true);
    assert.equal(tiepTheo(duAn.goc, 'VIEC-001').buoc.ten, 'kiem-chung');

    denKiemMay(duAn, 'VIEC-002', { them: { 'src/tinh.mjs': 'export const cong = (a, b) => a + b + 0;\n' } });
    kq = kiemMay(duAn.goc, 'VIEC-002', { chayCong: congXanh, doXanh: doXanhGia() });
    assert.equal(kq.ket_qua, 'leo-thang');
    assert.match(kq.ly_do.join(), /bug fix without a test/);

    denKiemMay(duAn, 'VIEC-003', { lan: 'chinh-nho', them: { 'src/tinh.mjs': 'export const cong = (a, b) => b + a + 0;\n' } });
    assert.equal(kiemMay(duAn.goc, 'VIEC-003', { chayCong: congXanh, doXanh: doXanhGia() }).ket_qua, 'qua');
    v = docViec(duAn.goc, 'VIEC-003');
    assert.equal(v.su_kien.find((s) => s.loai === 'cong-kiem').do_xanh.ket_qua, 'khong-co-test');
  });
});

test('the machine check and the batch review are not marked by hand; lowering the switch sends an open fast-lane work item to the full chain at once', () => {
  voiDuAn(NHANH, (duAn) => {
    const { goc } = duAn;
    denKiemMay(duAn, 'VIEC-001');
    assert.throws(() => capNhatBuoc(goc, 'VIEC-001', { ten: 'kiem-may', trangThai: 'xong' }), /machine check: run `viec\.mjs cong --ma VIEC-001`/);
    assert.throws(() => capNhatBuoc(goc, 'VIEC-001', { ten: 'soat-sau', trangThai: 'xong' }), /viec\.mjs soat --ghi/);
    const v = capNhatBuoc(goc, 'VIEC-001', { ten: 'kiem-may', trangThai: 'xong', boQuaRunner: 'PO checked by hand' });
    assert.match(v.cac_buoc.find((b) => b.ten === 'kiem-may').ghi_chu, /The PO allowed[^\]]*PO checked by hand/);
    // The su-kien command does not take events only the harness writes
    const r = spawnSync(process.execPath, [VIEC_JS, 'su-kien', '--goc', goc, '--ma', 'VIEC-001', '--loai', 'cong-kiem'], { encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /written by the harness only/);

    denKiemMay(duAn, 'VIEC-002');
    duAn.ghi('.harness/config.json', JSON.stringify({ muc_tu_chu: 1 }));
    const { buoc } = tiepTheo(goc, 'VIEC-002');
    assert.equal(buoc.ten, 'kiem-chung');
    const sau = docViec(goc, 'VIEC-002');
    assert.deepEqual(trangThai(sau), ['y-tuong:xong', 'xay:xong', 'kiem-chung:cho', 'cham:cho', 'nghiem-thu:cho', 'phat-hanh:cho', 'hoc:cho']);
    assert.deepEqual(sau.leo_thang.map((l) => l.tu), ['ha-cong-tac']);
    assert.equal(sau.su_kien.at(-1).loai, 'leo-thang');
  });
});

test('review afterwards in batches: refused without a Reviewer run or a grading; a passed review completes the work item, a failed one reopens it in the full chain as a false green; acceptance only after the review, all or nothing', () => {
  voiDuAn(NHANH, (duAn) => {
    const { goc } = duAn;
    for (const ma of ['VIEC-001', 'VIEC-002', 'VIEC-003']) {
      denKiemMay(duAn, ma, { them: { [`src/${ma}.mjs`]: `export const x = '${ma}';\n`, [`tests/${ma}.test.mjs`]: `${DAU_TEST}test('x', () => assert.ok(true));\n` }, ac: ['XK-1', 'XK-2'] });
      assert.equal(kiemMay(goc, ma, { chayCong: congXanh, doXanh: doXanhGia() }).ket_qua, 'qua');
    }
    assert.deepEqual(choSoat(goc).map((v) => v.ma), ['VIEC-001', 'VIEC-002', 'VIEC-003']);
    assert.match(inChoSoat(goc), /3 fast-lane work item\(s\) wait[\s\S]*Not due yet \(3 of 5\)[\s\S]*--viec VIEC-001 --agent reviewer[\s\S]*soat --ghi --ma VIEC-001,VIEC-002,VIEC-003/);
    assert.equal(tiepTheo(goc, 'VIEC-001').buoc.ten, 'phat-hanh');
    assert.throws(() => ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'chap-nhan' }), /has not passed its review afterwards/);

    // No Reviewer run since the machine checks, no grading: refused, nothing written
    assert.throws(() => ghiSoat(goc, ['VIEC-001', 'VIEC-002']), (e) => /VIEC-001: no graded criterion/.test(e.message) && /VIEC-002: no graded/.test(e.message) && /has not run the Reviewer/.test(e.message));
    const danhGia = (ma, ketQua2) => duAn.ghi(`.harness/viec/${ma}/danh-gia.json`, JSON.stringify({ nguoi_cham: 'reviewer', muc_rui_ro: 'thap', tieu_chi: [{ ma: 'XK-1', ket_qua: 'dat' }, { ma: 'XK-2', ket_qua: ketQua2 }] }));
    danhGia('VIEC-001', 'dat');
    danhGia('VIEC-002', 'chua-dat');
    duAn.ghi('.harness/viec/VIEC-003/danh-gia.json', JSON.stringify({ tieu_chi: [{ ma: 'XK-1', ket_qua: 'dat' }] }));
    ghiSuKien(goc, 'VIEC-002', { loai: 'agent-xong', agent: 'reviewer', ok: true, nhat_ky: 'nk/rv.jsonl' });
    assert.throws(() => ghiSoat(goc, ['VIEC-001', 'VIEC-002', 'VIEC-003']), /VIEC-003: the review does not grade XK-2/);
    assert.equal(docViec(goc, 'VIEC-001').cac_buoc.find((b) => b.ten === 'soat-sau').trang_thai, 'cho');

    const kq = ghiSoat(goc, ['VIEC-001', 'VIEC-002']);
    assert.deepEqual(kq.map((r) => [r.ma, r.ket_qua]), [['VIEC-001', 'dat'], ['VIEC-002', 'truot']]);
    // The false green lowers lan_nhanh at once (ha-muc.mjs, batch 8): one line in the lowering log, the config untouched
    assert.deepEqual(kq.ha_muc.map((d) => [d.mat, d.nguon]), [['lan_nhanh', 'soat-sau/VIEC-002']]);
    assert.equal(docTuChu(docCauHinh(goc)).mat.lan_nhanh.giu, 'ha');
    assert.deepEqual(JSON.parse(readFileSync(join(goc, '.harness/config.json'), 'utf8')), NHANH);
    assert.match(inHaMuc(kq.ha_muc), /lan_nhanh is back at "nguoi-nghiem-thu": VIEC-002 completed by itself in the fast lane and failed its review afterwards \(XK-2\): a false green/);
    const v1 = docViec(goc, 'VIEC-001');
    assert.equal(v1.cac_buoc.find((b) => b.ten === 'soat-sau').trang_thai, 'xong');
    assert.deepEqual(v1.su_kien.at(-1), { ...v1.su_kien.at(-1), loai: 'soat-sau', ket_qua: 'dat', xanh_gia: false, cung_lo: ['VIEC-001', 'VIEC-002'] });
    const v2 = docViec(goc, 'VIEC-002');
    assert.deepEqual(trangThai(v2), ['y-tuong:xong', 'xay:cho', 'kiem-chung:cho', 'cham:cho', 'nghiem-thu:cho', 'phat-hanh:cho', 'hoc:cho']);
    assert.equal(v2.chuoi, 'leo-thang');
    assert.ok(v2.buoc_cu.some((b) => b.ten === 'kiem-may' && b.trang_thai === 'xong'));
    assert.equal(v2.su_kien.find((s) => s.loai === 'soat-sau').xanh_gia, true);
    assert.match(v2.cac_buoc[1].ghi_chu, /failed on XK-2/);
    assert.throws(() => ghiSoat(goc, ['VIEC-001']), /VIEC-001 does not wait/);

    // All or nothing: VIEC-003 is not reviewed, so VIEC-001 is not accepted either
    assert.throws(() => nghiemThuNhieu(goc, ['VIEC-001', 'VIEC-003'], { ketLuan: 'chap-nhan' }), /Nothing recorded: 1 work item[\s\S]*VIEC-003: VIEC-003 is a fast-lane work item/);
    assert.equal(docViec(goc, 'VIEC-001').nghiem_thu, undefined);

    // The batch report lists what waits for acceptance, and how to accept
    assert.deepEqual(viecChoNghiemThuLo(goc).map((v) => v.ma), ['VIEC-001']);
    const lo = lapPhieuLo({ goc, bayGio: new Date(2026, 11, 6, 9, 5, 7) });
    assert.equal(lo.ma, 'LO-20261206-090507');
    const md = readFileSync(join(goc, lo.tep), 'utf8');
    assert.match(md, /# Batch acceptance report LO-20261206-090507/);
    assert.match(md, /\| VIEC-001 \| Fix VIEC-001 \| XK-1: adding works \| 1 file\(s\), 1 line\(s\) outside tests \| Red before, green after: tests\/VIEC-001\.test\.mjs \|/);
    assert.match(md, /nghiem-thu --ma VIEC-001 --ket-luan chap-nhan/);
    assert.ok(existsSync(join(goc, '.harness/viec/LO-20261206-090507/phieu.html')));
    assert.throws(() => lapPhieuLo({ goc, cacMa: ['VIEC-002'] }), /Not waiting for the batch acceptance[^:]*: VIEC-002/);
    nghiemThuNhieu(goc, ['VIEC-001'], { ketLuan: 'chap-nhan' });
    assert.equal(docViec(goc, 'VIEC-001').nghiem_thu.ket_luan, 'chap-nhan');
    assert.deepEqual(viecChoNghiemThuLo(goc), []);
  });
});

test('the cong command on a real project: full gate and red-then-green proof at HEAD, then a lost session carries on from the files (C6-2)', () => {
  voiDuAn({ ...NHANH, lenh: { test: 'node --test', test_tep: 'node --test' } }, (duAn) => {
    const { goc } = duAn;
    denKiemMay(duAn, 'VIEC-001', {
      them: {
        'src/tinh.mjs': 'export const cong = (a, b) => a + b;\n',
        'tests/tinh.test.mjs': `${DAU_TEST}import { cong } from '../src/tinh.mjs';\ntest('adds', () => assert.equal(cong(2, 3), 5));\n`,
      },
    });
    const env = { ...process.env, HALTER_LANG: 'en' };
    const chay = (...a) => spawnSync(process.execPath, [VIEC_JS, ...a, '--goc', goc], { encoding: 'utf8', env });
    let r = chay('cong', '--ma', 'VIEC-001');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /VIEC-001: machine check passed[\s\S]*gate green[^\n]*red then green: dat · 1 file\(s\), 2 line\(s\)/);
    // A new session knows only the files: the next step is the release, then the review afterwards
    r = chay('tiep', '--ma', 'VIEC-001');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).ten, 'phat-hanh');
    r = chay('soat');
    assert.match(r.stdout, /VIEC-001[\s\S]*red then green: dat/);
  });
});
