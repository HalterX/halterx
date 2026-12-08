#!/usr/bin/env node
// Watches agents running through the runner: which agent, how long it has run, what it just did, its latest message.
// Reads the live logs that core/runner/chay-agent.mjs writes in .harness/nhat-ky-agent/ (read only, changes nothing).
// Spec: C6 (orchestration), "Built" section step 4.4.
//
// Usage:
//   node core/dieu-phoi/theo-doi.mjs [--goc <project dir>] [--viec VIEC-002] [--so 10] [--gan-day 1] [--theo]
//     --goc      project directory that has .harness/ (default: the current directory)
//     --viec     only show the runs of one work item
//     --so       number of most recent actions to print (default 10)
//     --gan-day  when no agent is running, how many recent runs to print (default 1)
//     --theo     refresh every 3 seconds until Ctrl+C is pressed
//
// Privacy: paths inside the user's home directory are shortened to "~", paths inside the project are printed relative;
// only the tool name and a short description of the command are printed, never the tool's output.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { t } from '../lib/i18n.mjs';

export const THU_MUC_NHAT_KY = join('.harness', 'nhat-ky-agent');

const T = (key, params) => t('dieu-phoi', key, params);

/** Catalog key (theoDoi.tool.<key>) of the readable name of each tool. */
const KHOA_CONG_CU = {
  Read: 'read',
  Write: 'write',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  PowerShell: 'run',
  Grep: 'searchText',
  Glob: 'findFiles',
  TodoWrite: 'todo',
  Task: 'subagent',
  Agent: 'subagent',
  WebFetch: 'readWeb',
  WebSearch: 'searchWeb',
};
const tenCongCu = (ten) => (KHOA_CONG_CU[ten] ? T(`theoDoi.tool.${KHOA_CONG_CU[ten]}`) : ten);

/** Reads the JSON lines of a log file; skips the last line if it is still being written. */
export function docDong(noiDung) {
  const kq = [];
  for (const d of String(noiDung ?? '').split('\n')) {
    const s = d.trim();
    if (!s) continue;
    try {
      kq.push(JSON.parse(s));
    } catch {
      /* line still being written, or broken */
    }
  }
  return kq;
}

/** Shortens paths: relative inside the project, "~" inside the user's home directory. Applies to whole command strings too. */
export function rutGon(chuoi, { goc, nha = homedir() } = {}) {
  let s = String(chuoi ?? '');
  const thay = (tu, sang) => {
    if (!tu) return;
    for (const bien of new Set([tu, tu.replace(/\\/g, '/'), tu.replace(/\//g, '\\')])) {
      const mau = new RegExp(bien.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[\\\\/]|\\b)', 'gi');
      s = s.replace(mau, sang);
    }
  };
  if (goc) thay(resolve(goc), '');
  thay(nha, '~/');
  // Other users' home directories (C:\Users\<name>) do not print the name either
  s = s.replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"']+[\\/]?/gi, '~/');
  return s;
}

function moTaThaoTac(ten, input = {}, boiCanh) {
  const g = (x) => rutGon(x, boiCanh).replace(/\s+/g, ' ').trim();
  let mo;
  if (ten === 'Bash' || ten === 'PowerShell') {
    const lenh = g(input.command ?? '');
    mo = input.description ? `${g(input.description)} (${lenh.slice(0, 70)}${lenh.length > 70 ? '…' : ''})` : lenh;
  } else if (input.file_path || input.notebook_path) mo = g(input.file_path ?? input.notebook_path);
  else if (ten === 'Grep') mo = `"${g(input.pattern ?? '')}"${input.path ? T('theoDoi.grepIn', { path: g(input.path) }) : ''}`;
  else if (ten === 'Glob') mo = g(input.pattern ?? '');
  else if (input.description) mo = g(input.description);
  else if (input.url) mo = g(input.url);
  else mo = '';
  return mo.length > 140 ? `${mo.slice(0, 139)}…` : mo;
}

/** Is the runner process still alive (process.kill with signal 0 only checks, it does not kill). */
export function conSong(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/**
 * Summarises one run from its log lines.
 * trang_thai: dang-chay | xong | loi | dung-giua-chung
 */
export function tomTatLanChay(dong, { goc, nha, kiemSong = conSong } = {}) {
  const dau = dong.find((d) => d.type === 'harness_bat_dau') ?? {};
  const cuoi = dong.findLast((d) => d.type === 'harness_ket_thuc') ?? null;
  const ketQua = dong.findLast((d) => d.type === 'result') ?? null;
  const init = dong.find((d) => d.type === 'system' && d.subtype === 'init');
  const boiCanh = { goc, nha };
  const thaoTac = [];
  const loiTheoId = new Set();
  // The real claude splits one reply turn into several events (one per content block, same message.id):
  // count turns and tokens per id, not per event
  const tokenTheoLuot = new Map();
  let loiNhanCuoi = null;
  for (const [i, d] of dong.entries()) {
    const noiDung = d.message?.content;
    if (d.type === 'assistant' && Array.isArray(noiDung)) {
      tokenTheoLuot.set(d.message.id ?? `su-kien-${i}`, d.message.usage?.output_tokens ?? 0);
      for (const k of noiDung) {
        if (k.type === 'tool_use') thaoTac.push({ id: k.id, cong_cu: k.name, ten: tenCongCu(k.name), mo_ta: moTaThaoTac(k.name, k.input, boiCanh) });
        else if (k.type === 'text' && k.text?.trim()) loiNhanCuoi = k.text.trim();
      }
    } else if (d.type === 'user' && Array.isArray(noiDung)) {
      for (const k of noiDung) if (k.type === 'tool_result' && k.is_error) loiTheoId.add(k.tool_use_id);
    }
  }
  for (const t of thaoTac) t.loi = loiTheoId.has(t.id);
  const soLuot = tokenTheoLuot.size;
  const tokenRa = [...tokenTheoLuot.values()].reduce((a, b) => a + b, 0);

  let trangThai;
  if (cuoi) trangThai = ketQua && !ketQua.is_error && cuoi.exit === 0 ? 'xong' : 'loi';
  else trangThai = kiemSong(dau.pid_runner) ? 'dang-chay' : 'dung-giua-chung';

  return {
    agent: dau.agent ?? '?',
    ma_viec: dau.ma_viec ?? '?',
    model: dau.model ?? init?.model ?? null,
    bat_dau: dau.luc ?? null,
    ket_thuc_luc: cuoi?.luc ?? null,
    trang_thai: trangThai,
    so_luot: soLuot,
    token_ra: tokenRa,
    thao_tac: thaoTac,
    so_loi_cong_cu: thaoTac.filter((t) => t.loi).length,
    loi_nhan_cuoi: loiNhanCuoi ? rutGon(loiNhanCuoi, boiCanh) : null,
    chi_phi_usd: typeof ketQua?.total_cost_usd === 'number' ? ketQua.total_cost_usd : null,
    loi_cuoi: cuoi?.stderr_cuoi ? rutGon(cuoi.stderr_cuoi, boiCanh).split('\n').slice(-3).join(' / ') : null,
  };
}

export function dinhDangThoiLuong(ms) {
  if (!(ms >= 0)) return '?';
  const giay = Math.round(ms / 1000);
  const gio = Math.floor(giay / 3600);
  const phut = Math.floor((giay % 3600) / 60);
  const g = giay % 60;
  if (gio) return T('theoDoi.hoursMinutes', { hours: gio, minutes: phut });
  if (phut) return T('theoDoi.minutesSeconds', { minutes: phut, seconds: g });
  return T('theoDoi.seconds', { seconds: g });
}

const gioPhut = (iso) => (iso ? new Date(iso).toLocaleTimeString(T('common.locale'), { hour: '2-digit', minute: '2-digit' }) : '?');
const KHOA_NHAN = { 'dang-chay': 'running', xong: 'done', loi: 'error', 'dung-giua-chung': 'stoppedMidway' };
/** Amount in USD with two decimals; the decimal separator comes from the catalog. */
const usd = (n) => {
  const [whole, fraction] = n.toFixed(2).split('.');
  return T('common.usd', { whole, fraction });
};

/** Prints one run as text lines for a person to read. */
export function dinhDang(t, { soThaoTac = 10, bayGio = Date.now(), hoatDongCuoi = null } = {}) {
  const ra = [];
  const den = t.trang_thai === 'dang-chay' ? bayGio : t.ket_thuc_luc ? Date.parse(t.ket_thuc_luc) : hoatDongCuoi ?? bayGio;
  const daChay = t.bat_dau ? dinhDangThoiLuong(den - Date.parse(t.bat_dau)) : '?';
  let dau = T('theoDoi.head', { status: T(`theoDoi.status.${KHOA_NHAN[t.trang_thai]}`), agent: t.agent.toUpperCase(), code: t.ma_viec, elapsed: daChay, time: gioPhut(t.bat_dau) });
  if (t.trang_thai === 'dang-chay' && hoatDongCuoi) dau += T('theoDoi.lastActivity', { ago: dinhDangThoiLuong(bayGio - hoatDongCuoi) });
  dau += ')';
  if (t.chi_phi_usd != null) dau += ` · ${usd(t.chi_phi_usd)}`;
  ra.push(dau);
  const phu = [T('theoDoi.turns', { count: t.so_luot }), T('theoDoi.actions', { count: t.thao_tac.length })];
  if (t.so_loi_cong_cu) phu.push(T('theoDoi.rejected', { count: t.so_loi_cong_cu }));
  if (t.token_ra) phu.push(T('theoDoi.tokens', { count: t.token_ra.toLocaleString(T('common.locale')) }));
  if (t.model) phu.push(T('theoDoi.model', { model: t.model }));
  ra.push(`  ${phu.join(' · ')}`);
  if (t.trang_thai === 'dang-chay') ra.push(T('theoDoi.costUnknown'));
  if (t.loi_nhan_cuoi) {
    const ln = t.loi_nhan_cuoi.replace(/\s+/g, ' ');
    ra.push(T('theoDoi.lastMessage', { text: ln.length > 300 ? `${ln.slice(0, 299)}…` : ln }));
  }
  if (t.loi_cuoi && t.trang_thai !== 'xong') ra.push(T('theoDoi.lastError', { error: t.loi_cuoi }));
  const gan = t.thao_tac.slice(-soThaoTac);
  if (gan.length) {
    ra.push(T('theoDoi.recentActions', { count: gan.length }));
    const batDauSo = t.thao_tac.length - gan.length + 1;
    gan.forEach((x, i) => ra.push(`    ${String(batDauSo + i).padStart(4)}. ${x.ten}${x.loi ? T('theoDoi.rejectedTag') : ''}: ${x.mo_ta}`));
  }
  return ra.join('\n');
}

/** List of log files (newest first), filtered by work item code if given. */
export function lietKeNhatKy(goc, { viec = null } = {}) {
  const thuMuc = join(goc, THU_MUC_NHAT_KY);
  if (!existsSync(thuMuc)) return [];
  return readdirSync(thuMuc)
    .filter((t) => t.endsWith('.jsonl'))
    .sort()
    .reverse()
    .map((t) => join(thuMuc, t))
    .filter((tep) => {
      if (!viec) return true;
      const dau = docDong(readFileSync(tep, 'utf8').split('\n', 1)[0])[0];
      return dau?.ma_viec === viec;
    });
}

/** The full report: every running run; if none, the few most recent runs. */
export function baoCao(goc, { viec = null, soThaoTac = 10, ganDay = 1, bayGio = Date.now(), nha, kiemSong } = {}) {
  const cacTep = lietKeNhatKy(goc, { viec });
  if (!cacTep.length) {
    return T('theoDoi.noLogs', { dir: THU_MUC_NHAT_KY, forItem: viec ? T('theoDoi.forItem', { code: viec }) : '' });
  }
  const lanChay = cacTep.map((tep) => ({
    tep,
    t: tomTatLanChay(docDong(readFileSync(tep, 'utf8')), { goc, nha, kiemSong }),
    hoatDongCuoi: statSync(tep).mtimeMs,
  }));
  const dangChay = lanChay.filter((x) => x.t.trang_thai === 'dang-chay');
  const chon = dangChay.length ? dangChay : lanChay.slice(0, ganDay);
  const tieuDe = dangChay.length
    ? T('theoDoi.running', { count: dangChay.length })
    : T('theoDoi.noneRunning', { which: chon.length === 1 ? T('theoDoi.latestRun') : T('theoDoi.latestRuns', { count: chon.length }) });
  return [tieuDe, '', ...chon.map((x) => dinhDang(x.t, { soThaoTac, bayGio, hoatDongCuoi: x.hoatDongCuoi }) + '\n')].join('\n').trimEnd();
}

function giaTri(args, co, macDinh = null) {
  const i = args.indexOf(co);
  return i >= 0 && args[i + 1] != null ? args[i + 1] : macDinh;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const gocArg = giaTri(args, '--goc', process.cwd());
  const goc = isAbsolute(gocArg) ? gocArg : resolve(process.cwd(), gocArg);
  const tuyChon = {
    viec: giaTri(args, '--viec'),
    soThaoTac: Number(giaTri(args, '--so', '10')) || 10,
    ganDay: Number(giaTri(args, '--gan-day', '1')) || 1,
  };
  const in1 = () => `${baoCao(goc, { ...tuyChon, bayGio: Date.now() })}\n`;
  if (!args.includes('--theo')) {
    process.stdout.write(in1());
  } else {
    const ve = () => process.stdout.write(`\x1b[2J\x1b[H${in1()}\n${T('theoDoi.refreshing', { project: relative(process.cwd(), goc) || '.' })}\n`);
    ve();
    setInterval(ve, 3000);
  }
}
