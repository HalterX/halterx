// Tests for costing the interactive session (PO request 01/12/2026): deriving the price table from claude -p costUSD, splitting
// tokens by model, and the turn-finished hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { giai, layMau, tinhTien } from '../do/suy-bang-gia.mjs';
import { docBangGia, docTranscript, tienCuaPhien } from './chay-tuong-tac.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const HOOK = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'xong-luot.mjs');
// Real prices used to build the samples (USD / million tokens): input 1, 1-hour cache write 4, output 10, cache read 0.1
const GIA = { input: 1, output: 10, doc_cache: 0.1, ghi_cache_1h: 4, ghi_cache_5m: 2.5 };
const ketQua = (u) =>
  JSON.stringify({
    type: 'result',
    modelUsage: { 'claude-x': { ...u, costUSD: (u.inputTokens * 1 + u.outputTokens * 10 + u.cacheReadInputTokens * 0.1 + u.cacheCreationEphemeral1hInputTokens * 4) / 1e6 } },
  });

test('deriving the price table: solves input, 1-hour cache write and output exactly from the runs; skips lines that are not results', () => {
  const nhatKy = [
    '{"type":"assistant"}',
    ketQua({ inputTokens: 100, outputTokens: 5000, cacheReadInputTokens: 2_000_000, cacheCreationEphemeral1hInputTokens: 80_000, cacheCreationEphemeral5mInputTokens: 0 }),
    ketQua({ inputTokens: 30, outputTokens: 900, cacheReadInputTokens: 150_000, cacheCreationEphemeral1hInputTokens: 60_000, cacheCreationEphemeral5mInputTokens: 0 }),
    ketQua({ inputTokens: 500, outputTokens: 40_000, cacheReadInputTokens: 9_000_000, cacheCreationEphemeral1hInputTokens: 200_000, cacheCreationEphemeral5mInputTokens: 0 }),
    ketQua({ inputTokens: 10, outputTokens: 100, cacheReadInputTokens: 20_000, cacheCreationEphemeral1hInputTokens: 30_000, cacheCreationEphemeral5mInputTokens: 0 }),
    '{ broken line',
  ].join('\n');
  const mau = layMau(nhatKy);
  assert.equal(mau.length, 4);
  const g = giai(mau);
  assert.equal(g.input, 1);
  assert.equal(g.output, 10);
  assert.equal(g.ghi_cache_1h, 4);
  assert.equal(g.doc_cache, 0.1);
  assert.equal(g.sai_so_lon_nhat, 0);
  assert.equal(giai(mau.slice(0, 2)), null); // fewer than 3 samples: not enough to solve for 3 unknowns
});

test('computes the cost from the price table; a model without a price is not guessed (null) and is named', () => {
  assert.equal(tinhTien(GIA, { vao: 1e6, ra: 1e6, doc_cache: 1e6, ghi_cache_1h: 1e6, ghi_cache_5m: 1e6 }), 1 + 10 + 0.1 + 4 + 2.5);
  assert.equal(tinhTien(undefined, { vao: 1 }), null);
  const bang = { model: { 'claude-x': GIA } };
  assert.deepEqual(tienCuaPhien({ 'claude-x': { vao: 0, ra: 2e6, doc_cache: 0, ghi_cache_5m: 0, ghi_cache_1h: 0 } }, bang), { usd: 20, thieuGia: [] });
  assert.deepEqual(tienCuaPhien({ 'claude-x': { ra: 1 }, 'claude-moi': { ra: 1 } }, bang), { usd: null, thieuGia: ['claude-moi'] });
});

test('transcript: tokens split by model and cache-write kind; without the breakdown it counts as 1-hour cache', () => {
  const tl = (id, model, usage) => JSON.stringify({ type: 'assistant', message: { id, model, content: [], usage } });
  const kq = docTranscript(
    [
      tl('a', 'claude-x', { input_tokens: 5, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 } }),
      tl('a', 'claude-x', { input_tokens: 5, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 300 }), // written again while streaming: not added
      tl('b', 'claude-y', { input_tokens: 1, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 50 }),
    ].join('\n'),
  );
  assert.deepEqual(kq.theo_model['claude-x'], { vao: 5, ra: 100, doc_cache: 1000, ghi_cache_5m: 100, ghi_cache_1h: 200 });
  assert.deepEqual(kq.theo_model['claude-y'], { vao: 1, ra: 10, doc_cache: 0, ghi_cache_5m: 0, ghi_cache_1h: 50 });
});

test('resumed transcript: counts only from when the run started; the new handoff is not the PO stepping in (seen for real 01/12)', () => {
  const tl = (id, ts, ra) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-x', content: [{ type: 'text', text: `answer ${id}` }], usage: { input_tokens: 1, output_tokens: ra } } });
  const ng = (ts, text) => JSON.stringify({ type: 'user', timestamp: ts, message: { role: 'user', content: text } });
  const noiDung = [
    ng('2026-12-01T01:00:00Z', 'Handoff round 2'),
    tl('a', '2026-12-01T01:05:00Z', 1000),
    ng('2026-12-01T02:00:00Z', 'Handoff round 3'),
    tl('b', '2026-12-01T02:01:00Z', 200),
    ng('2026-12-01T02:02:00Z', 'Remember to add the IPv6 case'),
    tl('c', '2026-12-01T02:03:00Z', 300),
  ].join('\n');
  const ca = docTranscript(noiDung);
  assert.equal(ca.token.ra, 1500);
  const vong3 = docTranscript(noiDung, { tuLuc: Date.parse('2026-12-01T02:00:00Z') - 1000 });
  assert.equal(vong3.token.ra, 500);
  assert.equal(vong3.luot, 2);
  assert.equal(vong3.nguoi_go, 1); // only "Remember to add the IPv6 case"; "Handoff round 3" is this run's handoff
  assert.equal(vong3.bao_cao, 'answer c');
});

test('transcript: Code Mode internal "<synthetic>" messages are not turns and do not cause a missing price (real test 01/12)', () => {
  const tl = (id, model, text) => JSON.stringify({ type: 'assistant', message: { id, model, content: text ? [{ type: 'text', text }] : [], usage: { input_tokens: model === '<synthetic>' ? 0 : 3, output_tokens: 0 } } });
  const kq = docTranscript([tl('a', 'claude-x', 'There are 5 files.'), tl('b', '<synthetic>', '')].join('\n'));
  assert.equal(kq.luot, 1);
  assert.deepEqual(Object.keys(kq.theo_model), ['claude-x']);
  assert.equal(kq.bao_cao, 'There are 5 files.');
  assert.equal(tienCuaPhien(kq.theo_model, { model: { 'claude-x': GIA } }).thieuGia.length, 0);
});

test('the price table in the repo has all three models in use, an exact match when derived', () => {
  const b = docBangGia();
  for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) {
    assert.ok(b.model[m], m);
    assert.ok(b.model[m].sai_so_lon_nhat < 0.01, m);
  }
});

test('turn-finished hook: reminds the person (systemMessage), writes the turn-finished marker; does nothing without a session id', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'xong-luot-'));
  t.after(() => xoaThuMucTam(d));
  const env = { ...process.env, HARNESS_THU_MUC_PHIEN: d, HARNESS_MA_PHIEN: 'p9', HARNESS_TU_DONG_GIAY: '120' };
  const r = spawnSync(process.execPath, [HOOK], { input: '{"hook_event_name":"Stop"}', env, encoding: 'utf8' });
  assert.equal(r.status, 0);
  const o = JSON.parse(r.stdout);
  assert.match(o.systemMessage, /Type \/exit/);
  assert.match(o.systemMessage, /closes by itself after 120 seconds/);
  assert.ok(existsSync(join(d, 'xong-luot', 'p9')));
  const r2 = spawnSync(process.execPath, [HOOK], { input: '{}', env: { ...env, HARNESS_MA_PHIEN: '' }, encoding: 'utf8' });
  assert.equal(r2.status, 0);
  assert.equal(r2.stdout, '');
});
