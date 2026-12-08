#!/usr/bin/env node
// Runs a harness agent in an INTERACTIVE SESSION (terminal), so the PO can watch every step and step in at any time
// (Esc to interrupt, type more instructions). Trial version following the PO's proposal of 29/11/2026; the default way to run
// is still chay-agent.mjs (claude -p, background mode). Code Mode can be turned on (CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1),
// which only works in an interactive session.
//
//   node core/runner/chay-tuong-tac.mjs --viec VIEC-002 --agent reviewer --prompt-tep p.md [--code-mode] [--model …]
//        [--goc <project>] [--bao-xong <json file>] [--cau-hinh <CLAUDE_CONFIG_DIR>]
//        [--noi-tiep <session id>|gan-nhat] [--tu-dong <seconds>] [--tu-dong-xong <seconds>] [--khong-code-mode] [--song-song]
//   --song-song the PO agreed to running this agent next to the runs already going in the project (song-song.mjs)
//   Defaults come from .harness/config.json → chay_agent (PO decision 01/12/2026): code_mode, tu_dong_giay, tu_dong_xong_giay.
//   Command-line flags override them.
//   Per-turn completion report: every time the agent finishes a turn, --bao-xong (completion report) is written right away
//   (phien_dang_mo: true, report, provisional cost) and an agent-xong-luot (turn finished) event is recorded; when the session
//   closes the final version is written (phien_dang_mo: false). The PM only runs the next agent once the session is closed.
//   node core/runner/chay-tuong-tac.mjs --mo-tab …   opens a new Windows Terminal tab running the same command (without --mo-tab)
//   --noi-tiep  resume an earlier session of the SAME ROLE (claude --resume), including a background session of the runner
//               (same profile, same project). Resumes only while the cache is warm (previous run ended within 55 minutes);
//               when cold it starts a new session, unless --noi-tiep-ca-khi-nguoi (PO 01/12/2026).
//   --tu-dong   when the agent has finished a turn and the PO types nothing for <seconds>, close the session automatically
//               (off by default). On every finished turn the hook core/hooks/xong-luot.mjs always reminds on screen: type
//               /exit to close, or type further instructions.
//   --tu-dong-xong  the same wait for a report that ends with the closing mark [harness:xong] (default 20; 0 = no quick close).
//               The agent is told to end its final report with [harness:xong] (nothing more needed from the person here) or
//               [harness:cho-nguoi] (the person at the screen must act); see DAU_XONG below (PO decision 05/12/2026).
//
// When the session closes (the PO types /exit, or it closes by itself), the runner reads the session transcript
// (CLAUDE_CONFIG_DIR/projects/*/<session>.jsonl), appends one line to .harness/chi-phi.jsonl and records an agent-xong event in
// the work item status, including how many times the PO stepped in.
// Cost: an interactive session does not report cost, so it is computed from tokens with core/runner/bang-gia.json (derived from
// the costUSD of claude -p runs by core/do/suy-bang-gia.mjs, an exact match on 01/12/2026). A model missing from the price
// table gives chi_phi_usd = null.
// --bao-xong writes the summary so the orchestrator knows the run is done.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { baoNoiTiep, CONG_CU_CAM_MAC_DINH, CONG_CU_MAC_DINH, chonPhienNoiTiep, commitMoi, headGit, lenhBashChoPhep, lenhGoi, moiTruongSach, quyetDinhNoiTiep, thieuHookChanLenh } from './chay-agent.mjs';

export { moiTruongSach };
import { ghiSuKien } from '../dieu-phoi/viec.mjs';
import { duocQuyetTam, loiDanQuyetTam } from '../dieu-phoi/quyet-dinh-tam.mjs';
import { tinhTien } from '../do/suy-bang-gia.mjs';
import { t } from '../lib/i18n.mjs';
import { apHoSo, chonHoSo, moTaHoSo } from './ho-so-claude.mjs';
import { dsDangChay, ghiDangChay, thuMucPhien, xoaDangChay } from './hop-thu.mjs';
import { xetSongSong } from './song-song.mjs';
import { docCauHinh } from '../dieu-phoi/tu-dung.mjs';
import { doiChieuAnh, hookAnhDaXem } from './anh-da-xem.mjs';
import { vanBanLoiDan } from './loi-dan-du-an.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugin');
const HOOK_XONG_LUOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'xong-luot.mjs');
const TEP_BANG_GIA = join(dirname(fileURLToPath(import.meta.url)), 'bang-gia.json');

/** Price table derived from real runs (null when the file does not exist yet). */
export function docBangGia(tep = TEP_BANG_GIA) {
  try {
    return JSON.parse(readFileSync(tep, 'utf8'));
  } catch {
    return null;
  }
}

/** Cost of a session from the tokens of each model. Returns { usd, thieuGia: [model…] }; usd = null when some model has no price. */
export function tienCuaPhien(theoModel, bangGia) {
  let usd = 0;
  const thieuGia = [];
  for (const [model, u] of Object.entries(theoModel ?? {})) {
    const t = tinhTien(bangGia?.model?.[model], u);
    if (t == null) thieuGia.push(model);
    else usd += t;
  }
  return { usd: thieuGia.length ? null : Math.round(usd * 1e6) / 1e6, thieuGia };
}

/**
 * Closing marks: the agent ends its final report with one of them, alone on the last line, so the runner knows whether to close
 * the session at once or keep it open for the person (PO decision 05/12/2026: in one outside project 82 sessions each waited the
 * full 5 minutes, about 7 hours in all). The marks are identifiers, the same in every language (D7).
 */
export const DAU_XONG = '[harness:xong]';
export const DAU_CHO_NGUOI = '[harness:cho-nguoi]';

/** The closing mark on the last non-empty line of a report: 'xong', 'cho-nguoi', or null when there is none. */
export function dauBaoCao(baoCao) {
  const cuoi = String(baoCao ?? '').split('\n').map((d) => d.trim()).filter(Boolean).pop() ?? '';
  const m = cuoi.match(/\[harness:(xong|cho-nguoi)\]/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Notice for the interactive session (replaces the "nobody will answer" notice of background mode). quyetTam: the work item
 * lets agents settle easy-to-undo product questions themselves (aspect cau_hoi, see quyet-dinh-tam.mjs).
 */
export function loiDanTuongTac(choPhep, cam, { quyetTam = false } = {}) {
  const bash = lenhBashChoPhep(choPhep);
  return [
    t('runner', 'tuongTac.title'),
    t('runner', 'tuongTac.tools', { allowed: choPhep.join(', '), forbidden: cam.join(', ') }),
    // The bare list "Bash(node:*)" was not enough: a Dev chained commands, had every one refused and ran nothing (mascot VIEC-006, 04/12)
    ...(bash.length ? [t('runner', 'congCu.bash', { commands: bash.join(', ') }), t('runner', 'congCu.powershell')] : []),
    t('runner', 'congCu.refused'),
    t('runner', 'tuongTac.newInstructions'),
    ...(quyetTam ? [loiDanQuyetTam()] : []),
    t('runner', 'tuongTac.finish'),
    t('runner', 'tuongTac.closingMark', { done: DAU_XONG, waiting: DAU_CHO_NGUOI }),
  ].join('\n');
}

/** Claude Code config directory in use (where projects/<project>/<session>.jsonl lives). */
export function thuMucCauHinh(env = process.env) {
  return env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
}

/** Find a session's transcript by session id. */
export function timTranscript(maPhien, cauHinh = thuMucCauHinh()) {
  const goc = join(cauHinh, 'projects');
  if (!existsSync(goc)) return null;
  for (const d of readdirSync(goc)) {
    const tep = join(goc, d, `${maPhien}.jsonl`);
    if (existsSync(tep)) return tep;
  }
  return null;
}

const laLenhNoiBo = (chu) => /^\s*<(command-name|command-message|local-command|bash-input|bash-stdout)/.test(chu);

/**
 * Read the transcript: number of agent turns, tools called (by name), tokens, number of times the PO stepped in, final report.
 * PO stepped in = a message from the person (not a tool result, not an internal command such as /exit) after the first
 * handoff message, plus the number of interrupts ("[Request interrupted by user…]").
 */
export function docTranscript(noiDung, { tuLuc = 0 } = {}) {
  // luc_hoat_dong: timestamp (ms) of the last person/agent message. Other lines (the away_summary "recap" Claude Code writes by
  // itself after a few idle minutes, hook attachments…) do not count, otherwise --tu-dong would think the person just typed and
  // never close (seen for real 01/12, BA round 2 of VIEC-001 in the ghi-chu project: the recap was written 3 minutes after the
  // turn finished).
  // luc_nguoi: timestamp of the last message a person typed (the handoff included); luc_bao_cao: timestamp of the message that
  // holds bao_cao. A report older than the person's last message belongs to an earlier turn.
  const kq = { luot: 0, cong_cu: {}, token: { vao: 0, ra: 0, ghi_cache: 0, doc_cache: 0 }, theo_model: {}, nguoi_go: 0, nguoi_ngat: 0, bao_cao: '', model: null, luc_hoat_dong: 0, luc_nguoi: 0, luc_bao_cao: 0 };
  const daTinh = new Set();
  let tinNguoi = 0;
  for (const dong of String(noiDung).split('\n')) {
    if (!dong.trim()) continue;
    let o;
    try {
      o = JSON.parse(dong);
    } catch {
      continue;
    }
    const m = o.message;
    if (!m) continue;
    // Resumed session (--noi-tiep): the transcript still holds the earlier runs. Count only from when this run started, otherwise
    // cost and tokens are counted twice and the new handoff counts as the PO stepping in (seen for real 01/12, Dev round 3 of VIEC-004).
    if (tuLuc && o.timestamp && Date.parse(o.timestamp) < tuLuc) continue;
    const luc = o.timestamp ? Date.parse(o.timestamp) : NaN;
    if ((o.type === 'user' || (o.type === 'assistant' && m.model !== '<synthetic>')) && luc > kq.luc_hoat_dong) kq.luc_hoat_dong = luc;
    if (o.type === 'assistant') {
      const id = m.id ?? o.uuid;
      // Claude Code's internal message (produced by Code Mode, model "<synthetic>", 0 tokens): not an agent turn, no cost
      if (m.model === '<synthetic>') continue;
      if (m.usage && !daTinh.has(id)) {
        daTinh.add(id);
        kq.luot += 1;
        kq.token.vao += m.usage.input_tokens ?? 0;
        kq.token.ra += m.usage.output_tokens ?? 0;
        kq.token.ghi_cache += m.usage.cache_creation_input_tokens ?? 0;
        kq.token.doc_cache += m.usage.cache_read_input_tokens ?? 0;
        // Split by model and by cache-write kind (5 minutes / 1 hour) to price it with the price table
        const tm = (kq.theo_model[m.model ?? '?'] ??= { vao: 0, ra: 0, doc_cache: 0, ghi_cache_5m: 0, ghi_cache_1h: 0 });
        const ghi = m.usage.cache_creation_input_tokens ?? 0;
        // Without the breakdown, treat it as 1-hour cache (Claude Code uses 1 hour; every run measured on 01/12 did)
        const ghi5 = m.usage.cache_creation?.ephemeral_5m_input_tokens ?? 0;
        tm.vao += m.usage.input_tokens ?? 0;
        tm.ra += m.usage.output_tokens ?? 0;
        tm.doc_cache += m.usage.cache_read_input_tokens ?? 0;
        tm.ghi_cache_5m += ghi5;
        tm.ghi_cache_1h += m.usage.cache_creation?.ephemeral_1h_input_tokens ?? Math.max(0, ghi - ghi5);
      }
      if (m.model) kq.model = m.model;
      for (const k of Array.isArray(m.content) ? m.content : []) {
        if (k.type === 'tool_use') kq.cong_cu[k.name] = (kq.cong_cu[k.name] ?? 0) + 1;
        if (k.type === 'text' && k.text.trim()) {
          kq.bao_cao = k.text;
          if (luc) kq.luc_bao_cao = luc;
        }
      }
    } else if (o.type === 'user' && !o.isMeta) {
      const khoi = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
      const chu = khoi.filter((k) => k.type === 'text').map((k) => k.text).join('\n');
      if (!chu.trim() || khoi.some((k) => k.type === 'tool_result')) continue;
      if (/^\[Request interrupted by user/.test(chu.trim())) {
        kq.nguoi_ngat += 1;
        continue;
      }
      if (laLenhNoiBo(chu)) continue;
      tinNguoi += 1;
      if (tinNguoi > 1) kq.nguoi_go += 1;
      if (luc) kq.luc_nguoi = luc;
    }
  }
  return kq;
}

/**
 * --tu-dong: whether to close the session now. Close when more than <tuDong> seconds have passed since the turn-finished marker
 * (or the last message, if later) and there is no person/agent message more than 15 seconds after the marker (the final answer
 * can be written a few seconds after the Stop hook; a later message means the person sent a new instruction, so wait for the
 * next turn-finished marker). lucHoatDong comes from docTranscript().luc_hoat_dong.
 * Quick close: when the latest report ends with the "done" mark (dau === 'xong') the wait is tuDongXong seconds instead, even
 * with tuDong off. With a wait that short the 15-second allowance is not enough to tell a late final answer from a new
 * instruction, so a message typed by the person after the marker (lucNguoi) always keeps the session open.
 */
export function nenTuDong({ tuDong, tuDongXong = 0, dau = null, lucXong, lucHoatDong = 0, lucNguoi = 0, bayGio = Date.now() }) {
  if (!lucXong || lucNguoi > lucXong) return false;
  const nhanh = dau === 'xong' && tuDongXong > 0;
  const cho = nhanh ? (tuDong > 0 ? Math.min(tuDong, tuDongXong) : tuDongXong) : tuDong;
  if (!(cho > 0)) return false;
  return bayGio - Math.max(lucXong, lucHoatDong) > cho * 1000 && lucHoatDong <= lucXong + 15000;
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Open a Windows Terminal tab running this same runner again (without the --mo-tab flag). */
function moTab(args, goc) {
  const conLai = args.filter((a) => a !== '--mo-tab');
  // A new Windows Terminal tab does NOT inherit this process's environment variables (seen for real 29/11: the tab ran the
  // default profile ~/.claude and showed the first-run setup screen). Pass the profile as an argument so the tab uses the
  // PO's profile. The profile follows the orchestrator session first, then the environment variable (see ho-so-claude.mjs).
  const hoSo = chonHoSo();
  if (hoSo.thuMuc && !conLai.includes('--cau-hinh')) conLai.push('--cau-hinh', hoSo.thuMuc);
  const tieuDe = `harness ${giaTri(args, '--agent') ?? ''} ${giaTri(args, '--viec') ?? ''}${args.includes('--code-mode') ? ' (Code Mode)' : ''}`;
  // wt treats ";" as a command separator: not allowed in arguments
  if (conLai.some((a) => a.includes(';'))) throw new Error(t('runner', 'tuongTac.noSemicolon'));
  const r = spawnSync('wt.exe', ['-w', '0', 'new-tab', '--title', tieuDe, '-d', goc, process.execPath, fileURLToPath(import.meta.url), ...conLai], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const goc = resolve(giaTri(args, '--goc') ?? process.cwd());
  // Parallel runs (song-song.mjs): checked before a tab opens, so the PM gets the refusal and its exit code
  const xet = xetSongSong({ goc, agent: giaTri(args, '--agent'), maViec: giaTri(args, '--viec'), cauHinh: docCauHinh(goc), dangChay: dsDangChay(), choPhep: args.includes('--song-song') });
  if (!xet.duoc) {
    console.error(t('runner', 'error', { message: xet.ly_do }));
    process.exit(2);
  }
  if (args.includes('--mo-tab')) moTab(args, goc);
  const maViec = giaTri(args, '--viec');
  const agent = giaTri(args, '--agent');
  const tepPrompt = giaTri(args, '--prompt-tep');
  // Defaults come from .harness/config.json → chay_agent (PO decision 01/12/2026); command-line flags override them
  const cfgChay = (() => {
    try {
      return JSON.parse(readFileSync(join(goc, '.harness', 'config.json'), 'utf8')).chay_agent ?? {};
    } catch {
      return {};
    }
  })();
  const codeMode = args.includes('--code-mode') || (!args.includes('--khong-code-mode') && cfgChay.code_mode === true);
  const model = giaTri(args, '--model');
  const baoXong = giaTri(args, '--bao-xong');
  const hoSo = chonHoSo({ roRang: giaTri(args, '--cau-hinh') });
  console.error(`[chay-tuong-tac] ${moTaHoSo(hoSo)}`);
  if (!maViec || !agent || !tepPrompt) {
    console.error(t('runner', 'tuongTac.missingArgs'));
    process.exit(2);
  }
  const thieuHook = thieuHookChanLenh(goc);
  if (thieuHook) {
    console.error(t('runner', 'error', { message: thieuHook }));
    process.exit(2);
  }
  const choPhep = codeMode ? [...CONG_CU_MAC_DINH, 'REPL'] : CONG_CU_MAC_DINH;
  const tuDong = Number(giaTri(args, '--tu-dong') ?? cfgChay.tu_dong_giay ?? 0);
  // Quick close after a report that ends with the "done" mark (0 turns it off: such a session then waits tu_dong_giay like any other)
  const tuDongXong = Number(giaTri(args, '--tu-dong-xong') ?? cfgChay.tu_dong_xong_giay ?? 20);
  // Resume only while the cache is warm; when cold start a new session, unless --noi-tiep-ca-khi-nguoi (PO 01/12, see quyetDinhNoiTiep)
  let noi = null;
  let boQua = null;
  if (giaTri(args, '--noi-tiep')) {
    try {
      ({ noi, boQua } = quyetDinhNoiTiep(chonPhienNoiTiep(goc, { maViec, agent, giaTri: giaTri(args, '--noi-tiep') }), { batBuoc: args.includes('--noi-tiep-ca-khi-nguoi') }));
    } catch (e) {
      console.error(t('runner', 'error', { message: e.message }));
      process.exit(2);
    }
    const bao = baoNoiTiep({ noi, boQua }, maViec);
    if (bao) console.error(`[chay-tuong-tac] ${bao}`);
  }
  const maPhien = noi?.maPhien ?? randomUUID();
  const coViec = existsSync(join(goc, '.harness', 'viec', maViec, 'trang-thai.json'));
  const ghi = (sk) => {
    if (!coViec) return;
    try {
      ghiSuKien(goc, maViec, sk);
    } catch (e) {
      console.error(`[chay-tuong-tac] ${t('runner', 'tuongTac.eventWriteFailed', { type: sk.loai, error: e.message })}`);
    }
  };
  // Shared key that links agent-bat-dau, the cost line and agent-xong (tien-do.mjs joins them by nhat_ky)
  const khoa = `phien:${maPhien}`;
  const noiTiepGhi = noi ? { ma_phien: noi.maPhien, phut_truoc: noi.phutTruoc, ...(noi.dangDo ? { dang_do: true } : {}) } : null;
  // Commit at the start, so agent-xong can list the commits the agent created in the session (like the background runner; debt 13, ghi-chu 01/12)
  const commitTruoc = headGit(goc);
  ghi({ loai: 'agent-bat-dau', agent, model: model ?? null, che_do: 'tuong-tac', code_mode: codeMode, nhat_ky: khoa, commit_truoc: commitTruoc, ma_phien: maPhien, noi_tiep: noiTiepGhi, noi_tiep_bo_qua: boQua });
  // In the running list for the parallel check; no mailbox (the person types in the tab)
  ghiDangChay({ maPhien, goc, maViec, agent, hopThu: false });

  const thamSo = [...(noi ? ['--resume', maPhien] : ['--session-id', maPhien]), '--permission-mode', 'dontAsk', '--strict-mcp-config'];
  // Stop hook: remind the person when the agent finishes a turn, write the turn-finished marker for --tu-dong (runs alongside the project's hooks)
  // PostToolUse hook (Read): record images the agent opened, to compare with the evidence images (L-0018 hard rule, anh-da-xem.mjs)
  thamSo.push('--settings', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `node "${HOOK_XONG_LUOT.replace(/\\/g, '/')}"` }] }], PostToolUse: [hookAnhDaXem()] } }));
  if (existsSync(join(PLUGIN, 'agents', `${agent}.md`))) thamSo.push('--plugin-dir', PLUGIN, '--agent', `harness:${agent}`);
  // Then the project's standing instructions for this role (docs/loi-dan.md, approved lessons; loi-dan-du-an.mjs)
  thamSo.push('--append-system-prompt', [loiDanTuongTac(choPhep, CONG_CU_CAM_MAC_DINH, { quyetTam: duocQuyetTam(goc, maViec) }), vanBanLoiDan(goc, agent)].filter(Boolean).join('\n\n'));
  if (model) thamSo.push('--model', model);
  thamSo.push('--allowedTools', choPhep.join(','), '--disallowedTools', CONG_CU_CAM_MAC_DINH.join(','));
  // "--" so the multi-value flags (--allowedTools…) do not swallow the handoff
  thamSo.push('--', readFileSync(tepPrompt, 'utf8'));

  const batDau = Date.now();
  const cauHinh = thuMucCauHinh(hoSo.thuMuc ? { CLAUDE_CONFIG_DIR: hoSo.thuMuc } : {});
  // HARNESS_CLAUDE_BIN: a fake claude for tests (as in the background runner); defaults to the real claude
  const [chuongTrinh, doiSo] = lenhGoi(process.env.HARNESS_CLAUDE_BIN || 'claude', thamSo);
  const con = spawn(chuongTrinh, doiSo, {
    cwd: goc,
    stdio: 'inherit',
    env: {
      ...apHoSo(moiTruongSach(process.env), hoSo),
      HARNESS_AGENT: agent,
      HARNESS_VIEC: maViec,
      HARNESS_MA_PHIEN: maPhien,
      HARNESS_TU_DONG_GIAY: String(tuDong || 0),
      HARNESS_TU_DONG_XONG_GIAY: String(tuDongXong || 0),
      CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: codeMode ? '1' : '0',
    },
  });
  // Watch the "turn finished" marker (written by the Stop hook) every 5 seconds:
  //  - per-turn completion report: when a new turn finishes, write the report + provisional cost to --bao-xong
  //    (phien_dang_mo: true) and an agent-xong-luot event, so the PM can read it while the tab is still open (PO decision
  //    01/12/2026). The PM only runs the next agent once the session is closed.
  //  - --tu-dong: after the turn-finished marker, if the transcript does not change for <seconds> (the person sent nothing),
  //    close the session. A report that ends with the "done" mark closes it after --tu-dong-xong seconds instead.
  let tuDongDaDong = false;
  let dauHienTai = null; // closing mark of the report of the latest turn
  let lucNguoi = 0; // last message typed by the person
  let lucLuotDaBao = 0; // turn-finished marker already recorded as an event
  let lucTtDaDoc = 0; // transcript modification already read
  let lucHoatDong = 0; // last person/agent message in the transcript (ignoring recap, attachments…)
  let baoCaoDaGhi = null;
  const dauXong = join(thuMucPhien(), 'xong-luot', maPhien);
  const canh = setInterval(() => {
    try {
      if (!existsSync(dauXong)) return;
      const lucXong = statSync(dauXong).mtimeMs;
      if (lucXong < batDau) return;
      const tepTt = timTranscript(maPhien, cauHinh);
      const lucTtMoi = tepTt ? statSync(tepTt).mtimeMs : 0;
      // The final answer can be written to the transcript after the Stop hook runs (test 01/12: the first read did not have it
      // yet), so read again whenever the transcript changes, and only report once there is an answer.
      if (tepTt && lucTtMoi > lucTtDaDoc) {
        lucTtDaDoc = lucTtMoi;
        const ttLuot = docTranscript(readFileSync(tepTt, 'utf8'), { tuLuc: batDau - 1000 });
        lucHoatDong = ttLuot.luc_hoat_dong;
        lucNguoi = ttLuot.luc_nguoi;
        // A report older than the person's last message is the report of an earlier turn: its mark no longer counts
        dauHienTai = ttLuot.luc_bao_cao >= ttLuot.luc_nguoi ? dauBaoCao(ttLuot.bao_cao) : null;
        if (ttLuot.bao_cao && ttLuot.bao_cao !== baoCaoDaGhi) {
          baoCaoDaGhi = ttLuot.bao_cao;
          const tienLuot = tienCuaPhien(ttLuot.theo_model, docBangGia());
          if (baoXong) {
            writeFileSync(baoXong, `${JSON.stringify({ phien_dang_mo: true, ma_viec: maViec, agent, ma_phien: maPhien, luot_xong_luc: new Date(lucXong).toISOString(), so_luot: ttLuot.luot, chi_phi_usd_tam: tienLuot.usd, dau_bao_cao: dauHienTai, bao_cao: ttLuot.bao_cao }, null, 2)}\n`);
          }
          if (lucXong > lucLuotDaBao) {
            lucLuotDaBao = lucXong;
            ghi({ loai: 'agent-xong-luot', agent, ma_phien: maPhien, so_luot: ttLuot.luot, chi_phi_usd_tam: tienLuot.usd, tom_tat: String(ttLuot.bao_cao).replace(/\s+/g, ' ').trim().slice(0, 300) });
          }
        }
      }
      // Auto-close: no person/agent message within <seconds> of the turn-finished marker (see nenTuDong). Use the last message
      // time rather than the transcript file's modification time, because Claude Code also writes a recap line (away_summary)
      // by itself after a few idle minutes.
      if (nenTuDong({ tuDong, tuDongXong, dau: dauHienTai, lucXong, lucHoatDong, lucNguoi })) {
        tuDongDaDong = true;
        spawnSync('taskkill', ['/PID', String(con.pid), '/T', '/F'], { stdio: 'ignore' });
      }
    } catch {
      /* ignore: the next check tries again */
    }
  }, 5000);
  const r = await new Promise((xong) => {
    con.on('exit', (status) => xong({ status }));
    con.on('error', (e) => xong({ status: null, error: e }));
  });
  clearInterval(canh);
  xoaDangChay(maPhien);
  // How long the session stayed open after its last turn finished (batch 8): the time the person or --tu-dong took to close
  // it. Read from the marker after the exit, so a turn that finished in the last 5 seconds counts too
  let lucXongCuoi = null;
  try {
    if (existsSync(dauXong) && statSync(dauXong).mtimeMs >= batDau) lucXongCuoi = statSync(dauXong).mtimeMs;
  } catch {
    /* no marker: the session closed before any turn finished */
  }

  const tepTranscript = timTranscript(maPhien, cauHinh);
  const tt = tepTranscript ? docTranscript(readFileSync(tepTranscript, 'utf8'), { tuLuc: batDau - 1000 }) : null;
  const bangGia = docBangGia();
  const tien = tt ? tienCuaPhien(tt.theo_model, bangGia) : { usd: null, thieuGia: [] };
  const banGhi = {
    thoi_diem: new Date().toISOString(),
    ma_viec: maViec,
    agent,
    che_do: 'tuong-tac',
    code_mode: codeMode,
    model: tt?.model ?? model ?? null,
    // Computed from tokens with the price table (an interactive session does not report cost); null when some model has no price
    chi_phi_usd: tien.usd,
    chi_phi_nguon: tien.usd == null ? (tien.thieuGia.length ? t('runner', 'tuongTac.missingPrice', { models: tien.thieuGia.join(', ') }) : null) : 'tinh-tu-token',
    token: tt?.token ?? null,
    token_theo_model: tt?.theo_model ?? null,
    so_luot: tt?.luot ?? null,
    cong_cu: tt?.cong_cu ?? null,
    nguoi_go: tt?.nguoi_go ?? null,
    nguoi_ngat: tt?.nguoi_ngat ?? null,
    thoi_gian_ms: Date.now() - batDau,
    cho_dong_ms: lucXongCuoi ? Math.max(0, Math.round(Date.now() - lucXongCuoi)) : null,
    exit: r.status,
    tu_dong_dong: tuDongDaDong,
    nhat_ky: khoa,
    transcript: tepTranscript,
    ma_phien: maPhien,
    noi_tiep: noiTiepGhi,
  };
  mkdirSync(join(goc, '.harness'), { recursive: true });
  appendFileSync(join(goc, '.harness', 'chi-phi.jsonl'), `${JSON.stringify(banGhi)}\n`);
  const commitSau = headGit(goc);
  ghi({
    loai: 'agent-xong',
    agent,
    // Closing by itself after a finished turn is a normal end (taskkill returns a non-zero code)
    ok: (r.status === 0 || tuDongDaDong) && Boolean(tt),
    ket_thuc: tt ? (tuDongDaDong ? 'tu-dong-dong' : 'phien-dong') : 'khong-thay-transcript',
    che_do: 'tuong-tac',
    code_mode: codeMode,
    chi_phi_usd: tien.usd,
    ma_phien: maPhien,
    thoi_gian_phut: Math.round(banGhi.thoi_gian_ms / 6000) / 10,
    nguoi_can_thiep: (tt?.nguoi_go ?? 0) + (tt?.nguoi_ngat ?? 0),
    commit_truoc: commitTruoc,
    commit_sau: commitSau,
    commit_moi: commitMoi(goc, commitTruoc, commitSau),
    ...doiChieuAnh({ goc, maViec, maPhien, tuLuc: batDau - 1000 }),
    tom_tat: String(tt?.bao_cao ?? '').replace(/\s+/g, ' ').trim().slice(0, 400),
    // 'cho-nguoi': the agent stopped because it needs the person at the screen; null: it gave no closing mark
    dau_bao_cao: dauBaoCao(tt?.bao_cao),
    nhat_ky: khoa,
    transcript: tepTranscript,
  });
  // Final version: phien_dang_mo false means the session is closed and the PM may run the next agent
  if (baoXong) writeFileSync(baoXong, `${JSON.stringify({ phien_dang_mo: false, ...banGhi, dau_bao_cao: dauBaoCao(tt?.bao_cao), bao_cao: tt?.bao_cao ?? null }, null, 2)}\n`);
  const chuTien = tien.usd != null ? t('runner', 'tuongTac.costFromTokens', { usd: tien.usd.toFixed(2) }) : t('runner', 'tuongTac.costUnknown');
  const tuDongChu = tuDongDaDong ? t('runner', 'tuongTac.autoClosed') : '';
  console.log(`\n[harness] ${t('runner', 'tuongTac.closed', { autoClosed: tuDongChu, cost: chuTien, item: maViec })}`);
}
