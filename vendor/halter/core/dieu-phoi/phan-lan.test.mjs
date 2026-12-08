// Test C6-1 (spec section 5): "With 10 sample requests, the lane matches the answer key at least 9/10".
// Sample set and answer key in core/dieu-phoi/mau-phan-lan/ (YC-10 is the sample app's real request YC-001).
// Tests run in English, so the English rules (core/i18n/en/phan-lan-rules.json) are active.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coSanPhamTuCo, duAnChuaCoSanPham, phanLan, tachYeuCau } from './phan-lan.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const MAU = join(dirname(fileURLToPath(import.meta.url)), 'mau-phan-lan');
const PHAN_LAN_JS = join(dirname(fileURLToPath(import.meta.url)), 'phan-lan.mjs');

test('C6-1: classifying the 10 sample requests matches the answer key at least 9/10', (t) => {
  const dapAn = Object.entries(JSON.parse(readFileSync(join(MAU, 'dap-an.json'), 'utf8'))).filter(([k]) => !k.startsWith('_'));
  assert.equal(dapAn.length, 10);
  const sai = [];
  for (const [tep, lan] of dapAn) {
    const kq = phanLan(readFileSync(join(MAU, tep), 'utf8'));
    if (kq.lan !== lan) sai.push(`${tep}: expected ${lan}, got ${kq.lan} (${kq.ly_do.join('; ')})`);
  }
  t.diagnostic(`matched ${10 - sai.length}/10${sai.length ? `; wrong: ${sai.join(' | ')}` : ''}`);
  assert.ok(10 - sai.length >= 9, sai.join('\n'));
});

test('a lane specified by the PO always wins', () => {
  const kq = phanLan('# Mascot has a bug when dragging\nLane: chinh-nho\nWant: fix the drag bug\n');
  assert.deepEqual([kq.lan, kq.nguon, kq.chac_chan], ['chinh-nho', 'nguoi-chi-dinh', true]);
  assert.throws(() => phanLan('# X\nLane: lam-bua\n'), /does not exist/);
});

test('conflicting signs or no sign at all report unsure (the PM must ask the PO)', () => {
  assert.equal(phanLan('# Add a bug report button\nWant: Add a button that sends a bug report when the mascot freezes.\n').chac_chan, false);
  assert.equal(phanLan('# Calendar\nWant: The mascot knows what day of the week it is.\n').chac_chan, false);
});

test('a negated bug phrase ("without freezing") in Want is not a bug sign; the "Out of scope" line is not counted', () => {
  assert.equal(phanLan('# Add a reading mode\nWant: Add a reading mode so long chats scroll without freezing.\n').lan, 'tinh-nang');
  const kq = phanLan('# Change button color\nWant: Change the send button color to blue.\nOut of scope: no new accounts, no payments.\n');
  assert.equal(kq.lan, 'chinh-nho');
  assert.deepEqual(kq.tai_nguyen, []);
});

test('"Out of scope", "Attachments" lines that are indented, stuck to a bullet, a bullet themselves or bold are still ignored (debt 2, ghi-chu YC-001)', () => {
  // Exactly the shape of ghi-chu's YC-001: CRLF, the "Out of scope" line indented by two spaces after the last bullet
  const yc = [
    '# Quick notes in the browser', '', 'Want: quickly jot down ideas as they come, edit or delete them when needed.', 'Done when:', '',
    '- type a note into the input box and press Enter, and the note appears at the top of the list',
    '  Out of scope: log in, syncing between devices, sharing notes.', '  Attachments: none', '',
  ].join('\r\n');
  assert.deepEqual(phanLan(yc).tai_nguyen, []);
  for (const dongKhongLam of ['- Out of scope: log in', '**Out of scope:** log in', '* **Out of scope**: payment, log in']) {
    assert.deepEqual(phanLan(`# Change button color\nWant: Change the send button color.\n${dongKhongLam}\n`).tai_nguyen, [], dongKhongLam);
  }
  // "Want", "Lane" indented or bold are still read
  assert.equal(tachYeuCau('# T\n  **Want:** change button color\n- Lane: sua-loi\n').muon, 'change button color');
  assert.equal(phanLan('# T\n- Lane: sua-loi\nWant: x\n').lan, 'sua-loi');
  // The words "log in" elsewhere (not on an Out of scope line) are still caught
  assert.ok(phanLan('# Add log in\nWant: Add log in with a password.\n').tai_nguyen.length > 0);
});

test('detects a project with no product yet: no work item and no file outside the harness skeleton means MVP (the PO\'s follow-up question no. 1, ghi-chu)', (t) => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-phan-lan-'));
  t.after(() => xoaThuMucTam(goc));
  for (const d of ['docs/yeu-cau', 'tests/nghiem-thu', '.harness/viec', '.claude']) mkdirSync(join(goc, d), { recursive: true });
  writeFileSync(join(goc, 'tests', 'nghiem-thu', '.gitkeep'), '');
  writeFileSync(join(goc, 'CLAUDE.md'), '# Project\n');
  writeFileSync(join(goc, 'docs', 'yeu-cau', 'YC-001.md'), '# Notes\nWant: quick notes.\n');
  assert.equal(duAnChuaCoSanPham(goc), true);
  assert.equal(coSanPhamTuCo([], goc), false);
  assert.equal(coSanPhamTuCo(['--co-san-pham'], goc), true);
  // Command line: a freshly scaffolded project gets MVP, certain
  const r = spawnSync(process.execPath, [PHAN_LAN_JS, 'docs/yeu-cau/YC-001.md', '--json'], { cwd: goc, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).lan, 'mvp');
  // A real unit test, source code, or an existing work item: counts as having a product
  writeFileSync(join(goc, 'tests', 'don-vi.test.mjs'), '');
  assert.equal(duAnChuaCoSanPham(goc), false);
  rmSync(join(goc, 'tests', 'don-vi.test.mjs'));
  mkdirSync(join(goc, 'src'));
  assert.equal(duAnChuaCoSanPham(goc), false);
  rmSync(join(goc, 'src'), { recursive: true });
  mkdirSync(join(goc, '.harness', 'viec', 'VIEC-001'));
  writeFileSync(join(goc, '.harness', 'viec', 'VIEC-001', 'trang-thai.json'), '{}');
  assert.equal(duAnChuaCoSanPham(goc), false);
});

test('a project with no product yet is MVP; a request needing an external service key reports real resources', () => {
  assert.equal(phanLan('# Mute button\nWant: Add a mute button.\n', { coSanPham: false }).lan, 'mvp');
  assert.ok(phanLan(readFileSync(join(MAU, 'YC-10.md'), 'utf8')).tai_nguyen.includes('an external service that needs a key'));
});
