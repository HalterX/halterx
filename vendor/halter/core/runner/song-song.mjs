// Parallel agent runs in one project folder (spec 7.3 aspect song_song, C3; batch 7a, added 06/12/2026).
//
// Both runners record each run they start in the running list (hop-thu.mjs: Halter's .harness/phien/dang-chay/, not
// committed, records of a dead runner are dropped) and ask xetSongSong before starting one more in the same project:
//   1. The same role on the same work item never runs twice at once.
//   2. Two roles that write in the project (Dev, QA, Architect) never run at once in one working folder: they would mix
//      their files in one commit and QA would measure code that is still changing. Roles that only read the code and write
//      their own file (Reviewer: danh-gia.json; BA: the spec; Retro: the learning log) may run next to one of them.
//      Separate working folders (git worktree, batch 7b) are not built.
//   3. song_song at nguoi-duyet (level 1): a second run starts only when the PO agreed to this one (--song-song).
//   4. Never more than chay_agent.song_song_toi_da runs at once (default 2).
// Every refusal says why; a person may always run agents one after another.
import { resolve } from 'node:path';
import { docTuChu } from '../dieu-phoi/tu-chu.mjs';
import { t } from '../lib/i18n.mjs';

/** Roles that write in the project's working folder (code, tests, evidence, the skeleton). */
export const VAI_GHI_DU_AN = ['dev', 'qa', 'architect'];

const cungGoc = (a, b) => {
  const chuan = (x) => resolve(String(x ?? '')).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? chuan(a).toLowerCase() === chuan(b).toLowerCase() : chuan(a) === chuan(b);
};
const moTa = (ds) => ds.map((d) => `${d.agent} (${d.ma_viec})`).join(', ');

/**
 * May this run start now? dangChay: the running list (dsDangChay). choPhep: the PO agreed to running it next to the others.
 * Returns { duoc, ly_do (text, when refused), vi ('trung' | 'cung-ghi' | 'can-po' | 'tran'), dang_chay (runs of this project), toi_da }.
 */
export function xetSongSong({ goc, agent, maViec, cauHinh = {}, dangChay = [], choPhep = false }) {
  const { mat, tham_so: thamSo } = docTuChu(cauHinh);
  const toiDa = thamSo.song_song_toi_da;
  const ds = dangChay.filter((d) => cungGoc(d.goc, goc));
  const ra = (vi, khoa, thamSoLoi = {}) => ({ duoc: !vi, ...(vi ? { vi, ly_do: t('runner', `songSong.${khoa}`, { running: moTa(ds), max: toiDa, agent, code: maViec, ...thamSoLoi }) } : {}), dang_chay: ds, toi_da: toiDa });
  if (!ds.length) return ra(null);
  if (ds.some((d) => d.agent === agent && d.ma_viec === maViec)) return ra('trung', 'same');
  const ghi = ds.filter((d) => VAI_GHI_DU_AN.includes(d.agent));
  if (VAI_GHI_DU_AN.includes(agent) && ghi.length) return ra('cung-ghi', 'bothWrite', { writing: moTa(ghi) });
  if (mat.song_song.gia_tri !== 'tu-dong' && !choPhep) return ra('can-po', 'needsPo');
  if (ds.length >= toiDa) return ra('tran', 'ceiling');
  return ra(null);
}
