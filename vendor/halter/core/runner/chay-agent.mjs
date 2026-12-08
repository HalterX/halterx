#!/usr/bin/env node
// Runs one headless agent through `claude -p`, and RECORDS THE COST OF EVERY CALL in .harness/chi-phi.jsonl.
// Spec: C3 (runner), C3-3, decision D10 (no budget ceiling by default, but the cost is always recorded).
// Ideas borrowed from goi-claude.mjs (project PR-DuAnC): tool limits, JSON schema, cost recording.
//
// As a library:
//   import { chayAgent } from './core/runner/chay-agent.mjs';
//   const { ok, ketQua, banGhi } = chayAgent({ goc, maViec: 'MVP-001', agent: 'dev', prompt: '...' });
// From the command line:
//   node core/runner/chay-agent.mjs --viec MVP-001 --agent dev --prompt-tep p.md [--model opus] [--tran 5] [--code-mode]
//        [--noi-tiep <session id>|gan-nhat] [--mo-theo-doi] [--khong-hop-thu] [--song-song]
//   --song-song   the PO agreed to running this agent next to the runs already going in the project (song-song.mjs)
//   --noi-tiep    resume an earlier session of the SAME ROLE (claude --resume), reusing the warm cache and what the agent has
//                 already read. gan-nhat (latest) = the latest run of the same work item and role. Never resumes another
//                 role's session (grading must be independent).
//                 Resumes only when the previous run ended within PHUT_CACHE_AM (55) minutes; otherwise it starts a new
//                 session (PO 01/12), unless --noi-tiep-ca-khi-nguoi (resume even when cold) is given. So a handoff must
//                 always carry its own full context.
//   --mo-theo-doi opens a Windows Terminal tab running core/dieu-phoi/theo-doi.mjs --theo for this work item.
//   Mailbox (on by default): the PO sends a message or a stop command to the running agent with core/dieu-phoi/nhan.mjs;
//                 the hook (core/hooks/hop-thu.mjs) delivers it after the next action. See core/runner/hop-thu.mjs.
// To watch and type to the agent directly, use core/runner/chay-tuong-tac.mjs (interactive session in a terminal).
//
// The environment variable HARNESS_CLAUDE_BIN points to a program used instead of `claude` (tests use a fake .mjs).
//
// Live log: every run writes each agent event (stream-json output) to
// .harness/nhat-ky-agent/<time>-<work item>-<agent>.jsonl while it runs, so the PO can follow progress with
// core/dieu-phoi/theo-doi.mjs. That directory has its own .gitignore: the log holds raw tool output, never commit it.
//
// Work item status (C6-2): if .harness/viec/<work item>/trang-thai.json exists, the runner itself records an agent-bat-dau
// (agent started) event before the run and agent-xong (agent finished) after it (new commits, cost, start of the report), so
// the trail survives losing the orchestrator session. The PM's assessment (passed or not, next step) is still written by the
// PM with viec.mjs.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ghiSuKien } from '../dieu-phoi/viec.mjs';
import { duocQuyetTam, loiDanQuyetTam } from '../dieu-phoi/quyet-dinh-tam.mjs';
import { t } from '../lib/i18n.mjs';
import { apHoSo, chonHoSo, moTaHoSo } from './ho-so-claude.mjs';
import { caiDatHook, daNhanLenhDung, dsDangChay, ghiDangChay, LOI_DAN_HOP_THU, soLoiNhanDaGiao, xoaDangChay } from './hop-thu.mjs';
import { xetSongSong } from './song-song.mjs';
import { docCauHinh } from '../dieu-phoi/tu-dung.mjs';
import { doiChieuAnh, hookAnhDaXem } from './anh-da-xem.mjs';
import { vanBanLoiDan } from './loi-dan-du-an.mjs';

/**
 * The previous session's cache stays warm for this many minutes after the previous run ended (the last cache use). The cache
 * lasts 1 hour (measured 01/12/2026: every cache write was the 1-hour kind); 5 minutes are kept in reserve for start-up.
 * PO 01/12: resume only while the cache is warm; when cold, start a new session (see quyetDinhNoiTiep).
 */
export const PHUT_CACHE_AM = 55;

/**
 * Whether to resume the previous session: warm cache, resume; cold, start a new session, unless the PO forces it
 * (--noi-tiep-ca-khi-nguoi). Returns { noi (session to resume or null), boQua (record when skipped because the cache is cold,
 * or null) }.
 */
export function quyetDinhNoiTiep(phien, { batBuoc = false } = {}) {
  if (!phien) return { noi: null, boQua: null };
  if (phien.phutTruoc <= PHUT_CACHE_AM || batBuoc) return { noi: phien, boQua: null };
  return { noi: null, boQua: { ma_phien: phien.maPhien, phut_truoc: phien.phutTruoc, ly_do: 'cache-nguoi', ...(phien.dangDo ? { dang_do: true } : {}) } };
}

/**
 * Pick an earlier session to resume (--noi-tiep). giaTri: a session id, or "gan-nhat" (the latest run of the same work item
 * and role). Only sessions of the SAME ROLE: a Reviewer must never resume a Dev session (grading must be independent).
 * Reads .harness/chi-phi.jsonl (the runner writes ma_phien since 01/12/2026). Returns { maPhien, phutTruoc, viecCu, dangDo }.
 */
export function chonPhienNoiTiep(goc, { maViec, agent, giaTri }) {
  const tep = join(goc, '.harness', 'chi-phi.jsonl');
  const daXong = (existsSync(tep)
    ? readFileSync(tep, 'utf8').split('\n').filter(Boolean).map((d) => {
        try {
          return JSON.parse(d);
        } catch {
          return null;
        }
      }).filter((d) => d?.ma_phien)
    : []
  ).map((d) => ({ maPhien: d.ma_phien, agent: d.agent, viec: d.ma_viec, luc: d.thoi_diem, dangDo: false }));
  // A session cut off midway (machine shut down, tab closed): it has agent-bat-dau but the runner never got to write a cost
  // line after it. Without reading these, --noi-tiep cannot find the session and the agent has to start over (debt 9,
  // ghi-chu 01/12).
  const ketThucCuoi = new Map();
  for (const d of daXong) if (!ketThucCuoi.has(d.maPhien) || d.luc > ketThucCuoi.get(d.maPhien)) ketThucCuoi.set(d.maPhien, d.luc);
  const dangDo = phienBatDau(goc, maViec)
    .filter((s) => !ketThucCuoi.has(s.ma_phien) || s.luc > ketThucCuoi.get(s.ma_phien))
    .map((s) => ({ maPhien: s.ma_phien, agent: s.agent, viec: maViec, luc: s.luc, dangDo: true }));
  const dong = [...daXong, ...dangDo].sort((a, b) => String(a.luc).localeCompare(String(b.luc)));
  let b;
  if (giaTri === 'gan-nhat') {
    b = dong.filter((d) => d.viec === maViec && d.agent === agent).at(-1);
    if (!b) throw new Error(t('runner', 'chayAgent.noPreviousSession', { agent, item: maViec }));
  } else {
    b = dong.filter((d) => d.maPhien === giaTri).at(-1);
    if (!b) throw new Error(t('runner', 'chayAgent.sessionNotFound', { session: giaTri, item: maViec }));
    if (b.agent !== agent) throw new Error(t('runner', 'chayAgent.otherRole', { session: giaTri, owner: b.agent, agent }));
  }
  // A cut-off session has no end time: count from its start, so it is usually treated as cold (safer than guessing warm)
  const phutTruoc = Math.round((Date.now() - Date.parse(b.luc)) / 60000);
  return { maPhien: b.maPhien, phutTruoc, viecCu: b.viec, dangDo: b.dangDo };
}

/** agent-bat-dau events with a session id of one work item (read straight from its status; no work item gives an empty list). */
function phienBatDau(goc, maViec) {
  const tep = join(goc, '.harness', 'viec', String(maViec), 'trang-thai.json');
  if (!maViec || !existsSync(tep)) return [];
  try {
    return (JSON.parse(readFileSync(tep, 'utf8')).su_kien ?? []).filter((s) => s.loai === 'agent-bat-dau' && s.ma_phien && s.luc);
  } catch {
    return [];
  }
}

/** Line telling the PO which session the runner resumes or skips, and why (shared by both runners). */
export function baoNoiTiep({ noi, boQua }, maViec) {
  if (noi) {
    const ghiChu = [
      noi.dangDo ? t('runner', 'noiTiep.interruptedAgo', { minutes: noi.phutTruoc }) : t('runner', 'noiTiep.minutesAgo', { minutes: noi.phutTruoc }),
      noi.viecCu !== maViec ? t('runner', 'noiTiep.ofItem', { item: noi.viecCu }) : null,
      noi.phutTruoc > PHUT_CACHE_AM ? t('runner', 'noiTiep.coldForced') : null,
    ].filter(Boolean);
    return t('runner', 'noiTiep.resuming', { session: noi.maPhien, notes: ghiChu.join(', ') });
  }
  if (boQua) {
    const khi = boQua.dang_do ? t('runner', 'noiTiep.skipInterrupted', { minutes: boQua.phut_truoc }) : t('runner', 'noiTiep.skipEnded', { minutes: boQua.phut_truoc });
    const them = boQua.dang_do ? ` ${t('runner', 'noiTiep.forceHint')}` : '';
    return `${t('runner', 'noiTiep.skipping', { session: boQua.ma_phien, when: khi, limit: PHUT_CACHE_AM })}${them}`;
  }
  return null;
}

/** Open a Windows Terminal tab running theo-doi.mjs --theo for this work item (does not wait; on error only warns). */
export function moTabTheoDoi(goc, maViec, agent) {
  const theoDoi = join(dirname(fileURLToPath(import.meta.url)), '..', 'dieu-phoi', 'theo-doi.mjs');
  try {
    const p = spawn('wt.exe', ['-w', '0', 'new-tab', '--title', t('runner', 'chayAgent.watchTabTitle', { agent, item: maViec }), '-d', goc, process.execPath, theoDoi, '--goc', goc, '--viec', maViec, '--theo'], {
      detached: true,
      stdio: 'ignore',
    });
    p.on('error', (e) => process.stderr.write(`[chay-agent] ${t('runner', 'chayAgent.watchTabFailed', { error: e.message })}\n`));
    p.unref();
  } catch (e) {
    process.stderr.write(`[chay-agent] ${t('runner', 'chayAgent.watchTabFailed', { error: e.message })}\n`);
  }
}

/**
 * Clean environment for the agent: drop the variables the PO's Claude Code orchestrator session passes down to child processes
 * (CLAUDECODE, CLAUDE_CODE_*, CLAUDE_AGENT_SDK_*, CLAUDE_PID, CLAUDE_EFFORT…), keeping only CLAUDE_CONFIG_DIR.
 * Seen for real 29/11: CLAUDE_CODE_CHILD_SESSION made the agent stop saving its transcript, CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS
 * kept Code Mode from turning on, and CLAUDE_CODE_MESSAGING_SOCKET/TOKEN gave the agent a channel into the orchestrator session.
 * By default drop every CLAUDECODE / CLAUDE_*, keeping only the user's configuration variables listed in GIU_BIEN.
 */
export const GIU_BIEN = /^(CLAUDE_CONFIG_DIR|CLAUDE_CODE_GIT_BASH_PATH|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY))$/;
/**
 * Also dropped: ELECTRON_RUN_AS_NODE, which a session started from an Electron host (an editor, a desktop app) passes down. With
 * it set, an Electron app the agent launches runs as plain Node and exits at once (seen for real 04/12, mascot VIEC-006: exit 13).
 */
export const BO_BIEN = /^ELECTRON_RUN_AS_NODE$/i;
export function moiTruongSach(env = process.env) {
  const ra = {};
  for (const [k, v] of Object.entries(env)) {
    if (BO_BIEN.test(k)) continue;
    if (GIU_BIEN.test(k) || !/^(CLAUDECODE$|CLAUDE_)/i.test(k)) ra[k] = v;
  }
  return ra;
}

/**
 * A project scaffolded the D13 way (it has .harness/chay.mjs) keeps the command-blocking hook in .claude/settings.local.json,
 * which is not committed. Cloned to another machine and not linked again, the agent would run WITHOUT the command-blocking
 * hook: refuse to run, and say how to fix it.
 * Old-style projects (hook in settings.json) or non-harness projects are skipped. Returns the error message or null.
 */
export function thieuHookChanLenh(goc) {
  if (!existsSync(join(goc, '.harness', 'chay.mjs'))) return null;
  const coChanLenh = ['settings.json', 'settings.local.json'].some((t) => {
    const tep = join(goc, '.claude', t);
    return existsSync(tep) && /core[\\/]+hooks[\\/]+chan-lenh\.mjs/.test(readFileSync(tep, 'utf8'));
  });
  return coChanLenh
    ? null
    : t('runner', 'chayAgent.notLinked', {
        script: join(dirname(fileURLToPath(import.meta.url)), '..', 'khoi-tao', 'tao-du-an.mjs').replace(/\\/g, '/'),
        project: goc.replace(/\\/g, '/'),
      });
}

/** Short commit id at the project's HEAD, or null when it is not a git repo. Shared with chay-tuong-tac.mjs. */
export function headGit(goc) {
  try {
    return execFileSync('git', ['-C', goc, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/** Commits the agent just created (at most 5 lines "id subject"), from commitTruoc to HEAD. Shared with chay-tuong-tac.mjs. */
export function commitMoi(goc, commitTruoc, commitSau) {
  if (!commitTruoc || !commitSau || commitTruoc === commitSau) return [];
  try {
    const ra = execFileSync('git', ['-C', goc, 'log', '--format=%h %s', '-n', '5', `${commitTruoc}..${commitSau}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return ra.split('\n').map((d) => d.trim()).filter(Boolean).map((d) => (d.length > 160 ? `${d.slice(0, 157)}…` : d));
  } catch {
    return [];
  }
}

/**
 * Record an agent-… event in the work item status (C6-2), only when the work item really exists in .harness/viec/<id>/.
 * A failed write only warns on stderr: it must not break the agent run or lose the cost line.
 */
function ghiVaoViec(goc, maViec, suKien) {
  if (!existsSync(join(goc, '.harness', 'viec', String(maViec), 'trang-thai.json'))) return false;
  try {
    ghiSuKien(goc, maViec, suKien);
    return true;
  } catch (e) {
    process.stderr.write(`[runner] ${t('runner', 'chayAgent.eventWriteFailed', { type: suKien.loai, item: maViec, error: e.message })}\n`);
    return false;
  }
}

/** Start of the agent's report, squeezed onto one line, so whoever reads the work item status knows what the agent said. */
function tomTatBaoCao(chu, toiDa = 400) {
  const gon = String(chu ?? '').replace(/\s+/g, ' ').trim();
  return gon.length > toiDa ? `${gon.slice(0, toiDa - 1)}…` : gon;
}

/** Live log directory, relative to the project root. */
export const THU_MUC_NHAT_KY = join('.harness', 'nhat-ky-agent');

function tenTepNhatKy(batDau, maViec, agent) {
  const luc = new Date(batDau).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
  const an = (s) => String(s).replace(/[^\p{L}\p{N}_-]/gu, '_');
  return `${luc}-${an(maViec)}-${an(agent)}.jsonl`;
}

/** Create the log directory (with a .gitignore that blocks commits) and the log file whose first line describes the run. Returns its path. */
function moNhatKy(goc, { maViec, agent, model, batDau }) {
  const thuMuc = join(goc, THU_MUC_NHAT_KY);
  mkdirSync(thuMuc, { recursive: true });
  const boQua = join(thuMuc, '.gitignore');
  if (!existsSync(boQua)) writeFileSync(boQua, `# ${t('runner', 'chayAgent.logGitignore')}\n*\n!.gitignore\n`);
  // Two runs within the same second must not overwrite each other
  let tep = join(thuMuc, tenTepNhatKy(batDau, maViec, agent));
  for (let i = 2; existsSync(tep); i++) tep = join(thuMuc, tenTepNhatKy(batDau, maViec, agent).replace(/\.jsonl$/, `-${i}.jsonl`));
  const dauTep = { type: 'harness_bat_dau', ma_viec: maViec, agent, model, pid_runner: process.pid, luc: new Date(batDau).toISOString() };
  writeFileSync(tep, `${JSON.stringify(dauTep)}\n`);
  return tep;
}

/** The final result line of the stream-json output (type "result"), or null. */
export function docKetQuaLuong(noiDung) {
  const dong = String(noiDung ?? '').split('\n');
  for (let i = dong.length - 1; i >= 0; i--) {
    const d = dong[i].trim();
    if (!d.startsWith('{')) continue;
    try {
      const o = JSON.parse(d);
      if (o?.type === 'result') return o;
    } catch {
      /* broken line: skip */
    }
  }
  return null;
}

export function lenhGoi(claudeBin, thamSo) {
  if (/\.(?:mjs|cjs|js)$/i.test(claudeBin)) return [process.execPath, [claudeBin, ...thamSo]];
  return [claudeBin, thamSo];
}

/** The harness's plugin directory: loads the definitions of the 7 agents (plugin/agents/<ten>.md) for the call. */
const PLUGIN_MAC_DINH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugin');
/** Default tools for a headless agent: read, edit files, run node/npm/git. The project's command-blocking hook still watches every command. */
export const CONG_CU_MAC_DINH = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash(node:*)', 'Bash(npm:*)', 'Bash(npx:*)', 'Bash(git:*)'];
/** Agents must never push code to the server: that is the PO's job (Halter rule 9, release step). */
export const CONG_CU_CAM_MAC_DINH = ['Bash(git push:*)'];

/** Command names an allow-list lets a Bash command start with: ['Bash(node:*)', 'Read'] gives ['node']. */
export function lenhBashChoPhep(choPhep) {
  return choPhep.filter((c) => c.startsWith('Bash(')).map((c) => c.slice(5, -1).replace(/:\*$/, ''));
}

/** Tool notice appended to the end of the agent's system prompt. */
export function loiDanCongCu(choPhep, cam = []) {
  const bash = lenhBashChoPhep(choPhep);
  return [
    t('runner', 'congCu.title'),
    t('runner', 'congCu.allowed', { tools: choPhep.filter((c) => !c.startsWith('Bash(')).join(', ') }),
    t('runner', 'congCu.bash', { commands: bash.join(', ') }),
    t('runner', 'congCu.powershell'),
    ...(cam.length ? [t('runner', 'congCu.forbidden', { tools: cam.join(', ') })] : []),
    t('runner', 'congCu.refused'),
    // Seen twice (QA slice 2b, Dev slice 2c of VIEC-002): the agent ran a background command, the session ended on a short
    // turn after the notification, and the runner only gets the last turn, so the whole report was lost (evidence, AI call
    // counts…).
    t('runner', 'congCu.noBackground'),
  ].join('\n');
}

export function chayAgent({
  goc = process.cwd(),
  maViec,
  agent,
  prompt,
  model = null,
  congCuChoPhep = CONG_CU_MAC_DINH,
  congCuCam = CONG_CU_CAM_MAC_DINH,
  tranUsd = null,
  khuonJson = null,
  pluginDir = PLUGIN_MAC_DINH,
  cheDoQuyen = 'dontAsk',
  codeMode = false,
  claudeBin = process.env.HARNESS_CLAUDE_BIN || 'claude',
  // The agent's Claude profile: follows the orchestrator session, even when the runner is typed in another terminal (see ho-so-claude.mjs)
  hoSo = chonHoSo(),
  // Resume an earlier session of the same role: a session id or "gan-nhat" (see chonPhienNoiTiep). null = new session.
  // When the cache is cold a new session is started, unless noiTiepCaKhiNguoi (see quyetDinhNoiTiep).
  noiTiep = null,
  noiTiepCaKhiNguoi = false,
  // The orchestrator's mailbox (see hop-thu.mjs): on by default
  hopThu = true,
  // The PO agreed to running this one next to the runs already going in the project (song-song.mjs, rule 3)
  songSong = false,
}) {
  if (!maViec || !agent || !prompt) throw new Error(t('runner', 'chayAgent.missingArgs'));
  const thieuHook = thieuHookChanLenh(goc);
  if (thieuHook) throw new Error(thieuHook);
  const xet = xetSongSong({ goc, agent, maViec, cauHinh: docCauHinh(goc), dangChay: dsDangChay(), choPhep: songSong });
  if (!xet.duoc) throw new Error(xet.ly_do);
  process.stderr.write(`[chay-agent] ${moTaHoSo(hoSo)}\n`);
  const { noi, boQua } = quyetDinhNoiTiep(noiTiep ? chonPhienNoiTiep(goc, { maViec, agent, giaTri: noiTiep }) : null, { batBuoc: noiTiepCaKhiNguoi });
  const bao = baoNoiTiep({ noi, boQua }, maViec);
  if (bao) process.stderr.write(`[chay-agent] ${bao}\n`);
  const maPhien = noi?.maPhien ?? randomUUID();
  // Code Mode (experimental): the agent writes JavaScript that calls several tools in one step, through the REPL tool.
  // Calls from inside the code still go through the real tool names (Bash, Write…), so hooks and the tool list still apply (measured 29/11).
  if (codeMode && congCuChoPhep.length && !congCuChoPhep.includes('REPL')) congCuChoPhep = [...congCuChoPhep, 'REPL'];
  // stream-json (needs --verbose) so every event lands in the log file right away; the final "result" line carries the same fields as the json format
  const thamSo = ['-p', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--permission-mode', cheDoQuyen];
  // Session id set by the runner (new session) or the earlier session to resume: the mailbox and later resumes rely on it
  thamSo.push(...(noi ? ['--resume', maPhien] : ['--session-id', maPhien]));
  // Load the right agent definition (role, write zone, what it must not do), instead of running a blank session
  if (pluginDir && existsSync(join(pluginDir, 'agents', `${agent}.md`))) thamSo.push('--plugin-dir', pluginDir, '--agent', `harness:${agent}`);
  // Tell the agent its tool limits up front: in headless mode a command outside the list is refused silently, and the agent
  // easily concludes it has lost all permissions and gives up (seen in QA slice 2a round 2, VIEC-002).
  // Declare the mailbox channel: without it the agent treats a message as a stray instruction and does not follow it (test 01/12).
  // With the aspect cau_hoi at theo-de-xuat for this work item: how to settle an easy-to-undo product question and report it
  // Then the project's standing instructions for this role (docs/loi-dan.md, approved lessons; loi-dan-du-an.mjs)
  const loiDan = [congCuChoPhep.length ? loiDanCongCu(congCuChoPhep, congCuCam) : null, hopThu ? LOI_DAN_HOP_THU : null, duocQuyetTam(goc, maViec) ? loiDanQuyetTam() : null, vanBanLoiDan(goc, agent)].filter(Boolean);
  if (loiDan.length) thamSo.push('--append-system-prompt', loiDan.join('\n\n'));
  // Hooks attached via --settings run alongside the project's hooks (test 01/12: the project's command-blocking hook still
  // blocks): the mailbox (if on) and the hook recording images the agent opened (always on; L-0018 hard rule, see anh-da-xem.mjs)
  const caiDat = hopThu ? JSON.parse(caiDatHook()) : { hooks: {} };
  caiDat.hooks.PostToolUse = [...(caiDat.hooks.PostToolUse ?? []), hookAnhDaXem()];
  thamSo.push('--settings', JSON.stringify(caiDat));
  if (model) thamSo.push('--model', model);
  if (congCuChoPhep.length) thamSo.push('--allowedTools', congCuChoPhep.join(','));
  if (congCuCam.length) thamSo.push('--disallowedTools', congCuCam.join(','));
  if (tranUsd != null) thamSo.push('--max-budget-usd', String(tranUsd));
  if (khuonJson) thamSo.push('--json-schema', JSON.stringify(khuonJson));
  const [chuongTrinh, doiSo] = lenhGoi(claudeBin, thamSo);
  const batDau = Date.now();
  const tepNhatKy = moNhatKy(goc, { maViec, agent, model, batDau });
  const duongNhatKy = relative(goc, tepNhatKy).split('\\').join('/');
  const commitTruoc = headGit(goc);
  // Record before running: if the orchestrator session is lost midway, the next session still knows which agent is running (C6-2)
  const noiTiepGhi = noi ? { ma_phien: noi.maPhien, phut_truoc: noi.phutTruoc } : null;
  ghiVaoViec(goc, maViec, { loai: 'agent-bat-dau', agent, model, nhat_ky: duongNhatKy, commit_truoc: commitTruoc, ma_phien: maPhien, noi_tiep: noiTiepGhi, noi_tiep_bo_qua: boQua });
  ghiDangChay({ maPhien, goc, maViec, agent, hopThu });
  // The agent's stdout goes straight into the log file (opened for appending), so the PO can watch while the agent is still running
  const fd = openSync(tepNhatKy, 'a');
  let r;
  try {
    r = spawnSync(chuongTrinh, doiSo, {
      cwd: goc,
      input: prompt,
      encoding: 'utf8',
      stdio: ['pipe', fd, 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      // Clean environment: the agent does not inherit the orchestrator session's variables (see moiTruongSach)
      env: {
        ...apHoSo(moiTruongSach(process.env), hoSo),
        HARNESS_AGENT: agent,
        HARNESS_VIEC: maViec,
        HARNESS_MA_PHIEN: maPhien,
        CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: codeMode ? '1' : '0',
      },
    });
  } finally {
    closeSync(fd);
    xoaDangChay(maPhien);
  }
  const nguoiDung = hopThu && daNhanLenhDung(maPhien);
  const soLoiNhan = hopThu ? soLoiNhanDaGiao(maPhien) : 0;

  // Output without a result line (agent crashed, was stopped): still record the cost with a matching ket_thuc
  const ketQua = docKetQuaLuong(readFileSync(tepNhatKy, 'utf8'));
  const loiChuan = String(r.stderr ?? '').trim();
  appendFileSync(
    tepNhatKy,
    `${JSON.stringify({ type: 'harness_ket_thuc', exit: r.status, loi: r.error ? String(r.error.code ?? r.error.message) : null, stderr_cuoi: loiChuan ? loiChuan.slice(-2000) : null, luc: new Date().toISOString() })}\n`,
  );
  const chiPhi = typeof ketQua?.total_cost_usd === 'number' ? ketQua.total_cost_usd : null;
  let ketThuc;
  if (r.error) ketThuc = `khong-chay-duoc:${r.error.code ?? r.error.message}`;
  else if (!ketQua) ketThuc = 'khong-doc-duoc-ket-qua';
  else ketThuc = ketQua.subtype ?? (ketQua.is_error ? 'loi' : 'xong');
  const chamTran = tranUsd != null && chiPhi != null && chiPhi >= tranUsd;

  const banGhi = {
    thoi_diem: new Date().toISOString(),
    ma_viec: maViec,
    agent,
    nap_dinh_nghia: thamSo.includes('--agent'),
    model,
    code_mode: codeMode,
    chi_phi_usd: chiPhi,
    so_luot: ketQua?.num_turns ?? null,
    // Real duration measured by the runner itself. Claude's duration_ms is sometimes not the real time
    // (QA slice 2a round 2, VIEC-002: it reported 1.8 minutes for a real run of about 9 minutes), so it is kept for reference only.
    thoi_gian_ms: Date.now() - batDau,
    thoi_gian_claude_bao_ms: ketQua?.duration_ms ?? null,
    ket_thuc: ketThuc,
    exit: r.status,
    tran_usd: tranUsd,
    ly_do_dung: chamTran ? 'cham-tran' : nguoiDung ? 'nguoi-dung' : null,
    nhat_ky: duongNhatKy,
    ho_so_claude: { thu_muc: hoSo.thuMuc, nguon: hoSo.nguon },
    ma_phien: maPhien,
    noi_tiep: noiTiepGhi,
    loi_nhan_nguoi: soLoiNhan,
  };
  const thuMuc = join(goc, '.harness');
  mkdirSync(thuMuc, { recursive: true });
  appendFileSync(join(thuMuc, 'chi-phi.jsonl'), `${JSON.stringify(banGhi)}\n`);

  // Stopped midway by the PO means the work is not done, even if Claude reports "success"
  const ok = r.status === 0 && Boolean(ketQua) && !ketQua.is_error && !chamTran && !nguoiDung;
  const commitSau = headGit(goc);
  ghiVaoViec(goc, maViec, {
    loai: 'agent-xong',
    agent,
    ok,
    ket_thuc: ketThuc,
    chi_phi_usd: chiPhi,
    thoi_gian_phut: Math.round(banGhi.thoi_gian_ms / 6000) / 10,
    commit_truoc: commitTruoc,
    commit_sau: commitSau,
    commit_moi: commitMoi(goc, commitTruoc, commitSau),
    ...doiChieuAnh({ goc, maViec, maPhien, tuLuc: batDau - 1000 }),
    tom_tat: tomTatBaoCao(ketQua?.result ?? loiChuan),
    nhat_ky: duongNhatKy,
    ma_phien: maPhien,
    noi_tiep: noiTiepGhi,
    loi_nhan_nguoi: soLoiNhan,
    nguoi_dung: nguoiDung,
  });
  return { ok, ketQua, banGhi };
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const tepPrompt = giaTri(args, '--prompt-tep');
  const tran = giaTri(args, '--tran');
  const goc = resolve(giaTri(args, '--goc') ?? process.cwd());
  // --mo-theo-doi: open a Windows Terminal tab that follows this agent (PO 01/12/2026)
  if (args.includes('--mo-theo-doi') && giaTri(args, '--viec')) moTabTheoDoi(goc, giaTri(args, '--viec'), giaTri(args, '--agent') ?? '');
  let kq;
  try {
    kq = chayAgent({
      goc,
      maViec: giaTri(args, '--viec'),
      agent: giaTri(args, '--agent'),
      prompt: tepPrompt ? readFileSync(tepPrompt, 'utf8') : null,
      model: giaTri(args, '--model'),
      tranUsd: tran == null ? null : Number(tran),
      codeMode: args.includes('--code-mode'),
      noiTiep: giaTri(args, '--noi-tiep'),
      noiTiepCaKhiNguoi: args.includes('--noi-tiep-ca-khi-nguoi'),
      hopThu: !args.includes('--khong-hop-thu'),
      songSong: args.includes('--song-song'),
    });
  } catch (e) {
    console.error(t('runner', 'error', { message: e.message }));
    process.exit(2);
  }
  const { ok, ketQua, banGhi } = kq;
  console.log(JSON.stringify({ ok, chi_phi: banGhi, ket_qua: ketQua?.result ?? null }, null, 2));
  process.exit(ok ? 0 : 1);
}
