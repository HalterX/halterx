// Lowering autonomy by itself (spec 7.3 rule 5, D17; batch 8, added 06/12/2026). Every place where the harness gives up a
// check by a person or an agent is paired with a number that lowers that aspect again when the trust turns out wrong.
// Lowering goes only towards stricter, takes effect at once (tuChuCuaViec, tiepTheo) and only a person lifts it.
//
// When it fires (each time right after the event that can show it, never by scanning old history again):
//   - lan_nhanh: a fast-lane work item that completed by itself failed its review afterwards (soat-sau truot, which is a false
//     green), or the PO graded a criterion of one not met when accepting it;
//   - kiem_chung: a work item verified by risk (kiem_chung theo-rui-ro) turned out a false green when the PO accepted it
//     (verdict tu-choi, or a criterion graded other than dat);
//   - cau_hoi: the PO flipped more than 2 of the last 10 provisional decisions they reviewed, across work items.
// An aspect already at its first value is not written: there is nothing to lower.
//
// Where it is written: .harness/tu-chu-ha.jsonl, one line { luc, mat, ly_do, nguon } per lowered aspect. The log is
// append-only (K6 guards it whatever chi_ghi_them says) and the hook refuses an agent that edits or deletes it. To lift
// an aspect the PO deletes its line (or the file) and commits with HARNESS_CHO_PHEP_NEN=1, which the hook refuses to agents.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { docTuChu, MAT } from './tu-chu.mjs';
import { docCauHinh, TEP_HA } from './tu-dung.mjs';
import { t } from '../lib/i18n.mjs';

/** More than toi_da flipped among the last `so` provisional decisions the PO reviewed lowers cau_hoi. */
export const NGUONG_LAT = { so: 10, toi_da: 2 };

const T = (khoa, thamSo) => t('dieu-phoi', `haMuc.${khoa}`, thamSo);

const docJson = (tep) => {
  try {
    return JSON.parse(readFileSync(tep, 'utf8'));
  } catch {
    return null;
  }
};
const docViecTho = (goc, ma) => docJson(join(goc, '.harness', 'viec', ma, 'trang-thai.json'));
function moiViec(goc) {
  const thuMuc = join(goc, '.harness', 'viec');
  return existsSync(thuMuc) ? readdirSync(thuMuc).map((ma) => docViecTho(goc, ma)).filter(Boolean) : [];
}

/** Why an acceptance verdict says the harness's green was false: the verdict, or criteria the PO graded other than dat. */
export function lyDoXanhGiaNghiemThu(nt) {
  if (!nt) return [];
  const ra = [];
  if (nt.ket_luan === 'tu-choi') ra.push(T('why.rejected'));
  const truot = Object.entries(nt.tieu_chi ?? {}).filter(([, kq]) => kq?.ket_qua !== 'dat').map(([ac, kq]) => `${ac}=${kq?.ket_qua}`);
  if (truot.length) ra.push(T('why.graded', { codes: truot.join(', ') }));
  return ra;
}

/** The last n provisional-decision reviews of the project (event duyet-tam), oldest first. */
export function duyetTamGanNhat(goc, n = NGUONG_LAT.so) {
  const ds = [];
  for (const v of moiViec(goc)) for (const s of v.su_kien ?? []) if (s.loai === 'duyet-tam') ds.push({ ma: v.ma, id: s.id, ket_qua: s.ket_qua, luc: String(s.luc ?? '') });
  return ds.sort((a, b) => a.luc.localeCompare(b.luc)).slice(-n);
}

/**
 * What the event just recorded says about trust. loai: 'soat' (review afterwards), 'nghiem-thu' (acceptance; dot: the wave)
 * or 'duyet-tam' (the PO reviewed provisional decisions). Returns the aspects to lower: [{ mat, ly_do, nguon }].
 */
export function deXuatHa(goc, { loai, cacMa = [], dot = null }) {
  const ra = [];
  if (loai === 'soat') {
    for (const ma of cacMa) {
      const s = (docViecTho(goc, ma)?.su_kien ?? []).filter((x) => x.loai === 'soat-sau').at(-1);
      if (s?.xanh_gia) ra.push({ mat: 'lan_nhanh', ly_do: T('why.fastFailed', { code: ma, codes: (s.tieu_chi_truot ?? []).join(', ') || '—' }), nguon: `soat-sau/${ma}` });
    }
  } else if (loai === 'nghiem-thu') {
    for (const ma of cacMa) {
      const viec = docViecTho(goc, ma);
      if (!viec) continue;
      const nt = dot ? viec.nghiem_thu_dot?.[dot] : viec.nghiem_thu;
      const lyDo = lyDoXanhGiaNghiemThu(nt);
      if (!lyDo.length) continue;
      const nguon = `nghiem-thu/${ma}${dot ? `/dot-${dot}` : ''}`;
      // A fast-lane work item still in its own chain completed by itself and passed its review afterwards: the PO caught what both missed
      if (viec.chuoi === 'lan-nhanh') {
        ra.push({ mat: 'lan_nhanh', ly_do: T('why.acceptedFalse', { code: ma, reasons: lyDo.join('; ') }), nguon });
      }
      if (viec.tu_chu?.kiem_chung === 'theo-rui-ro') ra.push({ mat: 'kiem_chung', ly_do: T('why.acceptedFalse', { code: ma, reasons: lyDo.join('; ') }), nguon });
    }
  } else if (loai === 'duyet-tam') {
    const ds = duyetTamGanNhat(goc);
    const lat = ds.filter((d) => d.ket_qua === 'lat');
    if (lat.length > NGUONG_LAT.toi_da) {
      ra.push({ mat: 'cau_hoi', ly_do: T('why.flipped', { flipped: lat.length, total: ds.length, ids: lat.map((d) => `${d.ma}/${d.id}`).join(', ') }), nguon: `duyet-tam/${cacMa.join(',')}` });
    }
  }
  return ra;
}

/**
 * Check the event just recorded and lower what it shows (see the top of the file). Writes one line per aspect that is above
 * its first value now; an aspect already lowered or at its first value is skipped. Returns the lines written.
 */
export function xetHaMuc(goc, suKien, { bayGio = new Date() } = {}) {
  const deXuat = deXuatHa(goc, suKien);
  if (!deXuat.length) return [];
  const { mat } = docTuChu(docCauHinh(goc));
  const daGhi = new Set();
  const moi = [];
  for (const d of deXuat) {
    if (daGhi.has(d.mat) || !MAT[d.mat] || mat[d.mat].gia_tri === MAT[d.mat].giaTri[0]) continue;
    daGhi.add(d.mat);
    moi.push({ luc: bayGio.toISOString(), mat: d.mat, ly_do: d.ly_do, nguon: d.nguon });
  }
  if (moi.length) {
    const tep = join(goc, TEP_HA);
    mkdirSync(dirname(tep), { recursive: true });
    appendFileSync(tep, moi.map((d) => `${JSON.stringify(d)}\n`).join(''));
  }
  return moi;
}

/** What a person reads after a command that lowered something (empty when nothing was). */
export function inHaMuc(moi) {
  if (!moi?.length) return '';
  const dong = [T('head', { file: TEP_HA })];
  for (const d of moi) dong.push(`  - ${T('line', { aspect: d.mat, value: MAT[d.mat].giaTri[0], reason: d.ly_do })}`);
  dong.push(T('lift', { file: TEP_HA }));
  return dong.join('\n');
}

/** Attach the lowering a library call caused to its result without it ever being saved (not enumerable). */
export function ganHaMuc(ketQua, moi) {
  if (ketQua && typeof ketQua === 'object') Object.defineProperty(ketQua, 'ha_muc', { value: moi, enumerable: false, configurable: true });
  return ketQua;
}
