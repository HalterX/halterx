// Slices as data, and verification by risk (spec C6, aspect kiem_chung of section 7.3; added 06/12/2026).
//
// Before, a slice lived only in docs/kien-truc.md, in handoff names and in the `lat` field of a fix round: the harness did
// not know which slice had been through QA or the Reviewer, so every slice went through both (creature-hunter-x: the
// Reviewer ran 18 times for one work item). Now a work item may hold a slice table (`goi` in trang-thai.json):
//   { ma, tieu_de, ac, rui_ro_ke_hoach, trang_thai, commit_truoc, commit_sau, rui_ro, ly_do_rui_ro, qa, cham, … }
// and its build step goes slice by slice:
//   cho → (goi bat-dau) dang-xay → (goi xong: full gate green) cho-qa → (goi qa) [cho-cham → (goi cham)] xong
// The real risk of a slice is the higher of the Architect's plan and its diff (rui-ro.mjs). What it goes through after the
// Dev depends on the work item's kiem_chung:
//   day-du (level 1)       every slice: QA on its own, the Reviewer on its own
//   theo-rui-ro, low       QA measures 2 or 3 low slices together; the Reviewer only at the end of the work item
//   theo-rui-ro, medium    QA on its own; the Reviewer only at the end
//   theo-rui-ro, high      QA on its own, the Reviewer on its own (as before)
// The end of the work item does not change: QA re-runs the whole regression suite at HEAD, the Reviewer grades every
// criterion, the report runs the full gate. A work item without a slice table runs as before.
//
// Parallel runs in one working folder (batch 7a, 06/12/2026): the Reviewer only reads a slice's diff by its commits and
// writes danh-gia.json, so it may grade one slice while the Dev builds the next (viecGoiTiep's cung_luc). QA never runs
// next to the Dev: both write in the project. A slice the Reviewer sends back while the Dev is on another one waits in
// cho-sua, and the Dev takes it up again (goi bat-dau) before any new slice. Slices may be grouped into waves (dot), each
// accepted by the PO on its own report (lap-phieu.mjs --dot, viec.mjs nghiem-thu --dot).
//
// This file holds the rules only and writes nothing: it changes the work item object it is given, and viec.mjs reads git,
// runs the gate and writes the files (`viec.mjs goi them|bo|bat-dau|xong|qa|cham|xem`).
import { t } from '../lib/i18n.mjs';
import { MUC_RUI_RO } from './rui-ro.mjs';

/** States of a slice, in order. */
export const TRANG_THAI_GOI = ['cho', 'dang-xay', 'cho-sua', 'cho-qa', 'cho-cham', 'xong'];
/** At most this many low slices are measured by QA in one run. */
export const QA_GOP_TOI_DA = 3;
const T = (khoa, thamSo) => t('dieu-phoi', `goi.${khoa}`, thamSo);
const KY_HIEU = { cho: '·', 'dang-xay': '▶', 'cho-sua': '↺', 'cho-qa': 'Q', 'cho-cham': 'R', xong: '✓' };

/** The level a slice is handled at: the real one once the Dev has finished it, the planned one before. */
export const mucGoi = (g) => g.rui_ro ?? g.rui_ro_ke_hoach;

/** What a slice goes through after the Dev. qa: 'gop' (may be measured with other low slices) or 'tung-goi'; cham: the Reviewer grades it on its own. */
export function chuoiGoi(muc, kiemChung) {
  if (kiemChung !== 'theo-rui-ro') return { qa: 'tung-goi', cham: true };
  return { thap: { qa: 'gop', cham: false }, 'trung-binh': { qa: 'tung-goi', cham: false } }[muc] ?? { qa: 'tung-goi', cham: true };
}

const timGoi = (viec, ma) => {
  const g = (viec.goi ?? []).find((x) => x.ma === ma);
  if (!g) throw new Error(T('unknown', { slice: String(ma ?? ''), code: viec.ma, slices: (viec.goi ?? []).map((x) => x.ma).join(', ') || '—' }));
  return g;
};
const canTrangThai = (g, ...trangThai) => {
  if (!trangThai.includes(g.trang_thai)) throw new Error(T('wrongState', { slice: g.ma, state: g.trang_thai, needed: trangThai.join(', ') }));
};
/** The slice with this code, which must be in one of the given states. */
export function kiemGoi(viec, ma, ...trangThai) {
  const g = timGoi(viec, ma);
  canTrangThai(g, ...trangThai);
  return g;
}
const suKien = (viec, s) => {
  viec.su_kien = [...(viec.su_kien ?? []), s];
};
/** Fix rounds of a slice that were red since its last green one. */
const vongDoChuaXanh = (viec, ma) => {
  let so = 0;
  for (const s of viec.su_kien ?? []) if (s.loai === 'vong-sua' && s.lat === ma) so = s.ket_qua === 'xanh' ? 0 : so + 1;
  return so;
};
/**
 * Sends a slice back to the Dev: a red fix round is counted (auto-stop 2 reads it) and a new Dev run is needed. While the
 * Dev builds another slice (a parallel Reviewer), it waits in cho-sua: one slice is built at a time.
 */
function moLai(viec, g, luc, lyDo) {
  const dangXayKhac = (viec.goi ?? []).some((x) => x !== g && x.trang_thai === 'dang-xay');
  Object.assign(g, { trang_thai: dangXayKhac ? 'cho-sua' : 'dang-xay', mo_lai_luc: luc, ly_do_mo_lai: lyDo });
  suKien(viec, { loai: 'vong-sua', lat: g.ma, ket_qua: 'do', doi_cach: false, luc });
}

/** Whether the runner ran this role (an agent-xong event) at or after the time tu (C6-4, per slice). */
export const daChayTu = (viec, agent, tu = '') => (viec.su_kien ?? []).some((s) => s.loai === 'agent-xong' && s.agent === agent && String(s.luc ?? '') >= String(tu ?? ''));

/** From when a run of the role counts for the slice's next step: the Dev since it started or was sent back, QA since the gate went green or the Reviewer sent it back, the Reviewer since QA. */
export function chayTuKhi(g, agent) {
  const muon = (...x) => x.map((v) => String(v ?? '')).sort().at(-1);
  if (agent === 'dev') return muon(g.bat_dau_luc, g.mo_lai_luc);
  if (agent === 'qa') return muon(g.xong_luc, g.mo_qa_luc);
  return muon(g.qa?.luc);
}

/**
 * The next thing to do in the slice table: { vai: 'dev' | 'qa' | 'reviewer', lenh: 'bat-dau' | 'xong' | 'qa' | 'cham', goi: [codes] },
 * or null when there is no table or every slice is done. Slices go in their order, one Dev at a time. Order: the slice being
 * built, a slice sent back (cho-sua), the Reviewer, QA, a new slice. A low slice waiting for QA waits for up to 2 more low
 * slices, as long as the next slice is planned low as well.
 * cung_luc (present only when not empty): what may run at the same time as it in the same folder (batch 7a): the Reviewer
 * next to the Dev, never QA. Whether the PM runs both at once follows the parallel switch (song_song) and the runner's limit.
 */
export function viecGoiTiep(viec, kiemChung) {
  const chinh = viecChinh(viec, kiemChung);
  if (!chinh) return null;
  const ds = viec.goi;
  const cham = ds.find((g) => g.trang_thai === 'cho-cham');
  let cung = null;
  if (chinh.vai === 'dev' && cham) cung = { vai: 'reviewer', lenh: 'cham', goi: [cham.ma] };
  else if (chinh.vai === 'reviewer') {
    // What the Dev would do were the slices waiting for the Reviewer not there
    const devTiep = viecChinh({ ...viec, goi: ds.filter((g) => g.trang_thai !== 'cho-cham') }, kiemChung);
    if (devTiep?.vai === 'dev') cung = devTiep;
  }
  return cung ? { ...chinh, cung_luc: [cung] } : chinh;
}

function viecChinh(viec, kiemChung) {
  const ds = viec.goi ?? [];
  if (!ds.length) return null;
  const dang = ds.find((g) => g.trang_thai === 'dang-xay');
  if (dang) return { vai: 'dev', lenh: 'xong', goi: [dang.ma] };
  const sua = ds.find((g) => g.trang_thai === 'cho-sua');
  if (sua) return { vai: 'dev', lenh: 'bat-dau', goi: [sua.ma] };
  const cham = ds.find((g) => g.trang_thai === 'cho-cham');
  if (cham) return { vai: 'reviewer', lenh: 'cham', goi: [cham.ma] };
  const choQa = ds.filter((g) => g.trang_thai === 'cho-qa');
  const tung = choQa.find((g) => chuoiGoi(mucGoi(g), kiemChung).qa === 'tung-goi');
  if (tung) return { vai: 'qa', lenh: 'qa', goi: [tung.ma] };
  const gop = choQa.slice(0, QA_GOP_TOI_DA);
  const keTiep = ds.find((g) => g.trang_thai === 'cho');
  if (gop.length && (gop.length >= QA_GOP_TOI_DA || !keTiep || chuoiGoi(keTiep.rui_ro_ke_hoach, kiemChung).qa !== 'gop')) return { vai: 'qa', lenh: 'qa', goi: gop.map((g) => g.ma) };
  if (keTiep) return { vai: 'dev', lenh: 'bat-dau', goi: [keTiep.ma] };
  return null;
}

export const moiGoiXong = (viec) => (viec.goi ?? []).length > 0 && viec.goi.every((g) => g.trang_thai === 'xong');

/** Adds a slice from the architecture's slice list. ac: its criteria (codes of the work item's list when it has one); dot: its wave (1, 2, …), when the work is accepted in waves. */
export function themGoi(viec, { ma, ac = [], ruiRo, tieuDe = '', dot, luc }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/.test(ma ?? '')) throw new Error(T('badCode', { slice: String(ma ?? '') }));
  if ((viec.goi ?? []).some((g) => g.ma === ma)) throw new Error(T('exists', { slice: ma, code: viec.ma }));
  if (!MUC_RUI_RO.includes(ruiRo)) throw new Error(T('badRisk', { value: String(ruiRo ?? ''), levels: MUC_RUI_RO.join(', ') }));
  if (!ac.length) throw new Error(T('needsCriteria', { slice: ma }));
  const ngoai = (viec.ac ?? []).length ? ac.filter((m) => !viec.ac.includes(m)) : [];
  if (ngoai.length) throw new Error(T('criteriaNotInList', { codes: ngoai.join(', '), code: viec.ma }));
  if (dot !== undefined && dot !== null && !(Number.isInteger(dot) && dot >= 1)) throw new Error(T('badWave', { value: String(dot) }));
  if (dot && Object.hasOwn(viec.nghiem_thu_dot ?? {}, String(dot))) throw new Error(T('waveAccepted', { wave: dot, code: viec.ma }));
  viec.goi = [...(viec.goi ?? []), { ma, tieu_de: tieuDe, ac, rui_ro_ke_hoach: ruiRo, ...(dot ? { dot } : {}), trang_thai: 'cho', them_luc: luc }];
  return viec.goi.at(-1);
}

/** Removes a slice nobody has started (a slice list the Architect corrected). */
export function boGoi(viec, ma) {
  canTrangThai(timGoi(viec, ma), 'cho');
  viec.goi = viec.goi.filter((g) => g.ma !== ma);
}

/**
 * The Dev starts a slice, or takes up again a slice sent back (cho-sua): only the one viecGoiTiep names, as its main action
 * or next to the Reviewer. head: the commit the slice's diff starts from (a slice taken up again keeps its own).
 */
export function batDauGoi(viec, ma, { head, luc, kiemChung }) {
  const g = timGoi(viec, ma);
  canTrangThai(g, 'cho', 'cho-sua');
  const tiep = viecGoiTiep(viec, kiemChung);
  const duoc = [tiep, ...(tiep?.cung_luc ?? [])].some((x) => x?.lenh === 'bat-dau' && x.goi[0] === ma);
  if (!duoc) throw new Error(T('notNext', { slice: ma, next: tiep ? T(`next.${tiep.lenh}`, { slices: tiep.goi.join(', '), role: tiep.vai }) : '—' }));
  if (g.trang_thai === 'cho-sua') {
    // The Dev run for the fix counts from now (C6-4); the slice's diff still starts where it first started
    Object.assign(g, { trang_thai: 'dang-xay', mo_lai_luc: luc });
    suKien(viec, { loai: 'goi', goi: ma, buoc: 'bat-dau', lai: true, commit: head, luc });
    return g;
  }
  Object.assign(g, { trang_thai: 'dang-xay', commit_truoc: head, bat_dau_luc: luc });
  suKien(viec, { loai: 'goi', goi: ma, buoc: 'bat-dau', commit: head, luc });
  return g;
}

/**
 * The Dev has finished a slice and the full gate ran at head (cong: { xanh, giay }). ruiRo: mucRuiRoGoi of its diff.
 * Red gate: the slice stays with the Dev (a red round). Green: it waits for QA, with its real risk recorded.
 */
export function xongGoi(viec, ma, { cong, ruiRo, head, luc }) {
  const g = timGoi(viec, ma);
  canTrangThai(g, 'dang-xay');
  if (!cong.xanh) {
    moLai(viec, g, luc, T('why.gateRed'));
    suKien(viec, { loai: 'goi', goi: ma, buoc: 'xong', ket_qua: 'do', commit: head, giay: cong.giay, luc });
    return { ket_qua: 'do', goi: g };
  }
  Object.assign(g, { trang_thai: 'cho-qa', commit_sau: head, xong_luc: luc, rui_ro: ruiRo.muc, ly_do_rui_ro: ruiRo.ly_do, so_tep: ruiRo.so_tep, so_dong: ruiRo.so_dong });
  delete g.ly_do_mo_lai;
  if (vongDoChuaXanh(viec, ma)) suKien(viec, { loai: 'vong-sua', lat: ma, ket_qua: 'xanh', luc });
  suKien(viec, { loai: 'goi', goi: ma, buoc: 'xong', ket_qua: 'xanh', commit: head, giay: cong.giay, rui_ro: ruiRo.muc, luc });
  return { ket_qua: 'xanh', goi: g };
}

/** Results of a review file's or manifest's entries for some criteria: { dat, khongDat, chuaChung, thieu } (lists of codes). */
function ketQuaCho(ac, danhSach, truong) {
  const ra = { dat: [], khongDat: [], chuaChung: [], thieu: [] };
  for (const m of ac) {
    const kq = (Array.isArray(danhSach) ? danhSach : []).filter((x) => x?.ma === m).at(-1)?.[truong];
    ({ dat: ra.dat, 'chua-dat': ra.khongDat, 'chua-chung-minh': ra.chuaChung }[kq] ?? ra.thieu).push(m);
  }
  return ra;
}

/**
 * QA has measured one slice, or 2 or 3 low slices together (manifest: the work item's manifest.json). Every criterion of
 * the slices needs a result there; an unproven one is refused (QA runs again). A slice with a failed criterion goes back
 * to the Dev; the others go to the Reviewer (high, or level 1) or are done.
 */
export function qaGoi(viec, cacMa, { manifest, kiemChung, head, luc }) {
  const ds = cacMa.map((ma) => timGoi(viec, ma));
  for (const g of ds) canTrangThai(g, 'cho-qa');
  if (ds.length > 1 && (ds.length > QA_GOP_TOI_DA || ds.some((g) => chuoiGoi(mucGoi(g), kiemChung).qa !== 'gop'))) throw new Error(T('qaGroupRefused', { max: QA_GOP_TOI_DA }));
  const loi = [];
  const ket = new Map();
  for (const g of ds) {
    const kq = ketQuaCho(g.ac, manifest?.tieu_chi, 'ket_qua_tu_dong');
    if (kq.thieu.length) loi.push(T('qaMissing', { slice: g.ma, codes: kq.thieu.join(', ') }));
    if (kq.chuaChung.length) loi.push(T('qaUnproven', { slice: g.ma, codes: kq.chuaChung.join(', ') }));
    ket.set(g.ma, kq);
  }
  if (loi.length) throw new Error(T('refused', { errors: loi.join('\n  ') }));
  return ds.map((g) => {
    const { khongDat } = ket.get(g.ma);
    if (khongDat.length) moLai(viec, g, luc, T('why.qaFailed', { codes: khongDat.join(', ') }));
    else {
      Object.assign(g, { trang_thai: chuoiGoi(mucGoi(g), kiemChung).cham ? 'cho-cham' : 'xong', qa: { luc, commit: head, cung_lo: cacMa } });
      delete g.ly_do_mo_lai;
    }
    suKien(viec, { loai: 'goi', goi: g.ma, buoc: 'qa', ket_qua: khongDat.length ? 'chua-dat' : 'dat', tieu_chi_truot: khongDat, cung_lo: cacMa, luc });
    return { ma: g.ma, ket_qua: khongDat.length ? 'chua-dat' : 'dat', truot: khongDat, trang_thai: g.trang_thai };
  });
}

/**
 * The Reviewer has graded one slice (danhGia: danh-gia.json, the grades at its root). Every criterion of the slice needs a
 * grade. A failed criterion sends the slice back to the Dev; an unproven one (and none failed) back to QA; all Pass: done.
 */
export function chamGoi(viec, ma, { danhGia, luc }) {
  const g = timGoi(viec, ma);
  canTrangThai(g, 'cho-cham');
  const kq = ketQuaCho(g.ac, danhGia?.tieu_chi, 'ket_qua');
  if (kq.thieu.length) throw new Error(T('refused', { errors: T('reviewMissing', { slice: ma, codes: kq.thieu.join(', ') }) }));
  let ketQua = 'dat';
  if (kq.khongDat.length) {
    ketQua = 'chua-dat';
    moLai(viec, g, luc, T('why.reviewFailed', { codes: kq.khongDat.join(', ') }));
  } else if (kq.chuaChung.length) {
    ketQua = 'chua-chung-minh';
    // Back to QA: a new QA run is needed, made after this moment (C6-4)
    Object.assign(g, { trang_thai: 'cho-qa', mo_qa_luc: luc, ly_do_mo_lai: T('why.reviewUnproven', { codes: kq.chuaChung.join(', ') }) });
  } else Object.assign(g, { trang_thai: 'xong', cham: { luc, ket_qua: 'dat', muc_rui_ro: danhGia?.muc_rui_ro ?? null } });
  suKien(viec, { loai: 'goi', goi: ma, buoc: 'cham', ket_qua: ketQua, tieu_chi_truot: [...kq.khongDat, ...kq.chuaChung], luc });
  return { ma, ket_qua: ketQua, truot: [...kq.khongDat, ...kq.chuaChung], trang_thai: g.trang_thai };
}

/** One line per slice, for `goi xem`, `tiep` and the progress block. */
export function dongGoi(g, kiemChung) {
  const muc = mucGoi(g);
  const c = chuoiGoi(muc, kiemChung);
  const sau = [c.qa === 'gop' ? T('chain.qaGrouped') : T('chain.qaAlone'), ...(c.cham ? [T('chain.reviewer')] : [])].join(', ');
  const ruiRo = g.rui_ro ? (g.rui_ro !== g.rui_ro_ke_hoach ? T('riskRaised', { planned: g.rui_ro_ke_hoach, real: g.rui_ro }) : g.rui_ro) : T('riskPlanned', { level: g.rui_ro_ke_hoach });
  const dot = g.dot ? `${T('waveTag', { wave: g.dot })} ` : '';
  return `${KY_HIEU[g.trang_thai] ?? '?'} ${g.ma}${g.tieu_de ? ` ${g.tieu_de}` : ''} [${T(`state.${g.trang_thai}`)}] ${dot}${ruiRo}; ${g.ac.join(', ')}; ${sau}${g.ly_do_mo_lai ? ` (${g.ly_do_mo_lai})` : ''}`;
}

export function inBangGoi(viec, kiemChung) {
  const ds = viec.goi ?? [];
  if (!ds.length) return T('none', { code: viec.ma });
  const tiep = viecGoiTiep(viec, kiemChung);
  return [
    T('head', { code: viec.ma, count: ds.length, mode: kiemChung }),
    ...ds.map((g) => `  ${dongGoi(g, kiemChung)}`),
    tiep ? T('nextLine', { what: T(`next.${tiep.lenh}`, { slices: tiep.goi.join(', '), role: tiep.vai }) }) : T('allDone'),
    ...(tiep?.cung_luc ?? []).map((x) => T('alongside', { what: T(`next.${x.lenh}`, { slices: x.goi.join(', '), role: x.vai }) })),
  ].join('\n');
}

/** Waves of the slice table: { <n>: { goi: [codes], ac: [criteria], xong: every slice done } }, in order; empty without waves. */
export function cacDot(viec) {
  const ra = {};
  for (const g of viec.goi ?? []) {
    if (!g.dot) continue;
    const d = (ra[g.dot] ??= { goi: [], ac: [], xong: true });
    d.goi.push(g.ma);
    for (const m of g.ac) if (!d.ac.includes(m)) d.ac.push(m);
    if (g.trang_thai !== 'xong') d.xong = false;
  }
  return ra;
}
