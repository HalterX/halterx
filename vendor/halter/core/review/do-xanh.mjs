// Red then green, proved by the machine (spec C6, aspect lan_nhanh of section 7.3; added 06/12/2026).
// A fast-lane bug fix completes without QA or the Reviewer, so the evidence that the fix works cannot be the Dev's word:
// the machine runs the tests the work item added or changed twice.
//   1. In a temporary git worktree at the work item's base commit (before any of its changes), with those test files copied
//      in from HEAD: they must FAIL. A test that passes there reproduces nothing (an empty test, a test of something else).
//   2. In the project at HEAD: they must PASS.
// Only with lenh.test_tep (a command that takes file names). node_modules of the project is linked into the worktree with a
// junction (a symlink outside Windows), and the link is removed on its own before anything is deleted, so the project's
// node_modules is never touched. When the worktree cannot be built the proof is skipped and says why; the work item then
// still goes through the review afterwards (soat-sau) before it can be accepted, as every fast-lane work item does.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { lenhTestLienQuan } from '../checks/lenh-du-an.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';
import { t } from '../lib/i18n.mjs';

const D = (khoa, thamSo) => t('review', `doXanh.${khoa}`, thamSo);
const GIOI_HAN_MS = 10 * 60 * 1000;
const SO_DONG_CUOI = 12;
/** Untracked files of this machine a test may need (the link to Halter); copied into the worktree when present. */
const TEP_RIENG_MAY = ['.harness/halter.local'];
/** Folders of installed packages linked into the worktree when the project has them. */
const THU_MUC_GOI = ['node_modules'];

/** The environment the tests run in: as a person starts them. Under the Node test runner a nested "node --test" would run nothing. */
export function moiTruongChay() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}
const git = (goc, thamSo, opts = {}) => execFileSync('git', ['-C', goc, ...thamSo], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...opts });
const cuoi = (r) => `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(/\r\n/g, '\n').trimEnd().split('\n').slice(-SO_DONG_CUOI).join('\n');

/** Removes a link made by this file without following it: unlink, or rmdir for a Windows junction. True when it is gone. */
function goLienKet(p) {
  try {
    if (!lstatSync(p, { throwIfNoEntry: false })) return true;
  } catch {
    return false;
  }
  for (const go of [unlinkSync, rmdirSync]) {
    try {
      go(p);
    } catch {
      /* try the next way */
    }
    if (!lstatSync(p, { throwIfNoEntry: false })) return true;
  }
  return false;
}

/**
 * Runs the proof. Returns { ket_qua, tep, ly_do, giay, cuoi_goc?, cuoi_head? } where ket_qua is
 *   dat              red at the base commit, green at HEAD
 *   khong-do         the tests pass at the base commit too: they do not reproduce the bug
 *   do-o-head        the tests fail at HEAD
 *   khong-co-test    the work item added or changed no unit test
 *   khong-khai       lenh.test_tep is not declared: the machine cannot run given files
 *   khong-dung-duoc  the proof could not be run (no base commit, a file name unsafe for a shell, the worktree failed)
 * tepTest: the unit test files the work item added or changed (paths relative to goc, with /).
 */
export function chungMinhDoXanh({ goc, commitGoc, testTep, tepTest = [], mauTest }) {
  const batDau = Date.now();
  const ra = (ket_qua, them = {}) => ({ ket_qua, tep: tepTest, ly_do: '', giay: Math.round((Date.now() - batDau) / 1000), ...them });
  if (!String(testTep ?? '').trim()) return ra('khong-khai');
  if (!tepTest.length) return ra('khong-co-test');
  if (!commitGoc) return ra('khong-dung-duoc', { ly_do: D('noBase') });
  const lenh = lenhTestLienQuan({ testTep: testTep.trim(), doi: tepTest, tep: tepTest, mauTest });
  if (lenh.quayVe || !lenh.cmd) return ra('khong-dung-duoc', { ly_do: D(lenh.quayVe === 'nhieu' ? 'tooMany' : 'unsafeName', { count: lenh.so }) });

  const thuMuc = mkdtempSync(join(tmpdir(), 'halter-do-xanh-'));
  const lienKet = [];
  let daThem = false;
  try {
    try {
      git(goc, ['worktree', 'add', '--detach', '--quiet', thuMuc, commitGoc]);
      daThem = true;
      for (const tep of tepTest) {
        const dich = join(thuMuc, tep);
        mkdirSync(dirname(dich), { recursive: true });
        writeFileSync(dich, git(goc, ['show', `HEAD:${tep}`]));
      }
      for (const tep of TEP_RIENG_MAY) {
        if (existsSync(join(goc, tep)) && !existsSync(join(thuMuc, tep))) {
          mkdirSync(dirname(join(thuMuc, tep)), { recursive: true });
          copyFileSync(join(goc, tep), join(thuMuc, tep));
        }
      }
    } catch (e) {
      return ra('khong-dung-duoc', { ly_do: D('noWorktree', { commit: String(commitGoc).slice(0, 7), error: String(e.stderr ?? e.message).trim().split('\n')[0] }) });
    }
    try {
      for (const ten of THU_MUC_GOI) {
        const nguon = join(goc, ten);
        const dich = join(thuMuc, ten);
        if (existsSync(nguon) && !existsSync(dich)) {
          symlinkSync(nguon, dich, 'junction');
          lienKet.push(dich);
        }
      }
    } catch (e) {
      return ra('khong-dung-duoc', { ly_do: D('noLink', { error: e.code ?? e.message }) });
    }
    const goc_ = spawnSync(lenh.cmd, { cwd: thuMuc, shell: true, encoding: 'utf8', timeout: GIOI_HAN_MS, env: moiTruongChay() });
    if (goc_.error) return ra('khong-dung-duoc', { ly_do: D('notRunBase', { error: goc_.error.code ?? goc_.error.message }), cuoi_goc: cuoi(goc_) });
    if (goc_.status === 0) return ra('khong-do', { cuoi_goc: cuoi(goc_) });
    const head = spawnSync(lenh.cmd, { cwd: goc, shell: true, encoding: 'utf8', timeout: GIOI_HAN_MS, env: moiTruongChay() });
    if (head.status !== 0) return ra('do-o-head', { ly_do: head.error ? D('notRunHead', { error: head.error.code ?? head.error.message }) : D('exitCode', { code: head.status }), cuoi_goc: cuoi(goc_), cuoi_head: cuoi(head) });
    return ra('dat', { cuoi_goc: cuoi(goc_), cuoi_head: cuoi(head) });
  } finally {
    // Links first, on their own: a recursive delete must never reach the project's node_modules through them
    const conLienKet = lienKet.filter((p) => !goLienKet(p));
    if (!conLienKet.length) {
      if (daThem) {
        try {
          git(goc, ['worktree', 'remove', '--force', thuMuc]);
        } catch {
          /* removed below */
        }
      }
      if (existsSync(thuMuc)) xoaThuMucTam(thuMuc);
    }
    try {
      git(goc, ['worktree', 'prune']);
    } catch {
      /* nothing to prune */
    }
  }
}
