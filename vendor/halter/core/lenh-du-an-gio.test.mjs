// Tests of K5's time budget and retries for machine errors (07/12/2026, creature-hunter-x lessons L-0008, L-0009): a command
// past its time is stopped with every child process, the commands of fast mode share one budget, and only a known machine
// error is run again (the last run is the result). The red and green cases of the retry are also break tests
// (checks/be-thu/lenh-du-an/loi-may-moi-lan, xanh-loi-may-qua-lan-thu).
// This file is not in core/checks/: the gate loads every .mjs there as a check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chayCoThuLai, chayLenh, kiemLenh, loiMoiTruong, SO_LAN_THU_LAI } from './checks/lenh-du-an.mjs';
import { t } from './lib/i18n.mjs';
import { xoaThuMucTam } from './lib/xoa-thu-muc-tam.mjs';

const LOI_MAY = 'Error: Timeout waiting for worker to respond';

function voiThuMuc(fn) {
  return async () => {
    const goc = mkdtempSync(join(tmpdir(), 'k5-gio-'));
    try {
      await fn(goc);
    } finally {
      xoaThuMucTam(goc);
    }
  };
}

/** A script that records each try in dem.txt, then fails with `loi` on the tries listed in `hongLan` (0 = every try). */
function scriptDem(goc, { loi = LOI_MAY, hongLan = [] } = {}) {
  const tep = join(goc, 'dem.mjs');
  writeFileSync(
    tep,
    [
      "import { appendFileSync } from 'node:fs';",
      `appendFileSync(${JSON.stringify(join(goc, 'dem.txt'))}, (process.env.HARNESS_LAN_THU ?? '?') + ' ');`,
      `const hong = ${JSON.stringify(hongLan)};`,
      'const lan = Number(process.env.HARNESS_LAN_THU);',
      `if (hong.includes(0) || hong.includes(lan)) { console.error(${JSON.stringify(loi)}); process.exit(1); }`,
    ].join('\n'),
  );
  return `node "${tep}"`;
}
const soLanChay = (goc) => (existsSync(join(goc, 'dem.txt')) ? readFileSync(join(goc, 'dem.txt'), 'utf8').trim().split(/\s+/) : []);

function ngucCanh(goc, lenh, cheDo = 'nhanh') {
  const canhBao = [];
  return {
    ctx: { goc, cheDo, cauHinh: { lenh }, laBeThu: false, thayDoi: () => [], tonTai: () => true, tepDuocTheoDoi: () => [], canhBao: (s) => canhBao.push(s) },
    canhBao,
  };
}

test('a command past its time is stopped with the processes it started (a test runner keeps going on Windows when only its shell is killed)', voiThuMuc(async (goc) => {
  const tepPid = join(goc, 'con.pid');
  writeFileSync(join(goc, 'con.mjs'), 'setTimeout(() => {}, 60000);\n');
  writeFileSync(
    join(goc, 'cha.mjs'),
    [
      "import { spawn } from 'node:child_process';",
      "import { writeFileSync } from 'node:fs';",
      `const con = spawn(process.execPath, [${JSON.stringify(join(goc, 'con.mjs'))}], { stdio: 'ignore' });`,
      `writeFileSync(${JSON.stringify(tepPid)}, String(con.pid));`,
      'setTimeout(() => {}, 60000);',
    ].join('\n'),
  );
  const luc = Date.now();
  const r = await chayLenh(`node "${join(goc, 'cha.mjs')}"`, { cwd: goc, timeoutMs: 2000 });
  assert.equal(r.hetGio, true);
  assert.equal(r.status, null);
  assert.ok(Date.now() - luc < 15000, 'returns soon after the time, without waiting for the child');
  const pid = Number(readFileSync(tepPid, 'utf8'));
  let conSong = true;
  for (let i = 0; i < 20 && conSong; i++) {
    try {
      process.kill(pid, 0);
      await new Promise((x) => setTimeout(x, 250));
    } catch {
      conSong = false;
    }
  }
  assert.equal(conSong, false, 'the child process was stopped too');
}));

test('chayLenh returns the exit code and both outputs, and hands the try number in HARNESS_LAN_THU', voiThuMuc(async (goc) => {
  writeFileSync(join(goc, 'in.mjs'), "console.log('ra ' + process.env.HARNESS_LAN_THU); console.error('loi'); process.exit(3);\n");
  const r = await chayLenh(`node "${join(goc, 'in.mjs')}"`, { cwd: goc, timeoutMs: 30000, env: { HARNESS_LAN_THU: '2' } });
  assert.deepEqual([r.status, r.hetGio, r.stdout.trim(), r.stderr.trim()], [3, false, 'ra 2', 'loi']);
}));

test('only a known machine error counts as one', () => {
  assert.equal(loiMoiTruong(`x\n${LOI_MAY}\n`), 'Timeout waiting for worker');
  assert.equal(loiMoiTruong('Error: [vitest-pool]: Timeout starting forks runner.'), 'Timeout starting forks runner');
  assert.equal(loiMoiTruong('AssertionError: expected 1 to be 2'), null);
  assert.equal(loiMoiTruong('Test timed out in 5000ms'), null);
});

test('a machine error runs again, each retry on a warning, and the run that passes is the result', voiThuMuc(async (goc) => {
  const { ctx, canhBao } = ngucCanh(goc, { test_nhanh: scriptDem(goc, { hongLan: [1, 2] }) });
  const loi = await kiemLenh(ctx, { choThuLaiMs: 0 });
  assert.deepEqual(loi, []);
  assert.deepEqual(soLanChay(goc), ['1', '2', '3']);
  assert.equal(canhBao.length, 2);
  assert.match(canhBao[0], /Timeout waiting for worker/);
}));

test('a machine error on every try stays red after the retries, with what to do instead of retrying in a loop', voiThuMuc(async (goc) => {
  const cmd = scriptDem(goc, { hongLan: [0] });
  const { ctx } = ngucCanh(goc, { test_nhanh: cmd });
  const loi = await kiemLenh(ctx, { choThuLaiMs: 0 });
  assert.equal(soLanChay(goc).length, SO_LAN_THU_LAI + 1);
  assert.equal(loi.length, 1);
  assert.ok(loi[0].ly_do.includes(t('checks', 'k5.envStillFailing', { count: SO_LAN_THU_LAI + 1, match: 'Timeout waiting for worker' })));
  assert.equal(loi[0].cach_sua, t('checks', 'k5.envFix', { cmd }));
}));

test('a failing test is not run again', voiThuMuc(async (goc) => {
  const cmd = scriptDem(goc, { loi: 'AssertionError: expected 1 to be 2', hongLan: [0] });
  const { ctx, canhBao } = ngucCanh(goc, { test_nhanh: cmd });
  const loi = await kiemLenh(ctx, { choThuLaiMs: 0 });
  assert.deepEqual(soLanChay(goc), ['1']);
  assert.equal(canhBao.length, 0);
  assert.equal(loi[0].cach_sua, t('checks', 'k5.commandFix', { cmd }));
}));

test('no retry when too little of the budget would be left after the wait', voiThuMuc(async (goc) => {
  const kq = await chayCoThuLai(scriptDem(goc, { hongLan: [0] }), { cwd: goc, hanChot: Date.now() + 30000, choThuLaiMs: 0, ten: 'test_nhanh' });
  assert.deepEqual([kq.soLan, kq.loiMay], [1, 'Timeout waiting for worker']);
}));

test('fast mode: the commands share one budget; the one running when it ends is stopped and the ones after it do not run', voiThuMuc(async (goc) => {
  writeFileSync(join(goc, 'cho.mjs'), 'setTimeout(() => {}, 60000);\n');
  const lenh = { lint: `node "${join(goc, 'cho.mjs')}"`, test_nhanh: scriptDem(goc) };
  const { ctx } = ngucCanh(goc, lenh);
  const loi = await kiemLenh(ctx, { nganSachMs: 1500, choThuLaiMs: 0 });
  assert.equal(loi.length, 2);
  assert.match(loi[0].ly_do, /lint/);
  const [truocGiay, sauGiay] = t('checks', 'k5.outOfBudget', { seconds: '§', minutes: 0 }).split('§');
  assert.ok(loi[0].ly_do.includes(truocGiay) && loi[0].ly_do.includes(sauGiay));
  assert.equal(loi[0].cach_sua, t('checks', 'k5.outOfBudgetFix'));
  assert.ok(loi[1].ly_do.includes(t('checks', 'k5.budgetSpent', { minutes: 0 })));
  assert.deepEqual(soLanChay(goc), [], 'test_nhanh did not run');
}));

test('full mode has no shared budget: a slow command before the tests does not stop them', voiThuMuc(async (goc) => {
  writeFileSync(join(goc, 'cham.mjs'), 'setTimeout(() => {}, 1500);\n');
  const { ctx } = ngucCanh(goc, { lint: `node "${join(goc, 'cham.mjs')}"`, test: scriptDem(goc) }, 'day-du');
  const loi = await kiemLenh(ctx, { nganSachMs: 500, choThuLaiMs: 0 });
  assert.deepEqual(loi, []);
  assert.deepEqual(soLanChay(goc), ['1']);
}));
