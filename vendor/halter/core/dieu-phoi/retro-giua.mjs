// Retro in the middle of a work item (07/12/2026, spec C7; creature-hunter-x: one MVP work item ran 114 agent runs over five
// days with 45 decisions of the PO, and its learning log stayed empty until the PO asked for a Retro by hand. By then one
// mistake had come back at least six times and the PO had 15 lessons to approve at once.) The Retro still runs at the end of
// a work item; on top of that `viec.mjs tiep` says a Retro is due when, since the latest Retro run of the work item:
//   - a wave was accepted (acceptance in waves), or
//   - tu_chu.retro_giua_viec learning signals happened (default 10; 0 turns it off): the PO handled a question or a stop
//     (nguoi-xu-ly), flipped a provisional decision, a fix round ended red, a review afterwards failed.
// Pure function: computed from the work item, writes nothing. Not for the fast lane (its Retro runs only after a failure).

/** Whether one event is a learning signal: something the agents did that the PO or a check had to correct or decide. */
export const laTinHieuHoc = (s) =>
  s.loai === 'nguoi-xu-ly' ||
  (s.loai === 'duyet-tam' && s.ket_qua === 'lat') ||
  (s.loai === 'vong-sua' && s.ket_qua === 'do') ||
  (s.loai === 'soat-sau' && s.ket_qua === 'truot');

/**
 * { tu, dot, so, nguong } when a Retro is due in work item viec, else null. tu: when the latest Retro run ended (null: none
 * yet); dot: waves accepted since then; so: learning signals since then. buoc: the step tiep hands out (none at the Retro
 * step itself or after the end).
 */
export function retroDenHan(viec, { nguong = 10, buoc = null } = {}) {
  if (!nguong || viec.chuoi === 'lan-nhanh' || !buoc || buoc.agent === 'retro') return null;
  const suKien = viec.su_kien ?? [];
  const tu = suKien.filter((s) => s.loai === 'agent-xong' && s.agent === 'retro').map((s) => s.luc ?? '').sort().pop() ?? '';
  const dot = Object.entries(viec.nghiem_thu_dot ?? {})
    .filter(([, d]) => (d.luc ?? '') > tu)
    .map(([n]) => n);
  const so = suKien.filter((s) => (s.luc ?? '') > tu && laTinHieuHoc(s)).length;
  if (!dot.length && so < nguong) return null;
  return { tu: tu || null, dot, so, nguong };
}
