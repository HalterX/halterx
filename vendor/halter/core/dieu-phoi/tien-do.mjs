#!/usr/bin/env node
// C6-2: generates the "generated status" part of the progress file handed over between sessions (e.g. Halter's docs/tien-do.md).
// Reads the work item status (.harness/viec/<ma>/trang-thai.json), the cost log (.harness/chi-phi.jsonl) and the
// agent-bat-dau / agent-xong events the runner writes; calls no AI and writes nothing into the project.
// Only what a machine can compute is generated. The judgement part (open issues, pitfalls, how to hand out work) is still
// written by the PO or the PM.
//
//   node core/dieu-phoi/tien-do.mjs --goc <du-an> [--ma VIEC-002]                 print to the screen
//   node core/dieu-phoi/tien-do.mjs --goc <du-an> [--ma …] --ghi docs/tien-do.md   replace the generated block in the file
//
// The generated block sits between the two marker lines BAT_DAU and KET_THUC. A file without a block gets it inserted right
// after the first level-1 heading. Content outside the block is kept byte for byte.
// Without --ma: work items with unfinished steps are printed in full; a work item with every step done takes a single line
// (the progress file keeps the current state and does not grow with the number of work items; check K13 sets a ceiling).
// To see a finished work item in full, pass --ma.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { agentDangDo, anhChuaXem, buocTiepTheo, docViec, kiemChungCua, moTaBuoc } from './viec.mjs';
import { dongGoi } from './goi.mjs';
import { docCauHinh, kiemTuDung } from './tu-dung.mjs';
import { t } from '../lib/i18n.mjs';

// The two marker lines are parsed by other code (check K13) and by existing projects' progress files: keep them byte-identical.
export const BAT_DAU = '<!-- tien-do:may-sinh:bat-dau (sinh bằng core/dieu-phoi/tien-do.mjs; đừng sửa tay trong khối này) -->';
export const KET_THUC = '<!-- tien-do:may-sinh:ket-thuc -->';
const KY_HIEU = { cho: '·', 'dang-lam': '▶', xong: '✓', 'bo-qua': '–', 'cho-nguoi': '⛳' };
const T = (key, params) => t('dieu-phoi', key, params);

function docChiPhi(goc) {
  const tep = join(goc, '.harness', 'chi-phi.jsonl');
  if (!existsSync(tep)) return [];
  return readFileSync(tep, 'utf8')
    .split('\n')
    .filter((d) => d.trim())
    .flatMap((d) => {
      try {
        return [JSON.parse(d)];
      } catch {
        return [];
      }
    });
}

/** Amount in USD with two decimals; the decimal separator comes from the catalog ("{whole}.{fraction} USD"). */
export const usd = (n) => {
  if (typeof n !== 'number') return '?';
  const [whole, fraction] = n.toFixed(2).split('.');
  return T('common.usd', { whole, fraction });
};

/** One readable line for an orchestration event. */
function moTaSuKien(s) {
  const { loai, luc, ...con } = s;
  if (loai === 'vong-sua') {
    return T('tienDo.eventSlice', { slice: con.lat, result: T(con.ket_qua === 'xanh' ? 'tienDo.green' : 'tienDo.red') }) + (con.doi_cach ? T('tienDo.approachChanged') : '');
  }
  if (loai === 'nguoi-xu-ly') return T('tienDo.eventCase', { case: con.truong_hop, note: con.ghi_chu ?? '' });
  if (loai === 'bat-dong') return `${con.ac ?? ''} ${con.mo_ta ?? ''}`.trim();
  // The PO's review of a provisional decision: its code, giu or lat, and what the PO decided instead
  if (loai === 'duyet-tam') return `${con.id ?? ''}: ${con.ket_qua ?? ''}${con.ly_do ? ` (${con.ly_do})` : ''}`;
  return con.noi_dung ?? con.mo_ta ?? con.ghi_chu ?? JSON.stringify(con);
}
const gio = (iso) => (iso ? new Date(iso).toLocaleString(T('common.locale'), { hour12: false }) : '?');
const catNgan = (s, toiDa) => {
  const gon = String(s ?? '').replace(/\s+/g, ' ').trim();
  return gon.length > toiDa ? `${gon.slice(0, toiDa - 1)}…` : gon;
};
// Markdown table cell: a | in the text breaks the table
const o = (s) => String(s ?? '').replace(/\|/g, '\\|');

/**
 * The latest run of each agent in a work item. The main source is the cost log (it also has runs from before the runner
 * learned to write agent-xong); commits and the summary come from the agent-xong event with the matching log file.
 */
export function lanChayGanNhat(viec, chiPhi) {
  const xongTheoNhatKy = new Map((viec.su_kien ?? []).filter((s) => s.loai === 'agent-xong').map((s) => [s.nhat_ky, s]));
  const theoAgent = new Map();
  for (const d of chiPhi.filter((x) => x.ma_viec === viec.ma)) theoAgent.set(d.agent, d);
  return [...theoAgent.values()]
    .sort((a, b) => String(b.thoi_diem).localeCompare(String(a.thoi_diem)))
    .map((d) => ({ ...d, su_kien: xongTheoNhatKy.get(d.nhat_ky) ?? null }));
}

export { agentDangDo };

/** Markdown block for one work item. */
export function khoiViec(goc, ma, { bayGio = new Date() } = {}) {
  const viec = docViec(goc, ma);
  const chiPhi = docChiPhi(goc);
  const cuaViec = chiPhi.filter((d) => d.ma_viec === ma);
  const tong = cuaViec.filter((d) => typeof d.chi_phi_usd === 'number').reduce((s, d) => s + d.chi_phi_usd, 0);
  const dong = [T('tienDo.heading', { code: viec.ma, title: viec.tieu_de, lane: viec.lan }), ''];

  dong.push(T('tienDo.steps'));
  for (const b of viec.cac_buoc) dong.push(`- ${KY_HIEU[b.trang_thai] ?? '?'} ${moTaBuoc(b)} (${b.agent})${b.ghi_chu ? `: ${catNgan(b.ghi_chu, 300)}` : ''}`);
  // The slice table (goi.mjs), one line per slice: state, risk, criteria, what it goes through
  if (viec.goi?.length) {
    const kiemChung = kiemChungCua(goc, viec);
    dong.push('', T('tienDo.slices', { mode: kiemChung }));
    for (const g of viec.goi) dong.push(`- ${catNgan(dongGoi(g, kiemChung), 300)}`);
  }

  const tiep = buocTiepTheo(viec);
  const dung = tiep ? kiemTuDung(viec, { cauHinh: docCauHinh(goc), chiPhiUsd: tong, bayGio }) : [];
  dong.push('');
  if (!tiep) dong.push(T('tienDo.nextAllDone'));
  else if (dung.length) {
    dong.push(T('tienDo.nextStop', { step: tiep.ten }));
    for (const d of dung) dong.push(`- (${d.truong_hop}) ${d.ten}: ${catNgan(d.ly_do.join('; '), 600)}`);
  } else dong.push(T('tienDo.next', { step: moTaBuoc(tiep), agent: tiep.agent, checkpoint: tiep.diem_dung ? ` (${tiep.diem_dung})` : '' }));

  const dangDo = agentDangDo(viec);
  if (dangDo.length) {
    dong.push('', T('tienDo.unfinishedAgents'));
    for (const s of dangDo) dong.push(T('tienDo.unfinishedAgent', { agent: s.agent, time: gio(s.luc), log: s.nhat_ky }));
  }

  const chuaXem = anhChuaXem(goc, viec);
  if (chuaXem.length) dong.push('', T('tienDo.unviewedImages', { count: chuaXem.length, example: chuaXem[0] }));

  const lan = lanChayGanNhat(viec, chiPhi);
  dong.push('', T('tienDo.cost', { usd: usd(tong), count: cuaViec.length }));
  if (lan.length) {
    dong.push('', T('tienDo.lastRuns'), '', T('tienDo.tableHeader'), '|---|---|---|---|---|---|');
    for (const d of lan) {
      const sk = d.su_kien;
      const commit = sk ? (sk.commit_moi?.length ? sk.commit_moi.map((c) => c.split(' ')[0]).join(', ') : T('tienDo.noCommits')) : T('tienDo.notRecorded');
      dong.push(`| ${o(d.agent)} | ${gio(d.thoi_diem)} | ${o(d.ket_thuc)} | ${usd(d.chi_phi_usd)} | ${o(commit)} | ${o(sk ? catNgan(sk.tom_tat, 160) : T('tienDo.notRecorded'))} |`);
    }
  }

  const ganDay = (viec.su_kien ?? []).filter((s) => !s.loai.startsWith('agent-')).slice(-5);
  if (ganDay.length) {
    dong.push('', T('tienDo.recentEvents'));
    for (const s of ganDay) dong.push(`- ${gio(s.luc)} · ${s.loai}: ${catNgan(moTaSuKien(s), 200)}`);
  }
  return dong.join('\n');
}

const KET_LUAN = { 'chap-nhan': 'tienDo.accepted', 'tu-choi': 'tienDo.rejected' };

/** One line for a work item with every step done: enough to know it is closed and find its report, without retelling its history. */
export function dongViecXong(goc, ma) {
  const viec = docViec(goc, ma);
  const cuaViec = docChiPhi(goc).filter((d) => d.ma_viec === ma);
  const tong = cuaViec.filter((d) => typeof d.chi_phi_usd === 'number').reduce((s, d) => s + d.chi_phi_usd, 0);
  const nt = viec.nghiem_thu;
  const ketLuan = nt ? `${KET_LUAN[nt.ket_luan] ? T(KET_LUAN[nt.ket_luan]) : nt.ket_luan}${nt.gioi_han ? T('tienDo.withLimitations') : ''}` : T('tienDo.noAcceptance');
  const phieu = `.harness/viec/${ma}/phieu.html`;
  const coPhieu = existsSync(join(goc, phieu));
  return T('tienDo.doneLine', {
    code: viec.ma,
    title: viec.tieu_de,
    lane: viec.lan,
    verdict: ketLuan,
    usd: usd(tong),
    count: cuaViec.length,
    report: coPhieu ? T('tienDo.reportLink', { path: phieu }) : '',
  });
}

/** The whole generated block (including the two marker lines) for one or every work item of the project. */
export function sinhKhoi(goc, { ma, bayGio = new Date() } = {}) {
  const thuMuc = join(goc, '.harness', 'viec');
  const tieuDe = T('tienDo.title', { project: basename(resolve(goc)), time: gio(bayGio.toISOString()) });
  if (ma) return [BAT_DAU, tieuDe, '', khoiViec(goc, ma, { bayGio }), KET_THUC].join('\n');

  const danhSach = existsSync(thuMuc) ? readdirSync(thuMuc).filter((m) => existsSync(join(thuMuc, m, 'trang-thai.json'))).sort() : [];
  const dangMo = danhSach.filter((m) => buocTiepTheo(docViec(goc, m)));
  const daXong = danhSach.filter((m) => !dangMo.includes(m));
  const phan = dangMo.map((m) => khoiViec(goc, m, { bayGio }));
  if (daXong.length) {
    phan.push([T('tienDo.doneItems'), '', ...daXong.map((m) => dongViecXong(goc, m))].join('\n'));
  }
  const than = phan.length ? phan.join('\n\n') : T('tienDo.noItems');
  return [BAT_DAU, tieuDe, '', than, KET_THUC].join('\n');
}

/** Replaces the generated block in the file content; without a block, inserts it after the first level-1 heading (or at the top of the file). */
export function thayKhoi(noiDung, khoi) {
  const a = noiDung.indexOf(BAT_DAU);
  const b = noiDung.indexOf(KET_THUC);
  if (a >= 0 && b > a) return noiDung.slice(0, a) + khoi + noiDung.slice(b + KET_THUC.length);
  if (a >= 0 || b >= 0) throw new Error(T('tienDo.unpairedMarkers'));
  const dong = noiDung.split('\n');
  const i = dong.findIndex((d) => /^# /.test(d));
  if (i < 0) return `${khoi}\n\n${noiDung}`;
  return [...dong.slice(0, i + 1), '', khoi, ...dong.slice(i + 1)].join('\n');
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    const goc = resolve(giaTri(args, '--goc') ?? process.cwd());
    const khoi = sinhKhoi(goc, { ma: giaTri(args, '--ma') });
    const tep = giaTri(args, '--ghi');
    if (tep) {
      const cu = existsSync(tep) ? readFileSync(tep, 'utf8') : '';
      writeFileSync(tep, thayKhoi(cu, khoi));
      console.log(T('tienDo.updated', { file: tep }));
    } else console.log(khoi);
  } catch (e) {
    console.error(T('common.error', { message: e.message }));
    process.exit(1);
  }
}
