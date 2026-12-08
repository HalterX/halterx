// C6 full version: the 5 auto-stop cases that call the PO (spec section 5, C6). Pure function: computed from the work item's
// status, the config and the cost, writes nothing. Agents record events in trang-thai.json (field su_kien) through
// `viec.mjs su-kien`; the `viec.mjs tiep` command calls this function before handing out the next step.
//
// Events (each event has loai and luc):
//   cau-hoi        { id, noi_dung, thu_nghiem_duoc, … }   an agent needs a product decision. With tam: true it is a provisional
//                                                   decision and does not stop (quyet-dinh-tam.mjs lists the other fields)
//   vong-sua       { lat, ket_qua: do|xanh, doi_cach } result of one fix round of a slice
//   can-tai-nguyen { mo_ta }                        needs an account, a key, payment, or touching a real system
//   bat-dong       { ac, mo_ta }                    the Dev Agent disagrees with the Reviewer Agent's verdict
//   nguoi-xu-ly    { truong_hop: 1..5, ghi_chu }    the PO has handled that case; events before it no longer count
//                                                   (case 1 with id: the PO answered that question only)
//   duyet-tam      { id, ket_qua: giu|lat, ly_do }  the PO reviewed a provisional decision
//   dac-ta-dong-bo { ghi_chu }                      the BA folded the decisions so far into the spec
//   agent-bat-dau  { agent, model, nhat_ky, commit_truoc }            written by the runner when an agent starts
//   agent-xong     { agent, ok, ket_thuc, chi_phi_usd, thoi_gian_phut, commit_truoc, commit_sau, commit_moi, tom_tat, nhat_ky }
//                                                   written by the runner when an agent finishes (C6-2: a lost orchestrator session still knows which agent finished)
//   cong-kiem      { commit, ket_qua, xanh, giay, do_xanh, sang }   the fast lane's machine check (lan-nhanh.mjs)
//   leo-thang      { tu, ly_do }                     a fast-lane work item went to the full chain
//   soat-sau       { ket_qua: dat|truot, tieu_chi_truot, xanh_gia, cung_lo }   the review afterwards of a fast-lane work item
//   goi            { goi, buoc: bat-dau|xong|qa|cham, ket_qua, … }   a step of a slice in the slice table (goi.mjs); a red
//                                                   gate or a failed QA or Reviewer result also records a red vong-sua of that slice
//                                                   (the last four are written by the harness only; `su-kien` refuses them)
//   toi-diem-dung  { buoc, diem_dung }               `tiep` handed out a step that stops at a checkpoint; written once per step
//                                                   and by the harness only (the board measures the PO's wait from it, batch 8)
//   khoa-git       { tuoi_phut, tep }               the PM removed an abandoned .git/index.lock (khoa-git.mjs --xoa); harness only
// The agent-… types, duyet-tam, dac-ta-dong-bo, the fast-lane types, goi, toi-diem-dung and khoa-git are only a trace; they never fire an auto-stop case.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '../lib/i18n.mjs';

export const LOAI_SU_KIEN = ['cau-hoi', 'vong-sua', 'can-tai-nguyen', 'bat-dong', 'nguoi-xu-ly', 'duyet-tam', 'dac-ta-dong-bo', 'agent-bat-dau', 'agent-xong', 'agent-xong-luot', 'nguoi-nhan', 'cong-kiem', 'leo-thang', 'soat-sau', 'goi', 'toi-diem-dung', 'khoa-git'];
/** Name of each auto-stop case, in the active language (read lazily from the catalog). */
export const TRUONG_HOP = {};
for (const th of [1, 2, 3, 4, 5]) Object.defineProperty(TRUONG_HOP, th, { enumerable: true, get: () => t('dieu-phoi', `tuDung.case${th}`) });

/** Events of type `loai` that happened after the last time the PO handled case `th`. */
function sauLanXuLy(suKien, loai, th) {
  let batDau = 0;
  suKien.forEach((s, i) => {
    if (s.loai === 'nguoi-xu-ly' && Number(s.truong_hop) === th) batDau = i + 1;
  });
  return suKien.slice(batDau).filter((s) => s.loai === loai);
}

/** Does the later event x answer question cauHoi? A nguoi-xu-ly of case 1: without id it answers every earlier question, with id that one only. */
export const cauHoiDaTraLoi = (cauHoi, x) => x.loai === 'nguoi-xu-ly' && Number(x.truong_hop) === 1 && (x.id == null || x.id === cauHoi.id);

/** Questions that stop the work item: no experiment can answer them, they are not provisional, and the PO has not answered. */
export function cauHoiChoNguoi(suKien) {
  return suKien.filter((s, i) => s.loai === 'cau-hoi' && s.thu_nghiem_duoc !== true && s.tam !== true && !suKien.some((x, j) => j > i && cauHoiDaTraLoi(s, x)));
}

/** One line for a waiting question: its code, the agent's proposal and why it could not follow the proposal, when recorded. */
function dongCauHoi(s) {
  return (
    (s.id ? `${s.id}: ` : '') +
    String(s.noi_dung ?? '') +
    (s.de_xuat ? t('dieu-phoi', 'tuDung.questionProposal', { proposal: s.de_xuat }) : '') +
    (s.dung_vi?.length ? t('dieu-phoi', 'tuDung.questionWhy', { reasons: s.dung_vi.join('; ') }) : '')
  );
}

/**
 * Returns the auto-stop cases that are active: [{ truong_hop, ten, ly_do }]. Empty means it may carry on.
 * cauHinh: .harness/config.json (reads tran_ngan_sach_usd, tran_thoi_gian_phut; null = no ceiling, D10).
 */
export function kiemTuDung(viec, { cauHinh = {}, chiPhiUsd = 0, bayGio = new Date() } = {}) {
  const sk = viec.su_kien ?? [];
  const dung = [];
  const them = (th, lyDo) => dung.push({ truong_hop: th, ten: TRUONG_HOP[th], ly_do: lyDo });

  // 1. A product question no experiment can answer (if it can be tried, the agent tries it instead of calling the PO),
  //    unless it was recorded as a provisional decision
  const cauHoi = cauHoiChoNguoi(sk);
  if (cauHoi.length) them(1, cauHoi.map(dongCauHoi));

  // 2. Counted per slice, from the latest green: ≥ 2 ordinary red fix rounds and ≥ 1 red round after changing the approach
  const theoLat = new Map();
  for (const s of sauLanXuLy(sk, 'vong-sua', 2)) {
    if (s.ket_qua === 'xanh') theoLat.set(s.lat, []);
    else theoLat.set(s.lat, [...(theoLat.get(s.lat) ?? []), s]);
  }
  for (const [lat, do_] of theoLat) {
    const thuong = do_.filter((s) => !s.doi_cach).length;
    const doiCach = do_.filter((s) => s.doi_cach).length;
    if (thuong >= 2 && doiCach >= 1) them(2, [t('dieu-phoi', 'tuDung.sliceStillRed', { slice: lat, rounds: thuong, changes: doiCach })]);
  }

  // 3. Needs real resources
  const taiNguyen = sauLanXuLy(sk, 'can-tai-nguyen', 3);
  if (taiNguyen.length) them(3, taiNguyen.map((s) => s.mo_ta));

  // 4. Ceiling (only when the PO set one)
  const lyDoTran = [];
  const tranUsd = cauHinh.tran_ngan_sach_usd;
  if (typeof tranUsd === 'number' && chiPhiUsd >= tranUsd) lyDoTran.push(t('dieu-phoi', 'tuDung.costCeiling', { spent: chiPhiUsd.toFixed(2), ceiling: tranUsd }));
  const tranPhut = cauHinh.tran_thoi_gian_phut;
  if (typeof tranPhut === 'number' && viec.tao_luc) {
    const phut = (new Date(bayGio) - new Date(viec.tao_luc)) / 60000;
    if (phut >= tranPhut) lyDoTran.push(t('dieu-phoi', 'tuDung.timeCeiling', { minutes: Math.round(phut), ceiling: tranPhut }));
  }
  if (lyDoTran.length) them(4, lyDoTran);

  // 5. Dev and Reviewer disagree more than 2 times
  const batDong = sauLanXuLy(sk, 'bat-dong', 5);
  if (batDong.length > 2) them(5, [t('dieu-phoi', 'tuDung.disagreements', { count: batDong.length, criteria: batDong.map((s) => s.ac).filter(Boolean).join(', ') })]);

  return dung;
}

/** Total cost of a work item in the runner's cost log. */
export function chiPhiCuaViec(goc, ma) {
  const tep = join(goc, '.harness', 'chi-phi.jsonl');
  if (!existsSync(tep)) return 0;
  return readFileSync(tep, 'utf8')
    .split('\n')
    .filter((d) => d.trim())
    .map((d) => JSON.parse(d))
    .filter((d) => d.ma_viec === ma && typeof d.chi_phi_usd === 'number')
    .reduce((tong, d) => tong + d.chi_phi_usd, 0);
}

/**
 * The project's config. When the harness has lowered aspects of autonomy (ha-muc.mjs), the lowering rides along as the
 * property tu_chu_ha, which is not enumerable: JSON.stringify leaves it out, so nothing writes it back into config.json.
 */
export function docCauHinh(goc) {
  const tep = join(goc, '.harness', 'config.json');
  const cauHinh = existsSync(tep) ? JSON.parse(readFileSync(tep, 'utf8')) : {};
  const ha = docHaMuc(goc);
  if (ha && cauHinh && typeof cauHinh === 'object') Object.defineProperty(cauHinh, 'tu_chu_ha', { value: ha, enumerable: false });
  return cauHinh;
}

/** The lowering log: append-only (K6 always guards it), only a person deletes it (the hook refuses an agent). */
export const TEP_HA = '.harness/tu-chu-ha.jsonl';

/**
 * Reads the lowering log of a project: null without one, otherwise { mat: { <aspect>: [{ luc, ly_do, nguon }] }, hong }.
 * One JSON line per lowered aspect: { luc, mat, ly_do, nguon }. A line that cannot be read, or that names something other
 * than an aspect, makes hong true, and then every aspect is held at its first value (unknown never means more autonomy).
 * The aspect names are checked by docTuChu, which knows them; this file only reads.
 */
export function docHaMuc(goc) {
  const tep = join(goc, TEP_HA);
  if (!existsSync(tep)) return null;
  const mat = {};
  let hong = false;
  for (const dong of readFileSync(tep, 'utf8').split('\n')) {
    if (!dong.trim()) continue;
    try {
      const d = JSON.parse(dong);
      if (typeof d?.mat !== 'string' || !d.mat) throw new Error('no aspect');
      (mat[d.mat] ??= []).push({ luc: d.luc ?? null, ly_do: String(d.ly_do ?? ''), nguon: String(d.nguon ?? '') });
    } catch {
      hong = true;
    }
  }
  return { mat, hong };
}
