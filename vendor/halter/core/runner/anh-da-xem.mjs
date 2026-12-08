// L-0018 as a hard rule (PO approved 02/12/2026, after the second occurrence in ghi-chu VIEC-001: QA regenerated 58 images
// and opened only 4).
// The harness measures it itself instead of trusting the number QA reports:
//  - the hook core/hooks/ghi-anh-da-xem.mjs (PostToolUse, Read tool) records every time the agent opens an image file in
//    Halter's .harness/phien/anh-da-xem/<session id>.jsonl (calls made from inside Code Mode still go through the hook);
//  - when the run ends, the runner compares the images in .harness/viec/<id>/bang-chung/ written during the run (by file
//    modification time) with the images opened, then writes anh_moi, anh_da_xem into the agent-xong event;
//  - viec.mjs (anhChuaXem) adds them up across QA's runs and refuses to mark the verification step done while some image is
//    still unopened.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { thuMucPhien } from './hop-thu.mjs';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'ghi-anh-da-xem.mjs');
const DUOI_ANH = /\.(png|jpe?g|gif|webp|bmp)$/i;

export const laAnh = (p) => DUOI_ANH.test(String(p ?? ''));

/** PostToolUse hook for the Read tool, to merge into the runner's --settings. */
export function hookAnhDaXem() {
  return { matcher: 'Read', hooks: [{ type: 'command', command: `node "${HOOK.replace(/\\/g, '/')}"` }] };
}

function tepSo(maPhien, env = process.env) {
  return join(thuMucPhien(env), 'anh-da-xem', `${String(maPhien).replace(/[^\w.-]/g, '_')}.jsonl`);
}

/** Called by the hook: record one image opening. */
export function ghiAnhDaXem(maPhien, duongDan, env = process.env) {
  const tep = tepSo(maPhien, env);
  mkdirSync(dirname(tep), { recursive: true });
  appendFileSync(tep, `${JSON.stringify({ duong_dan: duongDan, luc: new Date().toISOString() })}\n`);
}

/** POSIX-style path relative to the project root; null when outside the root. Case-insensitive comparison on Windows. */
function tuongDoi(goc, p) {
  const tuyetDoi = isAbsolute(p) ? p : resolve(goc, p);
  const rel = relative(goc, tuyetDoi).replace(/\\/g, '/');
  return rel.startsWith('..') || isAbsolute(rel) ? null : rel;
}
const khoa = (rel) => (process.platform === 'win32' ? rel.toLowerCase() : rel);

/** Images in the work item's evidence written since tuLuc (ms), relative to the project root. */
export function anhMoiTrongBangChung(goc, maViec, tuLuc) {
  const goc2 = join(goc, '.harness', 'viec', String(maViec), 'bang-chung');
  const ra = [];
  const duyet = (thuMuc) => {
    if (!existsSync(thuMuc)) return;
    for (const m of readdirSync(thuMuc, { withFileTypes: true })) {
      const p = join(thuMuc, m.name);
      if (m.isDirectory()) duyet(p);
      else if (laAnh(m.name) && statSync(p).mtimeMs >= tuLuc) ra.push(tuongDoi(goc, p));
    }
  };
  duyet(goc2);
  return ra.sort();
}

/**
 * Comparison when the run ends: { anh_moi, anh_da_xem } (relative paths, only images in the work item's evidence).
 * When both are empty, returns {} so the agent-xong event does not grow for nothing.
 */
export function doiChieuAnh({ goc, maViec, maPhien, tuLuc }, env = process.env) {
  const anhMoi = anhMoiTrongBangChung(goc, maViec, tuLuc);
  const tep = tepSo(maPhien, env);
  const tienTo = khoa(`.harness/viec/${maViec}/bang-chung/`);
  const daXem = new Map();
  if (existsSync(tep)) {
    for (const d of readFileSync(tep, 'utf8').split('\n').filter(Boolean)) {
      try {
        const o = JSON.parse(d);
        if (Date.parse(o.luc) < tuLuc) continue;
        const rel = tuongDoi(goc, o.duong_dan);
        if (rel && khoa(rel).startsWith(tienTo)) daXem.set(khoa(rel), rel);
      } catch {
        /* broken line: skip */
      }
    }
  }
  const anhDaXem = [...daXem.values()].sort();
  return anhMoi.length || anhDaXem.length ? { anh_moi: anhMoi, anh_da_xem: anhDaXem } : {};
}
