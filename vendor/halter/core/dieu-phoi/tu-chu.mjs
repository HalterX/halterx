#!/usr/bin/env node
// Autonomy, one switch per aspect (spec 7.3; added 05/12/2026). An aspect is one thing the harness either stops for a person
// to do, or does by itself. `muc_tu_chu` in .harness/config.json sets all aspects at once; `tu_chu.<aspect>` sets one.
// Only a person edits that file (the hook and K8 refuse an agent), so no agent can raise its own autonomy.
//
//   node core/dieu-phoi/tu-chu.mjs --goc <project> [--json]
//        what each aspect is set to, where the value comes from and what it means; exit code 1 when the settings hold an error
//
// Rules, in this order:
//   1. Every aspect has two values. The first is how level 1 works (a person decides); the second is what level 2 or 3 turns on.
//   2. A value written for one aspect wins over the level.
//   3. An aspect whose second value this Halter does not have yet (coSan: false) stays at its first value, whatever is asked.
//   4. A level, an aspect or a value this file does not know is an error: it is reported, and while it stands every aspect
//      runs at its first value. Unknown never means "more autonomy".
//   5. An aspect the harness lowered by itself (ha-muc.mjs writes .harness/tu-chu-ha.jsonl after a false green or too many
//      flipped decisions) runs at its first value until a person deletes its line. Lowering only ever goes towards stricter.
//
//   node core/dieu-phoi/tu-chu.mjs --goc <project> --danh-gia [--json]
//        which aspects have earned their second value, measured on the work done (core/do/len-muc.mjs). Advice only:
//        the PO edits the config by hand
//
// A work item keeps the values it was created with (field tu_chu of trang-thai.json, aspects with theoViec). Raising a
// switch therefore reaches only the work items created afterwards. Lowering one takes effect at once in every open work
// item (tuChuCuaViec): going back to "a person decides" never waits.
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { docCauHinh, TEP_HA } from './tu-dung.mjs';
import { t } from '../lib/i18n.mjs';

/**
 * The aspects. giaTri: [value of level 1, value of level 2 and 3]. coSan: this Halter implements the second value.
 * theoViec: the value is frozen into each work item at creation. noi: where the value is written when it is not under
 * tu_chu (the parallel switch keeps the key it has had since 01/12/2026).
 */
export const MAT = {
  kien_truc: { giaTri: ['nguoi-duyet', 'tu-duyet'], coSan: true, theoViec: true },
  cau_hoi: { giaTri: ['dung-hoi', 'theo-de-xuat'], coSan: true, theoViec: true },
  lan_nhanh: { giaTri: ['nguoi-nghiem-thu', 'tu-hoan-thanh'], coSan: true, theoViec: true },
  kiem_chung: { giaTri: ['day-du', 'theo-rui-ro'], coSan: true, theoViec: true },
  bai_hoc: { giaTri: ['tung-bai', 'theo-lo'], coSan: true, theoViec: false },
  song_song: { giaTri: ['nguoi-duyet', 'tu-dong'], coSan: true, theoViec: false, noi: ['chay_agent', 'song_song'] },
};
/**
 * Numbers written next to the aspects under tu_chu. macDinh: the value when the key is absent; hopLe: what a written value
 * must satisfy (said in words by the catalog key tuChu.rule.<name>). An invalid number is an error like any other (rule 4).
 */
export const THAM_SO = {
  // Ceiling of provisional decisions the PO has not reviewed in one work item; at the ceiling the next question stops (cau_hoi)
  tran_quyet_dinh_tam: { macDinh: 10, hopLe: (x) => Number.isInteger(x) && x >= 0 },
  // Ceilings of a fast-lane work item that completes by itself: changed files and lines outside tests (lan_nhanh, rui-ro.mjs)
  lan_nhanh_tran_tep: { macDinh: 8, hopLe: (x) => Number.isInteger(x) && x >= 0 },
  lan_nhanh_tran_dong: { macDinh: 200, hopLe: (x) => Number.isInteger(x) && x >= 0 },
  // A batch review of fast-lane work items is due once this many wait for it (lan_nhanh, lan-nhanh.mjs)
  nhip_soat_sau: { macDinh: 5, hopLe: (x) => Number.isInteger(x) && x >= 1 },
  // A slice that changes more files or lines than this outside tests is at least medium risk (kiem_chung, rui-ro.mjs, goi.mjs)
  goi_tran_tep: { macDinh: 10, hopLe: (x) => Number.isInteger(x) && x >= 0 },
  goi_tran_dong: { macDinh: 400, hopLe: (x) => Number.isInteger(x) && x >= 0 },
  // A Retro is due in the middle of a work item after this many learning signals since the last one; 0 = off (retro-giua.mjs)
  retro_giua_viec: { macDinh: 10, hopLe: (x) => Number.isInteger(x) && x >= 0 },
  // Most agent sessions the runners let run at the same time in one project (song_song; core/runner/dang-chay.mjs). Written
  // next to the parallel switch, under chay_agent
  song_song_toi_da: { macDinh: 2, hopLe: (x) => Number.isInteger(x) && x >= 1, noi: ['chay_agent', 'song_song_toi_da'] },
};
const MUC_HOP_LE = [1, 2, 3];
const KHOA_TU_CHU = Object.keys(MAT).filter((k) => !MAT[k].noi);
const THAM_SO_TU_CHU = Object.keys(THAM_SO).filter((k) => !THAM_SO[k].noi);
const tenKhoa = (khoa) => (MAT[khoa].noi ? MAT[khoa].noi.join('.') : `tu_chu.${khoa}`);
const tenThamSo = (khoa) => (THAM_SO[khoa].noi ? THAM_SO[khoa].noi.join('.') : `tu_chu.${khoa}`);
const docNoi = (cauHinh, noi) => noi.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), cauHinh);
const hien = (x) => (x === undefined ? 'undefined' : JSON.stringify(x));

/**
 * Reads the autonomy settings of a config object. Returns
 *   { muc, mat: { <aspect>: { gia_tri, yeu_cau, nguon, giu? } }, tham_so: { <name>: number }, loi: [text] }
 * gia_tri: the value in effect. yeu_cau: the value the config asks for. nguon: 'muc' (from the level) or 'rieng' (written for
 * this aspect). giu: why gia_tri is the first value although more was asked: 'loi' (rule 4) or 'chua-co' (rule 3).
 */
export function docTuChu(cauHinh = {}) {
  const loi = [];
  let muc = 1;
  const mucGhi = cauHinh?.muc_tu_chu;
  if (mucGhi !== undefined && mucGhi !== null) {
    if (MUC_HOP_LE.includes(mucGhi)) muc = mucGhi;
    else loi.push(t('dieu-phoi', 'tuChu.badLevel', { value: hien(mucGhi) }));
  }

  const rieng = {};
  const thamSo = Object.fromEntries(Object.entries(THAM_SO).map(([k, v]) => [k, v.macDinh]));
  const nhanSo = (khoa, giaTri) => {
    if (THAM_SO[khoa].hopLe(giaTri)) thamSo[khoa] = giaTri;
    else loi.push(t('dieu-phoi', 'tuChu.badNumber', { key: tenThamSo(khoa), value: hien(giaTri), rule: t('dieu-phoi', `tuChu.rule.${khoa}`) }));
  };
  const nhan = (khoa, giaTri) => {
    if (MAT[khoa].giaTri.includes(giaTri)) rieng[khoa] = giaTri;
    else loi.push(t('dieu-phoi', 'tuChu.badValue', { key: tenKhoa(khoa), value: hien(giaTri), values: MAT[khoa].giaTri.join(', ') }));
  };
  const ghi = cauHinh?.tu_chu;
  if (ghi !== undefined && ghi !== null) {
    if (typeof ghi !== 'object' || Array.isArray(ghi)) loi.push(t('dieu-phoi', 'tuChu.badSection', { value: hien(ghi) }));
    else {
      for (const [khoa, giaTri] of Object.entries(ghi)) {
        if (KHOA_TU_CHU.includes(khoa)) nhan(khoa, giaTri);
        else if (THAM_SO_TU_CHU.includes(khoa)) nhanSo(khoa, giaTri);
        else if (Object.hasOwn(MAT, khoa)) loi.push(t('dieu-phoi', 'tuChu.keyElsewhere', { key: `tu_chu.${khoa}`, place: tenKhoa(khoa) }));
        else if (Object.hasOwn(THAM_SO, khoa)) loi.push(t('dieu-phoi', 'tuChu.numberElsewhere', { key: `tu_chu.${khoa}`, place: tenThamSo(khoa) }));
        else loi.push(t('dieu-phoi', 'tuChu.unknownKey', { key: `tu_chu.${khoa}`, keys: [...KHOA_TU_CHU, ...THAM_SO_TU_CHU].join(', ') }));
      }
    }
  }
  for (const [khoa, { noi }] of Object.entries(MAT)) {
    if (!noi) continue;
    const giaTri = docNoi(cauHinh, noi);
    if (giaTri !== undefined && giaTri !== null) nhan(khoa, giaTri);
  }
  for (const [khoa, { noi }] of Object.entries(THAM_SO)) {
    if (!noi) continue;
    const giaTri = docNoi(cauHinh, noi);
    if (giaTri !== undefined && giaTri !== null) nhanSo(khoa, giaTri);
  }

  // Rule 5: an aspect the harness lowered (ha-muc.mjs, .harness/tu-chu-ha.jsonl) stays at its first value until a person
  // deletes its line; a log that cannot be read, or names an unknown aspect, lowers every aspect
  const ha = cauHinh?.tu_chu_ha ?? null;
  const tenHa = Object.keys(ha?.mat ?? {});
  const haHet = Boolean(ha?.hong) || tenHa.some((k) => !Object.hasOwn(MAT, k));
  const biHa = (khoa) => haHet || tenHa.includes(khoa);

  const mat = {};
  for (const [khoa, { giaTri: [muc1, muc2], coSan }] of Object.entries(MAT)) {
    const coRieng = Object.hasOwn(rieng, khoa);
    const yeuCau = coRieng ? rieng[khoa] : muc >= 2 ? muc2 : muc1;
    const giu = yeuCau === muc1 ? null : loi.length ? 'loi' : !coSan ? 'chua-co' : biHa(khoa) ? 'ha' : null;
    mat[khoa] = { gia_tri: giu ? muc1 : yeuCau, yeu_cau: yeuCau, nguon: coRieng ? 'rieng' : 'muc', ...(giu ? { giu } : {}) };
  }
  // An error holds the numbers at their defaults too
  if (loi.length) for (const [k, v] of Object.entries(THAM_SO)) thamSo[k] = v.macDinh;
  return { muc, mat, tham_so: thamSo, loi, ...(ha ? { ha: { mat: ha.mat ?? {}, hong: haHet } } : {}) };
}

/**
 * The value of one aspect for a work item right now: the value it was created with, unless the config has been lowered
 * since (then the first value, at once: lowering never waits for the next work item). A work item from before the field
 * existed runs at the first value. An aspect that is not frozen per work item is read from the config alone.
 */
export function tuChuCuaViec(viec, cauHinh, khoa) {
  const [muc1] = MAT[khoa].giaTri;
  const hienTai = docTuChu(cauHinh).mat[khoa].gia_tri;
  if (!MAT[khoa].theoViec) return hienTai;
  const lucTao = viec?.tu_chu?.[khoa];
  return hienTai === muc1 || !MAT[khoa].giaTri.includes(lucTao) ? muc1 : lucTao;
}

/** The values a new work item is created with, from a docTuChu result: { <aspect>: value } for the aspects frozen per work item. */
export function tuChuChoViecMoi({ mat }) {
  return Object.fromEntries(Object.keys(MAT).filter((k) => MAT[k].theoViec).map((k) => [k, mat[k].gia_tri]));
}

/** Aspects of a work item's frozen values that are not at their level-1 value, as "aspect=value" (empty when all are). */
export function khacMuc1(tuChu = {}) {
  return Object.entries(tuChu).filter(([k, v]) => MAT[k] && v !== MAT[k].giaTri[0]).map(([k, v]) => `${k}=${v}`);
}

/** The report a person reads: one block per aspect. */
export function inTuChu(goc, { muc, mat, tham_so: thamSo = {}, loi, ha = null }) {
  const dong = [t('dieu-phoi', 'tuChu.head', { dir: goc, level: muc })];
  for (const [khoa, m] of Object.entries(mat)) {
    const [muc1, muc2] = MAT[khoa].giaTri;
    const nguon = m.nguon === 'rieng' ? t('dieu-phoi', 'tuChu.fromOwnKey', { key: tenKhoa(khoa) }) : t('dieu-phoi', 'tuChu.fromLevel', { level: muc });
    dong.push(`  ${tenKhoa(khoa)}: ${m.gia_tri}  (${nguon})`);
    dong.push(`      ${t('dieu-phoi', `tuChu.means.${khoa}.${m.gia_tri}`)}`);
    if (m.giu === 'chua-co') dong.push(`      ${t('dieu-phoi', 'tuChu.heldNotBuilt', { asked: m.yeu_cau })}`);
    else if (m.giu === 'loi') dong.push(`      ${t('dieu-phoi', 'tuChu.heldByError', { asked: m.yeu_cau })}`);
    else if (m.giu === 'ha') dong.push(`      ${t('dieu-phoi', 'tuChu.heldLowered', { asked: m.yeu_cau, file: TEP_HA })}`);
    else if (MAT[khoa].coSan) dong.push(`      ${t('dieu-phoi', 'tuChu.otherValue', { key: tenKhoa(khoa), value: m.gia_tri === muc1 ? muc2 : muc1 })}`);
    else dong.push(`      ${t('dieu-phoi', 'tuChu.otherNotBuilt', { value: muc2 })}`);
  }
  for (const [khoa, giaTri] of Object.entries(thamSo)) {
    dong.push(`  ${tenThamSo(khoa)}: ${giaTri}`, `      ${t('dieu-phoi', `tuChu.param.${khoa}`)}`);
  }
  if (loi.length) {
    dong.push('', t('dieu-phoi', 'tuChu.errorsHead'));
    for (const l of loi) dong.push(`  - ${l}`);
  }
  if (ha) {
    dong.push('', t('dieu-phoi', 'tuChu.loweredHead', { file: TEP_HA }));
    if (ha.hong) dong.push(`  - ${t('dieu-phoi', 'tuChu.loweredBroken')}`);
    for (const [khoa, ds] of Object.entries(ha.mat)) for (const d of ds) dong.push(`  - ${khoa}: ${d.ly_do || '—'} (${d.nguon || '—'}, ${d.luc ?? '—'})`);
    dong.push(t('dieu-phoi', 'tuChu.loweredLift', { file: TEP_HA }));
  }
  dong.push('', t('dieu-phoi', 'tuChu.foot'));
  return dong.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--goc');
  const goc = resolve(i >= 0 && args[i + 1] ? args[i + 1] : process.cwd());
  try {
    if (args.includes('--danh-gia')) {
      // len-muc.mjs imports this file (through ha-muc.mjs): run it as its own process, as viec.mjs does with lan-nhanh.mjs
      const r = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), '..', 'do', 'len-muc.mjs'), '--goc', goc, ...(args.includes('--json') ? ['--json'] : [])], { stdio: 'inherit' });
      process.exit(r.status ?? 1);
    }
    const kq = docTuChu(docCauHinh(goc));
    console.log(args.includes('--json') ? JSON.stringify(kq) : inTuChu(goc, kq));
    process.exit(kq.loi.length ? 1 : 0);
  } catch (e) {
    console.error(t('dieu-phoi', 'common.error', { message: e.message }));
    process.exit(1);
  }
}
