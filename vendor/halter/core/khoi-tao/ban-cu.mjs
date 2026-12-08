#!/usr/bin/env node
// Known older versions of the files Halter copies into a project (03/12/2026; spec C1-8). A project installed before version
// stamps (C1-7) has no fingerprint, so the upgrade cannot tell an untouched old launcher from one the PO edited. When the
// content is exactly an older template version, nobody edited it: the upgrade may replace it instead of asking.
//
//  - .harness/chay.mjs: fingerprints of every version in the git history of templates/du-an/chay.mjs, in Halter and in the
//    active language pack, kept in ban-cu.json (hashes only, no content). Regenerate after changing the launcher template:
//        node core/khoi-tao/ban-cu.mjs --ghi
//  - .githooks/pre-commit and commit-msg: before 03/12/2026 they only called the gate; that form is rebuilt from the current
//    language's comment line. Every .githooks/ file as written from 03/12 to 07/12/2026 (finding the old hook by asking git)
//    is rebuilt the same way, by tepHook(…, '2026-12-03').
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { activeLanguage, t } from '../lib/i18n.mjs';
import { vanTay } from './phien-ban.mjs';
import { tepHook } from './tao-du-an.mjs';

const HALTER = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEP = join(HALTER, 'core', 'khoi-tao', 'ban-cu.json');

/** Older versions of the git hook rel, in the active language: before hook forwarding (03/12/2026), then until 07/12/2026. */
function hookCu(rel) {
  const k = (key) => t('khoi-tao', `files.${key}`);
  const truoc0312 = {
    '.githooks/pre-commit': `#!/bin/sh\n${k('preCommitComment')}\nnode .harness/chay.mjs gate --nhanh || exit 1\n`,
    '.githooks/commit-msg': `#!/bin/sh\n${k('commitMsgComment')}\nnode .harness/chay.mjs gate --commit-msg "$1" || exit 1\n`,
  };
  const ten = rel.slice('.githooks/'.length);
  const tu0312 = /^[a-z0-9-]+$/.test(ten) ? tepHook([ten], '2026-12-03')[rel] : undefined;
  return [truoc0312[rel], tu0312].filter((x) => x !== undefined);
}

let daDoc = null;
/** Is `noiDung` exactly an older template version of rel (so nobody edited it)? */
export function laBanCu(rel, noiDung) {
  if (noiDung == null) return false;
  if (rel.startsWith('.githooks/')) return hookCu(rel).some((cu) => vanTay(cu) === vanTay(noiDung));
  daDoc ??= existsSync(TEP) ? JSON.parse(readFileSync(TEP, 'utf8')) : {};
  return (daDoc[rel] ?? []).includes(vanTay(noiDung));
}

/** Fingerprints of every version of a file in the git history of the repo holding it. */
function vanTayLichSu(tep) {
  if (!existsSync(tep)) return [];
  let goc;
  try {
    goc = execFileSync('git', ['-C', dirname(tep), 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return [];
  }
  const rel = relative(goc, tep).replace(/\\/g, '/');
  const ma = execFileSync('git', ['-C', goc, 'log', '--format=%H', '--', rel], { encoding: 'utf8' }).split('\n').filter(Boolean);
  return ma.map((c) => vanTay(execFileSync('git', ['-C', goc, 'show', `${c}:${rel}`], { encoding: 'utf8', maxBuffer: 1 << 24 })));
}

/** The list ban-cu.json holds: the history of the launcher template in Halter and in the active language pack. */
export function lapDanhSach(env = process.env) {
  const { lang, pack } = activeLanguage(env);
  const cu = existsSync(TEP) ? JSON.parse(readFileSync(TEP, 'utf8')) : {};
  const nguon = [join(HALTER, 'templates', 'du-an', 'chay.mjs'), ...(pack ? [join(pack, lang, 'templates', 'du-an', 'chay.mjs')] : [])];
  // Keep what was there (it may come from a pack this machine does not have), add what the histories hold now
  // (and the file as it is now, so a template edited but not yet committed is listed too)
  const hienTai = nguon.filter(existsSync).map((tep) => vanTay(readFileSync(tep, 'utf8')));
  const chay = [...new Set([...(cu['.harness/chay.mjs'] ?? []), ...nguon.flatMap(vanTayLichSu), ...hienTai])].sort();
  return { '.harness/chay.mjs': chay };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ds = lapDanhSach();
  if (process.argv.includes('--ghi')) {
    writeFileSync(TEP, `${JSON.stringify(ds, null, 2)}\n`);
    console.log(`${TEP}: ${ds['.harness/chay.mjs'].length} launcher version(s).`);
  } else console.log(JSON.stringify(ds, null, 2));
}
