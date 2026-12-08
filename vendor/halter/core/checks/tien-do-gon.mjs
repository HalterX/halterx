// K13 · tien-do-gon: the progress file (docs/tien-do.md) holds only the current state and must not grow into a long log.
// Why: the orchestrator session reads this file every time a session opens. History kept in it makes the context grow with
// every work item, and old news is easily read as the current state. History moves to docs/tien-do-luu.md (append-only, K6),
// which nobody reads by default; the history of each work item is already in .harness/viec/, the cost log, the learning log and git.
// Only checked when the progress file is among the changes: an old project at rest does not turn red; whoever edits the file must keep it short.
// The human-written part (outside the generated block) and the generated block have separate ceilings; the block is generated
// by core/dieu-phoi/tien-do.mjs, with one line per finished work item. The block ceiling stops dodging by copying history
// between the two marker lines.
// Basis: question from the PO 02/12/2026 (every session's context grew with the progress file); P8 (short handbook).
import { BAT_DAU, KET_THUC } from '../dieu-phoi/tien-do.mjs';
import { t } from '../lib/i18n.mjs';

export const TEP = 'docs/tien-do.md';
export const TRAN = { dong: 80, byte: 10_000, byte_khoi: 12_000 };

// Size in KB with one decimal; the decimal separator comes from the catalog ("{whole}.{fraction} KB").
const kb = (n) => {
  const [whole, fraction] = (n / 1000).toFixed(1).split('.');
  return t('checks', 'k13.kb', { whole, fraction });
};

/** Splits the content into the human-written part and the generated block (if a marker is missing, the whole file is human-written). */
export function tachPhan(noiDung) {
  const a = noiDung.indexOf(BAT_DAU);
  const b = noiDung.indexOf(KET_THUC);
  if (a < 0 || b < a) return { nguoiViet: noiDung, khoi: '' };
  return { nguoiViet: noiDung.slice(0, a) + noiDung.slice(b + KET_THUC.length), khoi: noiDung.slice(a, b + KET_THUC.length) };
}

export default {
  ma: 'K13',
  ten: 'tien-do-gon',
  mo_ta: `${TEP} is short: human-written part ≤ ${TRAN.dong} lines and ≤ ${TRAN.byte / 1000} KB, generated block ≤ ${TRAN.byte_khoi / 1000} KB`,
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    const thayDoi = ctx.thayDoi('K13').find((x) => x.tep === TEP);
    if (!thayDoi || thayDoi.sau == null) return [];
    const { nguoiViet, khoi } = tachPhan(thayDoi.sau.replace(/\r\n/g, '\n'));
    const dong = nguoiViet.replace(/\n+$/, '').split('\n').length;
    const byte = Buffer.byteLength(nguoiViet, 'utf8');
    const byteKhoi = Buffer.byteLength(khoi, 'utf8');
    const cachSua = t('checks', 'k13.fix');
    const loi = [];
    if (dong > TRAN.dong || byte > TRAN.byte) {
      loi.push({
        tep: TEP,
        ly_do: t('checks', 'k13.writtenPartTooLong', { lines: dong, size: kb(byte), maxLines: TRAN.dong, maxSize: kb(TRAN.byte) }),
        cach_sua: cachSua,
      });
    }
    if (byteKhoi > TRAN.byte_khoi) {
      loi.push({
        tep: TEP,
        ly_do: t('checks', 'k13.blockTooLarge', { size: kb(byteKhoi), maxSize: kb(TRAN.byte_khoi) }),
        cach_sua: t('checks', 'k13.blockFix', { file: TEP, fix: cachSua }),
      });
    }
    return loi;
  },
};
