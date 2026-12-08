// Claude profile (CLAUDE_CONFIG_DIR) the agent uses: always the one of the PO's orchestrator session.
// PO request 01/12/2026, after QA's second full verification of VIEC-002 stopped on a spending limit: a command the PO types in
// a separate terminal (required for screenshot tests, PH-102) has no CLAUDE_CONFIG_DIR, so the agent ran with the default
// profile ~/.claude, a different account from the orchestrator session. When the PO switches profile in the session, the agent
// must follow.
//
// How: the orchestrator session's SessionStart hook (core/hooks/ghi-ho-so-claude.mjs) writes the profile to TEP_HO_SO every
// time the session starts, resumes, clears or compacts. The runner reads that file first, then the environment variable. With
// several sessions at once on different profiles, the one opened last wins.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from '../lib/i18n.mjs';

const GOC_HARNESS = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** File holding the orchestrator session's profile (local, not committed). Tests override it with HARNESS_TEP_HO_SO. */
export function tepHoSo(env = process.env) {
  return env.HARNESS_TEP_HO_SO || join(GOC_HARNESS, '.harness', 'phien', 'ho-so-claude.json');
}

const chuan = (p) => resolve(p).replace(/[\\/]+$/, '').toLowerCase();

/**
 * Config directory of a session. null means the default profile (~/.claude): in that case do NOT set
 * CLAUDE_CONFIG_DIR=~/.claude, because Claude Code would then look for ~/.claude/.claude.json instead of ~/.claude.json and
 * treat it as a new machine.
 */
export function thuMucCuaPhien({ bienMoiTruong, transcript, nha = homedir() } = {}) {
  let thuMuc = bienMoiTruong || null;
  if (!thuMuc && transcript) {
    // <config dir>/projects/<project name>/<session id>.jsonl
    const duAn = dirname(resolve(transcript));
    if (basename(dirname(duAn)).toLowerCase() === 'projects') thuMuc = dirname(dirname(duAn));
  }
  if (!thuMuc) return null;
  return chuan(thuMuc) === chuan(join(nha, '.claude')) ? null : resolve(thuMuc);
}

/** Write the orchestrator session's profile to the file. thuMuc null = default profile. */
export function ghiHoSo({ thuMuc, maPhien = null, nguon = null, tep = tepHoSo() }) {
  mkdirSync(dirname(tep), { recursive: true });
  const banGhi = { claude_config_dir: thuMuc, ma_phien: maPhien, nguon, luc: new Date().toISOString() };
  writeFileSync(tep, `${JSON.stringify(banGhi, null, 2)}\n`);
  return banGhi;
}

/** Read the profile file; broken, missing, or pointing to a directory that no longer exists returns null. */
export function docHoSo(tep = tepHoSo()) {
  if (!existsSync(tep)) return null;
  try {
    const b = JSON.parse(readFileSync(tep, 'utf8'));
    if (!b || !('claude_config_dir' in b)) return null;
    if (b.claude_config_dir && !existsSync(b.claude_config_dir)) return null;
    return b;
  } catch {
    return null;
  }
}

/**
 * Choose the agent's profile. Order: explicit --cau-hinh > orchestrator session (file) > current CLAUDE_CONFIG_DIR > default.
 * Returns { thuMuc (null = default), nguon, luc }.
 */
export function chonHoSo({ env = process.env, roRang = null, tep = tepHoSo(env) } = {}) {
  if (roRang) return { thuMuc: resolve(roRang), nguon: 'doi-so', luc: null };
  const b = docHoSo(tep);
  if (b) return { thuMuc: b.claude_config_dir, nguon: 'phien', luc: b.luc ?? null };
  if (env.CLAUDE_CONFIG_DIR) return { thuMuc: env.CLAUDE_CONFIG_DIR, nguon: 'bien-moi-truong', luc: null };
  return { thuMuc: null, nguon: 'mac-dinh', luc: null };
}

/** Set (or, for the default profile, remove) CLAUDE_CONFIG_DIR in a copy of env. */
export function apHoSo(env, hoSo) {
  const ra = { ...env };
  if (hoSo.thuMuc) ra.CLAUDE_CONFIG_DIR = hoSo.thuMuc;
  else delete ra.CLAUDE_CONFIG_DIR;
  return ra;
}

/** One line for the log, so the reader knows which account the agent runs on. */
export function moTaHoSo(hoSo) {
  const ten = hoSo.thuMuc ?? join(homedir(), '.claude');
  const khoa = { 'doi-so': 'argument', phien: 'session', 'bien-moi-truong': 'envVar', 'mac-dinh': 'default' }[hoSo.nguon];
  const nguon = khoa ? t('runner', `hoSoClaude.source.${khoa}`) : undefined;
  const luc = hoSo.luc ? t('runner', 'hoSoClaude.writtenAt', { time: hoSo.luc }) : '';
  return t('runner', 'hoSoClaude.describe', { dir: ten, source: nguon, writtenAt: luc });
}
