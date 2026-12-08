// When an aspect of autonomy has earned its second value (spec 7.3, D17; batch 8, added 06/12/2026). Raising is decided on
// the work done, not on the weeks gone by. This file only reads and only advises: the PO edits .harness/config.json by hand.
// Reached through `node core/dieu-phoi/tu-chu.mjs --goc <project> --danh-gia [--json]` (or this file with the same flags).
//
//   kien_truc  -> tu-duyet       the last 5 Checkpoint 2s passed without the PO editing (no correcting lesson at them)
//   cau_hoi    -> theo-de-xuat   the PO followed the agent's proposal in at least 80% of the last 20 questions decided
//   lan_nhanh  -> tu-hoan-thanh  the last 5 fast-lane work items (lanes sua-loi, chinh-nho) accepted without edits or false green
//   kiem_chung -> theo-rui-ro    agreement with the Reviewer at least 95% over at least 50 criteria, and no false green in
//                                the last 10 accepted work items
//   bai_hoc, song_song           no measured condition: the PO decides
// A false green: the PO refused the acceptance, graded a criterion other than dat, or raised a bug lesson at Checkpoint 3.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cacCauHoi } from '../dieu-phoi/quyet-dinh-tam.mjs';
import { lyDoXanhGiaNghiemThu } from '../dieu-phoi/ha-muc.mjs';
import { docTuChu, MAT } from '../dieu-phoi/tu-chu.mjs';
import { docCauHinh } from '../dieu-phoi/tu-dung.mjs';
import { LAN_NHANH } from '../dieu-phoi/viec.mjs';
import { docSoHoc } from '../hoc/so-hoc.mjs';
import { t } from '../lib/i18n.mjs';
import { chiaBaiHocTheoDiemDung, docCacViec, dongThuan, LOAI_LOI, LOAI_SUA, SO_DIEM_DUNG } from './bang-do.mjs';

/** The thresholds, in one place (the spec's table 7.3 repeats them). */
export const DIEU_KIEN = {
  kien_truc: { so: 5 },
  cau_hoi: { so: 20, ty_le: 0.8 },
  lan_nhanh: { so: 5 },
  kiem_chung: { ty_le: 0.95, tieu_chi: 50, so: 10 },
};

const k = (khoa, thamSo) => t('do', `lenMuc.${khoa}`, thamSo);
const phanTram = (x) => `${Math.round(x * 1000) / 10}%`;

/** Why an accepted work item was a false green ([] when it was not). */
function lyDoXanhGia(viec, cuaDiemDung) {
  const ra = lyDoXanhGiaNghiemThu(viec.nghiem_thu);
  for (const b of cuaDiemDung(viec, 3)) if (LOAI_LOI.has(b.loai)) ra.push(`${b.id} (${b.loai})`);
  return ra;
}
const theoLucNghiemThu = (a, b) => String(a.viec.nghiem_thu?.luc ?? '').localeCompare(String(b.viec.nghiem_thu?.luc ?? ''));

export function danhGiaKienTruc(cacViec, cuaDiemDung) {
  const { so } = DIEU_KIEN.kien_truc;
  const lan = [];
  for (const { viec } of cacViec) {
    for (const b of viec.cac_buoc ?? []) {
      if (b.trang_thai !== 'xong' || Number(SO_DIEM_DUNG.exec(b.diem_dung ?? '')?.[1]) !== 2) continue;
      lan.push({ ma: viec.ma, luc: String(b.luc ?? viec.tao_luc ?? ''), sua: cuaDiemDung(viec, 2).filter((x) => LOAI_SUA.has(x.loai)).map((x) => x.id) });
    }
  }
  const gan = lan.sort((a, b) => a.luc.localeCompare(b.luc)).slice(-so);
  const coSua = gan.filter((x) => x.sua.length);
  return {
    du: gan.length >= so && !coSua.length,
    so_lieu: k('kienTruc.data', { count: gan.length, need: so, edited: coSua.length }),
    chi_tiet: gan.map((x) => `${x.ma}: ${x.sua.length ? k('editedBy', { ids: x.sua.join(', ') }) : k('noEdits')}`),
  };
}

export function danhGiaCauHoi(cacViec) {
  const { so, ty_le: tyLe } = DIEU_KIEN.cau_hoi;
  const cau = [];
  for (const { viec } of cacViec) {
    for (const c of cacCauHoi(viec)) {
      const theo = c.trang_thai === 'giu' ? true : c.trang_thai === 'lat' ? false : c.trang_thai === 'nguoi-quyet' && typeof c.theo_de_xuat === 'boolean' ? c.theo_de_xuat : null;
      if (theo !== null) cau.push({ ma: viec.ma, id: c.id, luc: String(c.luc ?? ''), theo });
    }
  }
  const gan = cau.sort((a, b) => a.luc.localeCompare(b.luc)).slice(-so);
  const theo = gan.filter((x) => x.theo).length;
  return {
    du: gan.length >= so && theo / gan.length >= tyLe,
    so_lieu: k('cauHoi.data', { followed: theo, count: gan.length, need: so, rate: gan.length ? phanTram(theo / gan.length) : '—', min: phanTram(tyLe) }),
    chi_tiet: gan.filter((x) => !x.theo).map((x) => k('notFollowed', { ma: x.ma, id: x.id ?? '?' })),
  };
}

export function danhGiaLanNhanh(cacViec, cuaDiemDung) {
  const { so } = DIEU_KIEN.lan_nhanh;
  const gan = cacViec.filter(({ viec }) => viec.nghiem_thu && LAN_NHANH.includes(viec.lan)).sort(theoLucNghiemThu).slice(-so);
  const xau = [];
  for (const { viec } of gan) {
    const lyDo = lyDoXanhGia(viec, cuaDiemDung);
    for (const b of cuaDiemDung(viec, 3)) if (LOAI_SUA.has(b.loai) && !LOAI_LOI.has(b.loai)) lyDo.push(`${b.id} (${b.loai})`);
    if ((viec.su_kien ?? []).some((s) => s.loai === 'soat-sau' && s.xanh_gia)) lyDo.push(k('reviewFailed'));
    if (lyDo.length) xau.push(`${viec.ma}: ${lyDo.join('; ')}`);
  }
  return { du: gan.length >= so && !xau.length, so_lieu: k('lanNhanh.data', { count: gan.length, need: so, bad: xau.length }), chi_tiet: xau };
}

export function danhGiaKiemChung(cacViec, cuaDiemDung) {
  const { ty_le: tyLe, tieu_chi: tieuChi, so } = DIEU_KIEN.kiem_chung;
  const dt = dongThuan(cacViec);
  const gan = cacViec.filter(({ viec }) => viec.nghiem_thu).sort(theoLucNghiemThu).slice(-so);
  const gia = gan.map(({ viec }) => ({ ma: viec.ma, lyDo: lyDoXanhGia(viec, cuaDiemDung) })).filter((x) => x.lyDo.length);
  return {
    du: dt.mau >= tieuChi && dt.gia_tri >= tyLe && gan.length >= so && !gia.length,
    so_lieu: k('kiemChung.data', { rate: dt.mau ? phanTram(dt.gia_tri) : '—', min: phanTram(tyLe), criteria: dt.mau, needCriteria: tieuChi, items: gan.length, need: so, bad: gia.length }),
    chi_tiet: gia.map((x) => `${x.ma}: ${x.lyDo.join('; ')}`),
  };
}

/**
 * Each aspect: { hien_tai, muc2, giu, du (true / false; null when there is no measured condition), dieu_kien, so_lieu, chi_tiet }.
 */
export function danhGiaLenMuc(goc, { cauHinh = docCauHinh(goc) } = {}) {
  const cacViec = docCacViec(goc);
  const cuaDiemDung = chiaBaiHocTheoDiemDung(cacViec, [...docSoHoc(goc).values()]);
  const { mat } = docTuChu(cauHinh);
  const tinh = {
    kien_truc: () => danhGiaKienTruc(cacViec, cuaDiemDung),
    cau_hoi: () => danhGiaCauHoi(cacViec),
    lan_nhanh: () => danhGiaLanNhanh(cacViec, cuaDiemDung),
    kiem_chung: () => danhGiaKiemChung(cacViec, cuaDiemDung),
  };
  const ra = {};
  for (const [khoa, { giaTri: [, muc2] }] of Object.entries(MAT)) {
    const dg = tinh[khoa]?.() ?? { du: null, so_lieu: '', chi_tiet: [] };
    ra[khoa] = { hien_tai: mat[khoa].gia_tri, muc2, ...(mat[khoa].giu ? { giu: mat[khoa].giu } : {}), dieu_kien: k(`cond.${khoa}`), ...dg };
  }
  return { mat: ra };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--goc');
  const goc = resolve(i >= 0 && args[i + 1] ? args[i + 1] : process.cwd());
  try {
    const kq = danhGiaLenMuc(goc);
    console.log(args.includes('--json') ? JSON.stringify(kq) : inLenMuc(goc, kq));
  } catch (e) {
    console.error(t('do', 'cli.error', { message: e.message }));
    process.exit(1);
  }
}

export function inLenMuc(goc, { mat }) {
  const dong = [k('head', { dir: goc }), ''];
  for (const [khoa, m] of Object.entries(mat)) {
    const ketLuan = m.du === null ? k('verdict.noCondition') : m.hien_tai === m.muc2 ? k(m.du ? 'verdict.holds' : 'verdict.inUseNotMet') : m.du ? k('verdict.met', { value: m.muc2 }) : k('verdict.notMet');
    dong.push(`  ${khoa}: ${m.hien_tai} → ${m.muc2}  ${ketLuan}`);
    dong.push(`      ${m.dieu_kien}`);
    if (m.so_lieu) dong.push(`      ${m.so_lieu}`);
    if (m.giu === 'ha') dong.push(`      ${k('lowered')}`);
    for (const ct of m.chi_tiet ?? []) dong.push(`        - ${ct}`);
  }
  dong.push('', k('foot'));
  return dong.join('\n');
}
