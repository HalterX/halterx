#!/usr/bin/env node
// C1 / C9: scaffold a new project that uses the Halter harness with ONE command (spec section 4.3, C1, C9; stage 5).
//
//   node <Halter>/core/khoi-tao/tao-du-an.mjs <project folder> [--ten "Project name"] [--mo-ta "One sentence"] [--khong-commit] [--giu-hook]
//
// A folder that already has code (has commits or files) but no harness yet is ADOPTED AS AN EXISTING PROJECT (added
// 02/12/2026): the harness section is merged at the end of CLAUDE.md, missing lines are added to .gitignore,
// .claude/settings.json is merged; Dev and Architect edit permissions follow the real folders (vungCodeCoSan); lenh.test comes
// from the package.json test script; the commit holds only harness files. It stops before writing anything if the project has
// its own git hooks (husky…; --giu-hook once the PO has merged them by hand) or if CLAUDE.md plus the harness section would
// exceed K4. If the gate is red on the old repo, it does not commit and returns the output for the PO to handle.
//
// What it does:
//  - creates the folder tree of section 4.3 (docs/yeu-cau, dac-ta, quyet-dinh; tests/nghiem-thu; .harness/viec; .githooks; .claude);
//  - generates CLAUDE.md (≤ 100 lines, K4) from templates/du-an/CLAUDE.md.mau, the .harness/config.json configuration (edit
//    permissions of the 7 agents, how agents run `chay_agent`, empty test command), and an empty learning log and cost log;
//  - wires the hooks without writing an absolute path to Halter into the repo (D13, D14; 02/12/2026): .githooks/pre-commit and
//    commit-msg call "node .harness/chay.mjs gate …" (the launcher, committed); .claude/settings.json (committed) holds only
//    the template's blocking rules; per machine, not committed: .harness/halter.local (Halter's path) and
//    .claude/settings.local.json (the command-blocking hook core/hooks/chan-lenh.mjs and the hook that records the session's
//    profile). Every run links again (noiCodex): after cloning to another machine or moving Halter, run this command on the
//    project again;
//  - keeps the project's own hooks in .git/hooks/ running (03/12/2026, tepHook): .githooks/pre-commit and commit-msg run the
//    old hook of the same name first, the other common client hooks (pre-push, post-checkout… of Git LFS, the pre-commit
//    framework, husky v4) get a forwarding file. Only on first install; a re-link reports the old hooks git no longer runs;
//  - git init (if needed), core.hooksPath = .githooks, and a root commit "Install the Halter harness" when the repo has no
//    commit yet (K8 sets no rule for the root commit; thanks to this commit the edit-permission table takes effect right away).
//    --khong-commit skips this step.
// It never overwrites existing files (C1-2): a second run only creates what is missing. A .brain/ folder, if any, is left as
// is (D3).
//
// Language (D16): the templates are read through localizedPath(), so a machine with a language pack gets its own copies
// (e.g. a Vietnamese CLAUDE.md); texts generated here go through t('khoi-tao', …).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localizedPath, t } from '../lib/i18n.mjs';
import { cachCapNhat, lapPhienBan, TEP_PHIEN_BAN, vietPhienBan } from './phien-ban.mjs';
import { coGiDeDongBo, dongConTro, TEP_YEU_CAU_DONG_BO, timLuatCo, yeuCauDongBo } from './dong-bo-luat.mjs';
import { chupRepo, dongAnhChup, mucLuuTruoc, ngayHomNay } from './anh-chup-repo.mjs';
import { sinhKhoi, thayKhoi } from '../dieu-phoi/tien-do.mjs';
import { doanLenh, inBaoCao, kiemRepoCu } from './xem-truoc.mjs';

export const CODEX = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** A template file of templates/du-an/, in the active language when the language pack has its own copy. */
const mau = (rel) => localizedPath(`templates/du-an/${rel}`);
const duongCodex = () => CODEX.replace(/\\/g, '/');

/** Folders that must exist after scaffolding (spec 4.3). Empty folders are kept with .gitkeep. */
export const THU_MUC = ['docs/yeu-cau', 'docs/dac-ta', 'docs/quyet-dinh', 'tests/nghiem-thu', '.harness/viec', '.harness/nhat-ky-agent', '.githooks', '.claude'];

/**
 * Default edit permissions of the 7 agents (spec 6.2), taken from the configuration that ran for real in the Mascot AI sample app.
 * Every role may write proposals into .harness/viec/<ma>/de-xuat/: rule 3 of CLAUDE.md tells an agent that needs a change in
 * the PO's zone to write a proposal there, but before 02/12 no role could write that folder (ghi-chu L-0009, debt 5).
 * The PM commits the reports of acceptance waves (dot-<n>/, batch 7) and the lowering log of autonomy that its commands append to
 * (batch 8); K6 still refuses any edit of that log other than appending, and the hook refuses an agent deleting it.
 */
const DE_XUAT = '.harness/viec/*/de-xuat/**';
export const QUYEN_SUA = Object.fromEntries(Object.entries({
  pm: ['docs/yeu-cau/**', 'docs/tien-do.md', 'docs/tien-do-luu.md', '.harness/viec/*/trang-thai.json', '.harness/viec/*/nhat-ky.md', '.harness/viec/*/phieu.*', '.harness/viec/*/giao/**', '.harness/viec/*/dot-*/**', '.harness/chi-phi.jsonl', '.harness/tu-chu-ha.jsonl', '.harness/de-xuat-halter.md'],
  ba: ['docs/dac-ta/**', 'docs/ban-do-tinh-nang.md'],
  architect: ['docs/kien-truc.md', 'src/**', 'assets/**', 'package.json', 'package-lock.json', 'tests/don-vi/**'],
  dev: ['src/**', 'assets/**', 'package.json', 'package-lock.json', 'tests/don-vi/**'],
  qa: ['tests/nghiem-thu/**', '.harness/viec/*/bang-chung/**', '.harness/viec/*/manifest.json'],
  reviewer: ['.harness/viec/*/danh-gia.json'],
  retro: ['.harness/so-hoc.jsonl', 'docs/quyet-dinh/**', 'docs/ho-so-gu.md', 'docs/loi-dan.md', '.harness/de-xuat-halter.md'],
}).map(([vai, vung]) => [vai, [...vung, DE_XUAT]]));

export function cauHinh({ vungCode = null, lenhTest = '', lenhTestTep = '' } = {}) {
  // Existing project: Dev and Architect edit the project's real code folders instead of the template's src/** (the PO reviews)
  const quyen = vungCode
    ? { ...QUYEN_SUA, architect: ['docs/kien-truc.md', ...vungCode, DE_XUAT], dev: [...vungCode, DE_XUAT] }
    : QUYEN_SUA;
  return {
    // Autonomy (spec 7.3): the level sets every aspect, tu_chu sets one aspect alone; core/dieu-phoi/tu-chu.mjs reads both
    muc_tu_chu: 1,
    tu_chu: {},
    bo_qua: ['node_modules/**', 'dist/**', 'out/**', ...(vungCode ? ['build/**', 'coverage/**', 'vendor/**'] : [])],
    lenh: { lint: '', typecheck: '', test: lenhTest, test_nhanh: '', test_tep: lenhTestTep },
    tep_test: ['tests/**', 'test/**', '**/__tests__/**', '**/*.test.*', '**/*.spec.*'],
    rui_ro_cao: ['.harness/config.json'],
    // Files that make a slice at least medium risk (verification by risk, core/dieu-phoi/goi.mjs); the PO fills it in
    rui_ro_trung_binh: [],
    quyen_sua: quyen,
    // song_song: the parallel aspect (spec 7.3); song_song_toi_da: most agent sessions at once (core/runner/song-song.mjs)
    chay_agent: { che_do: 'terminal', code_mode: true, tu_dong_giay: 300, tu_dong_xong_giay: 20, song_song: 'nguoi-duyet', song_song_toi_da: 2 },
  };
}

// ---- Adopting into a project that already has code (added 02/12/2026) ----
// Before, the scaffolder only "created missing files": on a repo in use, the old CLAUDE.md lacked the harness's map and rules,
// the old .gitignore did not ignore .secrets.env, edit permissions followed src/** even when the project had none, and there
// was no install commit.

// The marker prefix "<!-- harness-halter:bat-dau" is parsed (DA_CO_MUC): keep it identical; only the text in parentheses is
// for humans and may be translated.
const batDauMuc = () => `<!-- harness-halter:bat-dau (${t('khoi-tao', 'merge.markerNote')}) -->`;
const KET_THUC_MUC = '<!-- harness-halter:ket-thuc -->';
// Marker from before the rename (codeX, D15): if CLAUDE.md already has the old section, do not add it a second time
const DA_CO_MUC = /<!-- harness-(halter|codex):bat-dau/;
/** At the root of an existing project: things that are not code (docs, the PO's config, generated folders, harness frame). */
const KHONG_PHAI_CODE = new Set([
  '.harness', '.githooks', '.claude', '.brain', 'docs', 'tests', 'test', '__tests__', 'node_modules', 'dist', 'out', 'build', 'coverage', 'vendor',
  'CLAUDE.md', 'AGENTS.md', 'README.md', 'LICENSE', 'CHANGELOG.md', '.gitignore', '.gitattributes', '.secrets.env',
]);

/** Existing project: the folder has commits or files besides .git, and the harness is not installed yet (no .harness/config.json). */
export function laDuAnCoSan(goc) {
  if (!existsSync(goc) || existsSync(join(goc, '.harness', 'config.json'))) return false;
  return coCommit(goc) || readdirSync(goc).some((t) => t !== '.git');
}

/** Names at the project root (tracked by git if it is a repo, otherwise read from the folder). */
function tenOGoc(goc) {
  try {
    const ds = git(goc, ['ls-files', '-co', '--exclude-standard']).split('\n').filter(Boolean);
    if (ds.length) return [...new Set(ds.map((p) => p.split('/')[0]))];
  } catch {
    /* not a git repo yet */
  }
  return readdirSync(goc).filter((t) => t !== '.git');
}

/**
 * Proposed code zone for Dev and Architect in an existing project: each root folder (not docs, the PO's config or a generated
 * folder) becomes "<folder>/**", each root file keeps its name; unit-test folders (tests/<x>, test/, __tests__/) are included
 * too, except QA's tests/nghiem-thu/. Folders and files starting with a dot (.github, .vscode…) are left for the PO to decide.
 */
export function vungCodeCoSan(goc) {
  const ra = [];
  for (const ten of tenOGoc(goc).sort()) {
    if (ten.startsWith('.') || KHONG_PHAI_CODE.has(ten)) continue;
    ra.push(statSync(join(goc, ten)).isDirectory() ? `${ten}/**` : ten);
  }
  for (const t of ['test', '__tests__']) if (existsSync(join(goc, t))) ra.push(`${t}/**`);
  if (existsSync(join(goc, 'tests'))) {
    for (const m of readdirSync(join(goc, 'tests'), { withFileTypes: true })) if (m.isDirectory() && m.name !== 'nghiem-thu') ra.push(`tests/${m.name}/**`);
  }
  return ra;
}

/**
 * The project's existing test command, so K5 can run right away: a real test script in package.json (with its package
 * manager), pytest, go test, cargo test or a Makefile target (doanLenh, 03/12/2026; before, package.json only). Lint and
 * typecheck are only suggested (xem-truoc): run at every commit, a red lint on the old code would block the install commit.
 * With it, when the runner takes file names, the per-file form for lenh.test_tep (05/12/2026): commits then run the tests
 * related to what they change. The install commit changes no code of the project, so as a rule it runs none.
 */
const lenhCoSan = (goc) => {
  const l = doanLenh(goc);
  return { lenhTest: l.test?.lenh ?? '', lenhTestTep: l.test_tep?.lenh ?? '' };
};

/**
 * Look before installing (--xem-truoc, C1-9): everything the scaffolder would find and do in the folder, writing nothing.
 * Returns the report printed by inBaoCao (xem-truoc.mjs).
 */
export async function xemTruocCaiDat(dich) {
  const goc = resolve(dich);
  if (existsSync(join(goc, '.harness', 'config.json'))) return { goc, trangThai: 'da-cai' };
  const coSan = laDuAnCoSan(goc);
  const vungCode = coSan ? vungCodeCoSan(goc) : null;
  const hookCu = hookCuMay(goc);
  const luatCo = coSan ? timLuatCo(goc) : null;
  const conTro = luatCo ? dongConTro(luatCo.luatKhac) : '';
  const tep = tepSinh({ ten: basename(goc), moTa: t('khoi-tao', 'defaultDescription'), vungCode, hookCu, conTro });
  const tepTao = Object.keys(tep).filter((rel) => !existsSync(join(goc, rel)));
  if (!coSan) return { goc, trangThai: 'moi', tepTao };
  let hooksPath = '';
  try {
    hooksPath = git(goc, ['config', '--get', 'core.hooksPath']);
  } catch {
    /* not set */
  }
  const tepClaude = join(goc, 'CLAUDE.md');
  const claudeMdSau = existsSync(tepClaude) ? gopClaudeMd(readFileSync(tepClaude, 'utf8'), tep['CLAUDE.md'], conTro) : tep['CLAUDE.md'];
  const gon = claudeMdSau.replace(/\n+$/, '');
  const claudeMd = { lines: gon.split('\n').length, bytes: Buffer.byteLength(gon, 'utf8') };
  return {
    goc,
    trangThai: 'co-san',
    hook: { hooksPath, hookCu, khung: luatCo.khung },
    lenh: doanLenh(goc),
    luatKhac: luatCo.luatKhac,
    claude: luatCo.claude,
    ci: luatCo.ci,
    vungCode,
    tepTao,
    tepGop: ['CLAUDE.md', '.gitignore', '.claude/settings.json'].filter((rel) => existsSync(join(goc, rel))),
    claudeMd: { ...claudeMd, vuot: claudeMd.lines > 100 || claudeMd.bytes > 8000 },
    loiRepo: await kiemRepoCu(goc),
  };
}

/**
 * The harness block of CLAUDE.md, marker lines included: the template's map and mandatory rules. The template is a title, an
 * intro, a status section, then the map and the rules: the block takes everything from the SECOND level-2 heading on. Found
 * by position, not by heading text, so it works for a template in any language.
 *  - kieu 'moi': a CLAUDE.md written whole by the scaffolder; the block is that part of the template as is (03/12/2026: marked
 *    too, so an upgrade can replace it);
 *  - kieu 'gop': appended to the project's own CLAUDE.md, under a "Halter harness" heading, headings one level lower.
 */
export function khoiHarness(claudeMdMau, kieu = 'gop') {
  const mau = claudeMdMau.replace(/\r\n/g, '\n').replace(/^<!-- harness-halter:(bat-dau|ket-thuc).*\n?/gm, '');
  const tieuDe = [...mau.matchAll(/^## /gm)].map((m) => m.index);
  const tu = tieuDe[1] ?? tieuDe[0] ?? 0;
  const than = mau.slice(tu).trimEnd();
  if (kieu === 'moi') return [batDauMuc(), than, KET_THUC_MUC].join('\n');
  return [batDauMuc(), t('khoi-tao', 'merge.heading'), t('khoi-tao', 'merge.intro'), '', than.replace(/^## /gm, '### '), KET_THUC_MUC].join('\n');
}

/** A whole CLAUDE.md written by the scaffolder: the template's head as is, then the marked harness block. */
export function claudeMdMoi(claudeMdMau, conTro = '') {
  const mau = claudeMdMau.replace(/\r\n/g, '\n');
  const tieuDe = [...mau.matchAll(/^## /gm)].map((m) => m.index);
  const tu = tieuDe[1] ?? tieuDe[0] ?? 0;
  return `${mau.slice(0, tu)}${conTro ? `${conTro}\n\n` : ''}${khoiHarness(mau, 'moi')}\n`;
}

/**
 * An existing CLAUDE.md plus the harness section; returned unchanged if it already has the section. conTro: the line pointing
 * to the project's other rule files (dong-bo-luat.mjs), put just above the block, outside it.
 */
export function gopClaudeMd(cu, claudeMdMau, conTro = '') {
  if (DA_CO_MUC.test(cu)) return cu;
  return `${cu.replace(/\s+$/, '')}\n\n${conTro ? `${conTro}\n\n` : ''}${khoiHarness(claudeMdMau, 'gop')}\n`;
}

/** An existing .gitignore plus the template lines it lacks (old order and content kept). */
export function gopGitignore(cu, mau) {
  const daCo = new Set(cu.split(/\r?\n/).map((d) => d.trim()));
  const thieu = mau.split(/\r?\n/).filter((d) => d.trim() && !d.startsWith('#') && !daCo.has(d.trim()));
  return thieu.length ? `${cu.replace(/\s+$/, '')}\n\n${t('khoi-tao', 'merge.gitignoreHeader')}\n${thieu.join('\n')}\n` : cu;
}

/** An existing .claude/settings.json merged with the harness's: blocking rules united, harness hooks added after the old ones. */
export function gopCaiDatClaude(cu, harness) {
  const ra = { ...cu, permissions: { ...(cu.permissions ?? {}) }, hooks: { ...(cu.hooks ?? {}) } };
  for (const [k, ds] of Object.entries(harness.permissions ?? {})) {
    if (Array.isArray(ds)) ra.permissions[k] = [...new Set([...(cu.permissions?.[k] ?? []), ...ds])];
    else if (ra.permissions[k] === undefined) ra.permissions[k] = ds;
  }
  for (const [suKien, ds] of Object.entries(harness.hooks ?? {})) {
    const cuCua = ra.hooks[suKien] ?? [];
    const daCo = new Set(cuCua.flatMap((h) => (h.hooks ?? []).map((x) => x.command)));
    ra.hooks[suKien] = [...cuCua, ...ds.filter((h) => !h.hooks.every((x) => daCo.has(x.command)))];
  }
  return ra;
}

/** .claude/settings.json (committed): only the template's blocking rules, no path to Halter. */
function caiDatClaude() {
  return JSON.parse(readFileSync(mau('.claude/settings.json'), 'utf8'));
}

/** The harness's Claude hooks, pointing absolutely at Halter on this machine: they live in .claude/settings.local.json (not committed). */
export function hookHarness() {
  const hook = (tep) => [{ type: 'command', command: `node "${duongCodex()}/core/hooks/${tep}"` }];
  return {
    // Record the session's Claude profile so agents run with the same profile (core/runner/ho-so-claude.mjs)
    SessionStart: [{ hooks: hook('ghi-ho-so-claude.mjs') }],
    // Block dangerous commands of every agent and of the orchestrator session, and harness agents called as subagents instead of
    // through the runner (core/hooks/chan-lenh.mjs)
    PreToolUse: [{ matcher: 'Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit|Agent|Task', hooks: hook('chan-lenh.mjs') }],
  };
}

const LA_HOOK_HARNESS = /core\/hooks\/(chan-lenh|ghi-ho-so-claude)\.mjs/;

/**
 * Link the project to Halter on THIS MACHINE (D13, 02/12/2026). Runs on every scaffolder call, also on a project that already
 * has the harness: after cloning to another machine or moving Halter, running the scaffolder again links it again. Writes
 * .harness/halter.local (Halter's path, for .harness/chay.mjs) and the Claude hooks into .claude/settings.local.json (keeping
 * the PO's other local settings, replacing old harness hooks that point elsewhere). Neither file is committed (the template's
 * .gitignore). Returns the list of files changed.
 */
export function noiCodex(goc) {
  const daDoi = [];
  const tepCodex = join(goc, '.harness', 'halter.local');
  const duong = `${duongCodex()}\n`;
  if (!existsSync(tepCodex) || readFileSync(tepCodex, 'utf8') !== duong) {
    mkdirSync(dirname(tepCodex), { recursive: true });
    writeFileSync(tepCodex, duong);
    daDoi.push('.harness/halter.local');
  }
  const tepLocal = join(goc, '.claude', 'settings.local.json');
  let cu = {};
  if (existsSync(tepLocal)) {
    try {
      cu = JSON.parse(readFileSync(tepLocal, 'utf8'));
    } catch {
      throw new Error(t('khoi-tao', 'errors.badLocalSettings'));
    }
  }
  const hooks = { ...(cu.hooks ?? {}) };
  for (const suKien of Object.keys(hooks)) {
    hooks[suKien] = hooks[suKien].filter((h) => !(h.hooks ?? []).some((x) => LA_HOOK_HARNESS.test(String(x.command).replace(/\\/g, '/'))));
    if (!hooks[suKien].length) delete hooks[suKien];
  }
  for (const [suKien, ds] of Object.entries(hookHarness())) hooks[suKien] = [...(hooks[suKien] ?? []), ...ds];
  const moi = `${JSON.stringify({ ...cu, hooks }, null, 2)}\n`;
  if (!existsSync(tepLocal) || readFileSync(tepLocal, 'utf8') !== moi) {
    mkdirSync(dirname(tepLocal), { recursive: true });
    writeFileSync(tepLocal, moi);
    daDoi.push('.claude/settings.local.json');
  }
  return daDoi;
}

// Today's date dd/mm/yyyy: kept in anh-chup-repo.mjs so that its command needs nothing from this file
export { ngayHomNay };

/**
 * Initial progress file: it only holds the current state for the orchestrator session (PM) to read at the start of a session.
 * No "read the progress file" instruction goes into CLAUDE.md, because every agent loads CLAUDE.md; other agents follow the
 * PM's handoff. Its ceiling is guarded by check K13.
 */
function tienDo(ten, anh = null) {
  const k = (key, params) => t('khoi-tao', `tienDo.${key}`, params);
  return [
    k('title', { name: ten }),
    '',
    k('intro1'),
    k('intro2'),
    '',
    k('whereHeading'),
    // A repo that already had work: a snapshot of it instead of "just scaffolded" (C1-11, anh-chup-repo.mjs)
    ...(anh ? dongAnhChup(anh, ngayHomNay()) : [k('whereBody', { date: ngayHomNay() })]),
    '',
    k('firstHeading'),
    anh ? k('firstBodyAdopt') : k('firstBody'),
    '',
    k('pendingHeading'),
    k('none'),
    '',
    k('pitfallsHeading'),
    k('pitfallsBody'),
    '',
    k('debtHeading'),
    k('debtBody'),
    '',
  ].join('\n');
}

/**
 * The first progress file and archive of a repo that already had work (C1-11): the snapshot (anh-chup-repo.mjs) in "Where we
 * are", the generated block of the harness's work items when there are any, and an archive entry pointing to the earlier
 * history in git. Used at adopt and by an upgrade that creates a missing progress file. anh: take it before writing anything.
 */
export function tepTienDoRepo(goc, ten, anh = chupRepo(goc)) {
  let tienDoMd = tienDo(ten, anh);
  const thuMucViec = join(goc, '.harness', 'viec');
  if (existsSync(thuMucViec) && readdirSync(thuMucViec).some((m) => existsSync(join(thuMucViec, m, 'trang-thai.json')))) tienDoMd = thayKhoi(tienDoMd, sinhKhoi(goc));
  const luuTruoc = mucLuuTruoc(anh, ngayHomNay());
  return {
    'docs/tien-do.md': tienDoMd,
    'docs/tien-do-luu.md': `${t('khoi-tao', 'files.progressArchive', { name: ten })}\n${luuTruoc ? `\n${luuTruoc}\n` : ''}`,
  };
}

// ---- Keeping the project's old git hooks running (03/12/2026) ----
// Git reads hooks from ONE place: once core.hooksPath = .githooks is set, it no longer runs .git/hooks/ at all. Before, a
// project whose hooks lived there (the pre-commit framework, Git LFS, husky v4…) silently lost them on install. Now
// .githooks/pre-commit and commit-msg run this machine's hook of the same name first, and the other common client hooks get a
// forwarding file. .git/hooks/ is per machine and not committed, so the forwarding is done at run time: a machine without
// that hook runs nothing.

/** Client hooks forwarded to .git/hooks/ besides pre-commit and commit-msg (those two also run the gate). */
export const HOOK_CHUYEN = ['prepare-commit-msg', 'post-commit', 'pre-merge-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'post-rewrite'];
const HOOK_CO_CONG = ['pre-commit', 'commit-msg'];

/** The project's own hooks in .git/hooks/ on this machine (not git's .sample files), sorted; [] if not a git repo yet. */
export function hookCuMay(goc) {
  if (!existsSync(join(goc, '.git'))) return [];
  let thuMuc;
  try {
    thuMuc = resolve(goc, git(goc, ['rev-parse', '--git-common-dir']), 'hooks');
  } catch {
    return [];
  }
  if (!existsSync(thuMuc)) return [];
  return readdirSync(thuMuc, { withFileTypes: true })
    .filter((m) => m.isFile() && !m.name.startsWith('.') && !m.name.endsWith('.sample'))
    .map((m) => m.name)
    .sort();
}

/**
 * How a hook finds this machine's hook of the same name, by version of the template. Every commit runs four hooks, so a
 * process saved here is saved four times per commit:
 *  - '2026-12-03': ask git (one git process per hook, even on a machine with no old hook at all);
 *  - current (07/12/2026, batch 2b): git runs hooks at the root of the working tree, so when .git is a folder there (the usual
 *    case) the hooks are in .git/hooks/ and no process is needed; a linked worktree or a submodule (.git is a file), or a
 *    GIT_DIR set from outside, still asks git.
 */
const TIM_HOOK_CU = {
  '2026-12-03': (ten) => [`cu="$(git rev-parse --git-common-dir)/hooks/${ten}"`],
  hienTai: (ten) => [`if [ -z "$GIT_DIR" ] && [ -d .git ]; then cu=".git/hooks/${ten}"; else cu="$(git rev-parse --git-common-dir)/hooks/${ten}"; fi`],
};

/** Shell lines that run this machine's old hook of the same name (if any); `cuoi` ends a forwarding file with exec. */
const goiHookCu = (ten, cuoi, ban) => [
  ...TIM_HOOK_CU[ban](ten),
  cuoi ? 'if [ -x "$cu" ]; then exec "$cu" "$@"; fi' : 'if [ -x "$cu" ]; then "$cu" "$@" || exit 1; fi',
];

/**
 * The git hooks of .githooks/: the two gate hooks, then a forwarding file for each other hook (common ones + extra old ones).
 * ban: the template version (TIM_HOOK_CU); an older one is only for recognising untouched old files (ban-cu.mjs).
 */
export function tepHook(hookCu = [], ban = 'hienTai') {
  const k = (key) => t('khoi-tao', `files.${key}`);
  const tep = (...dong) => `${['#!/bin/sh', ...dong].join('\n')}\n`;
  const ra = {
    '.githooks/pre-commit': tep(k('preCommitComment'), k('chainComment'), ...goiHookCu('pre-commit', false, ban), 'node .harness/chay.mjs gate --nhanh || exit 1'),
    '.githooks/commit-msg': tep(k('commitMsgComment'), k('chainComment'), ...goiHookCu('commit-msg', false, ban), 'node .harness/chay.mjs gate --commit-msg "$1" || exit 1'),
  };
  const ten = [...new Set([...HOOK_CHUYEN, ...hookCu.filter((h) => !HOOK_CO_CONG.includes(h) && /^[a-z0-9-]+$/.test(h))])];
  for (const h of ten) ra[`.githooks/${h}`] = tep(k('forwardComment'), ...goiHookCu(h, true, ban));
  return ra;
}

/**
 * The files to generate: relative path → content. hookCu: names of the project's old hooks in .git/hooks/ (tepHook);
 * conTro: the pointer line to the project's other rule files, above the harness block of CLAUDE.md (dong-bo-luat.mjs).
 */
export function tepSinh({ ten, moTa, vungCode = null, lenhTest = '', lenhTestTep = '', hookCu = [], conTro = '' }) {
  const json = (o) => `${JSON.stringify(o, null, 2)}\n`;
  const k = (key, params) => t('khoi-tao', `files.${key}`, params);
  const claudeMd = readFileSync(mau('CLAUDE.md.mau'), 'utf8')
    .replaceAll('{{TEN}}', ten)
    .replaceAll('{{MO_TA}}', moTa)
    .replaceAll('{{NGAY}}', ngayHomNay())
    .replaceAll('{{CODEX}}', duongCodex());
  return {
    'CLAUDE.md': claudeMdMoi(claudeMd, conTro),
    'docs/ban-do-tinh-nang.md': `${k('featureMap', { name: ten })}\n`,
    'docs/ho-so-gu.md': `${k('tasteProfile')}\n`,
    // Standing instructions the runners add to every agent's instructions (core/runner/loi-dan-du-an.mjs)
    'docs/loi-dan.md': `${k('standingInstructions')}\n`,
    // Faults and gaps of the harness seen here, for the PO to carry to Halter (core/hoc/de-xuat-halter.mjs)
    '.harness/de-xuat-halter.md': `${k('halterProposals')}\n`,
    'docs/tien-do.md': tienDo(ten),
    'docs/tien-do-luu.md': `${k('progressArchive', { name: ten })}\n`,
    'docs/yeu-cau/.gitkeep': '',
    'docs/dac-ta/.gitkeep': '',
    'docs/quyet-dinh/.gitkeep': '',
    'tests/nghiem-thu/.gitkeep': '',
    '.harness/viec/.gitkeep': '',
    // "!.gitignore": this file itself is committed (with "*" alone it ignores itself and a clone would not have it)
    '.harness/nhat-ky-agent/.gitignore': `${k('agentLogGitignoreComment')}\n*\n!.gitignore\n`,
    '.harness/config.json': json(cauHinh({ vungCode, lenhTest, lenhTestTep })),
    '.harness/so-hoc.jsonl': '',
    '.harness/chi-phi.jsonl': '',
    '.claude/settings.json': json(caiDatClaude()),
    // Git hooks call Halter through .harness/chay.mjs (which reads this machine's Halter path): no absolute path in the repo (D13);
    // they run the project's old hooks in .git/hooks/ first (tepHook)
    ...tepHook(hookCu),
    '.harness/chay.mjs': readFileSync(mau('chay.mjs'), 'utf8'),
    '.gitignore': readFileSync(mau('.gitignore'), 'utf8'),
    '.gitattributes': '* text=auto eol=lf\n*.png binary\n*.jpg binary\n*.gif binary\n',
  };
}

const git = (dich, thamSo) => execFileSync('git', ['-C', dich, ...thamSo], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const coCommit = (dich) => {
  try {
    git(dich, ['rev-parse', '--verify', 'HEAD']);
    return true;
  } catch {
    return false;
  }
};

const thongDiepCommit = () => t('khoi-tao', 'commitMessage');

/** Checks before writing anything into an existing project: if something is in the way, stop now, never leave a half-installed harness. */
function kiemTruocCoSan(goc, claudeMdMau, { giuHook = false, conTro = '' } = {}) {
  let hooksPath = '';
  try {
    hooksPath = git(goc, ['config', '--get', 'core.hooksPath']);
  } catch {
    /* not set */
  }
  if (!giuHook && hooksPath && hooksPath.replace(/\/$/, '') !== '.githooks') {
    throw new Error(t('khoi-tao', 'errors.ownGitHooks', { hooksPath }));
  }
  const tepClaude = join(goc, 'CLAUDE.md');
  if (existsSync(tepClaude)) {
    const gop = gopClaudeMd(readFileSync(tepClaude, 'utf8'), claudeMdMau, conTro);
    const dong = gop.replace(/\n+$/, '').split('\n').length;
    const byte = Buffer.byteLength(gop.replace(/\n+$/, ''), 'utf8');
    if (dong > 100 || byte > 8000) {
      throw new Error(t('khoi-tao', 'errors.claudeMdTooLong', { lines: dong, bytes: byte }));
    }
  }
}

/**
 * Scaffold a project, or adopt the harness into an existing project (laDuAnCoSan). Never overwrites existing files; for an
 * existing project it MERGES into CLAUDE.md, .gitignore, .claude/settings.json. Returns { coSan, daTao, daSua, daCo, vungCode,
 * commit, loiCommit }.
 * giuHook: the project has its own git hooks and the PO has already merged the gate calls into them; core.hooksPath is not set.
 */
export function taoDuAn({ dich, ten = null, moTa = null, commit = true, giuHook = false }) {
  const goc = resolve(dich);
  if (goc === CODEX || goc.startsWith(`${CODEX}\\core`) || goc.startsWith(`${CODEX}/core`)) throw new Error(t('khoi-tao', 'errors.notOnHalter'));
  const coSan = laDuAnCoSan(goc);
  // Harness already installed: this run only links again; it does not add hook files a newer template has (that is an upgrade)
  const daCai = existsSync(join(goc, '.harness', 'config.json'));
  const hookCu = hookCuMay(goc);
  const tenDuAn = ten ?? basename(goc);
  const moTaDuAn = moTa ?? t('khoi-tao', 'defaultDescription');
  const vungCode = coSan ? vungCodeCoSan(goc) : null;
  // AI rules and tools the project already has (C1-10): a pointer line in CLAUDE.md, a draft request for the PO
  const luatCo = coSan && !daCai ? timLuatCo(goc) : null;
  const conTro = luatCo ? dongConTro(luatCo.luatKhac) : '';
  const tep = tepSinh({ ten: tenDuAn, moTa: moTaDuAn, vungCode, ...(coSan ? lenhCoSan(goc) : {}), hookCu, conTro });
  // A repo that already had work: its first progress file starts from a snapshot of it (C1-11), taken before writing anything
  if (coSan && !daCai) Object.assign(tep, tepTienDoRepo(goc, tenDuAn, chupRepo(goc)));
  // Check everything in the way before writing any file
  if (coSan) kiemTruocCoSan(goc, tep['CLAUDE.md'], { giuHook, conTro });
  mkdirSync(goc, { recursive: true });
  for (const t of THU_MUC) mkdirSync(join(goc, t), { recursive: true });
  const daTao = [];
  const daSua = [];
  const daCo = [];
  // CLAUDE.md written whole, or the harness block merged into the project's own (recorded in the version stamp)
  const kieuClaudeMd = coSan && existsSync(join(goc, 'CLAUDE.md')) ? 'gop' : 'moi';
  // Existing project: these three files are merged instead of skipped
  const gop = coSan
    ? {
        'CLAUDE.md': (cu) => gopClaudeMd(cu, tep['CLAUDE.md'], conTro),
        '.gitignore': (cu) => gopGitignore(cu, tep['.gitignore']),
        '.claude/settings.json': (cu) => `${JSON.stringify(gopCaiDatClaude(JSON.parse(cu), JSON.parse(tep['.claude/settings.json'])), null, 2)}\n`,
      }
    : {};
  for (const [rel, noiDung] of Object.entries(tep)) {
    const duong = join(goc, rel);
    if (daCai && rel.startsWith('.githooks/') && !HOOK_CO_CONG.includes(rel.slice('.githooks/'.length)) && !existsSync(duong)) continue;
    if (existsSync(duong)) {
      const cu = readFileSync(duong, 'utf8');
      const moi = gop[rel] ? gop[rel](cu) : cu;
      if (moi !== cu) {
        writeFileSync(duong, moi);
        daSua.push(rel);
      } else daCo.push(rel);
      continue;
    }
    mkdirSync(dirname(duong), { recursive: true });
    writeFileSync(duong, noiDung, rel.startsWith('.githooks/') ? { mode: 0o755 } : undefined);
    daTao.push(rel);
  }
  // The draft request to reconcile them (not part of the template: an upgrade neither brings it back nor replaces it)
  let yeuCau = null;
  if (luatCo && coGiDeDongBo(luatCo) && !existsSync(join(goc, TEP_YEU_CAU_DONG_BO))) {
    writeFileSync(join(goc, TEP_YEU_CAU_DONG_BO), yeuCauDongBo(luatCo, ngayHomNay()));
    daTao.push(TEP_YEU_CAU_DONG_BO);
    yeuCau = TEP_YEU_CAU_DONG_BO;
  }
  // Version stamp (first install only): which Halter wrote the copied files, and their fingerprints for a later upgrade
  if (!daCai) {
    const hienCo = {};
    for (const rel of Object.keys(tep)) {
      if (['thay', 'khoi'].includes(cachCapNhat(rel)) && existsSync(join(goc, rel))) hienCo[rel] = readFileSync(join(goc, rel), 'utf8');
    }
    const mauGoc = { ...tep, 'CLAUDE.md': kieuClaudeMd === 'gop' ? khoiHarness(tep['CLAUDE.md'], 'gop') : tep['CLAUDE.md'] };
    writeFileSync(join(goc, TEP_PHIEN_BAN), vietPhienBan(lapPhienBan({ tep: hienCo, mauGoc, claudeMd: kieuClaudeMd, ngay: ngayHomNay() })));
    daTao.push(TEP_PHIEN_BAN);
  }
  if (!existsSync(join(goc, '.git'))) git(goc, ['init', '-q']);
  if (!giuHook) git(goc, ['config', 'core.hooksPath', '.githooks']);
  // Link to Halter on this machine (before the commit: the pre-commit hook needs to know where Halter is)
  const daNoi = noiCodex(goc);
  let maCommit = null;
  let loiCommit = null;
  if (commit && !coSan && !coCommit(goc)) {
    git(goc, ['add', '-A']);
    // Root commit: K8 has no rule yet (the edit-permission table is not committed yet); the --nhanh gate still runs via the pre-commit hook
    execFileSync('git', ['-C', goc, 'commit', '-q', '-m', thongDiepCommit()], { stdio: ['ignore', 'pipe', 'pipe'] });
    maCommit = git(goc, ['rev-parse', '--short', 'HEAD']);
  } else if (commit && coSan && daTao.length + daSua.length) {
    // Stage exactly the files the harness created or changed: never sweep the user's work in progress into the install commit
    // Skip files git ignores (e.g. .harness/nhat-ky-agent/.gitignore holds "*", which ignores itself), otherwise "git add" fails
    const canStage = [...daTao, ...daSua];
    let biBoQua = [];
    try {
      biBoQua = git(goc, ['check-ignore', '--', ...canStage]).split('\n').map((p) => p.trim().replace(/\\/g, '/'));
    } catch {
      /* check-ignore exits with 1 when no file is ignored */
    }
    git(goc, ['add', '--', ...canStage.filter((p) => !biBoQua.includes(p))]);
    try {
      // As with a new project's root commit: the permission table is not at HEAD yet, so K8 applies no rule to the install commit
      execFileSync('git', ['-C', goc, 'commit', '-q', '-m', thongDiepCommit()], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
      maCommit = git(goc, ['rev-parse', '--short', 'HEAD']);
    } catch (e) {
      // Usually the gate is red on the old repo itself (broken links in old docs…): left for the PO, the files stay staged
      loiCommit = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim() || e.message;
    }
  }
  // Old hooks git no longer runs (a re-link on a project installed before 03/12/2026, or --giu-hook): the CLI warns
  // (a .githooks file written before then exists but does not call the old hook: it does not count)
  const daChuyen = (h) => existsSync(join(goc, '.githooks', h)) && readFileSync(join(goc, '.githooks', h), 'utf8').includes(`/hooks/${h}"`);
  const hookChuaNoi = giuHook ? hookCu : hookCu.filter((h) => !daChuyen(h));
  return { coSan, daTao, daSua, daCo, daNoi, vungCode, hookCu, hookChuaNoi, dongBo: { yeuCau, conTro: Boolean(conTro) }, commit: maCommit, loiCommit };
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const k = (key, params) => t('khoi-tao', `cli.${key}`, params);
  const dich = args.find((a, i) => !a.startsWith('--') && !['--ten', '--mo-ta'].includes(args[i - 1]));
  if (!dich) {
    console.error(k('usage'));
    process.exit(2);
  }
  // --xem-truoc: report only, write nothing
  if (args.includes('--xem-truoc')) {
    try {
      for (const d of inBaoCao(await xemTruocCaiDat(dich))) console.log(d);
      process.exit(0);
    } catch (e) {
      console.error(k('error', { message: e.message }));
      process.exit(1);
    }
  }
  try {
    const kq = taoDuAn({ dich, ten: giaTri(args, '--ten'), moTa: giaTri(args, '--mo-ta'), commit: !args.includes('--khong-commit'), giuHook: args.includes('--giu-hook') });
    const baoHook = () => {
      const daNoiHook = kq.hookCu.filter((h) => !kq.hookChuaNoi.includes(h));
      if (daNoiHook.length) console.log(k('oldHooksChained', { hooks: daNoiHook.join(', ') }));
      if (kq.hookChuaNoi.length) console.log(k('oldHooksNotRun', { hooks: kq.hookChuaNoi.join(', ') }));
    };
    if (kq.coSan) {
      console.log(k('adopted', { dir: resolve(dich) }));
      console.log(k('adoptedFiles', { created: kq.daTao.length, merged: kq.daSua.length ? kq.daSua.join(', ') : k('noFile'), kept: kq.daCo.length }));
      console.log(k('codeZones', { zones: kq.vungCode.length ? kq.vungCode.join(', ') : k('noCodeFolder') }));
      baoHook();
      if (kq.dongBo.yeuCau) console.log(k('syncRules', { request: kq.dongBo.yeuCau, pointer: kq.dongBo.conTro ? k('syncRulesPointer') : '' }));
      if (kq.commit) console.log(k('installCommit', { commit: kq.commit }));
      if (kq.loiCommit) {
        console.log(k('notCommitted'));
        console.log(kq.loiCommit.replace(/^/gm, '    '));
        console.log(k('notCommittedFix', { message: thongDiepCommit() }));
      }
      console.log(k('adoptNext'));
      process.exit(kq.loiCommit ? 1 : 0);
    }
    console.log(k('created', { dir: resolve(dich) }));
    console.log(k('createdFiles', { created: kq.daTao.length, kept: kq.daCo.length ? k('keptSuffix', { kept: kq.daCo.length }) : '' }));
    console.log(k('linked', { path: duongCodex(), what: kq.daNoi.length ? k('linkedWrote', { files: kq.daNoi.join(', ') }) : k('linkedAlready') }));
    baoHook();
    if (kq.commit) console.log(k('rootCommit', { commit: kq.commit }));
    console.log(k('next'));
    console.log(k('next1'));
    console.log(k('next2'));
    console.log(k('next3'));
  } catch (e) {
    console.error(k('error', { message: e.message }));
    process.exit(1);
  }
}
