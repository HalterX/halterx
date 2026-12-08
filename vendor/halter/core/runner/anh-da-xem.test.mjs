// Tests for the L-0018 hard rule: the hook records images the agent opened, the runner compares them with the evidence images written during the run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { doiChieuAnh, ghiAnhDaXem, hookAnhDaXem, laAnh } from './anh-da-xem.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'ghi-anh-da-xem.mjs');

function tam(t, ten) {
  const d = mkdtempSync(join(tmpdir(), `harness-anh-${ten}-`));
  t.after(() => xoaThuMucTam(d));
  return d;
}

test('comparison: new images in the work item evidence (by modification time) against images opened during the run', (t) => {
  const goc = tam(t, 'goc');
  const env = { HARNESS_THU_MUC_PHIEN: tam(t, 'phien') };
  const bc = join(goc, '.harness', 'viec', 'VIEC-001', 'bang-chung', 'anh');
  mkdirSync(bc, { recursive: true });
  for (const ten of ['a.png', 'b.jpg', 'cu.png', 'so-do.json']) writeFileSync(join(bc, ten), 'x');
  const truoc = Date.now() - 3600_000;
  utimesSync(join(bc, 'cu.png'), truoc / 1000, truoc / 1000); // image from an earlier run
  const tuLuc = Date.now() - 60_000;

  ghiAnhDaXem('p1', join(bc, 'a.png').toUpperCase().replace('.PNG', '.png'), env); // different case (Windows)
  ghiAnhDaXem('p1', join(goc, 'docs', 'anh-mau.png'), env); // outside the work item evidence: skipped
  ghiAnhDaXem('p1', join(tmpdir(), 'ngoai-du-an.png'), env); // outside the project: skipped
  ghiAnhDaXem('p2', join(bc, 'b.jpg'), env); // another session: skipped
  const kq = doiChieuAnh({ goc, maViec: 'VIEC-001', maPhien: 'p1', tuLuc }, env);
  assert.deepEqual(kq.anh_moi, ['.harness/viec/VIEC-001/bang-chung/anh/a.png', '.harness/viec/VIEC-001/bang-chung/anh/b.jpg']);
  if (process.platform === 'win32') assert.equal(kq.anh_da_xem.length, 1);
  // Openings before the run started do not count
  assert.deepEqual(doiChieuAnh({ goc, maViec: 'VIEC-001', maPhien: 'p1', tuLuc: Date.now() + 60_000 }, env), {});
  assert.equal(laAnh('x.JPEG'), true);
  assert.equal(laAnh('x.json'), false);
  assert.equal(hookAnhDaXem().matcher, 'Read');
});

test('hook: records only when the Read tool opens an image file; takes the session id from HARNESS_MA_PHIEN or session_id; never blocks', (t) => {
  const phien = tam(t, 'phien-hook');
  const chay = (vao, them = {}) =>
    spawnSync(process.execPath, [HOOK], { input: JSON.stringify(vao), encoding: 'utf8', env: { ...process.env, HARNESS_MA_PHIEN: '', HARNESS_THU_MUC_PHIEN: phien, ...them } });
  const tep = (ma) => join(phien, 'anh-da-xem', `${ma}.jsonl`);
  let r = chay({ tool_name: 'Read', tool_input: { file_path: 'D:/du-an/.harness/viec/VIEC-001/bang-chung/a.png' }, session_id: 's1' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(readFileSync(tep('s1'), 'utf8'), /bang-chung\/a\.png/);
  chay({ tool_name: 'Read', tool_input: { file_path: 'D:/du-an/ghi-chu.md' }, session_id: 's2' });
  chay({ tool_name: 'Write', tool_input: { file_path: 'D:/du-an/a.png' }, session_id: 's3' });
  assert.equal(existsSync(tep('s2')), false);
  assert.equal(existsSync(tep('s3')), false);
  chay({ tool_name: 'Read', tool_input: { file_path: 'b.png' }, session_id: 's4' }, { HARNESS_MA_PHIEN: 'runner-dat' });
  assert.equal(existsSync(tep('runner-dat')), true);
  // Broken input: still exits 0, prints nothing
  r = spawnSync(process.execPath, [HOOK], { input: '{ broken', encoding: 'utf8', env: { ...process.env, HARNESS_THU_MUC_PHIEN: phien } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});
