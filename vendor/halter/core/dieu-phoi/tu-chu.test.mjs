// Tests of the per-aspect autonomy switches (spec 7.3, criterion C6-5): the level as a preset, one aspect set alone,
// what an unreadable setting does, the report, what a new work item freezes, and what lowering a switch does to open work items.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docTuChu, inTuChu, khacMuc1, MAT, THAM_SO, tuChuChoViecMoi, tuChuCuaViec } from './tu-chu.mjs';
import { taoViec } from './viec.mjs';
import { t } from '../lib/i18n.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const THU_MUC = dirname(fileURLToPath(import.meta.url));
const TU_CHU_JS = join(THU_MUC, 'tu-chu.mjs');
const VIEC_JS = join(THU_MUC, 'viec.mjs');
const MUC_1 = Object.fromEntries(Object.entries(MAT).map(([k, m]) => [k, m.giaTri[0]]));
const giaTri = (kq) => Object.fromEntries(Object.entries(kq.mat).map(([k, m]) => [k, m.gia_tri]));

function voiDuAn(cauHinh, fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-tu-chu-'));
  try {
    mkdirSync(join(goc, '.harness'), { recursive: true });
    if (cauHinh !== null) writeFileSync(join(goc, '.harness', 'config.json'), typeof cauHinh === 'string' ? cauHinh : JSON.stringify(cauHinh));
    return fn(goc);
  } finally {
    xoaThuMucTam(goc);
  }
}
const chay = (tep, args) => spawnSync(process.execPath, [tep, ...args], { encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });

test('no setting, or level 1: every aspect at its first value, taken from the level', () => {
  for (const cauHinh of [{}, { muc_tu_chu: 1 }, { muc_tu_chu: null, tu_chu: null }, undefined]) {
    const kq = docTuChu(cauHinh);
    assert.equal(kq.muc, 1);
    assert.deepEqual(kq.loi, []);
    assert.deepEqual(giaTri(kq), MUC_1);
    for (const m of Object.values(kq.mat)) assert.deepEqual(m, { gia_tri: m.gia_tri, yeu_cau: m.gia_tri, nguon: 'muc' });
  }
});

test('level 2 and 3 turn on the second value of the aspects this Halter has; the others are asked for but held', () => {
  for (const muc of [2, 3]) {
    const kq = docTuChu({ muc_tu_chu: muc });
    assert.equal(kq.muc, muc);
    assert.deepEqual(kq.loi, []);
    for (const [khoa, { giaTri: [muc1, muc2], coSan }] of Object.entries(MAT)) {
      assert.deepEqual(kq.mat[khoa], coSan ? { gia_tri: muc2, yeu_cau: muc2, nguon: 'muc' } : { gia_tri: muc1, yeu_cau: muc2, nguon: 'muc', giu: 'chua-co' }, khoa);
    }
  }
  assert.equal(docTuChu({ muc_tu_chu: 2 }).mat.kien_truc.gia_tri, 'tu-duyet');
});

test('a value written for one aspect wins over the level, in both directions', () => {
  const len = docTuChu({ muc_tu_chu: 1, tu_chu: { kien_truc: 'tu-duyet' } });
  assert.deepEqual(len.mat.kien_truc, { gia_tri: 'tu-duyet', yeu_cau: 'tu-duyet', nguon: 'rieng' });
  assert.equal(len.mat.cau_hoi.gia_tri, 'dung-hoi', 'the other aspects stay with the level');
  const xuong = docTuChu({ muc_tu_chu: 2, tu_chu: { kien_truc: 'nguoi-duyet' } });
  assert.deepEqual(xuong.mat.kien_truc, { gia_tri: 'nguoi-duyet', yeu_cau: 'nguoi-duyet', nguon: 'rieng' });
  // The questions aspect alone, raised at level 1 (this Halter has it since 05/12/2026)
  const cauHoi = docTuChu({ tu_chu: { cau_hoi: 'theo-de-xuat' } });
  assert.deepEqual(cauHoi.loi, []);
  assert.deepEqual(cauHoi.mat.cau_hoi, { gia_tri: 'theo-de-xuat', yeu_cau: 'theo-de-xuat', nguon: 'rieng' });
  // The fast-lane aspect alone (since 06/12/2026)
  const nhanh = docTuChu({ tu_chu: { lan_nhanh: 'tu-hoan-thanh' } });
  assert.deepEqual(nhanh.mat.lan_nhanh, { gia_tri: 'tu-hoan-thanh', yeu_cau: 'tu-hoan-thanh', nguon: 'rieng' });
  // Verification by risk alone (since 06/12/2026, batch 6)
  const ruiRo = docTuChu({ tu_chu: { kiem_chung: 'theo-rui-ro' } });
  assert.deepEqual(ruiRo.mat.kiem_chung, { gia_tri: 'theo-rui-ro', yeu_cau: 'theo-rui-ro', nguon: 'rieng' });
  // Lessons in batches alone (since 06/12/2026, batch 8): every aspect now has its second value
  const theoLo = docTuChu({ tu_chu: { bai_hoc: 'theo-lo' } });
  assert.deepEqual(theoLo.loi, []);
  assert.deepEqual(theoLo.mat.bai_hoc, { gia_tri: 'theo-lo', yeu_cau: 'theo-lo', nguon: 'rieng' });
  assert.deepEqual(Object.entries(MAT).filter(([, m]) => !m.coSan).map(([k]) => k), []);
});

test('the numbers under tu_chu: their defaults unless a valid whole number is written; an error anywhere puts them all back', () => {
  const macDinh = { tran_quyet_dinh_tam: 10, lan_nhanh_tran_tep: 8, lan_nhanh_tran_dong: 200, nhip_soat_sau: 5, goi_tran_tep: 10, goi_tran_dong: 400, retro_giua_viec: 10, song_song_toi_da: 2 };
  assert.deepEqual(Object.keys(THAM_SO), Object.keys(macDinh));
  assert.deepEqual(docTuChu({}).tham_so, macDinh);
  assert.deepEqual(docTuChu({ tu_chu: { tran_quyet_dinh_tam: 3 } }).tham_so, { ...macDinh, tran_quyet_dinh_tam: 3 });
  assert.deepEqual(docTuChu({ tu_chu: { tran_quyet_dinh_tam: 0 } }).tham_so, { ...macDinh, tran_quyet_dinh_tam: 0 }, '0: every question stops');
  assert.deepEqual(docTuChu({ tu_chu: { tran_quyet_dinh_tam: 3 } }).loi, []);
  assert.deepEqual(docTuChu({ tu_chu: { lan_nhanh_tran_tep: 0, lan_nhanh_tran_dong: 50, nhip_soat_sau: 1 } }).tham_so, { ...macDinh, lan_nhanh_tran_tep: 0, lan_nhanh_tran_dong: 50, nhip_soat_sau: 1 });
  assert.deepEqual(docTuChu({ tu_chu: { goi_tran_tep: 4, goi_tran_dong: 0 } }).tham_so, { ...macDinh, goi_tran_tep: 4, goi_tran_dong: 0 });
  assert.deepEqual(docTuChu({ tu_chu: { retro_giua_viec: 0 } }).tham_so, { ...macDinh, retro_giua_viec: 0 }, '0: no mid-work Retro');
  const loi = docTuChu({ muc_tu_chu: 5, tu_chu: { tran_quyet_dinh_tam: 3 } });
  assert.equal(loi.loi.length, 1);
  assert.deepEqual(loi.tham_so, macDinh);
  // nhip_soat_sau 0 would mean "a batch of nothing is due": an error, as are fractions and text
  for (const [khoa, giaTri] of [['nhip_soat_sau', 0], ['lan_nhanh_tran_tep', 2.5], ['lan_nhanh_tran_dong', '200'], ['lan_nhanh_tran_tep', -1], ['goi_tran_tep', 1.5], ['goi_tran_dong', -3], ['retro_giua_viec', -1], ['retro_giua_viec', '10']]) {
    const kq = docTuChu({ tu_chu: { [khoa]: giaTri } });
    assert.equal(kq.loi.length, 1, `${khoa}=${giaTri}`);
    assert.deepEqual(kq.tham_so, macDinh);
  }
  // The ceiling of parallel runs sits next to the parallel switch, under chay_agent (batch 7a); 0 would forbid any run
  assert.deepEqual(docTuChu({ chay_agent: { song_song_toi_da: 3 } }).tham_so, { ...macDinh, song_song_toi_da: 3 });
  for (const giaTri of [0, 1.5, '2']) {
    const kq = docTuChu({ chay_agent: { song_song_toi_da: giaTri } });
    assert.match(kq.loi.join('\n'), /chay_agent\.song_song_toi_da is .*; it must be a whole number, 1 or more/, String(giaTri));
    assert.deepEqual(kq.tham_so, macDinh);
  }
  assert.match(docTuChu({ tu_chu: { song_song_toi_da: 3 } }).loi.join('\n'), /tu_chu\.song_song_toi_da: this number is written at chay_agent\.song_song_toi_da/);
});

test('a work item runs at the value it was created with, unless the config was lowered since: lowering takes effect at once', () => {
  const viec = { tu_chu: { kien_truc: 'tu-duyet', cau_hoi: 'theo-de-xuat' } };
  assert.equal(tuChuCuaViec(viec, { muc_tu_chu: 2 }, 'cau_hoi'), 'theo-de-xuat');
  assert.equal(tuChuCuaViec(viec, { muc_tu_chu: 1 }, 'cau_hoi'), 'dung-hoi', 'lowered: at once');
  assert.equal(tuChuCuaViec(viec, { muc_tu_chu: 2, tu_chu: { cau_hoi: 'dung-hoi' } }, 'cau_hoi'), 'dung-hoi');
  assert.equal(tuChuCuaViec(viec, { muc_tu_chu: 2, tu_chu: { cau_hoi: 'dung-hoi' } }, 'kien_truc'), 'tu-duyet', 'the other aspect is untouched');
  // Raised after the work item was created: the work item keeps its first value
  assert.equal(tuChuCuaViec({ tu_chu: { kien_truc: 'nguoi-duyet', cau_hoi: 'dung-hoi' } }, { muc_tu_chu: 2 }, 'cau_hoi'), 'dung-hoi');
  // A work item from before the field existed, or holding a value nobody knows: the first value
  assert.equal(tuChuCuaViec({}, { muc_tu_chu: 2 }, 'cau_hoi'), 'dung-hoi');
  assert.equal(tuChuCuaViec({ tu_chu: { cau_hoi: 'bat-ky' } }, { muc_tu_chu: 2 }, 'cau_hoi'), 'dung-hoi');
  // An error in the config lowers every open work item too
  assert.equal(tuChuCuaViec(viec, { muc_tu_chu: 2, tu_chu: { la: 1 } }, 'cau_hoi'), 'dung-hoi');
  // An aspect that is not frozen per work item is read from the config alone
  assert.equal(tuChuCuaViec(viec, { muc_tu_chu: 2 }, 'bai_hoc'), 'theo-lo');
  assert.equal(tuChuCuaViec(viec, { muc_tu_chu: 1 }, 'bai_hoc'), 'tung-bai');
});

test('the parallel switch keeps its old key chay_agent.song_song, and that key wins over the level', () => {
  // The project template writes the key, so raising the level does not start parallel runs
  const mau = docTuChu({ muc_tu_chu: 2, chay_agent: { che_do: 'terminal', song_song: 'nguoi-duyet' } });
  assert.deepEqual(mau.mat.song_song, { gia_tri: 'nguoi-duyet', yeu_cau: 'nguoi-duyet', nguon: 'rieng' });
  // Built since batch 7a: tu-dong takes effect, from its key or from the level
  assert.deepEqual(docTuChu({ chay_agent: { song_song: 'tu-dong' } }).mat.song_song, { gia_tri: 'tu-dong', yeu_cau: 'tu-dong', nguon: 'rieng' });
  assert.deepEqual(docTuChu({ muc_tu_chu: 2, chay_agent: {} }).mat.song_song, { gia_tri: 'tu-dong', yeu_cau: 'tu-dong', nguon: 'muc' });
  const saiCho = docTuChu({ tu_chu: { song_song: 'tu-dong' } });
  assert.match(saiCho.loi.join('\n'), /tu_chu\.song_song: this aspect is written at chay_agent\.song_song/);
});

test('a level, an aspect or a value the harness does not know is an error, and every aspect then runs at its first value', () => {
  const ca = [
    [{ muc_tu_chu: '2' }, /muc_tu_chu is "2"; it must be 1, 2 or 3/],
    [{ muc_tu_chu: 0 }, /muc_tu_chu is 0/],
    [{ muc_tu_chu: 4 }, /muc_tu_chu is 4/],
    [{ muc_tu_chu: 2.5 }, /muc_tu_chu is 2\.5/],
    [{ muc_tu_chu: true }, /muc_tu_chu is true/],
    [{ muc_tu_chu: 2, tu_chu: [] }, /tu_chu is \[\]; it must be an object/],
    [{ muc_tu_chu: 2, tu_chu: 'tu-duyet' }, /tu_chu is "tu-duyet"/],
    [{ muc_tu_chu: 2, tu_chu: { kientruc: 'nguoi-duyet' } }, /tu_chu\.kientruc is not a key the harness knows; the keys under tu_chu are: kien_truc, cau_hoi, lan_nhanh, kiem_chung, bai_hoc, tran_quyet_dinh_tam/],
    [{ muc_tu_chu: 2, tu_chu: { tran_quyet_dinh_tam: -1 } }, /tu_chu\.tran_quyet_dinh_tam is -1; it must be a whole number, 0 or more/],
    [{ muc_tu_chu: 2, tu_chu: { tran_quyet_dinh_tam: '5' } }, /tu_chu\.tran_quyet_dinh_tam is "5"; it must be a whole number/],
    [{ muc_tu_chu: 2, tu_chu: { tran_quyet_dinh_tam: 2.5 } }, /tu_chu\.tran_quyet_dinh_tam is 2\.5/],
    [{ muc_tu_chu: 2, tu_chu: { cau_hoi: 'theo de xuat' } }, /tu_chu\.cau_hoi is "theo de xuat"; it must be one of: dung-hoi, theo-de-xuat/],
    [{ muc_tu_chu: 2, tu_chu: { kien_truc: true } }, /tu_chu\.kien_truc is true/],
    [{ muc_tu_chu: 2, tu_chu: { __proto__: null, constructor: 'tu-duyet' } }, /tu_chu\.constructor is not a key the harness knows/],
    [{ muc_tu_chu: 2, chay_agent: { song_song: 'luon-luon' } }, /chay_agent\.song_song is "luon-luon"; it must be one of: nguoi-duyet, tu-dong/],
  ];
  for (const [cauHinh, mau] of ca) {
    const kq = docTuChu(cauHinh);
    assert.match(kq.loi.join('\n'), mau, JSON.stringify(cauHinh));
    assert.deepEqual(giaTri(kq), MUC_1, `unknown never means more autonomy: ${JSON.stringify(cauHinh)}`);
  }
  // A valid value next to an error is held too, and says why
  const kq = docTuChu({ muc_tu_chu: 1, tu_chu: { kien_truc: 'tu-duyet', lan_nhanh: 'nhanh' } });
  assert.deepEqual(kq.mat.kien_truc, { gia_tri: 'nguoi-duyet', yeu_cau: 'tu-duyet', nguon: 'rieng', giu: 'loi' });
  assert.equal(kq.loi.length, 1);
  // Two errors are both reported
  assert.equal(docTuChu({ muc_tu_chu: 9, tu_chu: { x: 1 } }).loi.length, 2);
});

test('the report names each aspect, its value, where it comes from and what it means; every printable value has its sentence', () => {
  for (const [khoa, { giaTri: [muc1, muc2], coSan }] of Object.entries(MAT)) {
    for (const v of coSan ? [muc1, muc2] : [muc1]) {
      assert.doesNotMatch(t('dieu-phoi', `tuChu.means.${khoa}.${v}`, {}, { HALTER_LANG: 'en' }), /^dieu-phoi:/, `${khoa}.${v} has no sentence in the catalog`);
    }
  }
  const bc = inTuChu('/du-an', docTuChu({ muc_tu_chu: 2, tu_chu: { cau_hoi: 'dung-hoi' }, chay_agent: { song_song: 'nguoi-duyet' } }));
  assert.match(bc, /Autonomy of \/du-an \(level 2, read from \.harness\/config\.json\):/);
  assert.match(bc, /tu_chu\.kien_truc: tu-duyet {2}\(from level 2\)\n {6}No Checkpoint 2/);
  assert.match(bc, /The other value is "nguoi-duyet"\. To set this aspect alone, the PO writes it at tu_chu\.kien_truc\./);
  assert.match(bc, /tu_chu\.cau_hoi: dung-hoi {2}\(written at tu_chu\.cau_hoi\)/);
  assert.match(bc, /tu_chu\.lan_nhanh: tu-hoan-thanh {2}\(from level 2\)\n {6}A bug fix or a small tweak completes by itself when the machine check passes/);
  assert.match(bc, /tu_chu\.kiem_chung: theo-rui-ro {2}\(from level 2\)\n {6}What a slice goes through follows its risk/);
  assert.match(bc, /tu_chu\.bai_hoc: theo-lo {2}\(from level 2\)\n {6}Lessons waiting for the PO's approval are shown together once 5 wait/);
  assert.match(bc, /tu_chu\.goi_tran_dong: 400\n {6}A slice that changes more lines than this/);
  assert.match(bc, /tu_chu\.nhip_soat_sau: 5\n {6}A batch review of fast-lane work items is due once this many wait/);
  assert.match(bc, /chay_agent\.song_song: nguoi-duyet {2}\(written at chay_agent\.song_song\)\n.*\n {6}The other value is "tu-dong"\. To set this aspect alone, the PO writes it at chay_agent\.song_song\./);
  assert.match(bc, /chay_agent\.song_song_toi_da: 2\n {6}Most agent sessions the runners let run at the same time in one project\./);
  assert.match(bc, /tu_chu\.tran_quyet_dinh_tam: 10\n {6}Ceiling of provisional decisions the PO has not reviewed in one work item/);
  assert.match(bc, /raising a switch reaches only the work items created afterwards; lowering one takes effect at once in every open work item\.$/);
  assert.doesNotMatch(bc, /ERRORS/);
  assert.doesNotMatch(bc, /dieu-phoi:/, 'no catalog key is missing');
  // The questions aspect at its second value says what still stops
  const cauHoi = inTuChu('/du-an', docTuChu({ muc_tu_chu: 2, tu_chu: { tran_quyet_dinh_tam: 4 } }));
  assert.match(cauHoi, /tu_chu\.cau_hoi: theo-de-xuat {2}\(from level 2\)\n {6}A product question that is easy to undo follows the agent's proposal and does not stop the work; the PO reviews those decisions in one batch\. A question about money, an account or a key, a legal matter, security, real data or the scope still stops\./);
  assert.match(cauHoi, /tu_chu\.tran_quyet_dinh_tam: 4\n/);

  const loi = inTuChu('/du-an', docTuChu({ muc_tu_chu: 2, tu_chu: { kien_truc: 'tu-duyet', la: 1 } }));
  assert.match(loi, /tu_chu\.kien_truc: nguoi-duyet {2}\(written at tu_chu\.kien_truc\)\n.*\n {6}The config asks for "tu-duyet"; held back until the errors below are fixed\./);
  assert.match(loi, /ERRORS in the autonomy settings\. While they stand, every aspect runs as at level 1:\n {2}- tu_chu\.la is not a key the harness knows/);
});

test('the command prints the report; exit code 1 and the error when a setting cannot be read; --json for programs', () => {
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    const r = chay(TU_CHU_JS, ['--goc', goc]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\(level 2, read from \.harness\/config\.json\)/);
    assert.match(r.stdout, /tu_chu\.kien_truc: tu-duyet/);
    const json = JSON.parse(chay(TU_CHU_JS, ['--goc', goc, '--json']).stdout);
    assert.equal(json.mat.kien_truc.gia_tri, 'tu-duyet');
    assert.deepEqual(json.loi, []);
  });
  voiDuAn({ muc_tu_chu: 'hai' }, (goc) => {
    const r = chay(TU_CHU_JS, ['--goc', goc]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /muc_tu_chu is "hai"; it must be 1, 2 or 3/);
    assert.match(r.stdout, /tu_chu\.kien_truc: nguoi-duyet/);
  });
  // No config file: level 1. A config that is not JSON: an error, not a guess
  voiDuAn(null, (goc) => assert.match(chay(TU_CHU_JS, ['--goc', goc]).stdout, /\(level 1,/));
  voiDuAn('{ "muc_tu_chu": 2,, }', (goc) => {
    const r = chay(TU_CHU_JS, ['--goc', goc]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^ERROR: /);
  });
});

test('a new work item freezes the values in effect; Checkpoint 2 follows the architecture aspect (C6-5)', () => {
  const diemDung = (v) => v.cac_buoc.filter((b) => b.diem_dung).map((b) => b.diem_dung.slice(0, 12));
  const nhatKy = (goc, ma) => readFileSync(join(goc, '.harness', 'viec', ma, 'nhat-ky.md'), 'utf8');
  const VIEC_MUC_1 = { kien_truc: 'nguoi-duyet', cau_hoi: 'dung-hoi', lan_nhanh: 'nguoi-nghiem-thu', kiem_chung: 'day-du' };
  assert.deepEqual(tuChuChoViecMoi(docTuChu({})), VIEC_MUC_1, 'only the aspects frozen per work item');
  assert.deepEqual(khacMuc1(VIEC_MUC_1), []);
  assert.deepEqual(khacMuc1({ ...VIEC_MUC_1, kien_truc: 'tu-duyet', la: 'x' }), ['kien_truc=tu-duyet']);

  // Level 1, nothing else written
  voiDuAn({ muc_tu_chu: 1 }, (goc) => {
    const v = taoViec(goc, { ma: 'VIEC-001', lan: 'mvp', dieuKien: 'x' });
    assert.deepEqual(v.tu_chu, VIEC_MUC_1);
    assert.deepEqual(diemDung(v), ['Checkpoint 1', 'Checkpoint 2', 'Checkpoint 3']);
    assert.doesNotMatch(nhatKy(goc, 'VIEC-001'), /Autonomy/);
  });
  // Level 1 with the architecture aspect alone raised: no Checkpoint 2, and the work item's log says why
  voiDuAn({ muc_tu_chu: 1, tu_chu: { kien_truc: 'tu-duyet' } }, (goc) => {
    const v = taoViec(goc, { ma: 'VIEC-001', lan: 'module-moi', dieuKien: 'x' });
    assert.equal(v.tu_chu.kien_truc, 'tu-duyet');
    assert.deepEqual(diemDung(v), ['Checkpoint 1', 'Checkpoint 3']);
    assert.match(nhatKy(goc, 'VIEC-001'), /Autonomy at creation \(level 1\): kien_truc=tu-duyet/);
  });
  // Level 2 with the architecture aspect alone held: Checkpoint 2 stays
  voiDuAn({ muc_tu_chu: 2, tu_chu: { kien_truc: 'nguoi-duyet' } }, (goc) => {
    assert.deepEqual(diemDung(taoViec(goc, { ma: 'VIEC-001', lan: 'mvp', dieuKien: 'x' })), ['Checkpoint 1', 'Checkpoint 2', 'Checkpoint 3']);
  });
  // A lane without Checkpoint 2 is not given one
  voiDuAn({ muc_tu_chu: 1 }, (goc) => {
    assert.deepEqual(diemDung(taoViec(goc, { ma: 'VIEC-001', lan: 'tinh-nang', dieuKien: 'x' })), ['Checkpoint 1', 'Checkpoint 3']);
  });
  // Level "2" as text used to count as level 2; now it is an error and the work item is created as at level 1
  voiDuAn({ muc_tu_chu: '2' }, (goc) => {
    const v = taoViec(goc, { ma: 'VIEC-001', lan: 'mvp', dieuKien: 'x' });
    assert.deepEqual(v.tu_chu, VIEC_MUC_1);
    assert.deepEqual(diemDung(v), ['Checkpoint 1', 'Checkpoint 2', 'Checkpoint 3']);
    assert.match(nhatKy(goc, 'VIEC-001'), /Autonomy settings hold an error, the work item is created as at level 1: muc_tu_chu is "2"/);
  });
  // The frozen values stay when the config changes afterwards
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    taoViec(goc, { ma: 'VIEC-001', lan: 'mvp', dieuKien: 'x' });
    writeFileSync(join(goc, '.harness', 'config.json'), JSON.stringify({ muc_tu_chu: 1 }));
    const v = JSON.parse(readFileSync(join(goc, '.harness', 'viec', 'VIEC-001', 'trang-thai.json'), 'utf8'));
    assert.equal(v.tu_chu.kien_truc, 'tu-duyet');
    assert.equal(v.cac_buoc.find((b) => b.ten === 'kien-truc').diem_dung, undefined);
    assert.deepEqual(diemDung(taoViec(goc, { ma: 'VIEC-002', lan: 'mvp', dieuKien: 'x' })), ['Checkpoint 1', 'Checkpoint 2', 'Checkpoint 3']);
  });
});

test('viec.mjs tao and tiep tell the PM when the autonomy settings hold an error, and keep stdout as it was', () => {
  voiDuAn({ muc_tu_chu: 2, tu_chu: { kien_truc: 'tu duyet' } }, (goc) => {
    const tao = chay(VIEC_JS, ['tao', '--goc', goc, '--ma', 'VIEC-001', '--lan', 'mvp', '--tieu-de', 'MVP', '--dieu-kien', 'report passes']);
    assert.equal(tao.status, 0, tao.stderr);
    assert.match(tao.stderr, /NOTE: the autonomy settings in \.harness\/config\.json hold an error, so every aspect runs as at level 1 until it is fixed: tu_chu\.kien_truc is "tu duyet"/);
    assert.match(tao.stdout, /VIEC-001/);
    const tiep = chay(VIEC_JS, ['tiep', '--goc', goc, '--ma', 'VIEC-001']);
    assert.equal(tiep.status, 0, tiep.stderr);
    assert.match(tiep.stderr, /NOTE: the autonomy settings/);
    assert.equal(JSON.parse(tiep.stdout).ten, 'y-tuong', 'stdout is still the one JSON line the PM reads');
  });
  voiDuAn({ muc_tu_chu: 2 }, (goc) => {
    const tao = chay(VIEC_JS, ['tao', '--goc', goc, '--ma', 'VIEC-001', '--lan', 'mvp', '--tieu-de', 'MVP', '--dieu-kien', 'report passes']);
    assert.equal(tao.status, 0, tao.stderr);
    assert.doesNotMatch(tao.stderr, /autonomy/);
  });
});

test('rule 5: an aspect the harness lowered runs at its first value whatever the config asks; a broken log lowers every aspect', () => {
  const ha = { mat: { lan_nhanh: [{ luc: '2026-12-06T08:00:00.000Z', ly_do: 'VIEC-007 failed its review afterwards', nguon: 'soat-sau/VIEC-007' }] }, hong: false };
  const kq = docTuChu({ muc_tu_chu: 2, tu_chu_ha: ha });
  assert.deepEqual(kq.mat.lan_nhanh, { gia_tri: 'nguoi-nghiem-thu', yeu_cau: 'tu-hoan-thanh', nguon: 'muc', giu: 'ha' });
  assert.equal(kq.mat.kien_truc.gia_tri, 'tu-duyet', 'the other aspects keep their value');
  assert.deepEqual(kq.loi, [], 'a lowering is not an error in the settings');
  // At once, also in a work item created at the second value
  assert.equal(tuChuCuaViec({ tu_chu: { lan_nhanh: 'tu-hoan-thanh' } }, { muc_tu_chu: 2, tu_chu_ha: ha }, 'lan_nhanh'), 'nguoi-nghiem-thu');
  // An aspect already at its first value: nothing to hold
  assert.deepEqual(docTuChu({ tu_chu_ha: ha }).mat.lan_nhanh, { gia_tri: 'nguoi-nghiem-thu', yeu_cau: 'nguoi-nghiem-thu', nguon: 'muc' });
  // A line that cannot be read, or an aspect nobody knows: every aspect at its first value (unknown never means more autonomy)
  for (const h of [{ mat: {}, hong: true }, { mat: { la: [] }, hong: false }]) {
    const tat = docTuChu({ muc_tu_chu: 2, tu_chu_ha: h });
    for (const [k, m] of Object.entries(tat.mat)) assert.equal(m.gia_tri, MAT[k].giaTri[0], k);
    assert.equal(tat.ha.hong, true);
  }
  const bc = inTuChu('/du-an', kq);
  assert.match(bc, /tu_chu\.lan_nhanh: nguoi-nghiem-thu {2}\(from level 2\)\n.*\n {6}The config asks for "tu-hoan-thanh"; the harness lowered this aspect by itself/);
  assert.match(bc, /Lowered by the harness \(\.harness\/tu-chu-ha\.jsonl\):\n {2}- lan_nhanh: VIEC-007 failed its review afterwards \(soat-sau\/VIEC-007, 2026-12-06T08:00:00\.000Z\)/);
  assert.match(bc, /the PO deletes its line \(or the whole file\) and commits with HARNESS_CHO_PHEP_NEN=1/);
  assert.doesNotMatch(bc, /dieu-phoi:/, 'no catalog key is missing');
});
