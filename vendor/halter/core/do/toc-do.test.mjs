// Tests of the speed and autonomy numbers of the metrics board (C8; batch 8), the PM's sessions (phien-pm.mjs) and the
// conditions for raising an aspect (len-muc.mjs, `tu-chu.mjs --danh-gia`). The sample data is built in a temp folder; the
// expected numbers, computed by hand, are written next to each comparison.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inBangDo, tinhTocDo } from './bang-do.mjs';
import { danhGiaLenMuc, DIEU_KIEN, inLenMuc } from './len-muc.mjs';
import { phienPm, tenThuMucDuAn } from './phien-pm.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

process.env.HALTER_LANG = 'en';
const TU_CHU_JS = join(dirname(fileURLToPath(import.meta.url)), '..', 'dieu-phoi', 'tu-chu.mjs');
const BANG_GIA = { model: { 'm-1': { input: 1, output: 10, doc_cache: 0.1, ghi_cache_5m: 1.25, ghi_cache_1h: 2 } } };

function voiTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-toc-do-'));
  try {
    return fn(goc);
  } finally {
    xoaThuMucTam(goc);
  }
}
const ghi = (goc, p, s) => {
  mkdirSync(dirname(join(goc, p)), { recursive: true });
  writeFileSync(join(goc, p), typeof s === 'string' ? s : JSON.stringify(s, null, 2));
};
const jsonl = (ds) => ds.map((x) => JSON.stringify(x)).join('\n') + '\n';
const viec = (goc, ma, v) => ghi(goc, `.harness/viec/${ma}/trang-thai.json`, { ma, lan: 'tinh-nang', cac_buoc: [], su_kien: [], ...v });
/** One assistant turn of a transcript, with its usage. */
const luot = (id, luc, usage) => ({ type: 'assistant', timestamp: luc, message: { id, model: 'm-1', usage, content: [{ type: 'text', text: 'ok' }] } });

test('speed and autonomy: PO wait, creation to acceptance, flipped decisions, closing wait, gate time and fixes after acceptance, by hand', () => {
  voiTam((goc) => {
    // VIEC-001: a question that stopped 01:00 → answered 03:00 (2 h); reached Checkpoint 3 at 08:00 → done 10:00 (2 h). 4 h in all.
    viec(goc, 'VIEC-001', {
      tao_luc: '2026-12-01T00:00:00.000Z',
      nghiem_thu: { ket_luan: 'chap-nhan', tieu_chi: {}, luc: '2026-12-01T10:00:00.000Z' },
      cac_buoc: [{ ten: 'nghiem-thu', diem_dung: 'Checkpoint 3: …', trang_thai: 'xong', luc: '2026-12-01T10:00:00.000Z' }],
      su_kien: [
        { loai: 'cau-hoi', id: 'Q-1', noi_dung: 'Which colour?', luc: '2026-12-01T01:00:00.000Z' },
        { loai: 'nguoi-xu-ly', truong_hop: 1, id: 'Q-1', ghi_chu: 'Blue', luc: '2026-12-01T03:00:00.000Z' },
        { loai: 'toi-diem-dung', buoc: 'nghiem-thu', luc: '2026-12-01T08:00:00.000Z' },
      ],
    });
    // VIEC-002: two provisional decisions (one kept, one flipped) wait for nobody; Checkpoint 1 from 00:00 to 01:00 (1 h)
    viec(goc, 'VIEC-002', {
      tao_luc: '2026-12-02T00:00:00.000Z',
      nghiem_thu: { ket_luan: 'chap-nhan', tieu_chi: {}, luc: '2026-12-02T20:00:00.000Z' },
      cac_buoc: [{ ten: 'dac-ta', diem_dung: 'Checkpoint 1: …', trang_thai: 'xong', luc: '2026-12-02T01:00:00.000Z' }],
      su_kien: [
        { loai: 'toi-diem-dung', buoc: 'dac-ta', luc: '2026-12-02T00:00:00.000Z' },
        { loai: 'cau-hoi', id: 'Q-1', tam: true, luc: '2026-12-02T02:00:00.000Z' },
        { loai: 'cau-hoi', id: 'Q-2', tam: true, luc: '2026-12-02T02:30:00.000Z' },
        { loai: 'duyet-tam', id: 'Q-1', ket_qua: 'giu', luc: '2026-12-02T19:00:00.000Z' },
        { loai: 'duyet-tam', id: 'Q-2', ket_qua: 'lat', ly_do: 'Grey', luc: '2026-12-02T19:00:00.000Z' },
      ],
    });
    // VIEC-003 fixes VIEC-001, accepted before it was created; VIEC-004 failed its review afterwards; VIEC-005 names an item not accepted
    viec(goc, 'VIEC-003', { lan: 'sua-loi', tao_luc: '2026-12-03T00:00:00.000Z', nguon_viec: ['VIEC-001'] });
    viec(goc, 'VIEC-004', { lan: 'sua-loi', tao_luc: '2026-12-03T01:00:00.000Z', su_kien: [{ loai: 'soat-sau', ket_qua: 'truot', xanh_gia: true }] });
    viec(goc, 'VIEC-005', { lan: 'sua-loi', tao_luc: '2026-12-03T02:00:00.000Z', nguon_viec: ['VIEC-004'] });
    // Closing waits 4, 10, 60 s (a line without the field does not count): median 10 s
    ghi(goc, '.harness/chi-phi.jsonl', jsonl([{ ma_viec: 'VIEC-001', cho_dong_ms: 4000 }, { ma_viec: 'VIEC-001', cho_dong_ms: 60000 }, { ma_viec: 'VIEC-002' }, { ma_viec: 'VIEC-002', cho_dong_ms: 10000 }]));
    // Gate log in the git directory: fast runs 2, 4, 9 s in the period (median 4), one fast run 40 days ago left out
    const gan = new Date(Date.now() - 864e5).toISOString();
    const cu = new Date(Date.now() - 40 * 864e5).toISOString();
    ghi(goc, '.git/harness-gate-thoi-gian.jsonl', jsonl([{ luc: gan, che_do: 'nhanh', giay: 9 }, { luc: gan, che_do: 'nhanh', giay: 2 }, { luc: cu, che_do: 'nhanh', giay: 300 }, { luc: gan, che_do: 'nhanh', giay: 4 }, { luc: gan, che_do: 'day-du', giay: 100 }]));

    const ds = tinhTocDo(goc, { tuyChonPm: { cauHinhClaude: join(goc, 'khong-co'), bangGia: BANG_GIA } });
    const c = Object.fromEntries(ds.map((x) => [x.ma, x]));
    assert.deepEqual(Object.keys(c), ['cho-po', 'tao-den-nghiem-thu', 'lat-quyet-dinh', 'cho-dong', 'thoi-gian-cong', 'phien-pm', 'sua-sau-nghiem-thu']);
    // 1. VIEC-001 4 h, VIEC-002 1 h: median 2.5 h over 2 work items
    assert.deepEqual([c['cho-po'].gia_tri, c['cho-po'].mau], [2.5, 2]);
    assert.ok(c['cho-po'].chi_tiet.some((d) => /VIEC-001: 4 h \(1 question\(s\) that stopped the work, 1 checkpoint\(s\)\)/.test(d)));
    // 2. 10 h and 20 h: median 15 h
    assert.deepEqual([c['tao-den-nghiem-thu'].gia_tri, c['tao-den-nghiem-thu'].mau], [15, 2]);
    // 3. 3 questions: 1 stopped, 2 provisional, 2 reviewed, 1 flipped → 1/2
    assert.deepEqual([c['lat-quyet-dinh'].tu, c['lat-quyet-dinh'].mau, c['lat-quyet-dinh'].gia_tri], [1, 2, 0.5]);
    assert.match(c['lat-quyet-dinh'].chi_tiet[0], /3 question\(s\): 1 stopped for the PO, 2 followed the agent's proposal; 2 reviewed, 1 flipped/);
    // 4. median 10 s over 3 sessions
    assert.deepEqual([c['cho-dong'].gia_tri, c['cho-dong'].mau], [10, 3]);
    // 5. fast gate median 4 s over 3 runs; the full gate listed
    assert.deepEqual([c['thoi-gian-cong'].gia_tri, c['thoi-gian-cong'].mau], [4, 3]);
    assert.ok(c['thoi-gian-cong'].chi_tiet.some((d) => /day-du: 1 run\(s\), median 100 s/.test(d)));
    // 6. no profile folder for this project: no data, never a 0
    assert.equal(c['phien-pm'].gia_tri, null);
    // 7. VIEC-003 (fixes accepted VIEC-001) and VIEC-004 (failed review); VIEC-005 names VIEC-004, which was never accepted
    assert.deepEqual([c['sua-sau-nghiem-thu'].gia_tri, c['sua-sau-nghiem-thu'].mau], [2, 2]);
    const bang = inBangDo(ds, goc);
    assert.match(bang, /Speed and autonomy[^\n]*\n1\. PO wait per work item \(median\): 2\.5 h \(over 2 work items\)/);
    assert.match(bang, /6\. Cost of the PM's own sessions: no data yet/);
    assert.doesNotMatch(bang, /do:/, 'no catalog key is missing');
  });
});

test('speed and autonomy without data: every number says "no data yet"', () => {
  voiTam((goc) => {
    for (const x of tinhTocDo(goc, { tuyChonPm: { cauHinhClaude: join(goc, 'khong-co') } })) assert.equal(x.gia_tri, null, x.ma);
  });
});

test('the PM sessions: transcripts of the project folder that no runner started, priced with the price table', () => {
  voiTam((goc) => {
    const duAn = join(goc, 'du-an');
    const hoSo = join(goc, 'ho-so');
    mkdirSync(duAn, { recursive: true });
    ghi(duAn, '.harness/chi-phi.jsonl', jsonl([{ ma_viec: 'VIEC-001', agent: 'dev', ma_phien: 'runner-1' }]));
    const thuMuc = `projects/${tenThuMucDuAn(duAn)}`;
    // PM session: 2 turns over 30 minutes. Turn 1: 1000 in, 100 out = (1000·1 + 100·10)/1e6 = 0.002; turn 2: 2000 cache read = 0.0002
    ghi(hoSo, `${thuMuc}/pm-1.jsonl`, jsonl([
      { type: 'user', timestamp: '2026-12-06T08:00:00.000Z', message: { content: 'Start VIEC-001' } },
      luot('a1', '2026-12-06T08:10:00.000Z', { input_tokens: 1000, output_tokens: 100 }),
      luot('a2', '2026-12-06T08:30:00.000Z', { cache_read_input_tokens: 2000 }),
    ]));
    // The runner's own session and a session with no agent turn are left out
    ghi(hoSo, `${thuMuc}/runner-1.jsonl`, jsonl([luot('b1', '2026-12-06T09:00:00.000Z', { input_tokens: 5000 })]));
    ghi(hoSo, `${thuMuc}/trong.jsonl`, jsonl([{ type: 'user', timestamp: '2026-12-06T10:00:00.000Z', message: { content: 'hi' } }]));
    assert.equal(tenThuMucDuAn('D:\\AI\\du-an'), 'D--AI-du-an');
    const p = phienPm(duAn, { cauHinhClaude: hoSo, bangGia: BANG_GIA });
    assert.deepEqual(p.phien.map((x) => [x.ma_phien, x.usd, x.phut, x.luot]), [['pm-1', 0.0022, 30, 2]]);
    assert.deepEqual([p.tong_usd, p.tong_phut, p.thieu_gia], [0.0022, 30, []]);
    // A model the price table lacks: the session is listed without a price
    assert.deepEqual(phienPm(duAn, { cauHinhClaude: hoSo, bangGia: { model: {} } }).thieu_gia, ['m-1']);
    const c = tinhTocDo(duAn, { tuyChonPm: { cauHinhClaude: hoSo, bangGia: BANG_GIA } }).find((x) => x.ma === 'phien-pm');
    assert.deepEqual([c.gia_tri, c.mau], [0.0022, 1]);
  });
});

test('raising: an aspect earns its second value only when its condition holds on the recent work; the command only advises', () => {
  assert.deepEqual(DIEU_KIEN, { kien_truc: { so: 5 }, cau_hoi: { so: 20, ty_le: 0.8 }, lan_nhanh: { so: 5 }, kiem_chung: { ty_le: 0.95, tieu_chi: 50, so: 10 } });
  voiTam((goc) => {
    ghi(goc, '.harness/config.json', {});
    const luc = (i) => `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`;
    // 5 Checkpoint 2s; the PO edited the oldest one only, then a 6th without edits: the last 5 are clean
    for (let i = 0; i < 6; i++) viec(goc, `MVP-00${i}`, { lan: 'mvp', tao_luc: luc(i), cac_buoc: [{ ten: 'kien-truc', diem_dung: 'Checkpoint 2: …', trang_thai: 'xong', luc: luc(i) }] });
    ghi(goc, '.harness/so-hoc.jsonl', jsonl([{ id: 'L-1', loai: 'sua-dac-ta', nguon: 'diem-dung-2/MVP-000', trang_thai: 'cho-duyet' }]));
    // 20 questions decided: 16 followed the proposal (80%) → met; 5 fast-lane items accepted cleanly → met
    const su = [];
    for (let i = 0; i < 20; i++) {
      su.push({ loai: 'cau-hoi', id: `Q-${i}`, luc: `2026-12-01T00:${String(i).padStart(2, '0')}:00.000Z` });
      su.push({ loai: 'nguoi-xu-ly', truong_hop: 1, id: `Q-${i}`, theo_de_xuat: i >= 4, luc: `2026-12-01T01:${String(i).padStart(2, '0')}:00.000Z` });
    }
    viec(goc, 'VIEC-100', { su_kien: su });
    for (let i = 0; i < 5; i++) viec(goc, `FIX-00${i}`, { lan: 'sua-loi', tao_luc: luc(i), nghiem_thu: { ket_luan: 'chap-nhan', tieu_chi: {}, luc: luc(i) } });
    let kq = danhGiaLenMuc(goc);
    assert.deepEqual(Object.fromEntries(Object.entries(kq.mat).map(([k, m]) => [k, m.du])), { kien_truc: true, cau_hoi: true, lan_nhanh: true, kiem_chung: false, bai_hoc: null, song_song: null });
    assert.match(kq.mat.cau_hoi.so_lieu, /followed in 16 of 20 questions \(80%; 20 needed, at least 80%\)/);
    // kiem_chung: 5 accepted items only, no Reviewer grading → not met; the numbers say why
    assert.match(kq.mat.kiem_chung.so_lieu, /agreement — over 0 criteria \(at least 95% over 50\); 5 of the 10 accepted work items needed, 0 false green/);
    // Five more questions not followed: the last 20 are Q-5…Q-24, 15 followed → 75%, no longer met. A fast-lane item the PO refused: not met
    for (let i = 20; i < 25; i++) su.push({ loai: 'cau-hoi', id: `Q-${i}`, luc: `2026-12-01T00:${i + 30}:00.000Z` }, { loai: 'nguoi-xu-ly', truong_hop: 1, id: `Q-${i}`, theo_de_xuat: false, luc: '2026-12-01T02:00:00.000Z' });
    viec(goc, 'VIEC-100', { su_kien: su });
    viec(goc, 'FIX-009', { lan: 'sua-loi', nghiem_thu: { ket_luan: 'tu-choi', tieu_chi: {}, luc: luc(9) } });
    kq = danhGiaLenMuc(goc, { cauHinh: { muc_tu_chu: 2 } });
    assert.equal(kq.mat.cau_hoi.du, false);
    assert.equal(kq.mat.lan_nhanh.du, false);
    assert.deepEqual(kq.mat.lan_nhanh.chi_tiet, ['FIX-009: the PO refused the acceptance']);
    const bc = inLenMuc(goc, kq);
    assert.match(bc, /kien_truc: tu-duyet → tu-duyet {2}in use, and the condition still holds/);
    assert.match(bc, /cau_hoi: theo-de-xuat → theo-de-xuat {2}in use, but the condition does not hold on the recent work: consider setting it back/);
    assert.match(bc, /bai_hoc: theo-lo → theo-lo {2}the PO decides/);
    assert.doesNotMatch(bc, /do:/, 'no catalog key is missing');
    // Through tu-chu.mjs --danh-gia: a separate process, exit 0, the config untouched
    const r = spawnSync(process.execPath, [TU_CHU_JS, '--goc', goc, '--danh-gia'], { encoding: 'utf8', env: process.env });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /kien_truc: nguoi-duyet → tu-duyet {2}MET: the PO may set it to "tu-duyet"\./);
    assert.match(r.stdout, /This command only advises/);
  });
});
