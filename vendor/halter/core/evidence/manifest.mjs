// Write the evidence manifest of a work item (harness spec C4-2, C4-3, section 8.3).
// Per criterion: automatic result (dat | chua-dat | chua-chung-minh), list of evidence files, note, measurements.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '../lib/i18n.mjs';

const KET_QUA = new Set(['dat', 'chua-dat', 'chua-chung-minh']);

/** Commit when the evidence was collected; a repo without commits records "chua-commit" (that evidence counts as stale, C5). */
export function commitHienTai(goc) {
  try {
    return execFileSync('git', ['-C', goc, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'chua-commit';
  }
}

export function taoGhiNhan(goc, maViec) {
  const thuMucViec = join(goc, '.harness', 'viec', maViec);
  const thuMucBangChung = join(thuMucViec, 'bang-chung');
  mkdirSync(thuMucBangChung, { recursive: true });
  const tieuChi = new Map();
  return {
    thuMucBangChung,
    tep: (ten) => join(thuMucBangChung, ten),
    /** Record the result of one criterion. Recording it again replaces the earlier one. */
    ghi(ma, { ketQua, bangChung = [], ghiChu = '', soDo = {} }) {
      if (!KET_QUA.has(ketQua)) throw new Error(t('evidence', 'manifest.badResult', { result: ketQua, ma }));
      if (ketQua === 'dat' && !bangChung.length) throw new Error(t('evidence', 'manifest.passWithoutEvidence', { ma }));
      tieuChi.set(ma, { ma, ket_qua_tu_dong: ketQua, bang_chung: bangChung.map((b) => `bang-chung/${b}`), ghi_chu: ghiChu, so_do: soDo });
    },
    luu(danhSachMa, khongChungMinhDuoc = t('evidence', 'manifest.noScript')) {
      for (const ma of danhSachMa) {
        if (!tieuChi.has(ma)) tieuChi.set(ma, { ma, ket_qua_tu_dong: 'chua-chung-minh', bang_chung: [], ghi_chu: khongChungMinhDuoc, so_do: {} });
      }
      const manifest = {
        viec: maViec,
        commit: commitHienTai(goc),
        thoi_diem: new Date().toISOString(),
        tieu_chi: danhSachMa.map((ma) => tieuChi.get(ma)),
      };
      writeFileSync(join(thuMucViec, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
      return manifest;
    },
  };
}
