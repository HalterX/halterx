// K6 · so-hoc-chi-them: the learning log, the decision log and the cost log are append-only.
// To change the status of a lesson: append a line with the same id and the new status (the log is an event log).
// To replace a decision: write a new decision that supersedes the old one.
// Compacting a log is the PO's job: set the environment variable HARNESS_CHO_PHEP_NEN=1 when committing (the hook stops agents from setting it).
// The lowering log of autonomy (.harness/tu-chu-ha.jsonl, core/dieu-phoi/ha-muc.mjs) is always guarded, whatever chi_ghi_them
// says: deleting a line lifts a lowered aspect, which only the PO does (batch 8, 06/12/2026).
// Idea borrowed from kiem-brain.mjs (project DuAnB). Spec: C7-4, P6, 7.3.
import { khop } from '../lib/glob.mjs';
import { t } from '../lib/i18n.mjs';

// docs/tien-do-luu.md: history moved out of the progress file (K13), added 02/12/2026.
const MAC_DINH = ['.harness/so-hoc.jsonl', '.harness/chi-phi.jsonl', 'docs/quyet-dinh/**', 'docs/tien-do-luu.md'];
const LUON_CANH = ['.harness/tu-chu-ha.jsonl'];

export default {
  ma: 'K6',
  ten: 'so-hoc-chi-them',
  mo_ta: 'Logs are append-only: old content is never edited or deleted',
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    if (!ctx.laBeThu && process.env.HARNESS_CHO_PHEP_NEN === '1') return [];
    const mau = [...(ctx.cauHinh.chi_ghi_them ?? MAC_DINH), ...LUON_CANH];
    const loi = [];
    for (const thayDoi of ctx.thayDoi('K6')) {
      const { tep } = thayDoi;
      if (!khop(tep, mau)) continue; // filter by name first, read only the logs' content
      const { truoc, sau } = thayDoi;
      if (truoc == null) continue;
      if (sau == null) {
        loi.push({ tep, ly_do: t('checks', 'k6.deleted'), cach_sua: t('checks', 'k6.fix') });
      } else if (!sau.startsWith(truoc)) {
        loi.push({ tep, ly_do: t('checks', 'k6.modified'), cach_sua: t('checks', 'k6.fix') });
      }
    }
    return loi;
  },
};
