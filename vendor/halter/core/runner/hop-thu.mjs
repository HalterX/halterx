// The orchestrator's mailbox for agents run in background mode by the runner (PO request 01/12/2026: in background mode the
// PO must be able to follow and step in promptly without stopping the agent).
//
// How it works:
//  - The runner gives every run a session id, records it in the "running" list and attaches a PostToolUse hook
//    (core/hooks/hop-thu.mjs) through the --settings flag, so the project's configuration does not have to change.
//  - The PO sends a message with core/dieu-phoi/nhan.mjs. After each agent action, the hook takes the messages out of the
//    mailbox and injects them into the agent's context (additionalContext); for a stop message the hook returns continue:false
//    so the agent stops cleanly.
//  - The runner's system notice declares this channel as a valid source of instructions. Test 01/12: without the notice the
//    agent treated the message as a stray instruction slipped into a tool result and refused to follow it (correct for safety);
//    with the notice it followed it.
//  - The mailbox lives outside the project directory (in Halter's .harness/phien/, not committed), so the agent cannot write
//    instructions to itself.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, appendFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from '../lib/i18n.mjs';

const GOC_HARNESS = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOOK = join(GOC_HARNESS, 'core', 'hooks', 'hop-thu.mjs');
const DAU_DUNG = '#DUNG';

/** Local per-session state directory (not committed). Tests override it with HARNESS_THU_MUC_PHIEN. */
export const thuMucPhien = (env = process.env) => env.HARNESS_THU_MUC_PHIEN || join(GOC_HARNESS, '.harness', 'phien');
const tepHopThu = (maPhien, env) => join(thuMucPhien(env), 'hop-thu', `${maPhien}.txt`);
const tepDangChay = (maPhien, env) => join(thuMucPhien(env), 'dang-chay', `${maPhien}.json`);

/**
 * System notice declaring the mailbox channel (appended with --append-system-prompt). It names the prefix the hook puts in
 * front of each message (key hopThu.prefix), so the notice and the messages always agree in every language.
 */
export const LOI_DAN_HOP_THU = [
  t('runner', 'hopThu.notice.title'),
  t('runner', 'hopThu.notice.when', { prefix: t('runner', 'hopThu.prefix') }),
  t('runner', 'hopThu.notice.valid'),
  t('runner', 'hopThu.notice.data'),
].join('\n');

/** Config for the --settings flag: the hook reads the mailbox after each action (PostToolUse) and when the agent is about to finish (Stop). */
export function caiDatHook() {
  const lenh = [{ hooks: [{ type: 'command', command: `node "${HOOK.replace(/\\/g, '/')}"` }] }];
  return JSON.stringify({ hooks: { PostToolUse: lenh, Stop: lenh } });
}

/** Whether this session has received the PO's stop command (reads the delivered log). */
export function daNhanLenhDung(maPhien, env = process.env) {
  const so = tepHopThu(maPhien, env).replace(/\.txt$/, '.da-giao.log');
  return existsSync(so) && readFileSync(so, 'utf8').split('\n').some((d) => d.includes(` ${DAU_DUNG}`));
}

/** Number of messages (not counting stop commands) delivered to the session. */
export function soLoiNhanDaGiao(maPhien, env = process.env) {
  const so = tepHopThu(maPhien, env).replace(/\.txt$/, '.da-giao.log');
  return existsSync(so) ? readFileSync(so, 'utf8').split('\n').filter((d) => d.trim() && !d.includes(` ${DAU_DUNG}`)).length : 0;
}

/**
 * Add the run to the running list: nhan.mjs finds the session id there, and both runners read it before starting another
 * run in the same project (song-song.mjs). hopThu: false for a run without the mailbox (an interactive session, or
 * --khong-hop-thu), which nhan.mjs then does not offer.
 */
export function ghiDangChay({ maPhien, goc, maViec, agent, pid = process.pid, hopThu = true }, env = process.env) {
  const tep = tepDangChay(maPhien, env);
  mkdirSync(dirname(tep), { recursive: true });
  writeFileSync(tep, `${JSON.stringify({ ma_phien: maPhien, goc, ma_viec: maViec, agent, pid, hop_thu: hopThu, luc: new Date().toISOString() }, null, 2)}\n`);
}

export function xoaDangChay(maPhien, env = process.env) {
  rmSync(tepDangChay(maPhien, env), { force: true });
}

const conSong = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** Runs that are alive; records of a runner that died (crashed, killed) are skipped and cleaned up. */
export function dsDangChay(env = process.env) {
  const thuMuc = join(thuMucPhien(env), 'dang-chay');
  if (!existsSync(thuMuc)) return [];
  const ds = [];
  for (const t of readdirSync(thuMuc).filter((x) => x.endsWith('.json'))) {
    try {
      const b = JSON.parse(readFileSync(join(thuMuc, t), 'utf8'));
      if (b.pid && !conSong(b.pid)) {
        rmSync(join(thuMuc, t), { force: true });
        continue;
      }
      ds.push(b);
    } catch {
      /* broken file: skip */
    }
  }
  return ds;
}

/** Drop a message (or a stop command) into a session's mailbox. Several messages queue up and are delivered together. */
export function guiLoiNhan({ maPhien, noiDung = '', dung = false }, env = process.env) {
  if (!dung && !String(noiDung).trim()) throw new Error(t('runner', 'hopThu.emptyMessage'));
  const tep = tepHopThu(maPhien, env);
  mkdirSync(dirname(tep), { recursive: true });
  appendFileSync(tep, `${dung ? `${DAU_DUNG} ` : ''}${String(noiDung).replace(/\r?\n/g, ' ').trim()}\n`);
}

/**
 * Take all pending messages of a session (renaming the file before reading so a message sent in between is not lost),
 * and append them to the delivered log. Returns { loiNhan: [...], dung: bool, lyDoDung }.
 */
export function layLoiNhan(maPhien, env = process.env) {
  const tep = tepHopThu(maPhien, env);
  if (!existsSync(tep)) return { loiNhan: [], dung: false, lyDoDung: '' };
  const dangGiao = `${tep}.dang-giao`;
  try {
    renameSync(tep, dangGiao);
  } catch {
    return { loiNhan: [], dung: false, lyDoDung: '' };
  }
  const dong = readFileSync(dangGiao, 'utf8').split('\n').map((d) => d.trim()).filter(Boolean);
  rmSync(dangGiao, { force: true });
  appendFileSync(tep.replace(/\.txt$/, '.da-giao.log'), dong.map((d) => `${new Date().toISOString()} ${d}\n`).join(''));
  const dongDung = dong.filter((d) => d.startsWith(DAU_DUNG));
  return {
    loiNhan: dong.filter((d) => !d.startsWith(DAU_DUNG)),
    dung: dongDung.length > 0,
    lyDoDung: dongDung.map((d) => d.slice(DAU_DUNG.length).trim()).filter(Boolean).join('; '),
  };
}
