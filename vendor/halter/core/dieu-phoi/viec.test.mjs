// Test of C6 basic version: create a work item, update steps, carry on after a "lost session" (C6-2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { anhChuaXem, buocTiepTheo, capNhatAc, capNhatBuoc, docViec, ghiNghiemThu, ghiSuKien, moRongMa, taoViec, tiepTheo } from './viec.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const VIEC_JS = join(dirname(fileURLToPath(import.meta.url)), 'viec.mjs');

function voiThuMucTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-viec-'));
  try {
    return fn(goc);
  } finally {
    xoaThuMucTam(goc); // Windows: files may still be held open
  }
}

test('creating a work item requires a completion condition and a valid lane', () => {
  voiThuMucTam((goc) => {
    assert.throws(() => taoViec(goc, { ma: 'VIEC-001', lan: 'tinh-nang' }), /completion condition/);
    assert.throws(() => taoViec(goc, { ma: 'VIEC-001', lan: 'khong-co', dieuKien: 'x' }), /Lane/);
    const v = taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix', dieuKien: 'AC-01 Pass' });
    assert.deepEqual(v.cac_buoc.map((b) => b.ten), ['y-tuong', 'xay', 'kiem-chung', 'cham', 'nghiem-thu', 'phat-hanh', 'hoc']);
  });
});

test('a session lost midway carries on exactly from the unfinished step (C6-2)', () => {
  voiThuMucTam((goc) => {
    taoViec(goc, { ma: 'VIEC-002', lan: 'tinh-nang', dieuKien: 'AC-01 Pass' });
    capNhatBuoc(goc, 'VIEC-002', { ten: 'y-tuong', trangThai: 'xong' });
    // The runner ran the BA (a step of an agent counts as done only then, C6-4)
    ghiSuKien(goc, 'VIEC-002', { loai: 'agent-xong', agent: 'ba', ok: true, nhat_ky: 'nk/ba.jsonl' });
    capNhatBuoc(goc, 'VIEC-002', { ten: 'dac-ta', trangThai: 'xong' });
    capNhatBuoc(goc, 'VIEC-002', { ten: 'kien-truc', trangThai: 'bo-qua', ghiChu: 'architecture untouched' });
    // "New session": only read back from the file, keep nothing in memory
    const tiep = buocTiepTheo(docViec(goc, 'VIEC-002'));
    assert.equal(tiep.ten, 'xay');
    assert.equal(tiep.agent, 'dev');
    assert.match(readFileSync(join(goc, '.harness', 'viec', 'VIEC-002', 'nhat-ky.md'), 'utf8'), /kien-truc → bo-qua/);
  });
});

test('a step with a checkpoint is marked so the PM Agent calls the PO', () => {
  voiThuMucTam((goc) => {
    const v = taoViec(goc, { ma: 'VIEC-003', lan: 'tinh-nang', dieuKien: 'x' });
    assert.match(v.cac_buoc.find((b) => b.ten === 'nghiem-thu').diem_dung, /Checkpoint 3/);
    assert.equal(v.cac_buoc.find((b) => b.ten === 'kien-truc').diem_dung, undefined, 'a new feature has no Checkpoint 2 (spec 7.2)');
  });
});

test('reaching a checkpoint is recorded once, after the step\'s agent has done its part; a work item keeps the earlier work items its text names (batch 8)', () => {
  voiThuMucTam((goc) => {
    taoViec(goc, { ma: 'VIEC-001', lan: 'tinh-nang', tieuDe: 'Notes', dieuKien: 'x' });
    capNhatBuoc(goc, 'VIEC-001', { ten: 'y-tuong', trangThai: 'xong' });
    const toi = () => (docViec(goc, 'VIEC-001').su_kien ?? []).filter((s) => s.loai === 'toi-diem-dung');
    // The spec step (Checkpoint 1) handed out before the BA ran: the PO is not waiting yet
    assert.equal(tiepTheo(goc, 'VIEC-001').buoc.ten, 'dac-ta');
    assert.deepEqual(toi(), []);
    // After the BA's run the work item waits for the PO: recorded once, however often tiep is called
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-xong', agent: 'ba', ok: true, nhat_ky: 'nk/ba.jsonl' });
    tiepTheo(goc, 'VIEC-001');
    tiepTheo(goc, 'VIEC-001');
    assert.deepEqual(toi().map((s) => [s.buoc, /Checkpoint 1/.test(s.diem_dung), typeof s.luc]), [['dac-ta', true, 'string']]);
    // Written by the harness only
    const r = spawnSync(process.execPath, [VIEC_JS, 'su-kien', '--goc', goc, '--ma', 'VIEC-001', '--loai', 'toi-diem-dung'], { encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /toi-diem-dung/);
    // A bug fix whose title names an earlier work item keeps its code (the board's fixes after acceptance); unknown codes are dropped
    assert.deepEqual(taoViec(goc, { ma: 'VIEC-002', lan: 'sua-loi', tieuDe: 'Fix the save button of VIEC-001 (not VIEC-999)', dieuKien: 'x' }).nguon_viec, ['VIEC-001']);
    assert.equal(taoViec(goc, { ma: 'VIEC-003', lan: 'sua-loi', tieuDe: 'Fix', dieuKien: 'x' }).nguon_viec, undefined);
  });
});

test('the MVP lane has all three checkpoints at autonomy level 1; level 2 drops Checkpoint 2 (spec 7.3)', () => {
  voiThuMucTam((goc) => {
    const diemDung = (v) => v.cac_buoc.filter((b) => b.diem_dung).map((b) => b.diem_dung.slice(0, 12));
    assert.deepEqual(diemDung(taoViec(goc, { ma: 'VIEC-004', lan: 'mvp', dieuKien: 'x' })), ['Checkpoint 1', 'Checkpoint 2', 'Checkpoint 3']);
    mkdirSync(join(goc, '.harness'), { recursive: true });
    writeFileSync(join(goc, '.harness', 'config.json'), JSON.stringify({ muc_tu_chu: 2 }));
    assert.deepEqual(diemDung(taoViec(goc, { ma: 'VIEC-005', lan: 'mvp', dieuKien: 'x' })), ['Checkpoint 1', 'Checkpoint 3']);
  });
});

test('criteria list: expands code ranges, takes codes from the spec file, adds non-AC codes, removes codes; no duplicates, keeps order (debt 3)', () => {
  assert.deepEqual(moRongMa('AC-08..AC-11, H3,PH-02'), ['AC-08', 'AC-09', 'AC-10', 'AC-11', 'H3', 'PH-02']);
  assert.deepEqual(moRongMa(''), []);
  assert.throws(() => moRongMa('AC-05..AC-01'), /is reversed/);
  voiThuMucTam((goc) => {
    taoViec(goc, { ma: 'VIEC-001', lan: 'mvp', tieuDe: 'MVP', dieuKien: 'report passes' });
    assert.deepEqual(docViec(goc, 'VIEC-001').ac, []);
    mkdirSync(join(goc, 'docs', 'dac-ta'), { recursive: true });
    writeFileSync(join(goc, 'docs', 'dac-ta', 'mvp.md'), '# Spec\n\n- **AC-01** A note can be added\r\n- **AC-02** *(QĐ-0003)* Edit in place\n- not a criterion\n- **AC-01** repeated\n');
    capNhatAc(goc, 'VIEC-001', { tuDacTa: 'docs/dac-ta/mvp.md' });
    assert.deepEqual(docViec(goc, 'VIEC-001').ac, ['AC-01', 'AC-02']);
    const { daThem, daBo } = capNhatAc(goc, 'VIEC-001', { them: ['PH-02', 'AC-02'], bo: ['AC-01'] });
    assert.deepEqual(daThem, ['PH-02']);
    assert.deepEqual(daBo, ['AC-01']);
    assert.deepEqual(docViec(goc, 'VIEC-001').ac, ['AC-02', 'PH-02']);
    assert.match(readFileSync(join(goc, '.harness', 'viec', 'VIEC-001', 'nhat-ky.md'), 'utf8'), /Criteria list: 2 code\(s\); added PH-02; removed AC-01/);
    assert.throws(() => capNhatAc(goc, 'VIEC-001', { tuDacTa: 'docs/dac-ta/khong-co.md' }), /No spec file/);
  });
});

test('L-0018 hard rule: while QA still has images it recorded but did not open, verification cannot be marked done; opening them in a resumed run works; a skip allowed by the PO is recorded', () => {
  voiThuMucTam((goc) => {
    taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix button', dieuKien: 'x' });
    const bc = '.harness/viec/VIEC-001/bang-chung/anh';
    mkdirSync(join(goc, bc), { recursive: true });
    for (const f of ['a.png', 'b.png', 'c.png', 'da-xoa.png']) writeFileSync(join(goc, bc, f), 'x');
    const xong = (anhMoi, anhDaXem, agent = 'qa') => ghiSuKien(goc, 'VIEC-001', { loai: 'agent-xong', agent, ok: true, nhat_ky: `nk/${Math.random()}`, anh_moi: anhMoi, anh_da_xem: anhDaXem });
    // QA round 1 records 3 images (and one image later deleted), opens only 1; the Reviewer opening b.png does not count for QA
    xong([`${bc}/a.png`, `${bc}/b.png`, `${bc}/c.png`, `${bc}/khong-con.png`], [`${bc}/a.png`]);
    xong([], [`${bc}/b.png`], 'reviewer');
    assert.deepEqual(anhChuaXem(goc, docViec(goc, 'VIEC-001')), [`${bc}/b.png`, `${bc}/c.png`]);
    assert.throws(() => capNhatBuoc(goc, 'VIEC-001', { ten: 'kiem-chung', trangThai: 'xong' }), /QA recorded 2 evidence image\(s\) without opening them again \(L-0018\).*--bo-qua-anh/);
    // Other steps are not blocked (the Dev step once the runner has run the Dev, C6-4)
    xong([], [], 'dev');
    capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong' });
    // QA resumes: opens b.png; records a.png again (newer than the earlier view) without reopening it
    xong([`${bc}/a.png`], [`${bc}/b.png`, `${bc}/c.png`.toUpperCase().replace('.PNG', '.png')]);
    const conLai = anhChuaXem(goc, docViec(goc, 'VIEC-001'));
    assert.deepEqual(conLai, process.platform === 'win32' ? [`${bc}/a.png`] : [`${bc}/a.png`, `${bc}/c.png`]);
    // The PO allows skipping: works, and it is written into the step's note
    const viec = capNhatBuoc(goc, 'VIEC-001', { ten: 'kiem-chung', trangThai: 'xong', ghiChu: 'QA round 2', boQuaAnh: 'PO 02/12: same images as last round' });
    assert.match(viec.cac_buoc.find((b) => b.ten === 'kiem-chung').ghi_chu, /QA round 2 \[The PO allowed skipping \d QA image\(s\) not opened: PO 02\/12: same images as last round\]/);
    // Once everything is opened no skip is needed
    xong([], [`${bc}/a.png`, `${bc}/c.png`]);
    assert.deepEqual(anhChuaXem(goc, docViec(goc, 'VIEC-001')), []);
    capNhatBuoc(goc, 'VIEC-001', { ten: 'kiem-chung', trangThai: 'xong' });
  });
});

test('C6-4: a step of an agent cannot be marked done until the runner has run that agent for it; the PM and PO steps are not affected; a skip allowed by the PO is recorded', () => {
  voiThuMucTam((goc) => {
    taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix button', dieuKien: 'x' });
    const xong = (agent) => ghiSuKien(goc, 'VIEC-001', { loai: 'agent-xong', agent, ok: true, nhat_ky: `nk/${agent}-${Math.random()}.jsonl` });
    // The PM's own step: no runner run needed
    capNhatBuoc(goc, 'VIEC-001', { ten: 'y-tuong', trangThai: 'xong' });
    // mascot-ai, 03/12/2026: Dev called as a subagent records no event, so the step is refused, with the runner command
    assert.throws(() => capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong' }), /Step xay is the dev agent's.*runner\/chay-tuong-tac\.mjs --mo-tab --viec VIEC-001 --agent dev.*--bo-qua-runner/s);
    // A run of another role does not count for Dev
    xong('qa');
    assert.throws(() => capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong' }), /Step xay is the dev agent's/);
    // A Dev run from before the step was marked in progress does not count either (a new round needs a new run)
    // (times are compared to the millisecond: wait a little so the order is certain)
    const doi = () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 5);
    };
    xong('dev');
    doi();
    capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'dang-lam', ghiChu: 'round 2' });
    assert.throws(() => capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong' }), /Step xay is the dev agent's/);
    doi();
    xong('dev');
    capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'xong' });
    // Statuses other than done are never refused
    capNhatBuoc(goc, 'VIEC-001', { ten: 'cham', trangThai: 'cho-nguoi' });
    // The PO allows it: works, and it is written into the step's note
    const viec = capNhatBuoc(goc, 'VIEC-001', { ten: 'cham', trangThai: 'xong', ghiChu: 'graded by hand', boQuaRunner: 'PO 03/12: I graded it myself' });
    assert.match(viec.cac_buoc.find((b) => b.ten === 'cham').ghi_chu, /graded by hand \[The PO allowed marking it done without a runner run of reviewer: PO 03\/12: I graded it myself\]/);
    // The PO's release step and the PM's acceptance step pass without any run
    capNhatBuoc(goc, 'VIEC-001', { ten: 'nghiem-thu', trangThai: 'xong' });
    capNhatBuoc(goc, 'VIEC-001', { ten: 'phat-hanh', trangThai: 'xong' });
  });
});

test('acceptance with limitations: only when accepting, each criterion must point to a real decision (PO 01/12/2026)', () => {
  voiThuMucTam((goc) => {
    taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix', dieuKien: 'AC-01 Pass' });
    mkdirSync(join(goc, 'docs', 'quyet-dinh'), { recursive: true });
    writeFileSync(join(goc, 'docs', 'quyet-dinh', '0014-gioi-han.md'), '# QĐ-0014\n');
    const gh = { 'AC-35': { can_cu: 'QĐ-0014', con_mo_o: 'VIEC-004' } };
    assert.throws(() => ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'tu-choi', gioiHan: gh }), /can only be recorded when the PO accepts/);
    assert.throws(() => ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'chap-nhan', gioiHan: { 'AC-35': { can_cu: 'PO said so' } } }), /must be based on a decision/);
    assert.throws(() => ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'chap-nhan', gioiHan: { 'AC-35': { can_cu: 'QĐ-0099' } } }), /must be based on a decision/);
    const v = ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'chap-nhan', gioiHan: gh, ghiChu: 'with limitations' });
    assert.deepEqual(docViec(goc, 'VIEC-001').nghiem_thu.gioi_han, gh);
    assert.equal(v.nghiem_thu.ket_luan, 'chap-nhan');
    // An English project's decision record DR-0014 (same docs/quyet-dinh/0014-… file) is accepted too; DR-0099 is not
    const dr = { 'AC-35': { can_cu: 'DR-0014', con_mo_o: 'VIEC-004' } };
    assert.deepEqual(ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'chap-nhan', gioiHan: dr }).nghiem_thu.gioi_han, dr);
    assert.throws(() => ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'chap-nhan', gioiHan: { 'AC-35': { can_cu: 'DR-0099' } } }), /must be based on a decision/);
    // without limitations no gioi_han field is written (old work items keep their shape)
    assert.equal('gioi_han' in ghiNghiemThu(goc, 'VIEC-001', { nguoi: 'PO', ketLuan: 'chap-nhan' }).nghiem_thu, false);
  });
});

test('"xem" without --ma lists only real work items (a fresh project has only a .gitkeep in .harness/viec/)', () => {
  voiThuMucTam((goc) => {
    const xem = () => spawnSync(process.execPath, [VIEC_JS, 'xem', '--goc', goc], { encoding: 'utf8' });
    mkdirSync(join(goc, '.harness', 'viec'), { recursive: true });
    writeFileSync(join(goc, '.harness', 'viec', '.gitkeep'), '');
    let r = xem();
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /\.gitkeep/);
    taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix the save button', dieuKien: 'tests green' });
    r = xem();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /VIEC-001/);
  });
});
