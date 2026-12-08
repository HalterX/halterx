// Provisional decisions and the decisions list of a work item (spec C6; aspect cau_hoi of section 7.3; added 05/12/2026).
//
// Before, every product question no experiment can answer stopped the work item until the PO answered (auto-stop 1), and
// each answer went through a BA round of its own. With the aspect cau_hoi at theo-de-xuat:
//   - a question that is easy to undo follows the agent's own proposal. It is recorded as a provisional decision (tam: true)
//     and does not stop the work. The PO reviews such decisions in one batch, keeping or flipping each (event duyet-tam),
//     at the latest when accepting;
//   - any other question stops as before, and the event says why (dung_vi);
//   - answers and provisional decisions pile up in the work item. The BA folds them into the spec in batches (event
//     dac-ta-dong-bo marks how far), and until then every agent reads them in giao/quyet-dinh-tam.md.
// With cau_hoi at dung-hoi nothing here is in effect: no question is provisional, no list file, no reminder.
//
// Events this file reads (written through viec.mjs; tu-dung.mjs lists the older fields):
//   cau-hoi        { id: 'Q-3', noi_dung, de_xuat, dao_nguoc: 'de'|'kho', loai_cau, agent, ac, doi_cach_do, tam | dung_vi }
//   nguoi-xu-ly    { truong_hop: 1, id?, ghi_chu, theo_de_xuat? }   the PO's answer; with id it answers that question only
//   duyet-tam      { id, ket_qua: 'giu'|'lat', ly_do, nguoi }        the PO's review of one provisional decision
//   vong-sua       { lat: 'Q-3', ket_qua: 'xanh' }                   the fix of a flipped decision is done
//   dac-ta-dong-bo { ghi_chu }                                       the BA has folded the decisions so far into the spec
// Question codes are Q-<n> (the BA's open questions in a spec already use CH-xx).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { luatPhanLan } from './phan-lan.mjs';
import { cauHoiDaTraLoi, docCauHinh } from './tu-dung.mjs';
import { tuChuCuaViec } from './tu-chu.mjs';
import { t } from '../lib/i18n.mjs';

/** Kinds of question that always stop for the PO: money, account or key, legal, security, real data, change of scope. */
export const LOAI_CAU_LUON_DUNG = ['tien', 'tai-khoan', 'phap-ly', 'bao-mat', 'du-lieu-that', 'pham-vi'];
/** Kinds that may follow the proposal: look and layout, behavior in a case the spec left open, wording, technical choice. */
export const LOAI_CAU_DI_TIEP = ['giao-dien', 'hanh-vi', 'noi-dung', 'ky-thuat'];
/** This many decisions not yet in the spec: time for the BA to fold them in. */
export const NGUONG_GOM = 5;
/** The list every handoff points to, inside the work item's folder (the PM's write zone). */
export const TEP_QUYET_DINH = 'giao/quyet-dinh-tam.md';

const T = (khoa, thamSo) => t('dieu-phoi', `tam.${khoa}`, thamSo);

/** Always-stop subjects a text mentions: the lane classifier's "needs real resources" rules plus its luon_dung rules. */
export function doTuKhoa(vanBan) {
  const luat = luatPhanLan();
  const s = String(vanBan ?? '').normalize('NFC').toLowerCase();
  return [...luat.taiNguyen, ...luat.luonDung].filter(([, re]) => re.test(s)).map(([ten]) => ten);
}

/**
 * May this question follow the agent's proposal? Only asked when the work item's cau_hoi is theo-de-xuat.
 * Returns { tam: true } or { tam: false, ly_do: [why it must stop] }. Every condition must hold; the labels come from an
 * agent, so the text is also searched for always-stop subjects, and a hit stops whatever the labels say.
 */
export function xetCauHoi(cauHoi, { soChuaDuyet = 0, tran = 10 } = {}) {
  const lyDo = [];
  if (!String(cauHoi.de_xuat ?? '').trim()) lyDo.push(T('why.noProposal'));
  if (cauHoi.dao_nguoc !== 'de') lyDo.push(T('why.notEasyToUndo'));
  if (LOAI_CAU_LUON_DUNG.includes(cauHoi.loai_cau)) lyDo.push(T('why.alwaysStops', { kind: cauHoi.loai_cau }));
  else if (!LOAI_CAU_DI_TIEP.includes(cauHoi.loai_cau)) lyDo.push(T('why.unknownKind', { kind: String(cauHoi.loai_cau ?? ''), kinds: LOAI_CAU_DI_TIEP.join(', ') }));
  const tuKhoa = doTuKhoa(`${cauHoi.noi_dung ?? ''}\n${cauHoi.de_xuat ?? ''}`);
  if (tuKhoa.length) lyDo.push(T('why.keywords', { subjects: tuKhoa.join(', ') }));
  if (soChuaDuyet >= tran) lyDo.push(T('why.ceiling', { count: soChuaDuyet, ceiling: tran }));
  return lyDo.length ? { tam: false, ly_do: lyDo } : { tam: true, ly_do: [] };
}

/**
 * Every question of the work item that needs a decision, in order (questions an experiment can answer are left out), each
 * with its state and vi_tri_quyet, the index of the event that put the decision now in force:
 *   cho-nguoi    stops the work item; the PO has not answered
 *   nguoi-quyet  the PO answered (tra_loi; theo_de_xuat when it was recorded)
 *   tam          follows the agent's proposal; the PO has not reviewed it
 *   giu          provisional, kept by the PO
 *   lat          provisional, flipped by the PO (tra_loi: the PO's decision; da_sua: a green fix round was recorded since)
 */
export function cacCauHoi(viec) {
  const sk = viec.su_kien ?? [];
  const ra = [];
  sk.forEach((s, i) => {
    if (s.loai !== 'cau-hoi' || s.thu_nghiem_duoc === true) return;
    const chung = { id: s.id ?? null, noi_dung: s.noi_dung ?? '', de_xuat: s.de_xuat ?? '', agent: s.agent ?? '', ac: s.ac ?? '', loai_cau: s.loai_cau ?? '', luc: s.luc ?? null, dung_vi: s.dung_vi ?? [] };
    if (s.tam === true) {
      const viTriDuyet = s.id ? sk.findIndex((x, j) => j > i && x.loai === 'duyet-tam' && x.id === s.id) : -1;
      const duyet = sk[viTriDuyet];
      if (!duyet) ra.push({ ...chung, trang_thai: 'tam', doi_cach_do: s.doi_cach_do === true, vi_tri_quyet: i });
      else if (duyet.ket_qua === 'giu') ra.push({ ...chung, trang_thai: 'giu', doi_cach_do: s.doi_cach_do === true, vi_tri_quyet: i });
      else {
        const daSua = sk.some((x, j) => j > viTriDuyet && x.loai === 'vong-sua' && x.lat === s.id && x.ket_qua === 'xanh');
        ra.push({ ...chung, trang_thai: 'lat', tra_loi: duyet.ly_do ?? '', da_sua: daSua, doi_cach_do: s.doi_cach_do === true || duyet.doi_cach_do === true, vi_tri_quyet: viTriDuyet });
      }
      return;
    }
    const viTriTraLoi = sk.findIndex((x, j) => j > i && cauHoiDaTraLoi(s, x));
    const traLoi = sk[viTriTraLoi];
    if (!traLoi) ra.push({ ...chung, trang_thai: 'cho-nguoi', doi_cach_do: s.doi_cach_do === true, vi_tri_quyet: -1 });
    else ra.push({ ...chung, trang_thai: 'nguoi-quyet', tra_loi: traLoi.ghi_chu ?? '', theo_de_xuat: traLoi.theo_de_xuat ?? null, doi_cach_do: s.doi_cach_do === true || traLoi.doi_cach_do === true, vi_tri_quyet: viTriTraLoi });
  });
  return ra;
}

/** Provisional decisions the PO has not reviewed. */
export const tamChuaDuyet = (viec) => cacCauHoi(viec).filter((c) => c.trang_thai === 'tam');
/** Flipped decisions with no green fix round recorded yet. */
export const latChuaSua = (viec) => cacCauHoi(viec).filter((c) => c.trang_thai === 'lat' && !c.da_sua);

/** Decisions made since the BA last folded decisions into the spec (the latest dac-ta-dong-bo event). */
export function chuaGom(viec) {
  const moc = (viec.su_kien ?? []).reduce((m, s, i) => (s.loai === 'dac-ta-dong-bo' ? i : m), -1);
  return cacCauHoi(viec).filter((c) => c.trang_thai !== 'cho-nguoi' && c.vi_tri_quyet > moc);
}

/**
 * Is it time for the BA to fold the decisions into the spec? null, or { so, vi } with vi one of:
 *   'doi-cach-do' a decision changes how QA measures; 'nguong' NGUONG_GOM decisions have piled up;
 *   'truoc-cham'  the next step is the final grading or the acceptance, which read the spec.
 */
export function nhacGom(viec, buocTiep) {
  const ds = chuaGom(viec);
  if (!ds.length) return null;
  const vi = ds.some((c) => c.doi_cach_do) ? 'doi-cach-do' : ds.length >= NGUONG_GOM ? 'nguong' : ['cham', 'nghiem-thu'].includes(buocTiep?.ten) ? 'truoc-cham' : null;
  return vi ? { so: ds.length, vi } : null;
}

/** Does this work item pile up decisions (list file, reminders)? Yes with cau_hoi at theo-de-xuat, or once it holds a provisional decision. */
export function coGomQuyetDinh(viec, cauHinh) {
  return tuChuCuaViec(viec, cauHinh, 'cau_hoi') === 'theo-de-xuat' || (viec.su_kien ?? []).some((s) => s.loai === 'cau-hoi' && s.tam === true);
}

/** For the runner: may an agent working on this work item settle easy-to-undo questions by itself? False on any doubt. */
export function duocQuyetTam(goc, ma) {
  try {
    const tep = join(goc, '.harness', 'viec', String(ma), 'trang-thai.json');
    if (!existsSync(tep)) return false;
    return tuChuCuaViec(JSON.parse(readFileSync(tep, 'utf8')), docCauHinh(goc), 'cau_hoi') === 'theo-de-xuat';
  } catch {
    return false;
  }
}

/** The line both runners add to an agent's notice when duocQuyetTam: how to settle an easy-to-undo question and report it. */
export const loiDanQuyetTam = () => T('agentNotice');

const o = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();

/** What a decision says now, in one phrase. */
export function quyetDinhHienTai(c) {
  if (c.trang_thai === 'tam') return T('state.provisional', { option: c.de_xuat });
  if (c.trang_thai === 'giu') return T('state.kept', { option: c.de_xuat });
  if (c.trang_thai === 'lat') return T(c.da_sua ? 'state.flippedFixed' : 'state.flipped', { answer: c.tra_loi });
  if (c.trang_thai === 'nguoi-quyet') return T('state.answered', { answer: c.tra_loi });
  return T('state.waiting');
}

/** The list file: provisional decisions the PO has not reviewed, then every decision the spec does not hold yet. */
export function veTepQuyetDinh(viec) {
  const cho = tamChuaDuyet(viec);
  const moi = chuaGom(viec);
  const d = [`# ${T('file.title', { code: viec.ma })}`, '', T('file.intro'), ''];
  d.push(`## ${T('file.pending', { count: cho.length })}`, '');
  if (cho.length) {
    d.push(`| ${['col.code', 'col.question', 'col.option', 'col.agent', 'col.ac'].map((k) => T(k)).join(' | ')} |`, '|---|---|---|---|---|');
    for (const c of cho) d.push(`| ${c.id ?? '—'} | ${o(c.noi_dung)} | ${o(c.de_xuat)} | ${o(c.agent)} | ${o(c.ac)} |`);
  } else d.push(T('file.none'));
  d.push('', `## ${T('file.notInSpec', { count: moi.length })}`, '');
  if (moi.length) {
    d.push(`| ${['col.code', 'col.question', 'col.decision', 'col.ac'].map((k) => T(k)).join(' | ')} |`, '|---|---|---|---|');
    for (const c of moi) d.push(`| ${c.id ?? '—'} | ${o(c.noi_dung)} | ${o(quyetDinhHienTai(c))} | ${o(c.ac)} |`);
  } else d.push(T('file.none'));
  return `${d.join('\n')}\n`;
}

/** Writes the list file of a work item that piles up decisions (see coGomQuyetDinh). Returns its path relative to the project, or null. */
export function ghiTepQuyetDinh(goc, viec, cauHinh = docCauHinh(goc)) {
  if (!coGomQuyetDinh(viec, cauHinh)) return null;
  const tep = join(goc, '.harness', 'viec', viec.ma, TEP_QUYET_DINH);
  const moi = veTepQuyetDinh(viec);
  mkdirSync(dirname(tep), { recursive: true });
  if (!existsSync(tep) || readFileSync(tep, 'utf8') !== moi) writeFileSync(tep, moi);
  return `.harness/viec/${viec.ma}/${TEP_QUYET_DINH}`;
}

/** What `viec.mjs tam` prints: every question with its state, and what is still owed. */
export function inQuyetDinh(viec) {
  const ds = cacCauHoi(viec);
  if (!ds.length) return T('print.none', { code: viec.ma });
  const d = [T('print.head', { code: viec.ma })];
  for (const c of ds) {
    d.push(`  ${c.id ?? '—'} [${c.trang_thai}] ${o(c.noi_dung)}`);
    d.push(`      ${o(quyetDinhHienTai(c))}${c.agent ? ` (${c.agent}${c.ac ? `, ${c.ac}` : ''})` : ''}`);
    if (c.trang_thai === 'cho-nguoi' && c.dung_vi.length) d.push(`      ${T('print.whyStopped', { reasons: c.dung_vi.join('; ') })}`);
  }
  const cho = ds.filter((c) => c.trang_thai === 'tam');
  if (cho.length) d.push('', T('print.howToReview', { code: viec.ma, ids: cho.map((c) => c.id).join(', '), first: cho[0].id }));
  const lat = ds.filter((c) => c.trang_thai === 'lat' && !c.da_sua);
  if (lat.length) d.push('', T('print.flippedOpen', { ids: lat.map((c) => c.id).join(', '), first: lat[0].id }));
  return d.join('\n');
}
