// Test of the agent watch command (theo-doi.mjs): reads the runner's live log, summarises, hides private paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baoCao, dinhDang, dinhDangThoiLuong, docDong, rutGon, tomTatLanChay, THU_MUC_NHAT_KY } from './theo-doi.mjs';
import { chayAgent } from '../runner/chay-agent.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const DAY = dirname(fileURLToPath(import.meta.url));
const NHA = 'C:\\Users\\nguoi-dung';
const GOC = 'D:\\du-an\\app';

function mau({ ketThuc = null, pid = 999999 } = {}) {
  const dong = [
    { type: 'harness_bat_dau', ma_viec: 'VIEC-009', agent: 'qa', model: null, pid_runner: pid, luc: '2026-11-28T10:00:00.000Z' },
    { type: 'system', subtype: 'init', model: 'claude-mau' },
    {
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: `Read the script at ${NHA}\\Desktop\\bi-mat.txt first.` },
          { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: `${GOC}\\tests\\kich-ban.mjs` } },
          { type: 'tool_use', id: 't2', name: 'Bash', input: { command: `node ${GOC}\\tests\\a.mjs --ra ${NHA}\\AppData\\x`, description: 'Run test 2b part 1' } },
        ],
        usage: { output_tokens: 120 },
      },
    },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'SECRET-IN-FILE' }, { type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'rejected' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't3', name: 'Grep', input: { pattern: 'AC-37', path: `${GOC}\\src` } }], usage: { output_tokens: 30 } } },
  ];
  if (ketThuc === 'xong') dong.push({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 1.5, result: 'Report' }, { type: 'harness_ket_thuc', exit: 0, luc: '2026-11-28T10:30:00.000Z' });
  if (ketThuc === 'sap') dong.push({ type: 'harness_ket_thuc', exit: 1, stderr_cuoi: `error at ${NHA}\\x`, luc: '2026-11-28T10:05:00.000Z' });
  return dong;
}

test('reading lines: skips a line still being written', () => {
  assert.equal(docDong('{"a":1}\n{"b":2}\n{"c":').length, 2);
});

test('shortening paths: relative inside the project, ~ for the home directory, never shows the user name', () => {
  assert.equal(rutGon(`${GOC}\\src\\a.mjs`, { goc: GOC, nha: NHA }), 'src\\a.mjs');
  assert.equal(rutGon(`${NHA}\\AppData\\x`, { goc: GOC, nha: NHA }), '~/AppData\\x');
  assert.equal(rutGon('C:/Users/nguoi-khac/.claude-x/y', { goc: GOC, nha: NHA }), '~/.claude-x/y');
  assert.doesNotMatch(rutGon(`see c:\\users\\NGUOI-DUNG\\a`, { goc: GOC, nha: NHA }), /nguoi-dung/i);
});

test('summary of a running run: status, readable action names, rejected command, message with paths hidden', () => {
  const t = tomTatLanChay(mau(), { goc: GOC, nha: NHA, kiemSong: () => true });
  assert.equal(t.trang_thai, 'dang-chay');
  assert.equal(t.agent, 'qa');
  assert.equal(t.model, 'claude-mau');
  assert.equal(t.so_luot, 2);
  assert.equal(t.token_ra, 150);
  assert.deepEqual(t.thao_tac.map((x) => x.ten), ['Read', 'Run', 'Search text']);
  assert.equal(t.thao_tac[0].mo_ta, 'tests\\kich-ban.mjs');
  assert.match(t.thao_tac[1].mo_ta, /^Run test 2b part 1 \(node tests\\a\.mjs --ra ~\/AppData/);
  assert.equal(t.thao_tac[1].loi, true);
  assert.equal(t.so_loi_cong_cu, 1);
  assert.equal(t.loi_nhan_cuoi, 'Read the script at ~/Desktop\\bi-mat.txt first.');
  assert.equal(t.chi_phi_usd, null);
});

test('one turn split into several events with the same message.id still counts as one turn', () => {
  const dong = [
    { type: 'harness_bat_dau', agent: 'dev', ma_viec: 'V', pid_runner: process.pid, luc: '2026-11-28T10:00:00Z' },
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Starting' }], usage: { output_tokens: 5 } } },
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'a', name: 'Read', input: { file_path: 'x' } }], usage: { output_tokens: 40 } } },
    { type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'b', name: 'Glob', input: { pattern: '*.md' } }], usage: { output_tokens: 7 } } },
  ];
  const t = tomTatLanChay(dong, {});
  assert.equal(t.so_luot, 2);
  assert.equal(t.token_ra, 47);
  assert.equal(t.thao_tac.length, 2);
});

test('status: done has a cost; a crash is an error; a dead runner without an end line is stopped midway', () => {
  const xong = tomTatLanChay(mau({ ketThuc: 'xong' }), { goc: GOC, nha: NHA, kiemSong: () => true });
  assert.equal(xong.trang_thai, 'xong');
  assert.equal(xong.chi_phi_usd, 1.5);
  const sap = tomTatLanChay(mau({ ketThuc: 'sap' }), { goc: GOC, nha: NHA });
  assert.equal(sap.trang_thai, 'loi');
  assert.equal(sap.loi_cuoi, 'error at ~/x');
  // pid of a process that has exited
  const chet = spawnSync(process.execPath, ['-e', '']).pid;
  assert.equal(tomTatLanChay(mau({ pid: chet }), { goc: GOC, nha: NHA }).trang_thai, 'dung-giua-chung');
  // pid of this test itself: alive
  assert.equal(tomTatLanChay(mau({ pid: process.pid }), { goc: GOC, nha: NHA }).trang_thai, 'dang-chay');
});

test('formatting: never prints tool output, numbers the actions, limits how many are shown', () => {
  const t = tomTatLanChay(mau(), { goc: GOC, nha: NHA, kiemSong: () => true });
  const chu = dinhDang(t, { soThaoTac: 2, bayGio: Date.parse('2026-11-28T10:12:30Z'), hoatDongCuoi: Date.parse('2026-11-28T10:12:26Z') });
  assert.match(chu, /● RUNNING · QA · VIEC-009 · 12 min 30 s/);
  assert.match(chu, /last activity 4 s ago/);
  assert.match(chu, /2 most recent action\(s\)/);
  assert.match(chu, /\s2\. Run \[rejected\/failed\]: Run test 2b/);
  assert.match(chu, /\s3\. Search text: "AC-37" in src/);
  assert.doesNotMatch(chu, /1\. Read/);
  assert.doesNotMatch(chu, /SECRET-IN-FILE|nguoi-dung/);
  assert.match(chu, /Cost: known only when the agent finishes/);
});

test('readable durations', () => {
  assert.equal(dinhDangThoiLuong(4000), '4 s');
  assert.equal(dinhDangThoiLuong(750000), '12 min 30 s');
  assert.equal(dinhDangThoiLuong(3780000), '1 h 3 min');
});

function voiThuMucTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-theo-doi-'));
  try {
    return fn(goc);
  } finally {
    xoaThuMucTam(goc);
  }
}

test('report: with no log it says so; with a running run it prints only the running runs', () => {
  voiThuMucTam((goc) => {
    assert.match(baoCao(goc), /No live log in/);
    const thuMuc = join(goc, THU_MUC_NHAT_KY);
    mkdirSync(thuMuc, { recursive: true });
    const ghi = (ten, dong) => writeFileSync(join(thuMuc, ten), dong.map((d) => JSON.stringify(d)).join('\n') + '\n');
    ghi('20261128-100000-VIEC-009-qa.jsonl', mau({ pid: process.pid }));
    ghi('20261128-090000-VIEC-009-dev.jsonl', mau({ ketThuc: 'xong' }).map((d) => (d.type === 'harness_bat_dau' ? { ...d, agent: 'dev' } : d)));
    ghi('20261128-080000-VIEC-008-pm.jsonl', mau({ ketThuc: 'xong' }).map((d) => (d.type === 'harness_bat_dau' ? { ...d, agent: 'pm', ma_viec: 'VIEC-008' } : d)));
    const dang = baoCao(goc, { nha: NHA });
    assert.match(dang, /^1 agent\(s\) running/);
    assert.match(dang, /RUNNING · QA/);
    assert.doesNotMatch(dang, /DEV|PM ·/);
    // Filtered by work item with nothing running: prints that work item's latest run
    const v8 = baoCao(goc, { viec: 'VIEC-008', nha: NHA });
    assert.match(v8, /No agent is running/);
    assert.match(v8, /✓ DONE · PM · VIEC-008 .*1\.50 USD/);
  });
});

test('end to end: the runner writes the log, the watch command reads it from the command line', () => {
  voiThuMucTam((goc) => {
    process.env.HARNESS_GIA_CHE_DO = 'thanh-cong';
    try {
      chayAgent({ goc, maViec: 'VIEC-001', agent: 'reviewer', prompt: 'grade', claudeBin: join(DAY, '..', 'runner', 'test-stubs', 'claude-gia.mjs') });
    } finally {
      delete process.env.HARNESS_GIA_CHE_DO;
    }
    const r = spawnSync(process.execPath, [join(DAY, 'theo-doi.mjs'), '--goc', goc, '--viec', 'VIEC-001'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /✓ DONE · REVIEWER · VIEC-001/);
    assert.match(r.stdout, /1\. Read: docs\/yeu-cau\.md/);
    assert.match(r.stdout, /Latest message: "Reading the request first\."/);
    assert.ok(!r.stdout.includes(goc), 'does not print the absolute path of the project');
  });
});
