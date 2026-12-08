#!/usr/bin/env node
// Gate of the Halter harness: the single entry point for every deterministic check.
// Spec: docs/harness-spec.md, section 5 (C2).
//
// Usage:
//   node core/gate.mjs [--nhanh | --day-du] [--goc <dir>] [--so-voi <ref>]
//   node core/gate.mjs --commit-msg <message file>     (called by the commit-msg hook)
//   node core/gate.mjs --be-thu
//
//   --nhanh       (default) fast checks; changes = what is staged. Called by the pre-commit hook.
//   --day-du      adds the slow checks (e.g. running tests), used before acceptance.
//   --so-voi REF  take the changes between REF and the working tree, instead of what is staged.
//   --commit-msg  run only the checks that need the commit message (e.g. edit permissions).
//   --be-thu      run every break test:
//                   normal case    -> the check MUST report red (proves it catches the fault)
//                   "xanh-…" case  -> the check must NOT report red (proves it has no false positive)
//
// Exit code: 0 green · 1 red · 2 error in the gate itself.
//
// Template of a check (core/checks/<ten>.mjs):
//   export default {
//     ma: 'K4', ten: '<ten>', mo_ta: '...', che_do: ['nhanh', 'day-du', 'commit-msg'],
//     async kiem(ctx) { return [{ tep, ly_do, cach_sua }] }   // empty array = green
//   }
//   ctx: see core/lib/ngu-canh.mjs (goc, cheDo, cauHinh, thongDiepCommit, tepDuocTheoDoi, thayDoi, dongThem, docTep, tonTai, canhBao)
//   A rule about added lines should use ctx.dongThem (one git call), not read truoc/sau of every change (one call per file).
//   ly_do and cach_sua are read by agents and people: build them with t('checks', ...) from core/lib/i18n.mjs.
//   ctx.canhBao('...') reports something that is not a failure: printed on a "!" line, the result does not change.
// Every run (not --be-thu) adds one line with its duration to a log in the git directory: core/lib/thoi-gian-cong.mjs.
// Break test: core/checks/be-thu/<ten>/<ca>/ is a miniature root directory, with a MO-TA.md.
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { taoNguCanh } from './lib/ngu-canh.mjs';
import { t } from './lib/i18n.mjs';
import { ghiThoiGianCong } from './lib/thoi-gian-cong.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHECKS_DIR = join(HERE, 'checks');
const BE_THU_DIR = join(CHECKS_DIR, 'be-thu');
const batDau = Date.now();

const args = process.argv.slice(2);
const giaTri = (co) => {
  const i = args.indexOf(co);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
};
const tepCommitMsg = giaTri('--commit-msg');
const cheDo = tepCommitMsg ? 'commit-msg' : args.includes('--day-du') ? 'day-du' : 'nhanh';
const cheDoBeThu = args.includes('--be-thu');
const goc = resolve(giaTri('--goc') ?? process.cwd());
const soVoi = giaTri('--so-voi');

function loiCuaCong(thongDiep) {
  console.error(t('gate', 'error.prefix', { message: thongDiep }));
  process.exit(2);
}

async function napTramKiem() {
  if (!existsSync(CHECKS_DIR)) loiCuaCong(t('gate', 'error.noChecksDir', { dir: CHECKS_DIR }));
  const tep = readdirSync(CHECKS_DIR).filter((f) => f.endsWith('.mjs')).sort();
  const danhSach = [];
  for (const f of tep) {
    const mod = await import(pathToFileURL(join(CHECKS_DIR, f)).href);
    const tram = mod.default;
    if (!tram || !tram.ma || !tram.ten || !Array.isArray(tram.che_do) || typeof tram.kiem !== 'function') {
      loiCuaCong(t('gate', 'error.badTemplate', { file: f }));
    }
    if (`${tram.ten}.mjs` !== f) loiCuaCong(t('gate', 'error.nameMismatch', { file: f, ten: tram.ten }));
    danhSach.push(tram);
  }
  return danhSach;
}

async function chayMot(tram, ctx) {
  let loi;
  try {
    loi = await tram.kiem(ctx);
  } catch (e) {
    loiCuaCong(t('gate', 'error.checkCrashed', { code: tram.ma, name: tram.ten, error: e?.stack ?? e }));
  }
  if (!Array.isArray(loi)) loiCuaCong(t('gate', 'error.notArray', { code: tram.ma, name: tram.ten }));
  // Failure messages are written for agents to read: a reason and a fix are mandatory (C2-3).
  for (const l of loi) {
    if (!l || typeof l.ly_do !== 'string' || !l.ly_do.trim() || typeof l.cach_sua !== 'string' || !l.cach_sua.trim()) {
      loiCuaCong(t('gate', 'error.missingFields', { code: tram.ma, name: tram.ten, failure: JSON.stringify(l) }));
    }
  }
  return loi;
}

// The log lives inside the .git directory so it can never end up in a commit, even when a project forgets .gitignore
// (lesson from the stage 2 end-to-end test: "git add -A" swept the log into a commit and K8 blocked it by mistake).
// Outside a git repo, write to .harness/.
function noiGhiNhatKy() {
  try {
    const p = execFileSync('git', ['-C', goc, 'rev-parse', '--git-path', 'harness-gate-do-gan-nhat.log'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return resolve(goc, p);
  } catch {
    return join(goc, '.harness', 'gate-do-gan-nhat.log');
  }
}

function inLoi(tram, loi) {
  const dong = [`✗ ${tram.ma} ${tram.ten}`];
  for (const l of loi) {
    dong.push(t('gate', 'failure.file', { file: l.tep ?? t('gate', 'failure.noFile') }));
    dong.push(t('gate', 'failure.reason', { reason: l.ly_do }));
    dong.push(t('gate', 'failure.fix', { fix: l.cach_sua }));
  }
  return dong.join('\n');
}

async function chayKiem() {
  const tramList = (await napTramKiem()).filter((tram) => tram.che_do.includes(cheDo));
  let ctx;
  try {
    ctx = taoNguCanh({ goc, cheDo, soVoi, tepCommitMsg });
  } catch (e) {
    loiCuaCong(e.message);
  }
  const baoCao = [];
  let soLoi = 0;
  let soTramDo = 0;
  let soCanhBao = 0;
  const giayTram = {};
  for (const tram of tramList) {
    const luc = Date.now();
    const loi = await chayMot(tram, ctx);
    const giayMot = (Date.now() - luc) / 1000;
    if (giayMot >= 0.5) giayTram[tram.ma] = Number(giayMot.toFixed(1));
    if (loi.length) {
      soLoi += loi.length;
      soTramDo += 1;
      baoCao.push(inLoi(tram, loi));
    } else {
      baoCao.push(`✓ ${tram.ma} ${tram.ten}`);
    }
    // Warnings of this check: printed, never counted as failures
    for (const cb of ctx.cacCanhBao.slice(soCanhBao)) baoCao.push(`! ${tram.ma} ${tram.ten}: ${cb}`);
    soCanhBao = ctx.cacCanhBao.length;
  }
  const giay = ((Date.now() - batDau) / 1000).toFixed(1);
  ghiThoiGianCong(goc, { luc: new Date().toISOString(), che_do: cheDo, giay: Number(giay), xanh: !soLoi, tram: giayTram, canh_bao: soCanhBao });
  const ketLuan = soLoi
    ? t('gate', 'result.red', { failures: soLoi, redChecks: soTramDo, checks: tramList.length, mode: cheDo, seconds: giay })
    : t('gate', 'result.green', { checks: tramList.length, mode: cheDo, seconds: giay });
  const vanBan = `${baoCao.join('\n')}\n${ketLuan}`;
  console.log(vanBan);
  if (soLoi) {
    // Keep the log of the latest red run so that a later green run does not erase the trace.
    const tepLog = noiGhiNhatKy();
    mkdirSync(dirname(tepLog), { recursive: true });
    writeFileSync(tepLog, `${new Date().toISOString()}\n${vanBan}\n`);
    console.log(t('gate', 'redLog', { path: relative(process.cwd(), tepLog) || tepLog }));
  }
  process.exit(soLoi ? 1 : 0);
}

async function chayBeThu() {
  const tramList = await napTramKiem();
  const dong = [];
  let soHong = 0;
  let soCa = 0;
  for (const tram of tramList) {
    const thuMucTram = join(BE_THU_DIR, tram.ten);
    const ca = existsSync(thuMucTram)
      ? readdirSync(thuMucTram).filter((d) => statSync(join(thuMucTram, d)).isDirectory()).sort()
      : [];
    if (!ca.some((c) => !c.startsWith('xanh-'))) {
      soHong += 1;
      dong.push(`✗ ${tram.ma} ${tram.ten}: ${t('gate', 'breakTest.noRedCase', { name: tram.ten })}`);
    }
    for (const c of ca) {
      soCa += 1;
      let ctx;
      try {
        ctx = taoNguCanh({ goc: join(thuMucTram, c), laBeThu: true, cheDo: 'day-du' });
      } catch (e) {
        loiCuaCong(t('gate', 'error.breakTestCase', { check: tram.ten, case: c, message: e.message }));
      }
      const loi = await chayMot(tram, ctx);
      const mongDoiXanh = c.startsWith('xanh-');
      if (mongDoiXanh && loi.length) {
        soHong += 1;
        dong.push(`✗ ${tram.ma} ${tram.ten} / ${c}: ${t('gate', 'breakTest.falseRed', { reason: loi[0].ly_do })}`);
      } else if (!mongDoiXanh && !loi.length) {
        soHong += 1;
        dong.push(`✗ ${tram.ma} ${tram.ten} / ${c}: ${t('gate', 'breakTest.missed')}`);
      } else {
        const ketQua = mongDoiXanh ? t('gate', 'breakTest.greenOk') : t('gate', 'breakTest.redOk', { failures: loi.length });
        dong.push(`✓ ${tram.ma} ${tram.ten} / ${c}: ${ketQua}`);
      }
    }
  }
  const giay = ((Date.now() - batDau) / 1000).toFixed(1);
  dong.push(
    soHong
      ? t('gate', 'breakTest.resultFail', { problems: soHong, cases: soCa, seconds: giay })
      : t('gate', 'breakTest.resultPass', { cases: soCa, checks: tramList.length, seconds: giay }),
  );
  console.log(dong.join('\n'));
  process.exit(soHong ? 1 : 0);
}

if (cheDoBeThu) await chayBeThu();
else await chayKiem();
