// Tests of provisional decisions (spec C6, criterion C6-6; aspect cau_hoi of section 7.3): which questions may follow the
// agent's proposal and which still stop, the PO's review in one batch, what acceptance refuses, when the BA is asked to
// fold decisions into the spec, the list file, and what lowering or raising the switch does to an open work item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacCauHoi, chuaGom, doTuKhoa, duocQuyetTam, latChuaSua, loiDanQuyetTam, NGUONG_GOM, nhacGom, tamChuaDuyet, TEP_QUYET_DINH, xetCauHoi } from './quyet-dinh-tam.mjs';
import { sinhKhoi } from './tien-do.mjs';
import { kiemTuDung } from './tu-dung.mjs';
import { capNhatBuoc, docDuyetTam, docViec, duyetTam, ghiNghiemThu, ghiSuKien, taoViec, tiepTheo } from './viec.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const VIEC_JS = join(dirname(fileURLToPath(import.meta.url)), 'viec.mjs');
const MA = 'VIEC-001';
const chay = (args) => spawnSync(process.execPath, [VIEC_JS, ...args], { encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });
const ghiCauHinh = (goc, cauHinh) => writeFileSync(join(goc, '.harness', 'config.json'), JSON.stringify(cauHinh));

/** A project with the given config and one work item created under it. */
function voiDuAn(cauHinh, fn, { lan = 'tinh-nang' } = {}) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-quyet-tam-'));
  try {
    mkdirSync(join(goc, '.harness'), { recursive: true });
    ghiCauHinh(goc, cauHinh);
    taoViec(goc, { ma: MA, lan, tieuDe: 'Notes list', dieuKien: 'report passes' });
    return fn(goc);
  } finally {
    xoaThuMucTam(goc);
  }
}
/** An easy question: it has a proposal, is easy to undo, is of a kind that may follow it and names no always-stop subject. */
const de = (them = {}) => ({ loai: 'cau-hoi', noi_dung: 'What does the list show when it is empty?', de_xuat: 'One grey line: "Nothing here yet"', dao_nguoc: 'de', loai_cau: 'noi-dung', agent: 'dev', ac: 'AC-03', ...them });
/** Records a question in the work item and returns the event as written. */
const hoi = (goc, them) => ghiSuKien(goc, MA, de(them)).su_kien.at(-1);
const trangThai = (viec) => cacCauHoi(viec).map((c) => `${c.id}:${c.trang_thai}`);
const dungVi1 = (viec) => kiemTuDung(viec).filter((d) => d.truong_hop === 1);

test('a question follows the proposal only when it has one, is easy to undo and is of a kind that may; every reason is given', () => {
  assert.deepEqual(xetCauHoi(de()), { tam: true, ly_do: [] });
  for (const loai of ['giao-dien', 'hanh-vi', 'noi-dung', 'ky-thuat']) assert.equal(xetCauHoi(de({ loai_cau: loai })).tam, true, loai);
  const khong = [
    [{ de_xuat: '' }, /^the agent gave no option it recommends$/],
    [{ de_xuat: '   ' }, /no option it recommends/],
    [{ dao_nguoc: 'kho' }, /^it is not marked as easy to undo$/],
    [{ dao_nguoc: undefined }, /not marked as easy to undo/],
    [{ loai_cau: undefined }, /^its kind is ""; only these kinds may follow a proposal: giao-dien, hanh-vi, noi-dung, ky-thuat$/],
    [{ loai_cau: 'khac' }, /^its kind is "khac"/],
    ...['tien', 'tai-khoan', 'phap-ly', 'bao-mat', 'du-lieu-that', 'pham-vi'].map((l) => [{ loai_cau: l }, new RegExp(`^a question of kind "${l}" always goes to the PO$`)]),
  ];
  for (const [them, mau] of khong) {
    const kq = xetCauHoi(de(them));
    assert.equal(kq.tam, false, JSON.stringify(them));
    assert.equal(kq.ly_do.length, 1, JSON.stringify(them));
    assert.match(kq.ly_do[0], mau);
  }
  assert.equal(xetCauHoi(de({ de_xuat: '', dao_nguoc: 'kho', loai_cau: 'tien' })).ly_do.length, 3);
});

test('the labels come from an agent, so the text is searched too: money, an account, a key, a legal matter, security or real data stops whatever the labels say', () => {
  const ca = [
    ['Should the export ask for a password?', 'Yes', /^the text mentions an account or password$/],
    ['Which plan shows first?', 'The monthly subscription', /the text mentions payment/],
    ['What happens to old entries?', 'Delete all saved notes after 30 days', /the text mentions real or personal data/],
    ['May we reuse the icon set?', 'Yes, its license allows it', /a legal matter/],
    ['Where is the draft kept?', 'In a file without encryption', /security/],
    ['Which model answers?', 'Call Gemini', /an external service that needs a key/],
  ];
  for (const [noiDung, deXuat, mau] of ca) {
    const kq = xetCauHoi(de({ noi_dung: noiDung, de_xuat: deXuat }));
    assert.equal(kq.tam, false, noiDung);
    assert.match(kq.ly_do.join('; '), mau, noiDung);
  }
  assert.deepEqual(doTuKhoa('Round the corners of the card by 8px'), []);
  assert.deepEqual(doTuKhoa('Ask for the PASSWORD, then encrypt the backup'), ['an account or password', 'security', 'real or personal data']);
  assert.deepEqual(doTuKhoa(undefined), []);
});

test('the ceiling: with that many provisional decisions unreviewed the next question stops; reviewing one frees a place; 0 stops every question', () => {
  assert.equal(xetCauHoi(de(), { soChuaDuyet: 9, tran: 10 }).tam, true);
  assert.deepEqual(xetCauHoi(de(), { soChuaDuyet: 10, tran: 10 }).ly_do, ["10 provisional decision(s) already wait for the PO's review (ceiling 10)"]);
  assert.equal(xetCauHoi(de(), { soChuaDuyet: 0, tran: 0 }).tam, false);
  voiDuAn({ muc_tu_chu: 2, tu_chu: { tran_quyet_dinh_tam: 2 } }, (goc) => {
    assert.equal(hoi(goc).tam, true);
    assert.equal(hoi(goc).tam, true);
    const ba = hoi(goc);
    assert.equal(ba.tam, undefined);
    assert.deepEqual(ba.dung_vi, ["2 provisional decision(s) already wait for the PO's review (ceiling 2)"]);
    duyetTam(goc, MA, { duyet: { 'Q-1': { ket_qua: 'giu' } } });
    assert.equal(hoi(goc).tam, true);
    assert.deepEqual(trangThai(docViec(goc, MA)), ['Q-1:giu', 'Q-2:tam', 'Q-3:cho-nguoi', 'Q-4:tam']);
  });
});

test('C6-6: with cau_hoi at theo-de-xuat an easy question is a provisional decision and the work item does not stop; a hard one stops and says why', () => {
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    const q1 = hoi(goc);
    assert.equal(q1.id, 'Q-1');
    assert.equal(q1.tam, true);
    assert.equal(q1.dung_vi, undefined);
    assert.deepEqual(dungVi1(docViec(goc, MA)), []);
    assert.deepEqual(tiepTheo(goc, MA).dung, []);

    const q2 = hoi(goc, { noi_dung: 'Do we also build the export screen?', de_xuat: 'Yes, in this work item', loai_cau: 'pham-vi' });
    assert.equal(q2.id, 'Q-2');
    assert.equal(q2.tam, undefined);
    assert.deepEqual(q2.dung_vi, ['a question of kind "pham-vi" always goes to the PO']);
    const dung = tiepTheo(goc, MA).dung;
    assert.deepEqual(dung.map((d) => d.truong_hop), [1]);
    assert.deepEqual(dung[0].ly_do, [
      'Q-2: Do we also build the export screen? — the agent\'s proposal: Yes, in this work item — could not follow the proposal: a question of kind "pham-vi" always goes to the PO',
    ]);

    // The PO's answer names the question. A code that is not waiting is refused; so is answering a provisional decision this way
    assert.throws(() => ghiSuKien(goc, MA, { loai: 'nguoi-xu-ly', truong_hop: 1, id: 'Q-9', ghi_chu: 'x' }), /Q-9 is not a question waiting for the PO's answer in this work item \(waiting: Q-2\)/);
    assert.throws(() => ghiSuKien(goc, MA, { loai: 'nguoi-xu-ly', truong_hop: 1, id: 'Q-1', ghi_chu: 'x' }), /A provisional decision is reviewed with `viec\.mjs tam --duyet`/);
    ghiSuKien(goc, MA, { loai: 'nguoi-xu-ly', truong_hop: 1, id: 'Q-2', ghi_chu: 'No: the export is another work item', theo_de_xuat: false });
    assert.deepEqual(dungVi1(docViec(goc, MA)), []);
    const ds = cacCauHoi(docViec(goc, MA));
    assert.deepEqual(ds.map((c) => [c.id, c.trang_thai]), [['Q-1', 'tam'], ['Q-2', 'nguoi-quyet']]);
    assert.equal(ds[1].tra_loi, 'No: the export is another work item');
    assert.equal(ds[1].theo_de_xuat, false);
  });
});

test('two questions wait: an answer that names one leaves the other waiting; an answer without a code answers both, as before', () => {
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    hoi(goc, { dao_nguoc: 'kho' });
    hoi(goc, { dao_nguoc: 'kho', noi_dung: 'Second?' });
    ghiSuKien(goc, MA, { loai: 'nguoi-xu-ly', truong_hop: 1, id: 'Q-1', ghi_chu: 'A' });
    assert.deepEqual(trangThai(docViec(goc, MA)), ['Q-1:nguoi-quyet', 'Q-2:cho-nguoi']);
    assert.match(dungVi1(docViec(goc, MA))[0].ly_do.join('\n'), /^Q-2: Second\?/);
    hoi(goc, { dao_nguoc: 'kho', noi_dung: 'Third?' });
    ghiSuKien(goc, MA, { loai: 'nguoi-xu-ly', truong_hop: 1, ghi_chu: 'B for both' });
    assert.deepEqual(trangThai(docViec(goc, MA)), ['Q-1:nguoi-quyet', 'Q-2:nguoi-quyet', 'Q-3:nguoi-quyet']);
    assert.deepEqual(dungVi1(docViec(goc, MA)), []);
  });
});

test('with cau_hoi at dung-hoi nothing changes: the same easy question stops, and no list file is written', () => {
  voiDuAn({ muc_tu_chu: 1 }, (goc) => {
    const q = hoi(goc);
    assert.equal(q.id, 'Q-1');
    assert.equal(q.tam, undefined);
    assert.equal(q.dung_vi, undefined);
    assert.deepEqual(tiepTheo(goc, MA).dung.map((d) => d.truong_hop), [1]);
    assert.equal(existsSync(join(goc, '.harness', 'viec', MA, TEP_QUYET_DINH)), false);
    assert.equal(duocQuyetTam(goc, MA), false);
    // A question an experiment can answer never stops and is not a decision
    const thu = hoi(goc, { thu_nghiem_duoc: true });
    assert.equal(thu.id, 'Q-2');
    assert.equal(cacCauHoi(docViec(goc, MA)).length, 1);
  });
  // Labels the command does not know are refused, and nothing is recorded
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    assert.throws(() => hoi(goc, { dao_nguoc: 'co' }), /--dao-nguoc must be de \(easy to undo\) or kho \(hard to undo\); got "co"/);
    assert.throws(() => hoi(goc, { loai_cau: 'mau-sac' }), /--loai-cau "mau-sac" is not a kind of question\. Use one of: giao-dien, hanh-vi, noi-dung, ky-thuat, tien/);
    assert.deepEqual(cacCauHoi(docViec(goc, MA)), []);
  });
});

test('the PO reviews provisional decisions in one batch: keep or flip each; nothing is written when one entry is wrong', () => {
  assert.deepEqual(docDuyetTam('Q-3=giu; Q-4=lat:show the time as 12:00'), { 'Q-3': { ket_qua: 'giu' }, 'Q-4': { ket_qua: 'lat', ly_do: 'show the time as 12:00' } });
  assert.deepEqual(docDuyetTam(undefined), {});
  assert.deepEqual(docDuyetTam('Q-1'), { 'Q-1': { ket_qua: '' } });
  voiDuAn({ tu_chu: { cau_hoi: 'theo-de-xuat' } }, (goc) => {
    for (let i = 1; i <= 4; i++) hoi(goc, { noi_dung: `Question ${i}?` });
    assert.equal(tamChuaDuyet(docViec(goc, MA)).length, 4);
    assert.throws(() => duyetTam(goc, MA, { duyet: { 'Q-1': { ket_qua: 'giu' }, 'Q-9': { ket_qua: 'giu' } } }), /Q-9 is not a provisional decision waiting for review in this work item \(waiting: Q-1, Q-2, Q-3, Q-4\)/);
    assert.throws(() => duyetTam(goc, MA, { duyet: { 'Q-1': { ket_qua: 'giu' }, 'Q-2': { ket_qua: 'lat' } } }), /Q-2: a flip must say what the PO decided instead/);
    assert.throws(() => duyetTam(goc, MA, { duyet: { 'Q-1': { ket_qua: 'ok' } } }), /Q-1: say giu \(keep\) or lat \(flip\)/);
    assert.equal(tamChuaDuyet(docViec(goc, MA)).length, 4, 'a refused batch records nothing');

    duyetTam(goc, MA, { duyet: { 'Q-1': { ket_qua: 'giu' }, 'Q-2': { ket_qua: 'lat', ly_do: 'Leave the list empty' } } });
    let v = docViec(goc, MA);
    assert.deepEqual(trangThai(v), ['Q-1:giu', 'Q-2:lat', 'Q-3:tam', 'Q-4:tam']);
    assert.deepEqual(latChuaSua(v).map((c) => [c.id, c.tra_loi, c.da_sua]), [['Q-2', 'Leave the list empty', false]]);
    assert.equal(v.su_kien.at(-1).nguoi, 'PO');
    // The progress block shows each review as one readable line
    const khoi = sinhKhoi(goc, { ma: MA });
    assert.match(khoi, /duyet-tam: Q-1: giu\n/);
    assert.match(khoi, /duyet-tam: Q-2: lat \(Leave the list empty\)/);
    // A decision is reviewed once
    assert.throws(() => duyetTam(goc, MA, { duyet: { 'Q-1': { ket_qua: 'lat', ly_do: 'x' } } }), /Q-1 is not a provisional decision waiting for review/);
    // giuHet keeps every one that is not named
    v = duyetTam(goc, MA, { duyet: { 'Q-3': { ket_qua: 'lat', ly_do: 'Blue, not grey' } }, giuHet: true });
    assert.deepEqual(trangThai(v), ['Q-1:giu', 'Q-2:lat', 'Q-3:lat', 'Q-4:giu']);

    // A flipped decision is closed by a green fix round that names it; a red round does not close it
    ghiSuKien(goc, MA, { loai: 'vong-sua', lat: 'Q-2', ket_qua: 'do' });
    assert.deepEqual(latChuaSua(docViec(goc, MA)).map((c) => c.id), ['Q-2', 'Q-3']);
    ghiSuKien(goc, MA, { loai: 'vong-sua', lat: 'Q-2', ket_qua: 'xanh' });
    assert.deepEqual(latChuaSua(docViec(goc, MA)).map((c) => c.id), ['Q-3']);
    // A flip does not stop the work item: the PO has already said what to do
    assert.deepEqual(dungVi1(docViec(goc, MA)), []);
  });
});

test('acceptance is refused while a provisional decision is unreviewed or a flipped one is not fixed; a review given with the verdict is recorded first', () => {
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    hoi(goc);
    hoi(goc, { noi_dung: 'Which corner radius?', de_xuat: '8px', loai_cau: 'giao-dien' });
    assert.throws(
      () => ghiNghiemThu(goc, MA, { nguoi: 'PO', ketLuan: 'chap-nhan' }),
      /Cannot accept: 2 provisional decision\(s\) have not been reviewed by the PO \(Q-1, Q-2\)\. .*--tam "Q-1=giu;…" \(or --tam-giu-het when the PO keeps them all\)/,
    );
    assert.equal(docViec(goc, MA).nghiem_thu, undefined);
    // Flip one and keep the rest with the verdict: the review stands, accepting waits for the fix
    assert.throws(
      () => ghiNghiemThu(goc, MA, { nguoi: 'PO', ketLuan: 'chap-nhan', tam: { 'Q-2': { ket_qua: 'lat', ly_do: '4px' } }, tamGiuHet: true }),
      /Cannot accept: the PO flipped Q-2 and no fix has been recorded\. .*su-kien --loai vong-sua --lat Q-2 --ket-qua xanh/,
    );
    assert.deepEqual(trangThai(docViec(goc, MA)), ['Q-1:giu', 'Q-2:lat']);
    assert.equal(docViec(goc, MA).nghiem_thu, undefined);
    ghiSuKien(goc, MA, { loai: 'vong-sua', lat: 'Q-2', ket_qua: 'xanh' });
    assert.equal(ghiNghiemThu(goc, MA, { nguoi: 'PO', ketLuan: 'chap-nhan' }).nghiem_thu.ket_luan, 'chap-nhan');
  });
  // Rejecting never needs the review; keeping them all with the verdict accepts in one go
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    hoi(goc);
    assert.equal(ghiNghiemThu(goc, MA, { nguoi: 'PO', ketLuan: 'tu-choi', ghiChu: 'not yet' }).nghiem_thu.ket_luan, 'tu-choi');
    assert.deepEqual(trangThai(docViec(goc, MA)), ['Q-1:tam']);
    assert.equal(ghiNghiemThu(goc, MA, { nguoi: 'PO', ketLuan: 'chap-nhan', tamGiuHet: true }).nghiem_thu.ket_luan, 'chap-nhan');
    assert.deepEqual(trangThai(docViec(goc, MA)), ['Q-1:giu']);
  });
});

test('the BA folds decisions into the spec in batches: asked when one changes how QA measures, when 5 have piled up, or before grading and acceptance', () => {
  const tam = (id, them = {}) => ({ loai: 'cau-hoi', id, noi_dung: `${id}?`, de_xuat: 'A', tam: true, ...them });
  const cung = (id) => ({ loai: 'cau-hoi', id, noi_dung: `${id}?` });
  const traLoi = (id, them = {}) => ({ loai: 'nguoi-xu-ly', truong_hop: 1, id, ghi_chu: 'B', ...them });
  const xay = { ten: 'xay' };
  assert.equal(NGUONG_GOM, 5);
  assert.equal(nhacGom({ su_kien: [] }, xay), null);
  // A few decisions in the middle of the build: no reminder
  assert.equal(nhacGom({ su_kien: [tam('Q-1'), tam('Q-2')] }, xay), null);
  // A question still waiting for the PO is not a decision; it becomes one when the PO answers
  assert.deepEqual(chuaGom({ su_kien: [cung('Q-1')] }), []);
  assert.deepEqual(chuaGom({ su_kien: [cung('Q-1'), traLoi('Q-1')] }).map((c) => c.trang_thai), ['nguoi-quyet']);
  // A decision that changes how QA measures: at once, whoever made it
  assert.deepEqual(nhacGom({ su_kien: [tam('Q-1', { doi_cach_do: true })] }, xay), { so: 1, vi: 'doi-cach-do' });
  assert.deepEqual(nhacGom({ su_kien: [cung('Q-1'), traLoi('Q-1', { doi_cach_do: true })] }, xay), { so: 1, vi: 'doi-cach-do' });
  // The threshold
  const nam = [1, 2, 3, 4, 5].map((i) => tam(`Q-${i}`));
  assert.equal(nhacGom({ su_kien: nam.slice(0, 4) }, xay), null);
  assert.deepEqual(nhacGom({ su_kien: nam }, xay), { so: 5, vi: 'nguong' });
  // Before the final grading and before acceptance, whatever the count; not before QA's step
  assert.deepEqual(nhacGom({ su_kien: [tam('Q-1')] }, { ten: 'cham' }), { so: 1, vi: 'truoc-cham' });
  assert.deepEqual(nhacGom({ su_kien: [tam('Q-1')] }, { ten: 'nghiem-thu' }), { so: 1, vi: 'truoc-cham' });
  assert.equal(nhacGom({ su_kien: [tam('Q-1')] }, { ten: 'kiem-chung' }), null);
  // The BA's mark empties the pile. A decision made later counts again; so does one the PO flips later; a kept one does not
  const daGom = [...nam, { loai: 'dac-ta-dong-bo', ghi_chu: 'spec v3' }];
  assert.deepEqual(chuaGom({ su_kien: daGom }), []);
  assert.equal(nhacGom({ su_kien: daGom }, { ten: 'cham' }), null);
  assert.deepEqual(chuaGom({ su_kien: [...daGom, tam('Q-6')] }).map((c) => c.id), ['Q-6']);
  const sauDuyet = chuaGom({ su_kien: [...daGom, { loai: 'duyet-tam', id: 'Q-2', ket_qua: 'lat', ly_do: 'C' }, { loai: 'duyet-tam', id: 'Q-3', ket_qua: 'giu' }] });
  assert.deepEqual(sauDuyet.map((c) => [c.id, c.trang_thai]), [['Q-2', 'lat']]);
});

test('the list file under giao/ holds the unreviewed provisional decisions and every decision the spec does not hold yet', () => {
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    const tep = join(goc, '.harness', 'viec', MA, TEP_QUYET_DINH);
    assert.equal(TEP_QUYET_DINH, 'giao/quyet-dinh-tam.md', "inside the PM's write zone giao/**");
    assert.equal(existsSync(tep), false, 'no question yet: no file');
    hoi(goc, { noi_dung: 'Empty list | what to show?' });
    hoi(goc, { noi_dung: 'Build the export too?', loai_cau: 'pham-vi' });
    let s = readFileSync(tep, 'utf8');
    assert.match(s, /^# Decisions of VIEC-001 that the spec may not hold yet\n\nWritten by the harness \(`viec\.mjs`\); do not edit by hand\./);
    assert.match(
      s,
      /## Provisional decisions the PO has not reviewed \(1\)\n\n\| Code \| Question \| Option taken \(the agent's proposal\) \| Agent \| Criterion \|\n\|---\|---\|---\|---\|---\|\n\| Q-1 \| Empty list \/ what to show\? \| One grey line: "Nothing here yet" \| dev \| AC-03 \|\n/,
    );
    assert.match(s, /## Decisions made since the spec was last brought up to date \(1\)\n\n\| Code \| Question \| Decision in force \| Criterion \|\n\|---\|---\|---\|---\|\n\| Q-1 \| .* \| Provisional, follows the agent's proposal: One grey line: "Nothing here yet" \| AC-03 \|\n$/);
    assert.doesNotMatch(s, /Q-2/, 'a question still waiting for the PO is not a decision');

    ghiSuKien(goc, MA, { loai: 'nguoi-xu-ly', truong_hop: 1, id: 'Q-2', ghi_chu: 'Not now' });
    duyetTam(goc, MA, { giuHet: true });
    s = readFileSync(tep, 'utf8');
    assert.match(s, /has not reviewed \(0\)\n\nNone\.\n/);
    assert.match(s, /\| Q-1 \| .* \| Kept by the PO: One grey line: "Nothing here yet" \| AC-03 \|\n\| Q-2 \| Build the export too\? \| Answered by the PO: Not now \| AC-03 \|\n$/);
    ghiSuKien(goc, MA, { loai: 'dac-ta-dong-bo', ghi_chu: 'docs/dac-ta/notes.md v2' });
    assert.match(readFileSync(tep, 'utf8'), /brought up to date \(0\)\n\nNone\.\n$/);
  });
});

test('lowering the switch reaches an open work item at once; raising it reaches only the work items created afterwards', () => {
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    assert.equal(duocQuyetTam(goc, MA), true);
    assert.equal(hoi(goc).tam, true);
    ghiCauHinh(goc, { muc_tu_chu: 2, tu_chu: { cau_hoi: 'dung-hoi' } });
    assert.equal(duocQuyetTam(goc, MA), false);
    const q = hoi(goc);
    assert.equal(q.tam, undefined);
    assert.equal(q.dung_vi, undefined, 'it stops as at level 1, with no "could not follow" reason');
    // The provisional decision made before still waits for the PO's review, and the list is kept up to date
    assert.deepEqual(trangThai(docViec(goc, MA)), ['Q-1:tam', 'Q-2:cho-nguoi']);
    assert.throws(() => ghiNghiemThu(goc, MA, { nguoi: 'PO', ketLuan: 'chap-nhan' }), /Cannot accept: 1 provisional decision/);
    assert.match(readFileSync(join(goc, '.harness', 'viec', MA, TEP_QUYET_DINH), 'utf8'), /has not reviewed \(1\)/);
    // Settings the harness cannot read lower the work item too
    ghiCauHinh(goc, { muc_tu_chu: 2, tu_chu: { cau_hoi: 'theo de xuat' } });
    assert.equal(duocQuyetTam(goc, MA), false);
    writeFileSync(join(goc, '.harness', 'config.json'), '{ not json');
    assert.equal(duocQuyetTam(goc, MA), false);
  });
  voiDuAn({ muc_tu_chu: 1 }, (goc) => {
    ghiCauHinh(goc, { muc_tu_chu: 2 });
    assert.equal(duocQuyetTam(goc, MA), false, 'created at level 1: it stays there');
    assert.equal(hoi(goc).tam, undefined);
    taoViec(goc, { ma: 'VIEC-002', lan: 'tinh-nang', dieuKien: 'x' });
    assert.equal(duocQuyetTam(goc, 'VIEC-002'), true);
    assert.equal(duocQuyetTam(goc, 'VIEC-404'), false, 'no such work item');
  });
  // What both runners tell an agent of a work item that may settle easy questions
  assert.match(
    loiDanQuyetTam(),
    /^- Product questions in this work item: .* do not stop\. .*"Provisional decisions".*Stop and ask, as before, when the question is about money, an account or a key, a legal matter, security, real data or a change of scope/,
  );
});

test('lowering the architecture aspect gives an architecture step that is not done yet its Checkpoint 2 back', () => {
  const kienTruc = (goc) => docViec(goc, MA).cac_buoc.find((b) => b.ten === 'kien-truc');
  voiDuAn(
    { muc_tu_chu: 2 },
    (goc) => {
      assert.equal(kienTruc(goc).diem_dung, undefined);
      capNhatBuoc(goc, MA, { ten: 'y-tuong', trangThai: 'xong' });
      ghiSuKien(goc, MA, { loai: 'agent-xong', agent: 'ba', ok: true, nhat_ky: 'nk/ba.jsonl' });
      capNhatBuoc(goc, MA, { ten: 'dac-ta', trangThai: 'xong' });
      assert.equal(tiepTheo(goc, MA).buoc.diem_dung, undefined, 'the config still says tu-duyet');
      ghiCauHinh(goc, { muc_tu_chu: 2, tu_chu: { kien_truc: 'nguoi-duyet' } });
      const { buoc } = tiepTheo(goc, MA);
      assert.equal(buoc.ten, 'kien-truc');
      assert.match(buoc.diem_dung, /^Checkpoint 2/);
      assert.match(kienTruc(goc).diem_dung, /^Checkpoint 2/);
      assert.match(readFileSync(join(goc, '.harness', 'viec', MA, 'nhat-ky.md'), 'utf8'), /Checkpoint 2 added to the architecture step: the architecture aspect is back at nguoi-duyet/);
    },
    { lan: 'mvp' },
  );
});

test('the commands: su-kien says whether a question carries on or stops, tam lists and reviews, nghiem-thu takes the review, tiep notes what is owed', () => {
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    const g = ['--goc', goc, '--ma', MA];
    const hoiLenh = (them) => chay(['su-kien', ...g, '--loai', 'cau-hoi', '--noi-dung', 'What does the empty list show?', '--de-xuat', 'One grey line', '--agent', 'dev', '--ac', 'AC-03', ...them]);
    const q1 = hoiLenh(['--dao-nguoc', 'de', '--loai-cau', 'noi-dung', '--doi-cach-do']);
    assert.equal(q1.status, 0, q1.stderr);
    assert.match(q1.stdout, /Q-1: provisional decision, the work carries on with the proposal\. 1 provisional decision\(s\) now wait for the PO's review \(`viec\.mjs tam --ma VIEC-001`\)\./);
    const q2 = hoiLenh(['--dao-nguoc', 'kho', '--loai-cau', 'noi-dung']);
    assert.equal(q2.status, 0, q2.stderr);
    assert.match(q2.stdout, /Q-2: this question waits for the PO's answer; record it with `su-kien --loai nguoi-xu-ly --truong-hop 1 --id Q-2 --ghi-chu "<the answer>"`\. It could not follow the proposal: it is not marked as easy to undo\./);
    const sai = hoiLenh(['--dao-nguoc', 'maybe']);
    assert.equal(sai.status, 1);
    assert.match(sai.stderr, /^ERROR: --dao-nguoc must be de/);

    // The hard question stops the work item (exit code 3), with its code
    const dung = chay(['tiep', ...g]);
    assert.equal(dung.status, 3);
    assert.match(dung.stdout, /Q-2: What does the empty list show\? — the agent's proposal: One grey line — could not follow the proposal: it is not marked as easy to undo/);
    const traLoi = chay(['su-kien', ...g, '--loai', 'nguoi-xu-ly', '--truong-hop', '1', '--id', 'Q-2', '--ghi-chu', 'Two lines', '--khong-theo-de-xuat']);
    assert.equal(traLoi.status, 0, traLoi.stderr);
    assert.equal(docViec(goc, MA).su_kien.at(-1).theo_de_xuat, false);

    // tiep: the note for the PM goes to stderr; stdout stays the one JSON line
    const tiep = chay(['tiep', ...g]);
    assert.equal(tiep.status, 0, tiep.stderr);
    assert.match(
      tiep.stderr,
      /NOTE: 2 decision\(s\) are not in the spec yet, and one of them changes how QA measures\. Run the BA once to fold them into the spec \(the list: \.harness\/viec\/VIEC-001\/giao\/quyet-dinh-tam\.md\), then record `su-kien --loai dac-ta-dong-bo --ghi-chu "<spec file and version>"`\./,
    );
    assert.equal(JSON.parse(tiep.stdout).ten, 'y-tuong');

    const xem = chay(['tam', ...g]);
    assert.equal(xem.status, 0, xem.stderr);
    assert.match(xem.stdout, /^Questions of VIEC-001:\n {2}Q-1 \[tam\] What does the empty list show\?\n {6}Provisional, follows the agent's proposal: One grey line \(dev, AC-03\)\n {2}Q-2 \[nguoi-quyet\] /);
    assert.match(xem.stdout, /Waiting for the PO's review: Q-1\. Record what the PO says with `viec\.mjs tam --ma VIEC-001 --duyet "Q-1=giu"`/);
    assert.match(xem.stdout, /List for the handoffs: \.harness\/viec\/VIEC-001\/giao\/quyet-dinh-tam\.md\n$/);

    const chuaDuyet = chay(['nghiem-thu', ...g, '--ket-luan', 'chap-nhan']);
    assert.equal(chuaDuyet.status, 1);
    assert.match(chuaDuyet.stderr, /^ERROR: Cannot accept: 1 provisional decision\(s\) have not been reviewed by the PO \(Q-1\)/);
    assert.equal(chay(['tam', ...g, '--duyet', 'Q-7=giu']).status, 1);
    const lat = chay(['tam', ...g, '--duyet', 'Q-1=lat:Two grey lines']);
    assert.equal(lat.status, 0, lat.stderr);
    assert.match(lat.stdout, /Q-1 \[lat\] .*\n {6}Flipped by the PO, not fixed yet: Two grey lines \(dev, AC-03\)/);
    assert.match(lat.stdout, /Flipped by the PO and not fixed yet: Q-1\. Hand the change to the agent, then record `viec\.mjs su-kien --loai vong-sua --lat Q-1 --ket-qua xanh`\./);
    assert.match(chay(['tiep', ...g]).stderr, /NOTE: the PO flipped Q-1 and no fix has been recorded\. Hand the change to the agent; when it is done record `su-kien --loai vong-sua --lat Q-1 --ket-qua xanh`\./);

    assert.equal(chay(['su-kien', ...g, '--loai', 'vong-sua', '--lat', 'Q-1', '--ket-qua', 'xanh']).status, 0);
    assert.equal(chay(['su-kien', ...g, '--loai', 'dac-ta-dong-bo', '--ghi-chu', 'docs/dac-ta/notes.md v2']).status, 0);
    assert.doesNotMatch(chay(['tiep', ...g]).stderr, /NOTE: .*(not in the spec|flipped)/);
    const nhan = chay(['nghiem-thu', ...g, '--ket-luan', 'chap-nhan']);
    assert.equal(nhan.status, 0, nhan.stderr);
    assert.equal(docViec(goc, MA).nghiem_thu.ket_luan, 'chap-nhan');
  });
  // --tam and --tam-giu-het on nghiem-thu record the review with the verdict
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    const g = ['--goc', goc, '--ma', MA];
    hoi(goc);
    hoi(goc, { noi_dung: 'Second?' });
    const nhan = chay(['nghiem-thu', ...g, '--ket-luan', 'chap-nhan', '--tam', 'Q-2=giu', '--tam-giu-het']);
    assert.equal(nhan.status, 0, nhan.stderr);
    assert.deepEqual(trangThai(docViec(goc, MA)), ['Q-1:giu', 'Q-2:giu']);
  });
  assert.match(chay(['khong-co']).stdout, /Commands: tao \| buoc \| su-kien \| tam \| ac \| nghiem-thu \| tiep \| xem/);
});
