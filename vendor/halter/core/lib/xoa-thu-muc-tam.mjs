// Clean up a test's temp folder on Windows. Antivirus software or the indexer sometimes still holds a folder just written (above
// all .git/objects), so deleting it right away fails with a transient EBUSY (or EPERM, ENOTEMPTY). Node's synchronous `rmSync`
// does not retry these codes, even with maxRetries (measured by Dev in PH-103 of the mascot app, 01/12/2026), so it retries here.
// If it still cannot delete after the last attempt, it throws as before: real errors are not hidden. Same approach as
// examples/mascot-ai/tests/don-vi/xoa-thu-muc-tam.mjs.
// Met in Halter: tests C8-1 (metrics board) and C7-1 (learning log) failed at random with EBUSY while cleaning a temp .git
// (harness debt since 29/11).
import { rmSync } from 'node:fs';

const MA_THOANG_QUA = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);
const nghi = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function xoaThuMucTam(duong, { soLan = 50, cho = 100 } = {}) {
  for (let i = 1; ; i++) {
    try {
      rmSync(duong, { recursive: true, force: true });
      return;
    } catch (loi) {
      if (!MA_THOANG_QUA.has(loi?.code) || i >= soLan) throw loi;
      nghi(cho);
    }
  }
}
