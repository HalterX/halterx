#!/usr/bin/env node
// Git's index lock left behind (07/12/2026, creature-hunter-x lesson L-0009, its decision QD-009). When a `git commit` is
// killed midway (an agent's shell tool cut it off while the pre-commit gate ran on a busy machine), .git/index.lock stays
// and every later commit fails with "Another git process seems to be running". Agents may not delete it; twice a session
// ended "waiting for a person" only for that. This command tells the PM whether the lock is in use or abandoned, and with
// --xoa removes an abandoned one, recording it in the work item. The cause itself is handled by K5's time budget.
//
//   node <Halter>/core/dieu-phoi/khoa-git.mjs [--goc <project>]                 read only
//   node <Halter>/core/dieu-phoi/khoa-git.mjs [--goc <project>] --xoa --ma <ma>  remove it, only when abandoned
//
// Abandoned = there for TUOI_BO_LAI_PHUT minutes or more and no git process keeps running on the machine (two readings a few
// seconds apart, tienTrinhGitLau). When the process list cannot be read, the lock is never removed.
// Exit code: 0 no lock (or it was removed) · 1 a lock is there and stays · 2 wrong use.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync, unlinkSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { t } from '../lib/i18n.mjs';
import { thuMucGit } from '../lib/thoi-gian-cong.mjs';
import { ghiSuKien } from './viec.mjs';

export const TUOI_BO_LAI_PHUT = 10;

/** Process ids of the git processes running on this machine; null when the list cannot be read. */
export function cacTienTrinhGit() {
  if (process.platform === 'win32') {
    const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq git.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0 || r.error) return null;
    return r.stdout
      .split(/\r?\n/)
      .map((d) => d.match(/^"git\.exe","(\d+)"/i))
      .filter(Boolean)
      .map((m) => Number(m[1]));
  }
  const r = spawnSync('pgrep', ['-x', 'git'], { encoding: 'utf8' });
  if (r.error || (r.status !== 0 && r.status !== 1)) return null;
  return r.stdout.split('\n').filter((d) => /^\d+$/.test(d.trim())).map(Number);
}

const CACH_LAN_DEM_MS = 3000;

/**
 * The git processes that still run CACH_LAN_DEM_MS later: an editor starts short git processes all the time (seen on this
 * machine: one git.exe in one reading, none in the next four), while the git of a stuck commit stays. null when unreadable.
 */
export function tienTrinhGitLau({ doc = cacTienTrinhGit, choMs = CACH_LAN_DEM_MS } = {}) {
  const dau = doc();
  if (dau == null || !dau.length) return dau;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, choMs);
  const sau = doc();
  return sau == null ? null : dau.filter((p) => sau.includes(p));
}

/**
 * The lock of goc's repo: { trang_thai, tep, tuoi_phut, git }. trang_thai: khong-co (no lock), moi (younger than
 * TUOI_BO_LAI_PHUT: a commit may be running), dang-dung (a git process runs), khong-ro (process list unreadable),
 * bo-lai (abandoned: may be removed). git: the ids of the git processes, or null.
 */
export function xetKhoaGit(goc, { bayGio = Date.now(), tienTrinhGit = tienTrinhGitLau } = {}) {
  const thuMuc = thuMucGit(goc);
  if (!thuMuc) throw new Error(t('dieu-phoi', 'khoaGit.notRepo', { dir: goc }));
  const tep = join(thuMuc, 'index.lock');
  if (!existsSync(tep)) return { trang_thai: 'khong-co', tep, tuoi_phut: null, git: null };
  const tuoiPhut = Math.max(0, Math.floor((bayGio - statSync(tep).mtimeMs) / 60000));
  const git = tienTrinhGit();
  const trangThai = tuoiPhut < TUOI_BO_LAI_PHUT ? 'moi' : git == null ? 'khong-ro' : git.length ? 'dang-dung' : 'bo-lai';
  return { trang_thai: trangThai, tep, tuoi_phut: tuoiPhut, git };
}

/** Removes an abandoned lock and records it in work item ma: the event khoa-git (harness only). Returns the finding. */
export function xoaKhoaBoLai(goc, ma, tuyChon = {}) {
  const kq = xetKhoaGit(goc, tuyChon);
  if (kq.trang_thai !== 'bo-lai') return { ...kq, da_xoa: false };
  unlinkSync(kq.tep);
  ghiSuKien(goc, ma, { loai: 'khoa-git', tuoi_phut: kq.tuoi_phut, tep: relative(goc, kq.tep).replace(/\\/g, '/') });
  return { ...kq, da_xoa: true };
}

function moTa(kq) {
  const so = kq.git?.length ?? 0;
  return t('dieu-phoi', `khoaGit.${kq.trang_thai}`, { file: kq.tep, minutes: kq.tuoi_phut, limit: TUOI_BO_LAI_PHUT, count: so, pids: (kq.git ?? []).join(', ') });
}

function chinh(args) {
  const giaTri = (co) => {
    const i = args.indexOf(co);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
  };
  const goc = resolve(giaTri('--goc') ?? process.cwd());
  const xoa = args.includes('--xoa');
  const ma = giaTri('--ma');
  if (xoa && !ma) {
    console.error(t('dieu-phoi', 'khoaGit.needsItem'));
    return 2;
  }
  let kq;
  try {
    kq = xoa ? xoaKhoaBoLai(goc, ma) : xetKhoaGit(goc);
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  console.log(moTa(kq));
  if (kq.da_xoa) {
    console.log(t('dieu-phoi', 'khoaGit.removed', { code: ma }));
    return 0;
  }
  if (kq.trang_thai === 'bo-lai') console.log(t('dieu-phoi', 'khoaGit.mayRemove'));
  return kq.trang_thai === 'khong-co' ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(chinh(process.argv.slice(2)));
