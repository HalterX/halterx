// K5 · lenh-du-an: runs the test / lint / typecheck commands declared in .harness/config.json.
//   Fast mode: lint, typecheck, test_nhanh.  Full mode: lint, typecheck, test_nhanh, test (a command listed twice runs once).
//   test_nhanh (added 01/12/2026): a test suite fast enough to run at every commit. Projects declare it themselves; without it
//   nothing changes. Why: the mascot app's --nhanh gate did not run unit tests, so Dev could commit with 4 tests still red
//   (VIEC-002 slice 2d round 4).
// Empty or undeclared commands are skipped, EXCEPT one case (added 02/12/2026, debt 4 from ghi-chu): in full mode, a project
// that already has unit tests but an empty lenh.test reports red. In ghi-chu, during all of VIEC-001 the gate never ran a test
// because the template left the command empty; only the Reviewer caught it (PH-07). Not red in fast mode: Architect and Dev
// may not edit the config, so they would be stuck; instead viec.mjs tiep reminds the PM to ask the PO to declare the commands
// (both share testChuaKhai), and the acceptance report runs the full gate.
//
// lenh.test_tep (added 05/12/2026): the start of the command that runs given test files, e.g. "node --test", "npx vitest run",
// "npx jest", "pytest". With it, fast mode runs only the tests related to the files being committed (testLienQuan) instead of
// test_nhanh: "<test_tep> <files>", or no test at all when the change has no related test. Why: projects declared their whole
// suite as test_nhanh, so every commit took 70 to 175 seconds, and an agent's command that runs past 120 seconds goes to the
// background. Over 40 related files, or a file name that is not safe to hand to a shell: back to test_nhanh. Full mode does
// not change (the whole lenh.test still runs before acceptance), so a related test that the naming rule misses is caught
// there. Fast mode also warns (ctx.canhBao, not a failure) when its tests take more than 30 seconds.
//
// Time budget and machine errors (added 07/12/2026, creature-hunter-x lessons L-0008, L-0009). Fast mode runs inside the
// pre-commit hook, and an agent's shell tool cuts a command off at 10 minutes: on a busy machine it killed `git commit`
// midway twice, which left .git/index.lock behind and blocked every later commit until a person removed it. So the commands
// of fast mode share a budget below that (NGAN_SACH_NHANH_MS); when it runs out K5 stops the command with all its child
// processes and reports red itself, git then exits and removes its own lock. A command whose output matches a known machine
// error (MAU_LOI_MOI_TRUONG, e.g. vitest's worker timeout under load) runs again, at most SO_LAN_THU_LAI times, each retry
// on a "!" line; the last run is the result, so a real red test stays red. Every command gets HARNESS_LAN_THU = its try.
// Spec: C2, basis Stripe Minions (lint in a few seconds before push).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { khop } from '../lib/glob.mjs';
import { t } from '../lib/i18n.mjs';

const SO_DONG_CUOI = 20;
const GIOI_HAN_THOI_GIAN_MS = 10 * 60 * 1000;
// All commands of fast mode together; below the 10 minutes after which the agent's shell tool kills the commit
export const NGAN_SACH_NHANH_MS = 8 * 60 * 1000;
// Output of a run that failed because the machine was overloaded, not because of a test
export const MAU_LOI_MOI_TRUONG = [/Timeout waiting for worker/i, /Timeout starting \w+ runner/i];
export const SO_LAN_THU_LAI = 2;
export const CHO_THU_LAI_MS = 30_000;
// A retry starts only while this much of the budget is left after the wait
const CON_LAI_TOI_THIEU_MS = 60_000;
const TEP_TEST_MAC_DINH = ['tests/**', '**/*.test.*', '**/*.spec.*'];
// QA's acceptance tests are not unit tests: they overwrite evidence, so they do not go into lenh.test
const KHONG_PHAI_TEST_DON_VI = ['tests/nghiem-thu/**', '**/.gitkeep', 'node_modules/**'];
// The default test script of "npm init": not a real test
const SCRIPT_NPM_MAC_DINH = /no test specified/i;
export const SO_TEST_LIEN_QUAN_TOI_DA = 40;
export const CANH_BAO_TU_GIAY = 30;
// A file name goes into a shell command only when it is made of letters, digits and these marks: no quote, $, %, &, |, ;, `
const TEN_TEP_AN_TOAN = /^[\p{L}\p{N}_./@+ -]+$/u;

/**
 * What a test file is about, read from its name: "ten" for ten.test.*, ten.spec.*, test_ten.*, ten_test.* and for
 * __tests__/ten.*; null when the name does not say it is a test. A helper that merely sits under tests/ is not handed to
 * the runner: jest, vitest and pytest exit with an error when a file they are given holds no test.
 */
function doiTuongCuaTest(p) {
  const phan = p.split('/');
  const ten = phan.pop();
  const m = ten.match(/^(.+)\.(?:test|spec)\.[^.]+$/) ?? ten.match(/^test_(.+)\.[^.]+$/) ?? ten.match(/^(.+)_test\.[^.]+$/);
  if (m) return m[1];
  return phan.includes('__tests__') ? ten.replace(/\.[^.]+$/, '') : null;
}

/**
 * The unit test files related to a change: a changed file that is itself a test, and for a changed file a/b/ten.ext every
 * test file about "ten" (doiTuongCuaTest), in any folder. Sorted, no duplicates.
 * doi: the changed files that still exist; tep: the project's files (relative paths, with /); mauTest: tep_test of the config.
 */
export function testLienQuan({ doi, tep, mauTest = TEP_TEST_MAC_DINH }) {
  const laTest = (p) => khop(p, mauTest) && !khop(p, KHONG_PHAI_TEST_DON_VI) && doiTuongCuaTest(p) !== null;
  const theoTen = new Map();
  for (const p of tep) {
    if (!laTest(p)) continue;
    const ten = doiTuongCuaTest(p);
    if (!theoTen.has(ten)) theoTen.set(ten, []);
    theoTen.get(ten).push(p);
  }
  const ra = new Set();
  for (const p of doi) {
    if (laTest(p)) ra.add(p);
    else for (const q of theoTen.get(p.split('/').pop().replace(/\.[^.]+$/, '')) ?? []) ra.add(q);
  }
  return [...ra].sort();
}

/**
 * What fast mode runs in place of test_nhanh when lenh.test_tep is declared:
 *   { cmd } the command for the related tests ('' = the change has no related test, run nothing), or
 *   { quayVe: 'nhieu' | 'ten', so } go back to test_nhanh: too many related files, or a name not safe for a shell.
 */
export function lenhTestLienQuan({ testTep, doi, tep, mauTest }) {
  const lienQuan = testLienQuan({ doi, tep, mauTest });
  if (lienQuan.length > SO_TEST_LIEN_QUAN_TOI_DA) return { quayVe: 'nhieu', so: lienQuan.length };
  if (!lienQuan.every((p) => TEN_TEP_AN_TOAN.test(p))) return { quayVe: 'ten', so: lienQuan.length };
  // A name at the root that starts with "-" must not read as an option of the test runner
  const doiSo = (p) => `"${p.startsWith('-') ? `./${p}` : p}"`;
  return { cmd: lienQuan.length ? `${testTep} ${lienQuan.map(doiSo).join(' ')}` : '', so: lienQuan.length };
}

/**
 * Which warning a command of the gate deserves for taking `giay` seconds: the key of its text, or null. Only the tests of
 * fast mode: they run at every commit. With test_tep declared, a slow test_nhanh is the fallback (too many related files).
 */
export function khoaCanhBaoCham({ cheDo, ten, giay, coTestTep }) {
  if (cheDo !== 'nhanh' || giay <= CANH_BAO_TU_GIAY || (ten !== 'test_nhanh' && ten !== 'test_tep')) return null;
  if (ten === 'test_tep') return 'k5.slowRelatedTests';
  return coTestTep ? 'k5.slowFastTestsFallback' : 'k5.slowFastTests';
}

/** Stops a process and every process it started: on Windows a test runner keeps going when only its shell is killed. */
function dungCay(con) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(con.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-con.pid, 'SIGKILL');
  } catch {
    try {
      con.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

const GIU_DAU_RA_TOI_DA = 2 * 1024 * 1024;
const themDauRa = (cu, moi) => {
  const s = cu + moi;
  return s.length > GIU_DAU_RA_TOI_DA ? s.slice(-GIU_DAU_RA_TOI_DA) : s;
};

/**
 * Runs one shell command: { status, stdout, stderr, hetGio, error }. status is null when it was stopped or could not start.
 * Past timeoutMs the command and all its child processes are stopped (hetGio: true).
 */
export function chayLenh(cmd, { cwd, timeoutMs, env = {} }) {
  return new Promise((xong) => {
    let stdout = '';
    let stderr = '';
    let hetGio = false;
    let daXong = false;
    let henDong = null;
    const con = spawn(cmd, {
      cwd,
      shell: true,
      // Its own process group, so that the whole group can be stopped (not on Windows: taskkill /T follows the tree)
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
      windowsHide: true,
    });
    const ket = (status, error) => {
      if (daXong) return;
      daXong = true;
      clearTimeout(hen);
      clearTimeout(henDong);
      xong({ status, stdout, stderr, hetGio, error });
    };
    const hen = setTimeout(() => {
      hetGio = true;
      dungCay(con);
      // A grandchild that escaped may keep the pipes open: do not wait for it
      henDong = setTimeout(() => ket(null), 5000);
    }, timeoutMs);
    con.stdout.setEncoding('utf8');
    con.stderr.setEncoding('utf8');
    con.stdout.on('data', (d) => (stdout = themDauRa(stdout, d)));
    con.stderr.on('data', (d) => (stderr = themDauRa(stderr, d)));
    con.on('error', (e) => ket(null, e));
    con.on('close', (code) => ket(hetGio ? null : code));
  });
}

/** The known machine error in a run's output (the matched text), or null. */
export function loiMoiTruong(dauRa) {
  for (const mau of MAU_LOI_MOI_TRUONG) {
    const m = String(dauRa ?? '').match(mau);
    if (m) return m[0];
  }
  return null;
}

/**
 * Runs one command of K5 with the retries for machine errors: { r, giay, loiMay, soLan, ngoaiNganSach }.
 * hanChot: the time (ms) by which fast mode must be done, or null (full mode: each run has 10 minutes).
 */
export async function chayCoThuLai(cmd, { cwd, hanChot = null, choThuLaiMs = CHO_THU_LAI_MS, canhBao = () => {}, ten }) {
  const batDau = Date.now();
  const conLai = () => (hanChot == null ? GIOI_HAN_THOI_GIAN_MS : Math.min(GIOI_HAN_THOI_GIAN_MS, hanChot - Date.now()));
  let r = null;
  let loiMay = null;
  let lan = 0;
  for (;;) {
    lan += 1;
    if (conLai() <= 0) return { r, giay: Math.round((Date.now() - batDau) / 1000), loiMay, soLan: lan - 1, ngoaiNganSach: true };
    r = await chayLenh(cmd, { cwd, timeoutMs: conLai(), env: { HARNESS_LAN_THU: String(lan) } });
    loiMay = r.status === 0 || r.hetGio ? null : loiMoiTruong(`${r.stdout}${r.stderr}`);
    if (!loiMay || lan > SO_LAN_THU_LAI) break;
    if (hanChot != null && hanChot - Date.now() < choThuLaiMs + CON_LAI_TOI_THIEU_MS) break;
    canhBao(t('checks', 'k5.envRetry', { name: ten, match: loiMay, seconds: Math.round(choThuLaiMs / 1000), n: lan, max: SO_LAN_THU_LAI }));
    if (choThuLaiMs > 0) await new Promise((x) => setTimeout(x, choThuLaiMs));
  }
  return { r, giay: Math.round((Date.now() - batDau) / 1000), loiMay, soLan: lan, ngoaiNganSach: false };
}

/**
 * The project has unit tests but the test command is not declared: returns { thieu: ['test', 'test_nhanh'…], dauHieu } or null.
 * tep: list of the project's files (relative paths, with /).
 */
export function testChuaKhai({ goc, cauHinh, tep }) {
  const lenh = cauHinh.lenh ?? {};
  // test_tep covers the tests at every commit as well as test_nhanh does
  const thieu = ['test', 'test_nhanh'].filter((k) => !(lenh[k] ?? '').trim() && !(k === 'test_nhanh' && (lenh.test_tep ?? '').trim()));
  if (!thieu.length) return null;
  const mauTest = cauHinh.tep_test ?? TEP_TEST_MAC_DINH;
  const tepTest = tep.filter((p) => khop(p, mauTest) && !khop(p, KHONG_PHAI_TEST_DON_VI));
  let scriptTest = null;
  try {
    const pkg = join(goc, 'package.json');
    if (existsSync(pkg)) scriptTest = JSON.parse(readFileSync(pkg, 'utf8')).scripts?.test ?? null;
  } catch {
    /* broken package.json: K5 is not the place to report it */
  }
  if (scriptTest && SCRIPT_NPM_MAC_DINH.test(scriptTest)) scriptTest = null;
  if (!tepTest.length && !scriptTest) return null;
  const dauHieu = [
    tepTest.length ? t('checks', 'k5.evidenceTestFiles', { count: tepTest.length, example: tepTest[0] }) : null,
    scriptTest ? t('checks', 'k5.evidenceNpmScript', { script: scriptTest }) : null,
  ].filter(Boolean).join('; ');
  return { thieu, dauHieu };
}

export const CACH_KHAI = t('checks', 'k5.declareFix');

export default {
  ma: 'K5',
  ten: 'lenh-du-an',
  mo_ta: 'The project lint/typecheck/test_nhanh (fast; with test_tep, the tests related to the change instead) and test (full) commands succeed; full: a project with unit tests must declare its test command',
  che_do: ['nhanh', 'day-du'],
  // Break tests do not wait between retries: the wait is about a busy machine, not about what is checked
  kiem: (ctx) => kiemLenh(ctx, { choThuLaiMs: ctx.laBeThu ? 0 : CHO_THU_LAI_MS }),
};

/** K5's work; nganSachMs and choThuLaiMs are parameters so that tests can make them short. */
export async function kiemLenh(ctx, { nganSachMs = NGAN_SACH_NHANH_MS, choThuLaiMs = CHO_THU_LAI_MS } = {}) {
  const hanChot = ctx.cheDo === 'nhanh' ? Date.now() + nganSachMs : null;
  const lenh = { ...(ctx.cauHinh.lenh ?? {}) };
  let canChay = ctx.cheDo === 'day-du' ? ['lint', 'typecheck', 'test_nhanh', 'test'] : ['lint', 'typecheck', 'test_nhanh'];
  const loi = [];
  // Fast mode with test_tep: the tests related to the change take the place of test_nhanh
  const testTep = (lenh.test_tep ?? '').trim();
  if (ctx.cheDo === 'nhanh' && testTep) {
    const lq = lenhTestLienQuan({
      testTep,
      doi: ctx.thayDoi('K5').map((d) => d.tep).filter((p) => ctx.tonTai(p)),
      tep: ctx.tepDuocTheoDoi('K5'),
      mauTest: ctx.cauHinh.tep_test,
    });
    if (lq.quayVe) {
      const thay = (lenh.test_nhanh ?? '').trim() ? t('checks', 'k5.fallbackRuns') : t('checks', 'k5.fallbackNothing');
      ctx.canhBao(`${t('checks', lq.quayVe === 'nhieu' ? 'k5.tooManyRelated' : 'k5.unsafeName', { count: lq.so, max: SO_TEST_LIEN_QUAN_TOI_DA })} ${thay}`);
    } else {
      lenh.test_tep = lq.cmd;
      canChay = ['lint', 'typecheck', 'test_tep'];
    }
  }
  if (ctx.cheDo === 'day-du') {
    const chua = testChuaKhai({ goc: ctx.goc, cauHinh: ctx.cauHinh, tep: ctx.tepDuocTheoDoi('K5') });
    if (chua?.thieu.includes('test')) {
      loi.push({
        tep: '.harness/config.json',
        ly_do: t('checks', 'k5.testNotDeclared', { evidence: chua.dauHieu }),
        cach_sua: CACH_KHAI,
      });
    }
  }
  const daChay = new Set();
  for (const ten of canChay) {
    const cmd = (lenh[ten] ?? '').trim();
    if (!cmd || daChay.has(cmd)) continue;
    daChay.add(cmd);
    const { r, giay, loiMay, soLan, ngoaiNganSach } = await chayCoThuLai(cmd, { cwd: ctx.goc, hanChot, choThuLaiMs, canhBao: ctx.canhBao, ten });
    const phut = Math.round(nganSachMs / 60000);
    if (ngoaiNganSach && !r) {
      loi.push({
        tep: '.harness/config.json',
        ly_do: t('checks', 'k5.commandFailed', { name: ten, cmd, why: t('checks', 'k5.budgetSpent', { minutes: phut }) }),
        cach_sua: t('checks', 'k5.outOfBudgetFix'),
      });
      continue;
    }
    // Tests that make every commit slow: say so, with the way out (not a failure)
    const khoa = khoaCanhBaoCham({ cheDo: ctx.cheDo, ten, giay, coTestTep: Boolean(testTep) });
    if (khoa) ctx.canhBao(t('checks', khoa, { seconds: giay, limit: CANH_BAO_TU_GIAY }));
    if (r.status === 0) continue;
    if (r.hetGio) {
      loi.push({
        tep: '.harness/config.json',
        ly_do: t('checks', 'k5.commandFailed', {
          name: ten,
          cmd,
          why: hanChot != null ? t('checks', 'k5.outOfBudget', { seconds: giay, minutes: phut }) : t('checks', 'k5.timedOut', { minutes: GIOI_HAN_THOI_GIAN_MS / 60000 }),
        }),
        cach_sua: t('checks', 'k5.outOfBudgetFix'),
      });
      continue;
    }
    const dauRa = `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(/\r\n/g, '\n').trimEnd().split('\n');
    const cuoi = dauRa.slice(-SO_DONG_CUOI).join('\n      ');
    // "not ok" lines (TAP) plus a few error lines right after: the last 20 lines are often just the summary and lose the
    // name of the failing test (seen before: a flaky red run at step 4.4 where nobody could tell which test failed).
    const hong = [];
    dauRa.forEach((d, i) => {
      if (/^\s*not ok\b/.test(d)) hong.push(...dauRa.slice(i, i + 8).filter((x) => /not ok|error|Error|expected|actual|code:|message/.test(x)));
    });
    const phanHong = hong.length ? `${t('checks', 'k5.failedTests')}\n      ${hong.slice(0, 30).join('\n      ')}\n      ` : '';
    const lyDoDung = r.error
      ? t('checks', 'k5.couldNotRun', { error: r.error.code ?? r.error.message })
      : t('checks', 'k5.exitCode', { code: r.status });
    const phanMay = loiMay ? `${t('checks', 'k5.envStillFailing', { count: soLan, match: loiMay })} ` : '';
    loi.push({
      tep: '.harness/config.json',
      ly_do: `${t('checks', 'k5.commandFailed', { name: ten, cmd, why: lyDoDung })} ${phanMay}${phanHong}${t('checks', 'k5.lastLines', { count: SO_DONG_CUOI })}\n      ${cuoi}`,
      cach_sua: loiMay ? t('checks', 'k5.envFix', { cmd }) : t('checks', 'k5.commandFix', { cmd }),
    });
  }
  return loi;
}
