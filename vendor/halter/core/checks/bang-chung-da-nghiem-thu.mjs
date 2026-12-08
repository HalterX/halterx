// K12 · bang-chung-da-nghiem-thu: the evidence and manifest of an ACCEPTED work item must not be modified or added to.
// Comes from lesson L-0014 (VIEC-002 slice 2b): re-running regression overwrote the screenshots and manifest of VIEC-001,
// destroying exactly the evidence the PO looked at when accepting. The PO approved turning it into a check the first time it happened.
// "Accepted" is read from the COMMITTED trang-thai.json (not the copy on disk), so it cannot be dodged by editing the status file.
// Deletions pass: removing a screenshot that exposes private data must always be possible (privacy outranks keeping evidence).
// Acceptance in waves (batch 7, 06/12/2026): once the PO has accepted wave n (nghiem_thu_dot in the committed
// trang-thai.json), the wave's manifest snapshot dot-<n>/manifest.json must not change, nor be added to, and the evidence
// files that snapshot names must not be modified. The work item's own manifest.json and new evidence files stay open for
// the later waves.
// Spec: C4 (evidence), C5 (acceptance in waves), C7 (learning loop), section 6.2 (write permissions).
import { t } from '../lib/i18n.mjs';

const MAU = /^\.harness\/viec\/([^/]+)\/(bang-chung\/.+|manifest\.json)$/;
const MAU_DOT = /^\.harness\/viec\/([^/]+)\/dot-(\d+)\/manifest\.json$/;

function trangThaiDaCommit(ctx, ma, boNho) {
  if (!boNho.has(ma)) {
    let viec = null;
    try {
      viec = JSON.parse(ctx.docTepDaCommit(`.harness/viec/${ma}/trang-thai.json`) ?? 'null');
    } catch {
      viec = null;
    }
    boNho.set(ma, viec);
  }
  return boNho.get(ma);
}
const daNghiemThu = (viec) => viec?.nghiem_thu?.ket_luan === 'chap-nhan';
/** Waves the PO accepted, as numbers in text form. */
const dotDaNghiemThu = (viec) => Object.entries(viec?.nghiem_thu_dot ?? {}).filter(([, v]) => v?.ket_luan === 'chap-nhan').map(([n]) => n);

/** Evidence files (bang-chung/…) named by the committed manifest snapshots of the accepted waves: Map path → wave. */
function bangChungCuaDot(ctx, ma, viec, boNho) {
  const khoa = `dot:${ma}`;
  if (!boNho.has(khoa)) {
    const ra = new Map();
    for (const n of dotDaNghiemThu(viec)) {
      let manifest = null;
      try {
        manifest = JSON.parse(ctx.docTepDaCommit(`.harness/viec/${ma}/dot-${n}/manifest.json`) ?? 'null');
      } catch {
        manifest = null;
      }
      for (const tc of Array.isArray(manifest?.tieu_chi) ? manifest.tieu_chi : []) {
        for (const b of Array.isArray(tc?.bang_chung) ? tc.bang_chung : []) if (typeof b === 'string' && !ra.has(b)) ra.set(b, n);
      }
    }
    boNho.set(khoa, ra);
  }
  return boNho.get(khoa);
}

export default {
  ma: 'K12',
  ten: 'bang-chung-da-nghiem-thu',
  mo_ta: 'The evidence and manifest of an accepted work item, or of an accepted wave, must not be modified or added to',
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    const loi = [];
    const boNho = new Map();
    const cachSua = t('checks', 'k12.fix');
    const thayDoiChu = (thayDoi) => t('checks', thayDoi.truoc == null ? 'k12.added' : 'k12.modified');
    for (const thayDoi of ctx.thayDoi('K12')) {
      // Match the path first: reading thayDoi.sau costs one git call, and 200 staged files that are not evidence made the
      // fast gate take 9 seconds (07/12/2026).
      const dot = MAU_DOT.exec(thayDoi.tep);
      const m = dot ? null : MAU.exec(thayDoi.tep);
      if (!dot && !m) continue;
      if (thayDoi.sau == null) continue; // deletion: allowed (removing private data)
      if (dot) {
        if (dotDaNghiemThu(trangThaiDaCommit(ctx, dot[1], boNho)).includes(String(Number(dot[2])))) {
          loi.push({ tep: thayDoi.tep, ly_do: t('checks', 'k12.changedWave', { item: dot[1], wave: Number(dot[2]), change: thayDoiChu(thayDoi) }), cach_sua: cachSua });
        }
        continue;
      }
      const viec = trangThaiDaCommit(ctx, m[1], boNho);
      if (daNghiemThu(viec)) {
        loi.push({ tep: thayDoi.tep, ly_do: t('checks', 'k12.changed', { item: m[1], change: thayDoiChu(thayDoi) }), cach_sua: cachSua });
        continue;
      }
      // A file an accepted wave's snapshot names: modifying it changes what the PO saw (adding new files is the later waves' work)
      const n = m[2].startsWith('bang-chung/') && thayDoi.truoc != null ? bangChungCuaDot(ctx, m[1], viec, boNho).get(m[2]) : undefined;
      if (n !== undefined) loi.push({ tep: thayDoi.tep, ly_do: t('checks', 'k12.changedWave', { item: m[1], wave: Number(n), change: thayDoiChu(thayDoi) }), cach_sua: cachSua });
    }
    return loi;
  },
};
