// Tests for the interactive runner (trial version): reading a transcript into turns, tools, tokens, times the PO stepped in, final report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dauBaoCao, docTranscript, loiDanTuongTac, nenTuDong, timTranscript } from './chay-tuong-tac.mjs';
import { anhChuaXem, docViec, taoViec } from '../dieu-phoi/viec.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const TUONG_TAC = join(dirname(fileURLToPath(import.meta.url)), 'chay-tuong-tac.mjs');
const CLAUDE_GIA = join(dirname(fileURLToPath(import.meta.url)), 'test-stubs', 'claude-tuong-tac-gia.mjs');

const dong = (o) => JSON.stringify(o);
const tl = (id, content, usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 }) =>
  dong({ type: 'assistant', message: { id, model: 'claude-opus-5-5', content, usage } });
const nguoi = (content, them = {}) => dong({ type: 'user', message: { role: 'user', content }, ...them });

const MAU = [
  nguoi('# Handoff: Reviewer …'),
  tl('m1', [{ type: 'text', text: 'Reading first.' }, { type: 'tool_use', id: 't1', name: 'Read', input: {} }]),
  // the same message written a second time while streaming: tokens must not be counted twice
  tl('m1', [{ type: 'tool_use', id: 't2', name: 'REPL', input: { code: '…' } }]),
  nguoi([{ type: 'tool_result', tool_use_id: 't1', content: 'content' }]),
  nguoi('[Request interrupted by user]'),
  nguoi('Remember to note the decision number for each limitation'),
  nguoi('<command-name>/status</command-name>'),
  nguoi('system injection', { isMeta: true }),
  tl('m2', [{ type: 'text', text: '## Final report\nDone.' }]),
  '{ broken line',
].join('\n');

test('reading a transcript: turns, tools by name (including REPL), tokens not double-counted, typed and interrupted by the person, final report', () => {
  const kq = docTranscript(MAU);
  assert.equal(kq.luot, 2);
  assert.deepEqual(kq.cong_cu, { Read: 1, REPL: 1 });
  assert.deepEqual(kq.token, { vao: 20, ra: 10, ghi_cache: 200, doc_cache: 2000 });
  // the first handoff message does not count; internal commands and isMeta messages do not count
  assert.equal(kq.nguoi_go, 1);
  assert.equal(kq.nguoi_ngat, 1);
  assert.equal(kq.bao_cao, '## Final report\nDone.');
  assert.equal(kq.model, 'claude-opus-5-5');
});

test('auto-close (--tu-dong): a recap line (away_summary) written after a few idle minutes does not count as the person typing (seen for real 01/12, ghi-chu BA round 2)', () => {
  const t = (s) => `2026-12-01T08:${s}Z`;
  const tt = [
    dong({ type: 'user', timestamp: t('34:45.000'), message: { role: 'user', content: '# Handoff BA round 2' } }),
    dong({ type: 'assistant', timestamp: t('36:18.000'), message: { id: 'a1', model: 'claude-opus-5-5', content: [{ type: 'text', text: '# FINAL REPORT' }] } }),
    dong({ type: 'attachment', timestamp: t('36:19.000'), attachment: { type: 'hook_success', hookName: 'Stop' } }),
    dong({ type: 'system', subtype: 'turn_duration', timestamp: t('36:19.506') }),
    dong({ type: 'system', subtype: 'away_summary', timestamp: t('39:22.621'), content: 'recap…' }),
  ].join('\n');
  const lucHoatDong = docTranscript(tt).luc_hoat_dong;
  assert.equal(lucHoatDong, Date.parse(t('36:18.000')));
  const lucXong = Date.parse(t('36:19.000'));
  // 300 seconds after the turn-finished marker: close, even though the transcript file was modified at 08:39:22
  assert.equal(nenTuDong({ tuDong: 300, lucXong, lucHoatDong, bayGio: lucXong + 301_000 }), true);
  assert.equal(nenTuDong({ tuDong: 300, lucXong, lucHoatDong, bayGio: lucXong + 299_000 }), false);
});

test('auto-close: does not close when the person sent a new message after the turn-finished marker; does not close with --tu-dong off or without a marker', () => {
  const lucXong = Date.parse('2026-12-01T08:36:19Z');
  assert.equal(nenTuDong({ tuDong: 300, lucXong, lucHoatDong: lucXong + 60_000, bayGio: lucXong + 900_000 }), false);
  // a final answer written a few seconds after the Stop hook still belongs to the same turn
  assert.equal(nenTuDong({ tuDong: 300, lucXong, lucHoatDong: lucXong + 5_000, bayGio: lucXong + 400_000 }), true);
  assert.equal(nenTuDong({ tuDong: 0, lucXong, lucHoatDong: 0, bayGio: lucXong + 900_000 }), false);
  assert.equal(nenTuDong({ tuDong: 300, lucXong: 0, lucHoatDong: 0, bayGio: 9e15 }), false);
});

test('closing mark: read from the last non-empty line of the report only', () => {
  assert.equal(dauBaoCao('## Final report\nDone.\n\n[harness:xong]\n'), 'xong');
  assert.equal(dauBaoCao('Need you to type the command.\n`[harness:cho-nguoi]`'), 'cho-nguoi');
  // a mark quoted in the middle of the report is not the closing mark
  assert.equal(dauBaoCao('I will end with [harness:xong] later.\nStill working.'), null);
  assert.equal(dauBaoCao(''), null);
  assert.equal(dauBaoCao(null), null);
});

test('quick close: a report that ends with the done mark closes after tuDongXong seconds, even with --tu-dong off; other reports wait tuDong', () => {
  const lucXong = Date.parse('2026-12-05T08:00:00Z');
  const co = { tuDong: 300, tuDongXong: 20, lucXong, lucHoatDong: lucXong + 2_000 };
  assert.equal(nenTuDong({ ...co, dau: 'xong', bayGio: lucXong + 23_000 }), true);
  assert.equal(nenTuDong({ ...co, dau: 'xong', bayGio: lucXong + 15_000 }), false);
  // waiting for the person, or no mark: the long wait
  assert.equal(nenTuDong({ ...co, dau: 'cho-nguoi', bayGio: lucXong + 23_000 }), false);
  assert.equal(nenTuDong({ ...co, dau: null, bayGio: lucXong + 23_000 }), false);
  assert.equal(nenTuDong({ ...co, dau: 'cho-nguoi', bayGio: lucXong + 303_000 }), true);
  assert.equal(nenTuDong({ ...co, tuDong: 0, dau: 'xong', bayGio: lucXong + 23_000 }), true);
  // quick close turned off: the done mark waits like any other report
  assert.equal(nenTuDong({ ...co, tuDongXong: 0, dau: 'xong', bayGio: lucXong + 23_000 }), false);
  // never longer than the ordinary wait
  assert.equal(nenTuDong({ ...co, tuDong: 10, tuDongXong: 20, dau: 'xong', bayGio: lucXong + 13_000 }), true);
});

test('quick close: a message typed by the person after the turn-finished marker keeps the session open, however soon it came', () => {
  const lucXong = Date.parse('2026-12-05T08:00:00Z');
  const co = { tuDong: 300, tuDongXong: 20, dau: 'xong', lucXong };
  // typed 5 seconds after the marker, the agent then ran one long command: not a late final answer
  assert.equal(nenTuDong({ ...co, lucHoatDong: lucXong + 5_000, lucNguoi: lucXong + 5_000, bayGio: lucXong + 60_000 }), false);
  assert.equal(nenTuDong({ ...co, tuDong: 300, dau: null, lucHoatDong: lucXong + 5_000, lucNguoi: lucXong + 5_000, bayGio: lucXong + 900_000 }), false);
  // the handoff, typed before the marker, does not count
  assert.equal(nenTuDong({ ...co, lucHoatDong: lucXong + 1_000, lucNguoi: lucXong - 600_000, bayGio: lucXong + 25_000 }), true);
});

test('reading a transcript: when the person typed last and when the report was written (a report older than the person is an earlier turn)', () => {
  const t = (s) => `2026-12-05T08:${s}Z`;
  const tt = [
    dong({ type: 'user', timestamp: t('00:00.000'), message: { role: 'user', content: '# Handoff' } }),
    dong({ type: 'assistant', timestamp: t('05:00.000'), message: { id: 'a1', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Report 1\n[harness:xong]' }] } }),
    dong({ type: 'user', timestamp: t('05:10.000'), message: { role: 'user', content: 'One more thing' } }),
    dong({ type: 'user', timestamp: t('05:30.000'), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] } }),
  ].join('\n');
  const kq = docTranscript(tt);
  assert.equal(kq.luc_bao_cao, Date.parse(t('05:00.000')));
  assert.equal(kq.luc_nguoi, Date.parse(t('05:10.000')));
  assert.ok(kq.luc_bao_cao < kq.luc_nguoi);
});

test('empty transcript: no error, counts are 0', () => {
  const kq = docTranscript('');
  assert.equal(kq.luot, 0);
  assert.equal(kq.nguoi_go, 0);
  assert.equal(kq.bao_cao, '');
});

test('a full session (fake claude): agent-bat-dau records the commit before, agent-xong records the new commits the agent created (debt 13, ghi-chu 01/12)', () => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-tuong-tac-chay-'));
  const cauHinh = mkdtempSync(join(tmpdir(), 'harness-tuong-tac-cfg-'));
  try {
    const git = (...a) => execFileSync('git', ['-C', goc, ...a], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '--allow-empty', '-m', 'root');
    const truoc = git('rev-parse', '--short', 'HEAD');
    taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Add an add function', dieuKien: 'tests green' });
    writeFileSync(join(goc, 'giao.md'), '# Handoff\nAdd an add function.\n');
    const r = spawnSync(
      process.execPath,
      [TUONG_TAC, '--goc', goc, '--viec', 'VIEC-001', '--agent', 'dev', '--prompt-tep', join(goc, 'giao.md'), '--cau-hinh', cauHinh, '--khong-code-mode'],
      { encoding: 'utf8', timeout: 60000, env: { ...process.env, HARNESS_CLAUDE_BIN: CLAUDE_GIA, HARNESS_GIA_CHE_DO: 'commit' } },
    );
    assert.equal(r.status, 0, r.stderr);
    const sk = docViec(goc, 'VIEC-001').su_kien;
    const batDau = sk.find((s) => s.loai === 'agent-bat-dau');
    const xong = sk.find((s) => s.loai === 'agent-xong');
    assert.equal(batDau.commit_truoc, truoc);
    assert.equal(xong.commit_truoc, truoc);
    assert.equal(xong.commit_sau, git('rev-parse', '--short', 'HEAD'));
    assert.equal(xong.commit_moi.length, 1);
    assert.match(xong.commit_moi[0], /^[0-9a-f]+ Add an add function$/);
    assert.equal(xong.ok, true);
    assert.match(xong.tom_tat, /Final report/);
  } finally {
    xoaThuMucTam(goc);
    xoaThuMucTam(cauHinh);
  }
});

test('a full QA session (fake claude): agent-xong records the new evidence images and the images opened; the image hook is attached (L-0018)', () => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-tuong-tac-anh-'));
  const cauHinh = mkdtempSync(join(tmpdir(), 'harness-tuong-tac-cfg-'));
  const phien = mkdtempSync(join(tmpdir(), 'harness-tuong-tac-phien-'));
  try {
    taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Check the button', dieuKien: 'x' });
    writeFileSync(join(goc, 'giao.md'), '# QA handoff\n');
    const r = spawnSync(
      process.execPath,
      [TUONG_TAC, '--goc', goc, '--viec', 'VIEC-001', '--agent', 'qa', '--prompt-tep', join(goc, 'giao.md'), '--cau-hinh', cauHinh, '--khong-code-mode'],
      { encoding: 'utf8', timeout: 60000, env: { ...process.env, HARNESS_CLAUDE_BIN: CLAUDE_GIA, HARNESS_GIA_CHE_DO: 'anh', HARNESS_THU_MUC_PHIEN: phien } },
    );
    assert.equal(r.status, 0, r.stderr);
    const xong = docViec(goc, 'VIEC-001').su_kien.find((s) => s.loai === 'agent-xong');
    assert.deepEqual(xong.anh_moi, ['.harness/viec/VIEC-001/bang-chung/AC-01.png', '.harness/viec/VIEC-001/bang-chung/AC-02.png']);
    assert.deepEqual(xong.anh_da_xem, ['.harness/viec/VIEC-001/bang-chung/AC-01.png']);
    assert.deepEqual(anhChuaXem(goc, docViec(goc, 'VIEC-001')), ['.harness/viec/VIEC-001/bang-chung/AC-02.png']);
  } finally {
    for (const d of [goc, cauHinh, phien]) xoaThuMucTam(d);
  }
});

test('finds a transcript by session id in CLAUDE_CONFIG_DIR/projects/*/', () => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-tuong-tac-'));
  try {
    mkdirSync(join(goc, 'projects', 'd--du-an'), { recursive: true });
    writeFileSync(join(goc, 'projects', 'd--du-an', 'abc-123.jsonl'), '');
    assert.equal(timTranscript('abc-123', goc), join(goc, 'projects', 'd--du-an', 'abc-123.jsonl'));
    assert.equal(timTranscript('khong-co', goc), null);
    assert.equal(timTranscript('x', join(goc, 'khong-ton-tai')), null);
  } finally {
    xoaThuMucTam(goc);
  }
});

test('the interactive notice says the person is watching, which tools are allowed, and how to finish', () => {
  const chu = loiDanTuongTac(['Read', 'REPL'], ['Bash(git push:*)']);
  assert.match(chu, /the operator is watching/);
  assert.match(chu, /Read, REPL/);
  assert.match(chu, /Bash\(git push:\*\)/);
  assert.match(chu, /FINAL REPORT/);
  // both closing marks are named
  assert.match(chu, /\[harness:xong\]/);
  assert.match(chu, /\[harness:cho-nguoi\]/);
  assert.doesNotMatch(chu, /STARTS with one of/);
  // The notice about provisional decisions is added only for a work item that may settle easy questions by itself
  assert.doesNotMatch(chu, /Provisional decisions/);
  const quyetTam = loiDanTuongTac(['Read', 'REPL'], ['Bash(git push:*)'], { quyetTam: true });
  assert.match(quyetTam, /\n- Product questions in this work item: .*"Provisional decisions".*\n/);
  assert.ok(quyetTam.indexOf('Provisional decisions') < quyetTam.indexOf('FINAL REPORT'), 'before the closing instructions');
  assert.equal(quyetTam.replace(/\n- Product questions in this work item: .*/, ''), chu, 'nothing else changes');
});

test('the interactive notice spells out the Bash rule when Bash patterns are allowed: one command per call, which names it may start with (mascot VIEC-006)', () => {
  const chu = loiDanTuongTac(['Read', 'Bash(node:*)', 'Bash(git:*)'], ['Bash(git push:*)']);
  assert.match(chu, /STARTS with one of: node, git\./);
  assert.match(chu, /do not chain/);
  assert.match(chu, /One refused command does NOT mean/);
});

test('clean environment: drops the orchestrator session variables (CLAUDECODE, CLAUDE_CODE_*, CLAUDE_AGENT_SDK_*…), keeps CLAUDE_CONFIG_DIR and ordinary variables', async () => {
  const { moiTruongSach } = await import('./chay-tuong-tac.mjs');
  const ra = moiTruongSach({
    PATH: 'p',
    HOME: 'h',
    CLAUDE_CONFIG_DIR: 'cfg',
    CLAUDECODE: '1',
    CLAUDE_CODE_CHILD_SESSION: '1',
    CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: '1',
    CLAUDE_CODE_MESSAGING_SOCKET: 's',
    CLAUDE_CODE_MESSAGING_TOKEN: 't',
    CLAUDE_AGENT_SDK_VERSION: '0.3',
    CLAUDE_PID: '1',
    CLAUDE_EFFORT: 'high',
    // passed down by an Electron host: an Electron app the agent launches would run as plain Node and exit
    ELECTRON_RUN_AS_NODE: '1',
  });
  assert.deepEqual(ra, { PATH: 'p', HOME: 'h', CLAUDE_CONFIG_DIR: 'cfg' });
});

test('clean environment keeps the user configuration variables (Git Bash, cloud provider)', async () => {
  const { moiTruongSach } = await import('./chay-tuong-tac.mjs');
  const vao = { CLAUDE_CODE_GIT_BASH_PATH: 'g', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_SESSION_ID: 'x', ANTHROPIC_MODEL: 'm' };
  assert.deepEqual(moiTruongSach(vao), { CLAUDE_CODE_GIT_BASH_PATH: 'g', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_MODEL: 'm' });
});
