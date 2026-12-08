#!/usr/bin/env node
// Upgrade the harness of a project installed by an older Halter, on this machine and on the project's remote (03/12/2026;
// spec C1-8).
//
//   node .harness/chay.mjs nang-cap [--xem-truoc] [--day] [--khong-commit] [--khong-keo] [--khong-plugin] [--doi-ngon-ngu]
//   node .harness/chay.mjs khoi-tao/nang-cap.mjs …      the same, from a project whose launcher predates the nang-cap alias
//   node <Halter>/core/khoi-tao/nang-cap.mjs --goc <project folder> …   also for a project installed before 02/12/2026,
//                                                                       which has no launcher at all
//
// Steps:
//  1. Halter itself: fetch from its remote (GitHub) and fast-forward when the Halter repo has no uncommitted change and is
//     only behind; then hand over to the NEW copy of this command (--da-keo), so the rest uses the new templates.
//     --khong-keo skips this step.
//  2. The 7-agent plugin in Claude Code: updated when its version differs (cai-plugin.mjs). --khong-plugin skips it.
//  3. Link the project to Halter on this machine again (as the scaffolder does).
//  4. Plan, per file the scaffolder writes (how each is treated: cachCapNhat in phien-ban.mjs):
//     - thay / khoi (launcher, git hooks, the harness block of CLAUDE.md): replaced when unchanged since install (fingerprint
//       in .harness/phien-ban.json); edited by the PO, or no fingerprint (installed before 03/12/2026): written as a
//       proposal in .harness/nang-cap/<same path> for the PO to compare and apply by hand; a file that was the project's own
//       before install: kept;
//     - json: .claude/settings.json gains the harness rules and hooks it lacks; .harness/config.json gains the keys it lacks,
//       with default values. Nothing the PO set is removed or changed; harness paths missing from a role's edit permissions
//       are only suggested;
//     - dong: .gitignore gains the lines it lacks; tao: missing files are created.
//  5. Apply, update the stamp, commit only what it wrote (plus proposals the PO has already copied in), signed "Agent: nguoi".
//     The git hooks run the gate: red → no commit, the files stay staged.
//  6. --day: push that commit to the project's remote (never forced).
// --xem-truoc prints the plan and changes nothing (Halter is fetched only to say how far behind it is).
//
// Only the PO runs it: it writes files only the PO may edit (.githooks/, .claude/, .harness/config.json) and signs the commit
// as the PO, so it refuses to write inside a Claude session or an agent run (CLAUDECODE, HARNESS_AGENT); --xem-truoc is allowed.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { activeLanguage, t } from '../lib/i18n.mjs';
import { laBanCu } from './ban-cu.mjs';
import { caiPlugin } from './cai-plugin.mjs';
import { conCho, deXuatCuaDuAn, TEP_DE_XUAT_HALTER } from '../hoc/de-xuat-halter.mjs';
import { cachCapNhat, docPhienBan, phanCuaHalter, tachKhoi, TEP_PHIEN_BAN, thongTinHalter, vanTay, vietPhienBan } from './phien-ban.mjs';
import { CODEX, gopCaiDatClaude, gopGitignore, hookCuMay, khoiHarness, ngayHomNay, noiCodex, tepSinh, tepTienDoRepo } from './tao-du-an.mjs';

/** Where proposals go (ignored by git: the template's .gitignore, added to old projects by this command). */
export const THU_MUC_DE_XUAT = '.harness/nang-cap';
const k = (key, params) => t('khoi-tao', `nangCap.${key}`, params);
const chuan = (s) => String(s).replace(/\r\n/g, '\n');
const git = (goc, ...a) => execFileSync('git', ['-C', goc, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const laDoiTuong = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** `cu` plus every key of `macDinh` it lacks (recursively for objects); existing values, arrays included, are not touched. */
export function themKhoaThieu(cu, macDinh) {
  const ra = { ...cu };
  for (const [khoa, gt] of Object.entries(macDinh)) {
    if (!(khoa in ra)) ra[khoa] = gt;
    else if (laDoiTuong(ra[khoa]) && laDoiTuong(gt)) ra[khoa] = themKhoaThieu(ra[khoa], gt);
  }
  return ra;
}

/**
 * Harness paths (.harness/…, docs/…, tests/nghiem-thu/…) of the default edit permissions that a role of the project lacks:
 * only suggested, because edit permissions are the PO's decision. Code zones differ per project and are not suggested.
 */
export function goiYQuyen(quyenCu = {}, quyenMacDinh = {}) {
  const ra = [];
  for (const [vai, vung] of Object.entries(quyenMacDinh)) {
    if (!Array.isArray(quyenCu[vai])) continue;
    const thieu = vung.filter((p) => /^(\.harness\/|docs\/|tests\/nghiem-thu\/)/.test(p) && !quyenCu[vai].includes(p));
    if (thieu.length) ra.push({ vai, thieu });
  }
  return ra;
}

/** Level-2 sections of a markdown text: [{ tieuDe, noiDung }] (the text before the first one is not included). */
function cacMuc(text) {
  const vt = [...text.matchAll(/^## .*$/gm)].map((m) => m.index);
  return vt.map((v, i) => {
    const noiDung = text.slice(v, vt[i + 1] ?? text.length);
    return { tieuDe: noiDung.split('\n')[0].trim(), noiDung };
  });
}

/**
 * Proposed CLAUDE.md for a project whose CLAUDE.md has no harness markers (scaffolded before 03/12/2026): the head (title,
 * description, status) as is, then the new marked block, then the PO's own sections (any level-2 section after the head whose
 * heading the new block does not have).
 */
export function claudeMdDeXuat(cu, mau) {
  const text = chuan(cu);
  const vt = [...text.matchAll(/^## /gm)].map((m) => m.index);
  if (vt.length < 2) return `${text.replace(/\s+$/, '')}\n\n${khoiHarness(mau, 'gop')}\n`;
  const khoi = khoiHarness(mau, 'moi');
  const tieuDeKhoi = new Set(cacMuc(khoi).map((m) => m.tieuDe));
  const rieng = cacMuc(text.slice(vt[1])).filter((m) => !tieuDeKhoi.has(m.tieuDe));
  const duoi = rieng.length ? `\n\n${rieng.map((m) => m.noiDung.trimEnd()).join('\n\n')}` : '';
  return `${text.slice(0, vt[1])}${khoi}${duoi}\n`;
}

/**
 * The upgrade plan: one item per file the scaffolder writes that needs something, or that is Halter's own (to refresh its
 * fingerprint). Item: { rel, cach, viec, moi, phanMoi, lyDo, goiY }; viec is one of
 *   tao (create), thay (replace), gop (merge keys or lines), de-xuat (proposal for the PO), giu (the project's own file,
 *   kept), khong-doi (Halter's file already current), goi-y (nothing to write, suggestions only), loi (unreadable).
 */
export function lapKeHoach(goc, pb = docPhienBan(goc)) {
  const tep = tepSinh({ ten: basename(goc), moTa: '', hookCu: hookCuMay(goc) });
  // A missing progress file or archive in a project that already has work: created from a snapshot of the repo and its work
  // items, not the template's "just scaffolded" (C1-11; mascot-ai, 03/12/2026)
  const TIEN_DO = ['docs/tien-do.md', 'docs/tien-do-luu.md'];
  if (TIEN_DO.some((rel) => !existsSync(join(goc, rel)))) {
    const banRepo = tepTienDoRepo(goc, basename(goc));
    for (const rel of TIEN_DO) if (!existsSync(join(goc, rel))) tep[rel] = banRepo[rel];
  }
  const vanTayCu = pb?.van_tay ?? {};
  const ke = [];
  for (const [rel, mau] of Object.entries(tep)) {
    const cach = cachCapNhat(rel);
    const duong = join(goc, rel);
    const cu = existsSync(duong) ? readFileSync(duong, 'utf8') : null;
    const muc = (viec, them = {}) => ke.push({ rel, cach, viec, ...them });
    if (cach === 'thay' || cach === 'khoi') {
      const phanCu = phanCuaHalter(rel, cu);
      let phanMoi = mau;
      let moi = mau;
      if (cach === 'khoi') {
        const kieu = pb?.claude_md ?? (phanCu && /\n### /.test(phanCu) ? 'gop' : 'moi');
        phanMoi = cu === null ? tachKhoi(mau).khoi : khoiHarness(mau, kieu);
        const tach = cu === null ? null : tachKhoi(cu);
        moi = cu === null ? mau : tach ? `${tach.truoc}${phanMoi}${tach.sau}` : claudeMdDeXuat(cu, mau);
      }
      if (cu === null) muc('tao', { moi, phanMoi });
      else if (phanCu !== null && chuan(phanCu) === chuan(phanMoi)) muc('khong-doi', { phanMoi });
      else if (vanTayCu[rel] === null) muc('giu');
      // No fingerprint, but exactly an older template version: nobody edited it (ban-cu.mjs)
      else if (vanTayCu[rel] === undefined && laBanCu(rel, phanCu)) muc('thay', { moi, phanMoi, lyDo: k('reasonOldTemplate') });
      else if (vanTayCu[rel] && phanCu !== null && vanTay(phanCu) === vanTayCu[rel]) muc('thay', { moi, phanMoi });
      else muc('de-xuat', { moi, phanMoi, lyDo: pb ? k('reasonEdited') : k('reasonNoStamp') });
      continue;
    }
    if (cu === null) {
      // An empty folder's placeholder is not brought back into a folder that has files
      const thuMuc = dirname(duong);
      if (rel.endsWith('/.gitkeep') && existsSync(thuMuc) && readdirSync(thuMuc).length) continue;
      muc('tao', { moi: mau });
      continue;
    }
    if (cach === 'dong') {
      const moi = gopGitignore(cu, mau);
      if (moi !== cu) muc('gop', { moi });
    } else if (cach === 'json') {
      let doiTuong;
      try {
        doiTuong = JSON.parse(cu);
      } catch {
        muc('loi', { lyDo: k('reasonBadJson') });
        continue;
      }
      const macDinh = JSON.parse(mau);
      const gop = rel === '.claude/settings.json' ? gopCaiDatClaude(doiTuong, macDinh) : themKhoaThieu(doiTuong, macDinh);
      const goiY = rel === '.harness/config.json' ? goiYQuyen(doiTuong.quyen_sua, macDinh.quyen_sua) : [];
      if (JSON.stringify(gop) !== JSON.stringify(doiTuong)) muc('gop', { moi: `${JSON.stringify(gop, null, 2)}\n`, goiY });
      else if (goiY.length) muc('goi-y', { goiY });
    }
  }
  return ke;
}

/** Paths among `ds` that git ignores (they cannot be added). */
function biBoQua(goc, ds) {
  if (!ds.length) return [];
  try {
    return git(goc, 'check-ignore', '--', ...ds).split('\n').map((p) => p.trim().replace(/\\/g, '/'));
  } catch {
    return []; // check-ignore exits with 1 when no path is ignored
  }
}

/**
 * Paths among `ds` with an uncommitted change (staged, not staged, or not tracked yet), in the order given. One git call
 * for all of them: an upgrade looks at some forty files, and one call per file was most of its running time.
 */
export function coThayDoi(goc, ds) {
  if (!ds.length) return [];
  const ra = execFileSync('git', ['-C', goc, 'status', '--porcelain', '-z', '--untracked-files=all', '--', ...ds], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const doi = new Set();
  const muc = ra.split('\0');
  for (let i = 0; i < muc.length; i++) {
    if (muc[i].length < 4) continue;
    doi.add(muc[i].slice(3));
    // A rename or copy is followed by the path it came from
    if (/[RC]/.test(muc[i].slice(0, 2))) doi.add(muc[++i] ?? '');
  }
  return ds.filter((rel) => doi.has(rel));
}

/** Push the current branch to its upstream, or to origin (setting it as upstream). Never forced. */
export function dayLen(goc) {
  let upstream = null;
  try {
    upstream = git(goc, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
  } catch {
    /* no upstream */
  }
  if (!upstream && !git(goc, 'remote').split('\n').includes('origin')) return { ok: false, lyDo: k('noRemote') };
  try {
    execFileSync('git', ['-C', goc, 'push', '-q', ...(upstream ? [] : ['-u', 'origin', 'HEAD'])], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, den: upstream ?? 'origin' };
  } catch (e) {
    return { ok: false, lyDo: `${e.stderr ?? ''}`.trim() || e.message };
  }
}

/**
 * Bring the Halter repo (default: this one) up to date with its remote: fetch, then fast-forward only when it has no
 * uncommitted change in tracked files and is behind without being ahead. chiXem: fetch and report, do not move.
 * Returns { trangThai: 'moi-nhat' | 'cu' | 'da-keo' | 'bo-qua', tu, den, sau, lyDo }.
 */
export function keoHalter(thuMuc = CODEX, { chiXem = false } = {}) {
  const g = (...a) => git(thuMuc, ...a);
  try {
    g('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
  } catch {
    return { trangThai: 'bo-qua', lyDo: k('halterNoUpstream') };
  }
  try {
    execFileSync('git', ['-C', thuMuc, 'fetch', '-q'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
  } catch (e) {
    return { trangThai: 'bo-qua', lyDo: k('halterFetchFailed', { message: `${e.stderr ?? e.message}`.trim() }) };
  }
  const tu = g('rev-parse', '--short=12', 'HEAD');
  const sau = Number(g('rev-list', '--count', 'HEAD..@{u}'));
  const truoc = Number(g('rev-list', '--count', '@{u}..HEAD'));
  if (!sau) return { trangThai: 'moi-nhat', tu, sau };
  if (truoc) return { trangThai: 'bo-qua', tu, sau, lyDo: k('halterDiverged', { ahead: truoc, behind: sau }) };
  if (g('status', '--porcelain', '--untracked-files=no')) return { trangThai: 'bo-qua', tu, sau, lyDo: k('halterDirty', { behind: sau }) };
  if (chiXem) return { trangThai: 'cu', tu, sau };
  g('merge', '-q', '--ff-only', '@{u}');
  return { trangThai: 'da-keo', tu, sau, den: g('rev-parse', '--short=12', 'HEAD') };
}

/** Which kind of CLAUDE.md the project has, for a project without a stamp: a merged block has level-3 headings. */
function kieuClaudeMd(goc, pb) {
  if (pb?.claude_md) return pb.claude_md;
  const tep = join(goc, 'CLAUDE.md');
  const khoi = existsSync(tep) ? tachKhoi(readFileSync(tep, 'utf8'))?.khoi : null;
  return khoi && /\n### /.test(khoi) ? 'gop' : 'moi';
}

/** Stamp fields that matter (the date does not): to tell whether the stamp needs rewriting. */
const coDinh = (pb) => JSON.stringify(pb ? { ...pb, ngay: undefined } : null);

/**
 * Upgrade the project at goc (steps 3–6 of the header). Returns { pb, ke, ghi, deXuat, daApDung, phienBanMoi, commit,
 * loiCommit, day, daNoi }. Throws, before writing anything, when the harness is not installed, inside a Claude session or
 * agent run (unless xemTruoc), when the templates' language differs from the project's (unless doiNgonNgu), or when a file
 * it would write has uncommitted changes.
 */
export function nangCap({ goc, xemTruoc = false, commit = true, day = false, doiNgonNgu = false, env = process.env }) {
  goc = resolve(goc);
  if (!existsSync(join(goc, '.harness', 'config.json'))) throw new Error(k('notInstalled', { dir: goc }));
  if (!xemTruoc && (env.CLAUDECODE || env.HARNESS_AGENT)) throw new Error(k('onlyPo'));
  const pb = docPhienBan(goc);
  const lang = activeLanguage(env).lang;
  if (pb?.ngon_ngu && pb.ngon_ngu !== lang && !doiNgonNgu) throw new Error(k('languageMismatch', { project: pb.ngon_ngu, now: lang }));
  const ke = lapKeHoach(goc, pb);
  const kq = { pb, ke, ghi: [], deXuat: [], daApDung: [], phienBanMoi: null, commit: null, loiCommit: null, day: null, daNoi: [] };
  if (xemTruoc) return kq;

  const canGhi = ke.filter((m) => ['tao', 'thay', 'gop'].includes(m.viec));
  const dangSua = coThayDoi(goc, canGhi.map((m) => m.rel));
  if (dangSua.length) throw new Error(k('dirtyFiles', { files: dangSua.join(', ') }));

  kq.daNoi = noiCodex(goc);
  for (const m of canGhi) {
    const duong = join(goc, m.rel);
    mkdirSync(dirname(duong), { recursive: true });
    writeFileSync(duong, m.moi, m.rel.startsWith('.githooks/') ? { mode: 0o755 } : undefined);
    kq.ghi.push(m.rel);
  }
  // Proposals: a fresh set each run (an old one the PO has already handled would only mislead)
  const thuMucDeXuat = join(goc, THU_MUC_DE_XUAT);
  rmSync(thuMucDeXuat, { recursive: true, force: true });
  for (const m of ke.filter((x) => x.viec === 'de-xuat')) {
    const duong = join(thuMucDeXuat, m.rel);
    mkdirSync(dirname(duong), { recursive: true });
    writeFileSync(duong, m.moi);
    kq.deXuat.push(m.rel);
  }
  // A proposal from an earlier run that the PO has copied in shows up as "already current" but not committed yet
  kq.daApDung = coThayDoi(goc, ke.filter((m) => m.viec === 'khong-doi').map((m) => m.rel));

  // Stamp: refresh the fingerprint of every Halter file that is now current; keep the others as they were
  const vanTayMoi = { ...(pb?.van_tay ?? {}) };
  for (const m of ke) {
    if ((m.cach !== 'thay' && m.cach !== 'khoi') || m.viec === 'giu') continue;
    const duong = join(goc, m.rel);
    const phan = phanCuaHalter(m.rel, existsSync(duong) ? readFileSync(duong, 'utf8') : null);
    if (phan !== null && chuan(phan) === chuan(m.phanMoi)) vanTayMoi[m.rel] = vanTay(phan);
  }
  const pbMoi = { ...thongTinHalter(env), ngay: ngayHomNay(), claude_md: kieuClaudeMd(goc, pb), van_tay: vanTayMoi };
  const canCommit = [...kq.ghi, ...kq.daApDung];
  if (canCommit.length || coDinh(pbMoi) !== coDinh(pb)) {
    writeFileSync(join(goc, TEP_PHIEN_BAN), vietPhienBan(pbMoi));
    kq.phienBanMoi = pbMoi;
    canCommit.push(TEP_PHIEN_BAN);
  }

  if (commit && canCommit.length) {
    const boQua = biBoQua(goc, canCommit);
    const ds = canCommit.filter((p) => !boQua.includes(p));
    git(goc, 'add', '--', ...ds);
    const tu = pb?.halter ?? k('noStamp');
    try {
      // Only these paths: anything else the PO had staged stays staged, out of this commit
      execFileSync('git', ['-C', goc, 'commit', '-q', '-m', k('commitMessage', { from: tu, to: pbMoi.halter ?? '?' }), '-m', 'Agent: nguoi', '--', ...ds], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      kq.commit = git(goc, 'rev-parse', '--short', 'HEAD');
    } catch (e) {
      kq.loiCommit = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim() || e.message;
    }
  }
  if (day && kq.commit) kq.day = dayLen(goc);
  return kq;
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const co = (x) => args.includes(x);
  const xemTruoc = co('--xem-truoc');
  const goc = resolve(giaTri(args, '--goc') ?? process.cwd());
  try {
    if (!xemTruoc && (process.env.CLAUDECODE || process.env.HARNESS_AGENT)) throw new Error(k('onlyPo'));
    // 1. Halter itself
    if (!co('--khong-keo') && !co('--da-keo')) {
      const h = keoHalter(CODEX, { chiXem: xemTruoc });
      if (h.trangThai === 'moi-nhat') console.log(k('halterCurrent', { commit: h.tu }));
      else if (h.trangThai === 'cu') console.log(k('halterBehind', { behind: h.sau }));
      else if (h.trangThai === 'bo-qua') console.log(k('halterSkipped', { reason: h.lyDo }));
      else {
        console.log(k('halterPulled', { from: h.tu, to: h.den, behind: h.sau }));
        // The rest must run with the new code and templates: hand over to the new copy of this file
        const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...args, '--da-keo'], { stdio: 'inherit' });
        process.exit(r.status ?? 1);
      }
    }
    // 2. The plugin
    if (!xemTruoc && !co('--khong-plugin')) {
      try {
        for (const d of caiPlugin({ scope: 'user', goc })) console.log(`  ${d}`);
      } catch (e) {
        console.log(k('pluginFailed', { message: e.message }));
      }
    }
    // 3–6. The project
    const kq = nangCap({ goc, xemTruoc, commit: !co('--khong-commit'), day: co('--day'), doiNgonNgu: co('--doi-ngon-ngu') });
    const moi = thongTinHalter();
    console.log(k('header', { dir: goc, from: kq.pb?.halter ?? k('noStamp'), to: moi.halter ?? '?' }));
    const hienThi = kq.ke.filter((m) => m.viec !== 'khong-doi');
    if (!hienThi.length) console.log(k('nothing'));
    for (const m of hienThi) {
      console.log(`  ${k(`viec.${m.viec}`).padEnd(10)} ${m.rel}${m.lyDo ? ` (${m.lyDo})` : ''}`);
      for (const g of m.goiY ?? []) console.log(k('suggestPermission', { role: g.vai, paths: g.thieu.join(', ') }));
    }
    // The PO is thinking about Halter now: say what this project still waits for from it (spec C7)
    const choHalter = conCho(deXuatCuaDuAn(goc));
    if (choHalter.length) console.log(k('halterProposals', { count: choHalter.length, file: TEP_DE_XUAT_HALTER, titles: choHalter.map((d) => d.tieu_de).join('; ') }));
    if (xemTruoc) {
      console.log(k('previewOnly'));
      process.exit(0);
    }
    if (kq.daApDung.length) console.log(k('applied', { files: kq.daApDung.join(', ') }));
    if (kq.deXuat.length) console.log(k('proposals', { dir: THU_MUC_DE_XUAT, example: kq.deXuat[0] }));
    if (kq.commit) console.log(k('committed', { commit: kq.commit }));
    else if (kq.loiCommit) {
      console.log(k('notCommitted'));
      console.log(kq.loiCommit.replace(/^/gm, '    '));
    } else if (!kq.phienBanMoi && !kq.ghi.length) console.log(k('noCommitNeeded'));
    if (kq.day) console.log(kq.day.ok ? k('pushed', { to: kq.day.den }) : k('pushFailed', { reason: kq.day.lyDo }));
    else if (co('--day') && kq.commit === null && !kq.loiCommit) console.log(k('nothingToPush'));
    process.exit(kq.loiCommit ? 1 : 0);
  } catch (e) {
    console.error(t('khoi-tao', 'cli.error', { message: e.message }));
    process.exit(1);
  }
}
