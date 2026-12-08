// Version stamp of the harness inside a project (03/12/2026): the base that lets a later upgrade replace only what the PO did
// not edit.
//
// The scaffolder copies some Halter files into the project (the launcher, git hooks, the harness section of CLAUDE.md…).
// Halter's own code (gate, checks, runner, hooks) runs straight from the Halter repo, so pulling Halter updates it; the copied
// files do not follow. .harness/phien-ban.json (committed) records which Halter version wrote them and a fingerprint of each
// one as written, so an upgrade can tell "unchanged since install, safe to replace" from "edited by the PO, propose only".
//
//   {
//     "halter": "<short commit of Halter>",          "+sua" appended when Halter had uncommitted changes
//     "plugin": "0.4.1",                             version of the 7-agent plugin in that Halter
//     "ngon_ngu": "vi",                              language of the templates written ("en" without a language pack)
//     "goi_ngon_ngu": "<short commit of the pack>",  null for English or a pack that is not a git repo
//     "ngay": "03/12/2026",
//     "claude_md": "moi" | "gop",                    CLAUDE.md written whole by the scaffolder, or a section merged into the
//                                                    project's own CLAUDE.md (adopting an existing project)
//     "van_tay": { "<path>": "<sha256>" | null }     fingerprint of each replaceable file (CLAUDE.md: the marked block only);
//                                                    null = the file was the project's own before install: never replaced
//   }
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { activeLanguage } from '../lib/i18n.mjs';

const HALTER = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TEP_PHIEN_BAN = '.harness/phien-ban.json';

/**
 * How an upgrade treats each file the scaffolder writes:
 *  - thay: Halter's own file copied as is; replaced when unchanged since install, otherwise proposed;
 *  - khoi: CLAUDE.md, only the block between the two harness-halter marker lines belongs to Halter (same rule as thay);
 *  - json: merged by key, never removing or changing what the PO set (.claude/settings.json, .harness/config.json);
 *  - dong: lines added when missing (.gitignore);
 *  - tao:  the project's own content seeded once (docs, logs, .gitattributes); only created when missing.
 */
export function cachCapNhat(rel) {
  if (rel === '.harness/chay.mjs' || rel.startsWith('.githooks/') || rel === '.harness/nhat-ky-agent/.gitignore') return 'thay';
  if (rel === 'CLAUDE.md') return 'khoi';
  if (rel === '.claude/settings.json' || rel === '.harness/config.json') return 'json';
  if (rel === '.gitignore') return 'dong';
  return 'tao';
}

/** sha256 of a text with line endings normalized (a CRLF checkout of the same content gives the same fingerprint). */
export const vanTay = (noiDung) => createHash('sha256').update(String(noiDung).replace(/\r\n/g, '\n')).digest('hex');

// Marker prefixes, also the old one from before the rename (codeX, D15); the text in parentheses after them may be translated
const BAT_DAU = /^<!-- harness-(halter|codex):bat-dau.*$/m;
const KET_THUC = /^<!-- harness-(halter|codex):ket-thuc -->$/m;

/** The harness block of a CLAUDE.md, marker lines included: { truoc, khoi, sau }; null when there is no complete block. */
export function tachKhoi(claudeMd) {
  const text = String(claudeMd).replace(/\r\n/g, '\n');
  const bd = BAT_DAU.exec(text);
  if (!bd) return null;
  const kt = KET_THUC.exec(text.slice(bd.index));
  if (!kt) return null;
  const het = bd.index + kt.index + kt[0].length;
  return { truoc: text.slice(0, bd.index), khoi: text.slice(bd.index, het), sau: text.slice(het) };
}

/** The part of a file that an upgrade may replace (whole file for thay, the block for khoi); null when there is none. */
export function phanCuaHalter(rel, noiDung) {
  if (noiDung == null) return null;
  if (cachCapNhat(rel) === 'thay') return String(noiDung);
  if (cachCapNhat(rel) === 'khoi') return tachKhoi(noiDung)?.khoi ?? null;
  return null;
}

const gitNgan = (thuMuc, ...a) => execFileSync('git', ['-C', thuMuc, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/**
 * The commit a git folder is at, with "+sua" when tracked files have uncommitted changes (coSua); null when it is not a git
 * repo. Read once per process and folder: one process scaffolds or upgrades many times (tests, several projects), and the
 * folder does not change under a running command (after pulling Halter the upgrade starts a new process).
 * --no-optional-locks: reading the state never writes that folder's index, so it neither waits for nor disturbs another
 * command, or an editor, working in Halter at the same time (05/12/2026: stalls of 10 to 20 seconds when several scaffolds
 * ran at once).
 */
const daDoc = new Map();
export function commitCua(thuMuc, { coSua = false, doc = gitNgan } = {}) {
  const khoa = `${thuMuc}|${coSua}`;
  if (daDoc.has(khoa)) return daDoc.get(khoa);
  let ma = null;
  try {
    ma = doc(thuMuc, 'rev-parse', '--short=12', 'HEAD');
    if (coSua && doc(thuMuc, '--no-optional-locks', 'status', '--porcelain', '--untracked-files=no')) ma += '+sua';
  } catch {
    /* copied without git */
  }
  daDoc.set(khoa, ma);
  return ma;
}

/** Which Halter (and language pack) is writing now: { halter, plugin, ngon_ngu, goi_ngon_ngu }. */
export function thongTinHalter(env = process.env) {
  const halter = commitCua(HALTER, { coSua: true });
  let plugin = null;
  try {
    plugin = JSON.parse(readFileSync(join(HALTER, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version;
  } catch {
    /* no plugin */
  }
  const { lang, pack } = activeLanguage(env);
  return { halter, plugin, ngon_ngu: lang, goi_ngon_ngu: pack ? commitCua(pack) : null };
}

/** The stamp's content: tep = { path: content as now in the project }, mauGoc = { path: content the template would write }. */
export function lapPhienBan({ tep, mauGoc, claudeMd, ngay, env }) {
  const van_tay = {};
  for (const [rel, noiDung] of Object.entries(tep)) {
    const cach = cachCapNhat(rel);
    if (cach !== 'thay' && cach !== 'khoi') continue;
    const cuaHalter = phanCuaHalter(rel, noiDung);
    // A file that was the project's own before install (content not what the template writes) is never replaced later
    van_tay[rel] = cuaHalter != null && cuaHalter === phanCuaHalter(rel, mauGoc[rel]) ? vanTay(cuaHalter) : null;
  }
  return { ...thongTinHalter(env), ngay, claude_md: claudeMd, van_tay };
}

/** Read a project's stamp; null when it has none (installed before 03/12/2026). */
export function docPhienBan(goc) {
  const tep = join(goc, TEP_PHIEN_BAN);
  if (!existsSync(tep)) return null;
  return JSON.parse(readFileSync(tep, 'utf8'));
}

export const vietPhienBan = (pb) => `${JSON.stringify(pb, null, 2)}\n`;
