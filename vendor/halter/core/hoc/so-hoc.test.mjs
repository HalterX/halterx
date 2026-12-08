// Tests of C7 (spec section 5): C7-1 all 5 steps, C7-3 a rule only after being seen twice, C7-4 append-only, P6 no rule
// added on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chenhLech, datTrangThai, deXuatNoiCat, docSoHoc, dongBoBrain, duyet, gapLai, LO_BAI_HOC, loDuyet, phanLoai, them } from './so-hoc.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

function voiTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-so-hoc-'));
  try {
    return fn(goc);
  } finally {
    xoaThuMucTam(goc); // Windows: git may still hold files (transient EBUSY; the synchronous rmSync does not retry by itself)
  }
}
const so = (goc) => readFileSync(join(goc, '.harness', 'so-hoc.jsonl'), 'utf8');

test('C7-3: a technical bug seen once is not a rule yet; seen the second time it is proposed as a check', () => {
  assert.equal(deXuatNoiCat({ loai: 'loi-ky-thuat', so_lan: 1 }), 'cho-gap-lai');
  assert.equal(deXuatNoiCat({ loai: 'loi-ky-thuat', so_lan: 2 }), 'tram-kiem');
  assert.equal(deXuatNoiCat({ loai: 'quyet-dinh-san-pham', so_lan: 1 }), 'nhat-ky-quyet-dinh'); // logged right the first time
  voiTam((goc) => {
    const bh = them(goc, { nguon: 'VIEC-009', loai: 'loi-ky-thuat', mo_ta: 'Used setTimeout as a patch' });
    assert.equal(bh.de_xuat_noi_cat, 'cho-gap-lai');
    duyet(goc, [bh.id], { nguoi: 'PO' });
    const lan2 = gapLai(goc, bh.id, 'VIEC-010');
    assert.equal(lan2.so_lan, 2);
    assert.equal(lan2.de_xuat_noi_cat, 'tram-kiem');
    assert.equal(lan2.trang_thai, 'cho-duyet', 'a new proposal (becoming a rule) must go back to the PO for approval');
  });
});

test('P6: without the PO\'s approval a lesson cannot be filed as a check or template', () => {
  voiTam((goc) => {
    const bh = them(goc, { nguon: 'x', loai: 'sua-dac-ta', mo_ta: 'Missing the offline case' });
    assert.throws(() => datTrangThai(goc, bh.id, { trangThai: 'da-vao-mau', noiCat: 'ba.md' }), /has not been approved by the PO/);
    duyet(goc, [bh.id], { nguoi: 'PO' });
    assert.throws(() => datTrangThai(goc, bh.id, { trangThai: 'da-vao-mau' }), /place where it is filed/);
    assert.equal(datTrangThai(goc, bh.id, { trangThai: 'da-vao-mau', noiCat: 'plugin/agents/ba.md' }).trang_thai, 'da-vao-mau');
  });
});

test('C7-1: a planted decision goes through all 5 steps, from the difference at a checkpoint to where it is filed', () => {
  voiTam((goc) => {
    const git = (...a) => spawnSync('git', ['-C', goc, ...a], { encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 't@t');
    git('config', 'user.name', 't');
    mkdirSync(join(goc, 'docs'), { recursive: true });
    writeFileSync(join(goc, 'docs', 'dac-ta.md'), '- AC-01 When the mascot is pressed and held, start listening\n');
    git('add', '-A');
    git('commit', '-qm', 'BA proposal');
    const banAgent = git('rev-parse', 'HEAD').stdout.trim();
    writeFileSync(join(goc, 'docs', 'dac-ta.md'), '- AC-01 When the mascot is clicked, start listening; click again to stop\n');
    git('commit', '-qam', 'PO final');
    const banNguoi = git('rev-parse', 'HEAD').stdout.trim();
    // 1. The difference is recorded automatically
    const bh = chenhLech(goc, { tu: banAgent, den: banNguoi, tep: 'docs/dac-ta.md', nguon: 'diem-dung-1/YC-thu' });
    assert.equal(bh.trang_thai, 'cho-phan-loai');
    assert.ok(bh.chenh_lech.doan.some((d) => d.startsWith('+') && d.includes('mascot is clicked')));
    // 2. Classify  3. Propose where to file it
    const pl = phanLoai(goc, bh.id, { loai: 'sua-dac-ta', pham_vi: 'moi-du-an' });
    assert.equal(pl.de_xuat_noi_cat, 'mau-dac-ta');
    // 4. The PO approves
    duyet(goc, [bh.id], { nguoi: 'PO' });
    // 5. File it in a concrete place (a check would be proven by a break test; here it is a template)
    const xong = datTrangThai(goc, bh.id, { trangThai: 'da-vao-mau', noiCat: 'plugin/agents/ba.md' });
    assert.equal(xong.trang_thai, 'da-vao-mau');
    assert.equal(xong.so_su_kien, 4);
    // No difference: no lesson
    assert.equal(chenhLech(goc, { tu: banNguoi, den: banNguoi, tep: 'docs/dac-ta.md', nguon: 'x' }), null);
  });
});

test('C7-4: every operation only appends to the log, never edits old lines', () => {
  voiTam((goc) => {
    const a = them(goc, { nguon: 'x', loai: 'gu', mo_ta: 'Bigger text' });
    const truoc = so(goc);
    duyet(goc, [a.id], { nguoi: 'PO' });
    datTrangThai(goc, a.id, { trangThai: 'da-vao-ho-so-gu', noiCat: 'docs/ho-so-gu.md' });
    them(goc, { nguon: 'y', loai: 'loi-san-pham', mo_ta: 'Clicking Submit twice scores twice' });
    assert.ok(so(goc).startsWith(truoc), 'the old content must stay intact at the start of the log');
    assert.equal(docSoHoc(goc).size, 2);
  });
});

test('Summary sync into .brain/ only when the project has .brain/, skipping rejected lessons (D11)', () => {
  voiTam((goc) => {
    const a = them(goc, { nguon: 'x', loai: 'gu', mo_ta: 'Fewer colors' });
    const b = them(goc, { nguon: 'x', loai: 'gu', mo_ta: 'A rejected lesson' });
    duyet(goc, [b.id], { nguoi: 'PO', tuChoi: true });
    assert.equal(dongBoBrain(goc), null);
    mkdirSync(join(goc, '.brain'));
    const tep = dongBoBrain(goc);
    const noiDung = readFileSync(tep, 'utf8');
    assert.match(noiDung, new RegExp(a.id));
    assert.doesNotMatch(noiDung, /A rejected lesson/);
  });
});

test('bai_hoc theo-lo: lessons waiting for the PO are shown together once 5 wait or the oldest waited 7 days; tung-bai asks for each (batch 8)', () => {
  voiTam((goc) => {
    const ghiCauHinh = (c) => {
      mkdirSync(join(goc, '.harness'), { recursive: true });
      writeFileSync(join(goc, '.harness', 'config.json'), JSON.stringify(c));
    };
    ghiCauHinh({});
    assert.deepEqual(LO_BAI_HOC, { so: 5, ngay: 7 });
    assert.deepEqual(loDuyet(goc), { che_do: 'tung-bai', cho: [], den_han: false, vi: null, han: null });
    const a = them(goc, { nguon: 'diem-dung-1/VIEC-001', loai: 'gu', mo_ta: 'Fewer colours' });
    them(goc, { nguon: 'x', mo_ta: 'Not classified yet: the Retro\'s work, never counted' });
    assert.equal(loDuyet(goc).vi, 'tung-bai', 'one lesson is enough to ask, as before');
    ghiCauHinh({ tu_chu: { bai_hoc: 'theo-lo' } });
    const bayGio = new Date(Date.parse(docSoHoc(goc).get(a.id).luc) + 864e5);
    let lo = loDuyet(goc, { bayGio });
    assert.deepEqual([lo.che_do, lo.cho.map((b) => b.id), lo.den_han], ['theo-lo', [a.id], false]);
    assert.equal(lo.han, new Date(Date.parse(lo.cho[0].cho_tu) + 7 * 864e5).toISOString().slice(0, 10));
    // A week after the oldest started waiting: due by age
    assert.equal(loDuyet(goc, { bayGio: new Date(Date.parse(lo.cho[0].cho_tu) + 7 * 864e5) }).vi, 'du-ngay');
    // Five waiting: due by count
    for (let i = 0; i < 4; i++) them(goc, { nguon: 'x', loai: 'gu', mo_ta: `Lesson ${i}` });
    lo = loDuyet(goc, { bayGio });
    assert.deepEqual([lo.cho.length, lo.vi], [5, 'du-so']);
    // Approved together, the queue is empty again
    duyet(goc, lo.cho.map((b) => b.id), { nguoi: 'PO' });
    assert.deepEqual(loDuyet(goc).cho, []);
    // The command: before it is due only a count and the date are printed; --tat-ca lists them anyway
    them(goc, { nguon: 'x', loai: 'gu', mo_ta: 'One more' });
    const cli = (...a) => spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'so-hoc.mjs'), 'hang-cho', '--goc', goc, ...a], { encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });
    const truoc = cli();
    assert.equal(truoc.status, 0, truoc.stderr);
    assert.match(truoc.stdout, /1 lesson\(s\) wait for the PO's approval; tu_chu\.bai_hoc is theo-lo, so they are shown together once 5 wait or on \d{4}-\d\d-\d\d/);
    assert.doesNotMatch(truoc.stdout, /One more/);
    assert.match(truoc.stdout, /Not classified yet/, 'lessons to classify are always listed');
    assert.match(cli('--tat-ca').stdout, /One more/);
  });
});
