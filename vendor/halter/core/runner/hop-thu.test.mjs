// Tests for the orchestrator's mailbox, session resume and the nhan.mjs command (PO request 01/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { caiDatHook, daNhanLenhDung, dsDangChay, ghiDangChay, guiLoiNhan, layLoiNhan, soLoiNhanDaGiao, xoaDangChay } from './hop-thu.mjs';
import { baoNoiTiep, chonPhienNoiTiep, PHUT_CACHE_AM, quyetDinhNoiTiep } from './chay-agent.mjs';

test('resumes only while the cache is warm; when cold starts a new session and records why, unless the PO forces it (PO 01/12)', () => {
  const am = { maPhien: 'p1', phutTruoc: PHUT_CACHE_AM };
  const nguoi = { maPhien: 'p2', phutTruoc: PHUT_CACHE_AM + 1 };
  assert.deepEqual(quyetDinhNoiTiep(am), { noi: am, boQua: null });
  assert.deepEqual(quyetDinhNoiTiep(nguoi), { noi: null, boQua: { ma_phien: 'p2', phut_truoc: PHUT_CACHE_AM + 1, ly_do: 'cache-nguoi' } });
  assert.deepEqual(quyetDinhNoiTiep(nguoi, { batBuoc: true }), { noi: nguoi, boQua: null });
  assert.deepEqual(quyetDinhNoiTiep(null), { noi: null, boQua: null });
  assert.ok(PHUT_CACHE_AM < 60, 'must leave a margin before the 1-hour cache expires');
});
import { chonLanChay } from '../dieu-phoi/nhan.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const HOOK = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'hop-thu.mjs');

function tam(t) {
  const d = mkdtempSync(join(tmpdir(), 'hop-thu-'));
  t.after(() => xoaThuMucTam(d));
  return d;
}

test('mailbox: queues several messages, taken at once then empty; stop command kept separate; delivered log is countable', (t) => {
  const env = { HARNESS_THU_MUC_PHIEN: tam(t) };
  assert.deepEqual(layLoiNhan('p1', env), { loiNhan: [], dung: false, lyDoDung: '' });
  assert.throws(() => guiLoiNhan({ maPhien: 'p1', noiDung: '  ' }, env), /Empty message/);
  guiLoiNhan({ maPhien: 'p1', noiDung: 'Also measure case A\nand case B' }, env);
  guiLoiNhan({ maPhien: 'p1', noiDung: 'Remember the decision number' }, env);
  const a = layLoiNhan('p1', env);
  assert.deepEqual(a.loiNhan, ['Also measure case A and case B', 'Remember the decision number']);
  assert.equal(a.dung, false);
  assert.deepEqual(layLoiNhan('p1', env).loiNhan, []);
  assert.equal(soLoiNhanDaGiao('p1', env), 2);
  assert.equal(daNhanLenhDung('p1', env), false);
  guiLoiNhan({ maPhien: 'p1', dung: true, noiDung: 'wrong direction' }, env);
  const b = layLoiNhan('p1', env);
  assert.equal(b.dung, true);
  assert.equal(b.lyDoDung, 'wrong direction');
  assert.equal(daNhanLenhDung('p1', env), true);
  assert.equal(soLoiNhanDaGiao('p1', env), 2);
});

test('running list: skips and cleans up records of dead processes', (t) => {
  const env = { HARNESS_THU_MUC_PHIEN: tam(t) };
  ghiDangChay({ maPhien: 'song', goc: 'G', maViec: 'VIEC-1', agent: 'qa' }, env);
  ghiDangChay({ maPhien: 'chet', goc: 'G', maViec: 'VIEC-1', agent: 'dev', pid: 2147483646 }, env);
  assert.deepEqual(dsDangChay(env).map((d) => d.ma_phien), ['song']);
  xoaDangChay('song', env);
  assert.deepEqual(dsDangChay(env), []);
});

test('hook: delivers messages after an action (additionalContext), keeps the agent going at Stop, stops with continue:false', (t) => {
  const d = tam(t);
  const env = { ...process.env, HARNESS_THU_MUC_PHIEN: d, HARNESS_MA_PHIEN: 'p2' };
  const goi = (suKien) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: suKien }), env, encoding: 'utf8' });
  let r = goi('PostToolUse');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  guiLoiNhan({ maPhien: 'p2', noiDung: 'Stop measuring the network case' }, env);
  r = goi('PostToolUse');
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, 'Message from the orchestrator: Stop measuring the network case');
  guiLoiNhan({ maPhien: 'p2', noiDung: 'Write down the reason' }, env);
  r = goi('Stop');
  const o = JSON.parse(r.stdout);
  assert.equal(o.decision, 'block');
  assert.match(o.reason, /Message from the orchestrator: Write down the reason/);
  assert.equal(goi('Stop').stdout, '');
  guiLoiNhan({ maPhien: 'p2', dung: true }, env);
  assert.equal(JSON.parse(goi('PostToolUse').stdout).continue, false);
  // no session id: do nothing
  const r2 = spawnSync(process.execPath, [HOOK], { input: '{}', env: { ...env, HARNESS_MA_PHIEN: '' }, encoding: 'utf8' });
  assert.equal(r2.status, 0);
  assert.equal(r2.stdout, '');
});

test('the hook config attaches both PostToolUse and Stop', () => {
  const c = JSON.parse(caiDatHook());
  assert.ok(c.hooks.PostToolUse[0].hooks[0].command.includes('core/hooks/hop-thu.mjs'));
  assert.deepEqual(c.hooks.Stop, c.hooks.PostToolUse);
});

test('session resume: gan-nhat takes the latest run of the same work item and role; never resumes another role session', (t) => {
  const goc = tam(t);
  mkdirSync(join(goc, '.harness'));
  const luc = (phut) => new Date(Date.now() - phut * 60000).toISOString();
  writeFileSync(
    join(goc, '.harness', 'chi-phi.jsonl'),
    [
      { ma_viec: 'VIEC-4', agent: 'dev', thoi_diem: luc(200) }, // old record without a session id: skipped
      { ma_viec: 'VIEC-4', agent: 'dev', ma_phien: 'd1', thoi_diem: luc(90) },
      { ma_viec: 'VIEC-4', agent: 'reviewer', ma_phien: 'r1', thoi_diem: luc(30) },
      { ma_viec: 'VIEC-4', agent: 'dev', ma_phien: 'd2', thoi_diem: luc(20) },
    ].map((d) => JSON.stringify(d)).join('\n') + '\n',
  );
  const a = chonPhienNoiTiep(goc, { maViec: 'VIEC-4', agent: 'dev', giaTri: 'gan-nhat' });
  assert.equal(a.maPhien, 'd2');
  assert.ok(a.phutTruoc >= 19 && a.phutTruoc <= 21);
  assert.equal(chonPhienNoiTiep(goc, { maViec: 'VIEC-4', agent: 'dev', giaTri: 'd1' }).phutTruoc >= 89, true);
  assert.throws(() => chonPhienNoiTiep(goc, { maViec: 'VIEC-4', agent: 'reviewer', giaTri: 'd2' }), /belongs to dev; not resuming it for reviewer/);
  assert.throws(() => chonPhienNoiTiep(goc, { maViec: 'VIEC-4', agent: 'qa', giaTri: 'gan-nhat' }), /No earlier session/);
  assert.throws(() => chonPhienNoiTiep(goc, { maViec: 'VIEC-4', agent: 'dev', giaTri: 'khong-co' }), /Session khong-co not found/);
});

test('resuming a session cut off midway (machine shut down): only agent-bat-dau, no cost line, still found (debt 9)', (t) => {
  const goc = tam(t);
  const luc = (phut) => new Date(Date.now() - phut * 60000).toISOString();
  mkdirSync(join(goc, '.harness', 'viec', 'VIEC-4'), { recursive: true });
  writeFileSync(
    join(goc, '.harness', 'chi-phi.jsonl'),
    `${JSON.stringify({ ma_viec: 'VIEC-4', agent: 'qa', ma_phien: 'q1', thoi_diem: luc(120) })}\n`,
  );
  const suKien = [
    { loai: 'agent-bat-dau', agent: 'qa', ma_phien: 'q1', nhat_ky: 'phien:q1', luc: luc(130) },
    { loai: 'agent-xong', agent: 'qa', ma_phien: 'q1', nhat_ky: 'phien:q1', luc: luc(120) },
    // machine shut down during this run: no agent-xong, no cost line
    { loai: 'agent-bat-dau', agent: 'qa', ma_phien: 'q2', nhat_ky: 'phien:q2', luc: luc(30) },
    { loai: 'agent-bat-dau', agent: 'dev', ma_phien: 'd9', nhat_ky: 'phien:d9', luc: luc(10) },
  ];
  writeFileSync(join(goc, '.harness', 'viec', 'VIEC-4', 'trang-thai.json'), JSON.stringify({ ma: 'VIEC-4', cac_buoc: [], su_kien: suKien }));

  const a = chonPhienNoiTiep(goc, { maViec: 'VIEC-4', agent: 'qa', giaTri: 'gan-nhat' });
  assert.equal(a.maPhien, 'q2');
  assert.equal(a.dangDo, true);
  assert.ok(a.phutTruoc >= 29 && a.phutTruoc <= 31, `phutTruoc ${a.phutTruoc}`);
  // Still warm (counted from the start): resume, and say clearly that the session was cut off
  const qd = quyetDinhNoiTiep(a);
  assert.equal(qd.noi.maPhien, 'q2');
  assert.match(baoNoiTiep(qd, 'VIEC-4'), /Resuming session q2 \(the previous session was cut off midway, started 3\d minutes ago\)/);
  // Naming the session id explicitly works too; still never resumes another role session
  assert.equal(chonPhienNoiTiep(goc, { maViec: 'VIEC-4', agent: 'qa', giaTri: 'q2' }).dangDo, true);
  assert.throws(() => chonPhienNoiTiep(goc, { maViec: 'VIEC-4', agent: 'qa', giaTri: 'd9' }), /belongs to dev; not resuming it for qa/);
  // A session with a cost line after its last start is no longer unfinished
  assert.equal(chonPhienNoiTiep(goc, { maViec: 'VIEC-4', agent: 'qa', giaTri: 'q1' }).dangDo, false);
  // Cold: skip the resume, the message explains how to force it to continue the unfinished part
  const nguoi = quyetDinhNoiTiep({ ...a, phutTruoc: PHUT_CACHE_AM + 40 });
  assert.equal(nguoi.boQua.dang_do, true);
  assert.match(baoNoiTiep(nguoi, 'VIEC-4'), /cut off midway, started \d+ minutes ago.*--noi-tiep-ca-khi-nguoi/);
});

test('nhan.mjs: picks exactly one run, and when ambiguous reports with the list', () => {
  const ds = [
    { ma_phien: 'a', ma_viec: 'VIEC-4', agent: 'qa', luc: 'x' },
    { ma_phien: 'b', ma_viec: 'VIEC-4', agent: 'dev', luc: 'y' },
  ];
  assert.equal(chonLanChay(ds, { agent: 'qa' }).ma_phien, 'a');
  assert.throws(() => chonLanChay(ds, { maViec: 'VIEC-4' }), /2 agents match/);
  assert.throws(() => chonLanChay([], {}), /No agent is running/);
  assert.throws(() => chonLanChay(ds, { agent: 'reviewer' }), /No agent matches/);
});
