#!/usr/bin/env node
// C6: creates a work item for a lane, records the status of each step, tells the next step, auto-stops to call the PO.
// The status lives in files (P7), so a lost session can carry on (C6-2).
// Spec: docs/harness-spec.md section 5 (C6) and section 7. Lane classifier: phan-lan.mjs. Auto-stop: tu-dung.mjs.
//
//   node core/dieu-phoi/viec.mjs tao  --goc <du-an> --ma VIEC-001 [--lan tinh-nang | --yc docs/yeu-cau/YC-002.md] --tieu-de "…" --ac AC-01,AC-02 --dieu-kien "…"
//   node core/dieu-phoi/viec.mjs buoc --goc <du-an> --ma VIEC-001 --ten kien-truc --trang-thai xong --ghi-chu "…"
//        (marking kiem-chung done is refused while QA still has evidence images it has not opened; the PO may allow skipping: --bo-qua-anh "reason")
//        (marking a step of ba, architect, dev, qa, reviewer or retro done is refused until the runner has run that agent for
//         it, an agent-xong event; the PO may allow it: --bo-qua-runner "reason")
//   node core/dieu-phoi/viec.mjs su-kien --goc <du-an> --ma VIEC-001 --loai vong-sua --lat L1 --ket-qua do [--doi-cach]
//        (other types: cau-hoi --noi-dung … [--thu-nghiem-duoc] [--de-xuat "…" --dao-nguoc de|kho --loai-cau <kind> --agent dev
//         --ac AC-03 --doi-cach-do] · can-tai-nguyen --mo-ta … · bat-dong --ac AC-03 --mo-ta …
//         · nguoi-xu-ly --truong-hop 1..5 --ghi-chu … [--id Q-3 --theo-de-xuat | --khong-theo-de-xuat] · dac-ta-dong-bo --ghi-chu …)
//   node core/dieu-phoi/viec.mjs tam  --goc <du-an> --ma VIEC-001 [--duyet "Q-3=giu;Q-4=lat:what the PO decided"] [--giu-het] [--nguoi PO]
//        the questions of the work item and their state; with --duyet or --giu-het records the PO's review of provisional decisions
//   node core/dieu-phoi/viec.mjs nghiem-thu --goc <du-an> --ma VIEC-001 --ket-luan chap-nhan|tu-choi [--nguoi PO]
//        [--ac "AC-06=dat:checked by eye …"] [--gioi-han "AC-35=QĐ-0014:VIEC-004"] [--ghi-chu "…"]
//        [--tam "Q-3=giu;Q-4=lat:…" | --tam-giu-het]   (accepting is refused while a provisional decision is not reviewed)
//   node core/dieu-phoi/viec.mjs ac   --goc <du-an> --ma VIEC-001 [--tu-dac-ta docs/dac-ta/mvp.md] [--them "AC-01..AC-38,H3,PH-02"] [--bo AC-05]
//        the list of criteria the acceptance report will list (empty for a work item created before its spec; lap-phieu refuses an empty list)
//   node core/dieu-phoi/viec.mjs nghiem-thu --goc <du-an> --ma VIEC-004,VIEC-005 --ket-luan chap-nhan|tu-choi [--ghi-chu "…"]
//        one verdict for several work items (fast lane, batch report); nothing is written unless every one may take it
//   node core/dieu-phoi/viec.mjs cong --goc <du-an> --ma VIEC-004       fast lane: the machine check (lan-nhanh.mjs)
//   node core/dieu-phoi/viec.mjs soat --goc <du-an> [--ghi --ma VIEC-004,VIEC-005]
//        fast lane: the work items waiting for the review afterwards; with --ghi records the Reviewer's batch review
//   (tao --can-anh: a fast-lane bug fix or tweak visible on screen gets QA images before and after, step chup-anh)
//   node core/dieu-phoi/viec.mjs goi them --goc <du-an> --ma VIEC-001 --goi 2a --ac AC-01,AC-02 --rui-ro thap|trung-binh|cao [--tieu-de "…"] [--dot 1]
//   node core/dieu-phoi/viec.mjs goi bo|bat-dau|xong|cham --goc <du-an> --ma VIEC-001 --goi 2a      goi qa … --goi 2a[,2b,2c]
//   node core/dieu-phoi/viec.mjs goi xem --goc <du-an> --ma VIEC-001
//        the slice table and verification by risk (goi.mjs): xong runs the full gate and sets the slice's real risk; qa reads
//        manifest.json, cham reads danh-gia.json; the build step is done when every slice is; `tiep` names the next slice,
//        and in cung_luc what may run at the same time (the Reviewer next to the Dev, the BA folding decisions; song_song)
//   node core/dieu-phoi/viec.mjs nghiem-thu --goc <du-an> --ma VIEC-001 --dot 1 --ket-luan chap-nhan|tu-choi [same details]
//        the PO's verdict on one wave of slices (goi them --dot), on its report (lap-phieu.mjs --dot 1); K12 then keeps its evidence
//   (tao and ac warn when a work item has more than 30 criteria: group the slices into waves)
//   node core/dieu-phoi/viec.mjs tiep --goc <du-an> --ma VIEC-001       exit code 3 when it must stop and call the PO
//   node core/dieu-phoi/viec.mjs xem  --goc <du-an> [--ma VIEC-001]
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { coSanPhamTuCo, phanLan } from './phan-lan.mjs';
import { tieuChiTrongTep } from '../review/lap-phieu.mjs';
import { CACH_KHAI, testChuaKhai } from '../checks/lenh-du-an.mjs';
import { chiPhiCuaViec, docCauHinh, kiemTuDung, LOAI_SU_KIEN } from './tu-dung.mjs';
import { retroDenHan } from './retro-giua.mjs';
import { docTuChu, khacMuc1, tuChuChoViecMoi, tuChuCuaViec } from './tu-chu.mjs';
import { cacCauHoi, ghiTepQuyetDinh, inQuyetDinh, latChuaSua, LOAI_CAU_DI_TIEP, LOAI_CAU_LUON_DUNG, nhacGom, tamChuaDuyet, xetCauHoi } from './quyet-dinh-tam.mjs';
import { docDiff, mucRuiRoGoi, thuVienDoi, tranGoi, tranLanNhanh } from './rui-ro.mjs';
import { batDauGoi, boGoi, cacDot, chamGoi, chayTuKhi, daChayTu, inBangGoi, kiemGoi, moiGoiXong, qaGoi, themGoi, viecGoiTiep, xongGoi } from './goi.mjs';
import { ganHaMuc, inHaMuc, xetHaMuc } from './ha-muc.mjs';
import { chayCongDayDu, chuaCommit } from '../lib/chay-cong.mjs';
import { t } from '../lib/i18n.mjs';

/**
 * Step definitions (spec 7.1, 7.2). khoa: catalog key of the step description; diem: the PO must approve at this step
 * (Checkpoint number). The description shown is looked up by step name (moTaBuoc), so changing the wording here also
 * changes what old work items show.
 */
const B = {
  'y-tuong': { agent: 'pm', khoa: 'yTuong' },
  'dac-ta': { agent: 'ba', khoa: 'dacTa', diem: 1 },
  'kien-truc': { agent: 'architect', khoa: 'kienTruc' },
  xay: { agent: 'dev', khoa: 'xay' },
  'kiem-chung': { agent: 'qa', khoa: 'kiemChung' },
  cham: { agent: 'reviewer', khoa: 'cham' },
  'nghiem-thu': { agent: 'pm', khoa: 'nghiemThu', diem: 3 },
  'phat-hanh': { agent: 'nguoi', khoa: 'phatHanh' },
  hoc: { agent: 'retro', khoa: 'hoc' },
  // Fast lane that completes by itself (aspect lan_nhanh, lan-nhanh.mjs): QA images before and after a visible bug, the
  // machine check (agent "may": run by `viec.mjs cong`, never by an agent) and the Reviewer's review afterwards, in batches
  'chup-anh': { agent: 'qa', khoa: 'chupAnh' },
  'kiem-may': { agent: 'may', khoa: 'kiemMay' },
  'soat-sau': { agent: 'reviewer', khoa: 'soatSau' },
};
const diemDung = (so) => t('dieu-phoi', `viec.checkpoint${so}`);
/** A new step as stored in trang-thai.json (same field order as before D16). */
const buocMoi = (ten) => {
  const { agent, khoa, diem } = B[ten];
  return { ten, agent, mo_ta: t('dieu-phoi', `viec.step.${khoa}`), ...(diem ? { diem_dung: diemDung(diem) } : {}), trang_thai: 'cho', ghi_chu: '' };
};
/** Current description of a step (by name); an old work item may still hold older wording in mo_ta. */
export const moTaBuoc = (b) => (B[b.ten] ? t('dieu-phoi', `viec.step.${B[b.ten].khoa}`) : b.mo_ta);
export const LAN = {
  mvp: ['y-tuong', 'dac-ta', 'kien-truc', 'xay', 'kiem-chung', 'cham', 'nghiem-thu', 'phat-hanh', 'hoc'],
  'module-moi': ['y-tuong', 'dac-ta', 'kien-truc', 'xay', 'kiem-chung', 'cham', 'nghiem-thu', 'phat-hanh', 'hoc'],
  'tinh-nang': ['y-tuong', 'dac-ta', 'kien-truc', 'xay', 'kiem-chung', 'cham', 'nghiem-thu', 'phat-hanh', 'hoc'],
  'sua-loi': ['y-tuong', 'xay', 'kiem-chung', 'cham', 'nghiem-thu', 'phat-hanh', 'hoc'],
  'chinh-nho': ['y-tuong', 'xay', 'kiem-chung', 'cham', 'nghiem-thu', 'phat-hanh', 'hoc'],
};
/** Lanes that complete by themselves when the work item's lan_nhanh is tu-hoan-thanh (spec 7.2, 7.3). */
export const LAN_NHANH = ['sua-loi', 'chinh-nho'];
/** Steps of such a work item; chup-anh only when the bug or tweak is visible on screen. */
export const chuoiNhanh = ({ canAnh = false } = {}) => ['y-tuong', 'xay', ...(canAnh ? ['chup-anh'] : []), 'kiem-may', 'phat-hanh', 'soat-sau'];
/** What an escalated fast-lane work item goes through after the build: the full chain. */
const DUOI_DAY_DU = ['kiem-chung', 'cham', 'nghiem-thu', 'phat-hanh', 'hoc'];
/** Events only the harness writes: `su-kien` refuses them, so a machine result cannot be typed in by hand. */
const SU_KIEN_CHI_HARNESS = new Set(['cong-kiem', 'leo-thang', 'soat-sau', 'goi', 'toi-diem-dung', 'khoa-git']);
const TRANG_THAI = new Set(['cho', 'dang-lam', 'xong', 'bo-qua', 'cho-nguoi']);

const thuMucViec = (goc, ma) => join(goc, '.harness', 'viec', ma);
const tepTrangThai = (goc, ma) => join(thuMucViec(goc, ma), 'trang-thai.json');

export function commitHienTai(goc) {
  try {
    return execFileSync('git', ['-C', goc, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

export function docViec(goc, ma) {
  const tep = tepTrangThai(goc, ma);
  if (!existsSync(tep)) throw new Error(t('dieu-phoi', 'viec.notFound', { code: ma, file: tep }));
  return JSON.parse(readFileSync(tep, 'utf8'));
}

export function ghiViec(goc, viec) {
  writeFileSync(tepTrangThai(goc, viec.ma), `${JSON.stringify(viec, null, 2)}\n`);
}

export function ghiNhatKy(goc, ma, dong) {
  appendFileSync(join(thuMucViec(goc, ma), 'nhat-ky.md'), `- ${new Date().toISOString()} · ${dong}\n`);
}

/** The project's files (tracked or new, not .gitignored); empty when it is not a git repo. */
function tepCuaDuAn(goc) {
  try {
    return execFileSync('git', ['-C', goc, 'ls-files', '-co', '--exclude-standard', '-z'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\0')
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** "AC-01..AC-05" → AC-01, AC-02, …, AC-05 (keeps the number of digits); plain codes stay as they are. */
export function moRongMa(chuoi) {
  const ra = [];
  for (const phan of String(chuoi ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = phan.match(/^([A-Za-z0-9]+-)(\d+)\s*\.\.\s*\1(\d+)$/);
    if (!m) {
      ra.push(phan);
      continue;
    }
    const [dau, cuoi] = [Number(m[2]), Number(m[3])];
    if (cuoi < dau) throw new Error(t('dieu-phoi', 'viec.rangeReversed', { range: phan }));
    for (let i = dau; i <= cuoi; i++) ra.push(`${m[1]}${String(i).padStart(m[2].length, '0')}`);
  }
  return ra;
}

/**
 * Updates the work item's criteria list (ac): takes every "- **AC-xx**" from the spec file, adds or removes codes (including
 * non-AC codes such as H3, PH-02 that the Reviewer grades). Keeps the order, no duplicates. A work item created before its
 * spec has an empty ac (debt 3).
 */
export function capNhatAc(goc, ma, { tuDacTa = null, them = [], bo = [] } = {}) {
  const viec = docViec(goc, ma);
  const truoc = [...(viec.ac ?? [])];
  const moi = [];
  if (tuDacTa) {
    const tep = resolve(goc, tuDacTa);
    if (!existsSync(tep)) throw new Error(t('dieu-phoi', 'viec.noSpecFile', { file: tuDacTa }));
    const maTrongTep = tieuChiTrongTep(readFileSync(tep, 'utf8')).map(([m]) => m);
    if (!maTrongTep.length) throw new Error(t('dieu-phoi', 'viec.noCriteriaInSpec', { file: tuDacTa }));
    moi.push(...maTrongTep);
  }
  moi.push(...them);
  const ac = [...new Set([...truoc, ...moi])].filter((m) => !bo.includes(m));
  viec.ac = ac;
  ghiViec(goc, viec);
  const daThem = ac.filter((m) => !truoc.includes(m));
  const daBo = truoc.filter((m) => !ac.includes(m));
  ghiNhatKy(
    goc,
    ma,
    t('dieu-phoi', 'viec.logCriteria', { count: ac.length }) +
      (daThem.length ? t('dieu-phoi', 'viec.logCriteriaAdded', { codes: daThem.join(', ') }) : '') +
      (daBo.length ? t('dieu-phoi', 'viec.logCriteriaRemoved', { codes: daBo.join(', ') }) : ''),
  );
  return { viec, daThem, daBo };
}

/** Above this many criteria a work item is too big for one acceptance report: `tao` and `ac` suggest waves (spec C5, batch 7). */
export const TRAN_TIEU_CHI = 30;
const nhacNhieuTieuChi = (viec) => {
  if ((viec.ac ?? []).length > TRAN_TIEU_CHI) console.error(t('dieu-phoi', 'viec.warnManyCriteria', { count: viec.ac.length, max: TRAN_TIEU_CHI, code: viec.ma }));
};

/**
 * Earlier work items the request, title or condition names (a request's Source: line, or anywhere): the board counts a bug
 * fix that names an accepted work item as a fix after acceptance (bang-do.mjs, batch 8). Only codes of work items that exist.
 */
function nguonViec(goc, ma, vanBan) {
  const nhac = [...new Set(String(vanBan).match(/\b[A-Z]+-\d{3,}\b/g) ?? [])].filter((m) => m !== ma && existsSync(tepTrangThai(goc, m)));
  return nhac.length ? { nguon_viec: nhac } : {};
}

export function taoViec(goc, { ma, lan, tieuDe, ac = [], dieuKien, canAnh = false, vanBanNguon = '' }) {
  if (!LAN[lan]) throw new Error(t('dieu-phoi', 'viec.unknownLane', { lane: lan, lanes: Object.keys(LAN).join(', ') }));
  if (!/^[A-Z]+-\d{3,}$/.test(ma ?? '')) throw new Error(t('dieu-phoi', 'viec.badCode'));
  if (!dieuKien) throw new Error(t('dieu-phoi', 'viec.needsCondition'));
  if (existsSync(tepTrangThai(goc, ma))) throw new Error(t('dieu-phoi', 'viec.exists', { code: ma }));
  // The autonomy values are frozen into the work item here (spec 7.3): a later change of the config does not reach it
  const tuChu = docTuChu(docCauHinh(goc));
  const giaTriTuChu = tuChuChoViecMoi(tuChu);
  // A bug fix or small tweak with lan_nhanh at tu-hoan-thanh completes by itself (lan-nhanh.mjs); its ceilings are frozen too
  const nhanh = LAN_NHANH.includes(lan) && giaTriTuChu.lan_nhanh === 'tu-hoan-thanh';
  mkdirSync(thuMucViec(goc, ma), { recursive: true });
  const viec = {
    ma,
    tieu_de: tieuDe,
    lan,
    ...(nhanh ? { chuoi: 'lan-nhanh', can_anh: Boolean(canAnh), tran_lan_nhanh: tranLanNhanh(tuChu.tham_so) } : {}),
    // Verification by risk (goi.mjs): the slice size ceilings are frozen too, so raising them later does not lower a slice's risk
    ...(giaTriTuChu.kiem_chung === 'theo-rui-ro' ? { tran_goi: tranGoi(tuChu.tham_so) } : {}),
    ac,
    dieu_kien_hoan_thanh: dieuKien,
    commit_goc: commitHienTai(goc),
    ...nguonViec(goc, ma, [tieuDe, dieuKien, vanBanNguon].join('\n')),
    tao_luc: new Date().toISOString(),
    tu_chu: giaTriTuChu,
    cac_buoc: (nhanh ? chuoiNhanh({ canAnh }) : LAN[lan]).map(buocMoi),
  };
  // Checkpoint 2 (spec 7.1, 7.3): the MVP and new-module lanes stop for the PO to approve the architecture and plan, unless
  // the architecture aspect is tu-duyet (level 2 and up, or tu_chu.kien_truc)
  if (['mvp', 'module-moi'].includes(lan) && viec.tu_chu.kien_truc === 'nguoi-duyet') {
    viec.cac_buoc.find((b) => b.ten === 'kien-truc').diem_dung = diemDung(2);
  }
  ghiViec(goc, viec);
  ghiNhatKy(goc, ma, t('dieu-phoi', 'viec.logCreated', { lane: lan, condition: dieuKien }));
  if (nhanh) ghiNhatKy(goc, ma, t('dieu-phoi', 'viec.logFastLane', { steps: viec.cac_buoc.map((b) => b.ten).join(' → '), files: viec.tran_lan_nhanh.tep, lines: viec.tran_lan_nhanh.dong }));
  const khac = khacMuc1(viec.tu_chu);
  if (tuChu.loi.length) ghiNhatKy(goc, ma, t('dieu-phoi', 'viec.logAutonomyError', { errors: tuChu.loi.join('; ') }));
  else if (khac.length) ghiNhatKy(goc, ma, t('dieu-phoi', 'viec.logAutonomy', { level: tuChu.muc, values: khac.join(', ') }));
  return viec;
}

/**
 * Creates a work item from a request file: without a given lane the rules classify it; when the rules are unsure it refuses
 * and asks for the PO to choose the lane. A request that needs real resources gets a can-tai-nguyen event right away
 * (auto-stop 3 fires on the first "tiep").
 */
export function taoViecTuYeuCau(goc, { tepYc, lan, coSanPham = true, canAnh = false, ...conLai }) {
  const kq = phanLan(readFileSync(tepYc, 'utf8'), { coSanPham });
  if (!lan && !kq.chac_chan) {
    throw new Error(t('dieu-phoi', 'viec.laneUnsure', { name: kq.ten_lan, reasons: kq.ly_do.join('; ') }));
  }
  // Signs that the request is about something on screen: a fast-lane work item then gets QA images before and after
  const viec = taoViec(goc, { ...conLai, lan: lan ?? kq.lan, canAnh: canAnh || kq.giao_dien.length > 0, vanBanNguon: readFileSync(tepYc, 'utf8') });
  if (viec.chuoi === 'lan-nhanh' && !canAnh && kq.giao_dien.length) ghiNhatKy(goc, viec.ma, t('dieu-phoi', 'viec.logVisible', { signs: kq.giao_dien.join(', ') }));
  ghiNhatKy(
    goc,
    viec.ma,
    lan && lan !== kq.lan
      ? t('dieu-phoi', 'viec.logLaneByPo', { lane: lan, suggested: kq.lan })
      : t('dieu-phoi', 'viec.logLaneByRules', { lane: kq.lan, reasons: kq.ly_do.join('; ') }),
  );
  const tenTep = relative(goc, tepYc).replace(/\\/g, '/');
  for (const ten of kq.tai_nguyen) ghiSuKien(goc, viec.ma, { loai: 'can-tai-nguyen', mo_ta: t('dieu-phoi', 'viec.needsResource', { resource: ten, file: tenTep }) });
  return docViec(goc, viec.ma);
}

/** Event types that change the decisions list of a work item (quyet-dinh-tam.mjs). */
const DOI_DANH_SACH_QUYET_DINH = new Set(['cau-hoi', 'nguoi-xu-ly', 'duyet-tam', 'dac-ta-dong-bo', 'vong-sua']);

/**
 * A question gets its code (Q-<n>) here, and here it is decided whether it follows the agent's proposal: only while the
 * work item's cau_hoi is theo-de-xuat, and only when every condition of xetCauHoi holds. Otherwise it stops as before.
 */
function hoanThienCauHoi(goc, viec, suKien) {
  if (suKien.dao_nguoc !== undefined && !['de', 'kho'].includes(suKien.dao_nguoc)) throw new Error(t('dieu-phoi', 'viec.badUndo', { value: suKien.dao_nguoc }));
  const loaiCau = [...LOAI_CAU_DI_TIEP, ...LOAI_CAU_LUON_DUNG];
  if (suKien.loai_cau !== undefined && !loaiCau.includes(suKien.loai_cau)) throw new Error(t('dieu-phoi', 'viec.badKind', { value: suKien.loai_cau, kinds: loaiCau.join(', ') }));
  const day = { ...suKien, id: `Q-${(viec.su_kien ?? []).filter((s) => s.loai === 'cau-hoi').length + 1}` };
  if (day.thu_nghiem_duoc === true) return day;
  const cauHinh = docCauHinh(goc);
  if (tuChuCuaViec(viec, cauHinh, 'cau_hoi') !== 'theo-de-xuat') return day;
  const xet = xetCauHoi(day, { soChuaDuyet: tamChuaDuyet(viec).length, tran: docTuChu(cauHinh).tham_so.tran_quyet_dinh_tam });
  return xet.tam ? { ...day, tam: true } : { ...day, dung_vi: xet.ly_do };
}

/** A review must name a provisional decision still waiting (cho: their codes), say giu or lat, and a flip must say what the PO decided. */
function kiemDuyetTam(cho, id, d) {
  if (!cho.includes(id)) throw new Error(t('dieu-phoi', 'viec.reviewUnknown', { id: String(id ?? ''), ids: cho.join(', ') || '—' }));
  if (!['giu', 'lat'].includes(d?.ket_qua)) throw new Error(t('dieu-phoi', 'viec.reviewNeedsVerdict', { id }));
  if (d.ket_qua === 'lat' && !String(d.ly_do ?? '').trim()) throw new Error(t('dieu-phoi', 'viec.flipNeedsDecision', { id }));
}

/** Records an orchestration event (tu-dung.mjs describes each type). Only appends to the su_kien array. */
export function ghiSuKien(goc, ma, suKien) {
  if (!LOAI_SU_KIEN.includes(suKien.loai)) throw new Error(t('dieu-phoi', 'viec.unknownEvent', { type: suKien.loai, types: LOAI_SU_KIEN.join(', ') }));
  if (suKien.loai === 'vong-sua' && (!suKien.lat || !['do', 'xanh'].includes(suKien.ket_qua))) throw new Error(t('dieu-phoi', 'viec.fixRoundNeeds'));
  if (suKien.loai === 'nguoi-xu-ly' && !(Number(suKien.truong_hop) >= 1 && Number(suKien.truong_hop) <= 5)) throw new Error(t('dieu-phoi', 'viec.handledNeeds'));
  const viec = docViec(goc, ma);
  let ghi = suKien;
  if (suKien.loai === 'cau-hoi') ghi = hoanThienCauHoi(goc, viec, suKien);
  if (suKien.loai === 'nguoi-xu-ly' && suKien.id != null) {
    // An answer to one question: it must be a question that is waiting (a provisional decision is reviewed with duyet-tam)
    const cho = cacCauHoi(viec).filter((c) => c.trang_thai === 'cho-nguoi').map((c) => c.id);
    if (Number(suKien.truong_hop) !== 1 || !cho.includes(suKien.id)) throw new Error(t('dieu-phoi', 'viec.answerUnknown', { id: suKien.id, ids: cho.filter(Boolean).join(', ') || '—' }));
  }
  if (suKien.loai === 'duyet-tam') kiemDuyetTam(tamChuaDuyet(viec).map((c) => c.id), suKien.id, suKien);
  viec.su_kien = [...(viec.su_kien ?? []), { ...ghi, luc: new Date().toISOString() }];
  ghiViec(goc, viec);
  ghiNhatKy(goc, ma, t('dieu-phoi', 'viec.logEvent', { type: ghi.loai, json: JSON.stringify(ghi) }));
  if (DOI_DANH_SACH_QUYET_DINH.has(ghi.loai)) ghiTepQuyetDinh(goc, viec);
  return viec;
}

/**
 * The PO's review of provisional decisions, in one batch. duyet: { 'Q-3': { ket_qua: 'giu' }, 'Q-4': { ket_qua: 'lat',
 * ly_do: 'what the PO decided instead' } }; giuHet keeps every one not named. Nothing is written when a code is unknown.
 */
export function duyetTam(goc, ma, { duyet = {}, giuHet = false, nguoi = 'PO' } = {}) {
  const cho = tamChuaDuyet(docViec(goc, ma)).map((c) => c.id);
  for (const [id, d] of Object.entries(duyet)) kiemDuyetTam(cho, id, d);
  for (const [id, d] of Object.entries(duyet)) ghiSuKien(goc, ma, { loai: 'duyet-tam', id, ket_qua: d.ket_qua, ...(d.ly_do ? { ly_do: d.ly_do } : {}), nguoi });
  if (giuHet) for (const id of cho.filter((x) => !Object.hasOwn(duyet, x))) ghiSuKien(goc, ma, { loai: 'duyet-tam', id, ket_qua: 'giu', nguoi });
  // Too many flips among the recent reviews lower cau_hoi at once (ha-muc.mjs)
  const ha = Object.values(duyet).some((d) => d.ket_qua === 'lat') ? xetHaMuc(goc, { loai: 'duyet-tam', cacMa: [ma] }) : [];
  return ganHaMuc(docViec(goc, ma), ha);
}

/** "Q-3=giu;Q-4=lat:what the PO decided" → { 'Q-3': { ket_qua: 'giu' }, 'Q-4': { ket_qua: 'lat', ly_do: '…' } }. */
export function docDuyetTam(chuoi) {
  const ra = {};
  for (const muc of String(chuoi ?? '').split(';').map((x) => x.trim()).filter(Boolean)) {
    const [id, phan = ''] = muc.split(/=(.*)/s);
    const [ketQua, ...lyDo] = phan.split(':');
    ra[id.trim()] = { ket_qua: ketQua.trim(), ...(lyDo.length ? { ly_do: lyDo.join(':').trim() } : {}) };
  }
  return ra;
}

/**
 * Next step with the auto-stop check: when an auto-stop case fires, the unfinished step is marked "cho-nguoi" and { dung }
 * is returned. Otherwise returns { buoc } (null when every step is done).
 */
export function tiepTheo(goc, ma, { bayGio } = {}) {
  const viec = docViec(goc, ma);
  let buoc = buocTiepTheo(viec);
  if (!buoc) return { buoc: null, dung: [] };
  const cauHinh = docCauHinh(goc);
  // Lowering the fast-lane aspect takes effect at once (spec 7.3): an open fast-lane work item goes to the full chain
  if (viec.chuoi === 'lan-nhanh' && tuChuCuaViec(viec, cauHinh, 'lan_nhanh') !== 'tu-hoan-thanh') {
    leoThang(viec, { tu: 'ha-cong-tac', lyDo: [t('dieu-phoi', 'viec.escalateLowered')] });
    ghiViec(goc, viec);
    ghiNhatKy(goc, ma, t('dieu-phoi', 'viec.logEscalated', { reasons: t('dieu-phoi', 'viec.escalateLowered'), steps: viec.cac_buoc.map((b) => b.ten).join(' → ') }));
    buoc = buocTiepTheo(viec);
  }
  // Lowering the architecture aspect takes effect at once (spec 7.3): an architecture step not done yet gets Checkpoint 2 back.
  // Only for work items that recorded their autonomy values; older ones keep the steps they were created with.
  if (buoc.ten === 'kien-truc' && !buoc.diem_dung && ['mvp', 'module-moi'].includes(viec.lan) && viec.tu_chu && tuChuCuaViec(viec, cauHinh, 'kien_truc') === 'nguoi-duyet') {
    buoc.diem_dung = diemDung(2);
    ghiViec(goc, viec);
    ghiNhatKy(goc, ma, t('dieu-phoi', 'viec.logCheckpointBack'));
  }
  const dung = kiemTuDung(viec, { cauHinh, chiPhiUsd: chiPhiCuaViec(goc, ma), bayGio });
  if (dung.length) {
    const ghiChu = t('dieu-phoi', 'viec.autoStopNote', { cases: dung.map((d) => `(${d.truong_hop}) ${d.ten}`).join('; ') });
    if (buoc.trang_thai !== 'cho-nguoi' || buoc.ghi_chu !== ghiChu) capNhatBuoc(goc, ma, { ten: buoc.ten, trangThai: 'cho-nguoi', ghiChu });
  } else if (buoc.diem_dung && daChayQuaRunner(viec, buoc) && !(viec.su_kien ?? []).some((s) => s.loai === 'toi-diem-dung' && s.buoc === buoc.ten)) {
    // The step's agent has done its part: from now on the work item waits for the PO at this checkpoint. Recorded once per
    // step; the board measures the PO's wait from here to the step being done (bang-do.mjs, batch 8)
    ghiSuKien(goc, ma, { loai: 'toi-diem-dung', buoc: buoc.ten, diem_dung: buoc.diem_dung });
  }
  return { buoc, dung };
}

/**
 * Evidence images QA recorded but has not opened again (L-0018 hard rule, PO 02/12/2026). The runner measures and records
 * anh_moi, anh_da_xem in agent-xong (core/runner/anh-da-xem.mjs); here they are accumulated over QA's runs in order: an image
 * counts as viewed when a QA run opened it, in the same run as or after the latest run that wrote it. Deleted images are skipped.
 */
export function anhChuaXem(goc, viec) {
  const khoa = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const ghi = new Map();
  const xem = new Map();
  (viec.su_kien ?? [])
    .filter((s) => s.loai === 'agent-xong' && s.agent === 'qa')
    .forEach((s, i) => {
      for (const p of s.anh_moi ?? []) ghi.set(khoa(p), { i, p });
      for (const p of s.anh_da_xem ?? []) xem.set(khoa(p), i);
    });
  return [...ghi.entries()].filter(([k, { i, p }]) => !(xem.get(k) >= i) && existsSync(join(goc, p))).map(([, { p }]) => p).sort();
}

/** Roles whose steps the runner runs (the PM is the orchestrator session itself; phat-hanh is the PO's). */
const VAI_QUA_RUNNER = new Set(['ba', 'architect', 'dev', 'qa', 'reviewer', 'retro']);

/**
 * Whether the runner has run the step's role: an agent-xong event of that role, recorded after the step was marked dang-lam
 * (any time in the work item when it was not). 03/12/2026, mascot-ai: the orchestrator session ran harness:dev as a subagent,
 * which records no event; for QA that also made L-0018 measure nothing. Steps of other roles always pass.
 */
export function daChayQuaRunner(viec, buoc) {
  if (!VAI_QUA_RUNNER.has(buoc.agent)) return true;
  // A step the harness reopened (a red machine check, a failed review) needs a run made after it was reopened
  const batDau = buoc.trang_thai === 'dang-lam' && buoc.luc ? buoc.luc : '';
  const tu = String(buoc.mo_lai_luc ?? '') > batDau ? buoc.mo_lai_luc : batDau;
  return (viec.su_kien ?? []).some((s) => s.loai === 'agent-xong' && s.agent === buoc.agent && String(s.luc ?? '') >= tu);
}

export function capNhatBuoc(goc, ma, { ten, trangThai, ghiChu = '', boQuaAnh = '', boQuaRunner = '' }) {
  if (!TRANG_THAI.has(trangThai)) throw new Error(t('dieu-phoi', 'viec.badStatus', { status: trangThai, statuses: [...TRANG_THAI].join(', ') }));
  const viec = docViec(goc, ma);
  const buoc = viec.cac_buoc.find((b) => b.ten === ten);
  if (!buoc) throw new Error(t('dieu-phoi', 'viec.noStep', { lane: viec.lan, step: ten }));
  // With a slice table the build is done when every slice is (goi.mjs); the last slice marks it done by itself
  const conMo = (viec.goi ?? []).filter((g) => g.trang_thai !== 'xong').map((g) => g.ma);
  if (ten === 'xay' && trangThai === 'xong' && conMo.length) throw new Error(t('dieu-phoi', 'viec.slicesOpen', { slices: conMo.join(', '), code: ma }));
  // A step of an agent counts as done only when the runner ran that agent (C6-4); only the PO may allow otherwise.
  // The machine check and the batch review are marked done by their own commands (cong, soat --ghi), not by hand.
  let ghiChuRunner = '';
  const chiLenh = { 'kiem-may': 'viec.machineStepByCong', 'soat-sau': 'viec.reviewStepBySoat' }[ten];
  if (trangThai === 'xong' && (chiLenh || !daChayQuaRunner(viec, buoc))) {
    if (!boQuaRunner.trim()) throw new Error(t('dieu-phoi', chiLenh ?? 'viec.notThroughRunner', { step: ten, agent: buoc.agent, code: ma }));
    ghiChuRunner = t('dieu-phoi', 'viec.skippedRunner', { agent: buoc.agent, reason: boQuaRunner.trim() });
  }
  // L-0018 hard rule: QA must open again every image it recorded before the verification step counts as done
  let ghiChuAnh = ghiChuRunner;
  if ((ten === 'kiem-chung' || ten === 'chup-anh') && trangThai === 'xong') {
    const chua = anhChuaXem(goc, viec);
    if (chua.length && !boQuaAnh.trim()) {
      throw new Error(t('dieu-phoi', 'viec.unviewedImages', { count: chua.length, examples: chua.slice(0, 5).join(', ') }));
    }
    if (chua.length) ghiChuAnh += t('dieu-phoi', 'viec.skippedImages', { count: chua.length, reason: boQuaAnh.trim() });
  }
  Object.assign(buoc, { trang_thai: trangThai, ghi_chu: `${ghiChu}${ghiChuAnh}`, luc: new Date().toISOString() });
  ghiViec(goc, viec);
  ghiNhatKy(goc, ma, `${t('dieu-phoi', 'viec.logStep', { step: ten, status: trangThai })}${ghiChu || ghiChuAnh ? `: ${ghiChu}${ghiChuAnh}` : ''}`);
  return viec;
}

/**
 * Records the PO's acceptance result (Checkpoint 3) in the work item's status. The PM Agent records exactly what the PO said.
 * tieuChi: { 'AC-06': { ket_qua: 'dat' | 'chua-dat', cach: 'checked by eye …' } } for criteria the PO checked personally.
 * gioiHan: { 'AC-35': { can_cu: 'QĐ-0014', con_mo_o: 'VIEC-004' } }: failed criteria the PO accepts as known limitations
 * (PO 01/12/2026, VIEC-002). Only together with chap-nhan, and each entry must point to a real decision in docs/quyet-dinh/:
 * QĐ-xxxx (Vietnamese projects) or DR-xxxx (decision record, English projects), matched by its number.
 */
/** The verdict and the known limitations given with it are valid (each limitation points to a real decision); returns the limitation codes. */
function kiemKetLuan(goc, ketLuan, gioiHan) {
  if (!['chap-nhan', 'tu-choi'].includes(ketLuan)) throw new Error(t('dieu-phoi', 'viec.badVerdict'));
  const maGioiHan = Object.keys(gioiHan);
  if (maGioiHan.length && ketLuan !== 'chap-nhan') throw new Error(t('dieu-phoi', 'viec.limitsOnlyOnAccept'));
  for (const maAc of maGioiHan) {
    const canCu = String(gioiHan[maAc]?.can_cu ?? '');
    const so = /(?:QĐ|DR)-(\d{4})/.exec(canCu)?.[1];
    const thuMucQd = join(goc, 'docs', 'quyet-dinh');
    if (!so || !existsSync(thuMucQd) || !readdirSync(thuMucQd).some((f) => f.startsWith(`${so}-`))) {
      throw new Error(t('dieu-phoi', 'viec.limitNeedsDecision', { ac: maAc, basis: canCu }));
    }
  }
  return maGioiHan;
}

export function ghiNghiemThu(goc, ma, { nguoi, ketLuan, tieuChi = {}, gioiHan = {}, ghiChu = '', tam = {}, tamGiuHet = false }) {
  const maGioiHan = kiemKetLuan(goc, ketLuan, gioiHan);
  // The PO's review of provisional decisions given with the verdict is recorded first: it stands even when accepting is refused below
  const haTam = Object.keys(tam).length || tamGiuHet ? duyetTam(goc, ma, { duyet: tam, giuHet: tamGiuHet, nguoi }).ha_muc : [];
  const viec = docViec(goc, ma);
  if (ketLuan === 'chap-nhan') kiemChapNhan(viec);
  viec.nghiem_thu = { nguoi, ket_luan: ketLuan, tieu_chi: tieuChi, ...(maGioiHan.length ? { gioi_han: gioiHan } : {}), ghi_chu: ghiChu, luc: new Date().toISOString() };
  ghiViec(goc, viec);
  ghiNhatKy(goc, ma, `${t('dieu-phoi', 'viec.logAcceptance', { person: nguoi, verdict: ketLuan })}${ghiChu ? ` — ${ghiChu}` : ''}`);
  // A false green the PO found lowers the aspect that let the work through with fewer checks (ha-muc.mjs)
  return ganHaMuc(viec, [...haTam, ...xetHaMuc(goc, { loai: 'nghiem-thu', cacMa: [ma] })]);
}

/**
 * The PO's verdict on one wave of a work item (acceptance in waves, spec C5; batch 7). The wave's report must have been
 * drawn (lap-phieu.mjs --dot n), and the provisional decisions about the wave's criteria, or about no criterion, reviewed.
 * Recorded in nghiem_thu_dot[n]; K12 then keeps the wave's manifest snapshot and the evidence it names. The work item itself
 * is still accepted at the end, on the final report.
 */
export function ghiNghiemThuDot(goc, ma, dot, { nguoi, ketLuan, tieuChi = {}, gioiHan = {}, ghiChu = '', tam = {}, tamGiuHet = false }) {
  const maGioiHan = kiemKetLuan(goc, ketLuan, gioiHan);
  const haTam = Object.keys(tam).length || tamGiuHet ? duyetTam(goc, ma, { duyet: tam, giuHet: tamGiuHet, nguoi }).ha_muc : [];
  const viec = docViec(goc, ma);
  const d = cacDot(viec)[dot];
  if (!d) throw new Error(t('dieu-phoi', 'viec.unknownWave', { code: ma, wave: dot, waves: Object.keys(cacDot(viec)).join(', ') || '—' }));
  const ngoai = [...Object.keys(tieuChi), ...maGioiHan].filter((m) => !d.ac.includes(m));
  if (ngoai.length) throw new Error(t('dieu-phoi', 'viec.waveCriteriaOutside', { codes: ngoai.join(', '), wave: dot, criteria: d.ac.join(', ') }));
  if (!existsSync(join(thuMucViec(goc, ma), `dot-${dot}`, 'phieu.md'))) throw new Error(t('dieu-phoi', 'viec.waveNoReport', { code: ma, wave: dot }));
  if (ketLuan === 'chap-nhan') {
    const cuaDot = (c) => {
      const ac = String(c.ac ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      return !ac.length || ac.some((m) => d.ac.includes(m));
    };
    const cho = tamChuaDuyet(viec).filter(cuaDot).map((c) => c.id);
    if (cho.length) throw new Error(t('dieu-phoi', 'viec.acceptNeedsReview', { count: cho.length, ids: cho.join(', '), first: cho[0] }));
    const lat = latChuaSua(viec).filter(cuaDot).map((c) => c.id);
    if (lat.length) throw new Error(t('dieu-phoi', 'viec.acceptFlippedOpen', { ids: lat.join(', '), first: lat[0] }));
  }
  viec.nghiem_thu_dot = { ...(viec.nghiem_thu_dot ?? {}), [dot]: { nguoi, ket_luan: ketLuan, goi: d.goi, ac: d.ac, tieu_chi: tieuChi, ...(maGioiHan.length ? { gioi_han: gioiHan } : {}), ghi_chu: ghiChu, luc: new Date().toISOString() } };
  ghiViec(goc, viec);
  ghiNhatKy(goc, ma, `${t('dieu-phoi', 'viec.logWaveAcceptance', { wave: dot, person: nguoi, verdict: ketLuan })}${ghiChu ? ` — ${ghiChu}` : ''}`);
  return ganHaMuc(viec, [...haTam, ...xetHaMuc(goc, { loai: 'nghiem-thu', cacMa: [ma], dot })]);
}

/** Throws when a work item may not be accepted yet; writes nothing. */
function kiemChapNhan(viec) {
  // Accepting means the PO has seen every decision made on their behalf, and what they changed is in the product
  const cho = tamChuaDuyet(viec).map((c) => c.id);
  if (cho.length) throw new Error(t('dieu-phoi', 'viec.acceptNeedsReview', { count: cho.length, ids: cho.join(', '), first: cho[0] }));
  const lat = latChuaSua(viec).map((c) => c.id);
  if (lat.length) throw new Error(t('dieu-phoi', 'viec.acceptFlippedOpen', { ids: lat.join(', '), first: lat[0] }));
  // A fast-lane work item completes without the Reviewer's grading: it is accepted only once the review afterwards passed
  if (viec.chuoi === 'lan-nhanh' && viec.cac_buoc.find((b) => b.ten === 'soat-sau')?.trang_thai !== 'xong') {
    throw new Error(t('dieu-phoi', 'viec.acceptNeedsAfterReview', { code: viec.ma }));
  }
}

/**
 * The PO's verdict on several work items at once (the batch report of the fast lane, lap-phieu.mjs --lo). Nothing is
 * written unless every one of them may take the verdict; per-item details (criteria checked by eye, limitations,
 * provisional decisions) are given one work item at a time.
 */
export function nghiemThuNhieu(goc, cacMa, { nguoi = 'PO', ketLuan, ghiChu = '' }) {
  if (!['chap-nhan', 'tu-choi'].includes(ketLuan)) throw new Error(t('dieu-phoi', 'viec.badVerdict'));
  const loi = [];
  for (const ma of cacMa) {
    try {
      const viec = docViec(goc, ma);
      if (ketLuan === 'chap-nhan') kiemChapNhan(viec);
    } catch (e) {
      loi.push(`${ma}: ${e.message}`);
    }
  }
  if (loi.length) throw new Error(t('dieu-phoi', 'viec.batchRefused', { count: loi.length, errors: loi.join('\n  ') }));
  return cacMa.map((ma) => ghiNghiemThu(goc, ma, { nguoi, ketLuan, ghiChu }));
}

/**
 * Agents with an agent-bat-dau but no agent-xong with the same log key: still running, or the runner was interrupted midway
 * (computer shut down, tab closed). A resumed run records agent-bat-dau again with the same key, so count per run.
 */
export function agentDangDo(viec) {
  const sk = viec.su_kien ?? [];
  const conLai = new Map();
  for (const s of sk) {
    if (s.loai === 'agent-bat-dau') conLai.set(s.nhat_ky, [...(conLai.get(s.nhat_ky) ?? []), s]);
    else if (s.loai === 'agent-xong') conLai.set(s.nhat_ky, (conLai.get(s.nhat_ky) ?? []).slice(1));
  }
  return [...conLai.values()].flat().sort((a, b) => String(a.luc).localeCompare(String(b.luc)));
}

/** First step that is neither done nor skipped; null when every step is done. */
export function buocTiepTheo(viec) {
  return viec.cac_buoc.find((b) => b.trang_thai !== 'xong' && b.trang_thai !== 'bo-qua') ?? null;
}

const xongHoacBoQua = (b) => b.trang_thai === 'xong' || b.trang_thai === 'bo-qua';

/**
 * Sends a fast-lane work item to the full chain (spec 7.2): QA, the Reviewer, the PO's acceptance and the Retro (changes
 * the object; the caller writes it). tu: what escalated it, 'kiem-may' (the risk screen or a bug fix without a test),
 * 'ha-cong-tac' (the PO lowered lan_nhanh) or 'soat-sau' (the review afterwards failed). Steps already done are kept.
 * moLai (review failed): the work is reopened from the build, and the earlier steps are kept in buoc_cu.
 */
export function leoThang(viec, { tu, lyDo = [], moLai = false }) {
  const luc = new Date().toISOString();
  if (moLai) {
    viec.buoc_cu = [...(viec.buoc_cu ?? []), ...viec.cac_buoc.map((b) => ({ ...b }))];
    const xay = { ...(viec.cac_buoc.find((b) => b.ten === 'xay') ?? buocMoi('xay')), trang_thai: 'cho', ghi_chu: lyDo.join('; '), mo_lai_luc: luc };
    viec.cac_buoc = [...viec.cac_buoc.filter((b) => b.ten === 'y-tuong'), xay, ...DUOI_DAY_DU.map(buocMoi)];
  } else {
    // The machine check, the release and the review afterwards belong to the fast lane: drop the ones not done yet
    viec.cac_buoc = viec.cac_buoc.filter((b) => b.ten !== 'soat-sau' && !(['kiem-may', 'phat-hanh'].includes(b.ten) && !xongHoacBoQua(b)));
    for (const ten of DUOI_DAY_DU) if (!viec.cac_buoc.some((b) => b.ten === ten)) viec.cac_buoc.push(buocMoi(ten));
  }
  viec.chuoi = 'leo-thang';
  viec.leo_thang = [...(viec.leo_thang ?? []), { tu, ly_do: lyDo, luc }];
  viec.su_kien = [...(viec.su_kien ?? []), { loai: 'leo-thang', tu, ly_do: lyDo, luc }];
  return viec;
}

/** The work item's kiem_chung right now: the value it was created with, or day-du at once when the PO lowered it (spec 7.3). */
export const kiemChungCua = (goc, viec) => tuChuCuaViec(viec, docCauHinh(goc), 'kiem_chung');

const docJson = (tep) => {
  try {
    return existsSync(tep) ? JSON.parse(readFileSync(tep, 'utf8')) : null;
  } catch {
    return null;
  }
};
/** The gate output and the risk of a slice for the Dev, in the work item's handoff folder (the PM's write zone). */
const tepGoi = (ma) => `giao/goi-${ma}.txt`;

/**
 * The slice commands (goi.mjs holds the rules): them, bo (the slice list), bat-dau (the Dev starts a slice), xong (the Dev
 * finished: full gate at HEAD and the slice's real risk), qa (QA measured the slices, read from manifest.json), cham (the
 * Reviewer graded a slice, read from danh-gia.json), xem. The runner must have run the role for the slice (C6-4); only the
 * PO may allow otherwise (boQuaRunner). chayCong can be replaced in tests. Returns { viec, kiemChung, ra }.
 */
export function lenhGoi(goc, ma, lenh, { goi = [], ac = [], ruiRo, tieuDe = '', dot, boQuaRunner = '', boQuaAnh = '', chayCong = chayCongDayDu } = {}) {
  const viec = docViec(goc, ma);
  const kiemChung = kiemChungCua(goc, viec);
  if (lenh === 'xem') return { viec, kiemChung, ra: null };
  const T = (khoa, thamSo) => t('dieu-phoi', `goi.${khoa}`, thamSo);
  const xay = viec.cac_buoc.find((b) => b.ten === 'xay');
  if (!xay) throw new Error(T('noBuild', { code: ma, lane: viec.lan }));
  if (xongHoacBoQua(xay)) throw new Error(T('buildDone', { code: ma }));
  if (!goi.length) throw new Error(T('needSlice'));
  if (!['them', 'bo'].includes(lenh) && buocTiepTheo(viec)?.ten !== 'xay') throw new Error(T('notBuildYet', { code: ma, step: buocTiepTheo(viec)?.ten ?? '—' }));
  const luc = new Date().toISOString();
  let boQua = '';
  const canChay = (agent, tu) => {
    if (daChayTu(viec, agent, tu)) return;
    if (!boQuaRunner.trim()) throw new Error(T('notThroughRunner', { agent, slices: goi.join(', '), code: ma }));
    boQua = boQuaRunner.trim();
  };
  let ra;
  let chiTiet = '';
  if (lenh === 'them') ra = themGoi(viec, { ma: goi[0], ac, ruiRo, tieuDe, dot, luc });
  else if (lenh === 'bo') ra = boGoi(viec, goi[0]);
  else if (lenh === 'bat-dau') {
    const head = commitHienTai(goc);
    if (!head) throw new Error(T('noGit', { code: ma }));
    ra = batDauGoi(viec, goi[0], { head, luc, kiemChung });
    if (xay.trang_thai === 'cho') Object.assign(xay, { trang_thai: 'dang-lam', luc });
  } else if (lenh === 'xong') {
    const g = kiemGoi(viec, goi[0], 'dang-xay');
    canChay('dev', chayTuKhi(g, 'dev'));
    const head = commitHienTai(goc);
    if (!head || head === g.commit_truoc) throw new Error(T('noCommit', { slice: g.ma, commit: String(head ?? '').slice(0, 7) }));
    const chua = chuaCommit(goc);
    if (chua.length) throw new Error(T('uncommitted', { files: chua.slice(0, 5).join(', ') }));
    const cauHinh = docCauHinh(goc);
    const cong = chayCong(goc);
    const doi = docDiff(goc, g.commit_truoc, head);
    // Ceilings frozen at creation, or the config's when lowered since: never higher than the work item started with
    const hienTai = tranGoi(docTuChu(cauHinh).tham_so);
    const dongBang = viec.tran_goi ?? hienTai;
    const tran = { tep: Math.min(dongBang.tep, hienTai.tep), dong: Math.min(dongBang.dong, hienTai.dong) };
    const ruiRoGoi = mucRuiRoGoi({ keHoach: g.rui_ro_ke_hoach, doi, thuVien: thuVienDoi(goc, g.commit_truoc, head, doi), cauHinh, tran });
    ra = { ...xongGoi(viec, g.ma, { cong, ruiRo: ruiRoGoi, head, luc }), cong, ruiRo: ruiRoGoi };
    const tep = join(thuMucViec(goc, ma), tepGoi(g.ma));
    mkdirSync(dirname(tep), { recursive: true });
    writeFileSync(tep, `${[T('file.head', { slice: g.ma, code: ma, commit: head.slice(0, 7), result: T(cong.xanh ? 'green' : 'red'), seconds: cong.giay }), cong.cuoi, '', T('file.risk', { level: ruiRoGoi.muc, files: ruiRoGoi.so_tep, lines: ruiRoGoi.so_dong, reasons: ruiRoGoi.ly_do.join('; ') || '—' })].join('\n')}\n`);
    chiTiet = cong.xanh ? T('logGreen', { level: ruiRoGoi.muc }) : T('logRed');
  } else if (lenh === 'qa') {
    const ds = goi.map((m) => kiemGoi(viec, m, 'cho-qa'));
    canChay('qa', ds.map((g) => chayTuKhi(g, 'qa')).sort().at(-1));
    const chua = anhChuaXem(goc, viec);
    if (chua.length && !boQuaAnh.trim()) throw new Error(t('dieu-phoi', 'viec.unviewedImages', { count: chua.length, examples: chua.slice(0, 5).join(', ') }));
    ra = qaGoi(viec, goi, { manifest: docJson(join(thuMucViec(goc, ma), 'manifest.json')), kiemChung, head: commitHienTai(goc), luc });
    if (chua.length) viec.su_kien.at(-1).bo_qua_anh = boQuaAnh.trim();
    chiTiet = ra.map((r) => `${r.ma}=${r.ket_qua}`).join(', ');
  } else if (lenh === 'cham') {
    const g = kiemGoi(viec, goi[0], 'cho-cham');
    canChay('reviewer', chayTuKhi(g, 'reviewer'));
    ra = chamGoi(viec, g.ma, { danhGia: docJson(join(thuMucViec(goc, ma), 'danh-gia.json')), luc });
    chiTiet = ra.ket_qua;
  } else throw new Error(t('dieu-phoi', 'viec.usage'));
  if (boQua) viec.su_kien.at(-1).bo_qua_runner = boQua;
  // The build is done once every slice is
  if (['qa', 'cham'].includes(lenh) && moiGoiXong(viec)) {
    Object.assign(xay, { trang_thai: 'xong', ghi_chu: T('buildDoneNote', { count: viec.goi.length }), luc });
    chiTiet += `; ${T('buildDoneNote', { count: viec.goi.length })}`;
  }
  ghiViec(goc, viec);
  ghiNhatKy(goc, ma, T('log', { command: lenh, slices: goi.join(', '), details: chiTiet || '—' }) + (boQua ? t('dieu-phoi', 'viec.skippedRunner', { agent: lenh === 'cham' ? 'reviewer' : lenh === 'qa' ? 'qa' : 'dev', reason: boQua }) : ''));
  return { viec, kiemChung, ra };
}

function tomTat(viec) {
  const ky = { cho: '·', 'dang-lam': '▶', xong: '✓', 'bo-qua': '–', 'cho-nguoi': '⛳' };
  const dong = [
    t('dieu-phoi', 'viec.summaryHead', { code: viec.ma, title: viec.tieu_de, lane: viec.lan }),
    t('dieu-phoi', 'viec.summaryCondition', { condition: viec.dieu_kien_hoan_thanh }),
  ];
  if (viec.chuoi === 'lan-nhanh') dong.push(t('dieu-phoi', 'viec.summaryFastLane'));
  const leo = viec.leo_thang?.at(-1);
  if (leo) dong.push(t('dieu-phoi', 'viec.summaryEscalated', { reasons: leo.ly_do.join('; ') }));
  for (const b of viec.cac_buoc) dong.push(`  ${ky[b.trang_thai] ?? '?'} ${moTaBuoc(b)} (${b.agent})${b.ghi_chu ? ` — ${b.ghi_chu}` : ''}`);
  if (viec.goi?.length) dong.push(inBangGoi(viec, viec.tu_chu?.kiem_chung ?? 'day-du').replace(/^/gm, '  '));
  const tiep = buocTiepTheo(viec);
  dong.push(
    tiep
      ? `${t('dieu-phoi', 'viec.summaryNext', { step: moTaBuoc(tiep), agent: tiep.agent })}${tiep.diem_dung ? ` (${tiep.diem_dung})` : ''}`
      : t('dieu-phoi', 'viec.summaryAllDone'),
  );
  return dong.join('\n');
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Autonomy settings the harness cannot read: reported on stderr for the PM to pass on (only the PO edits the config). */
function nhacLoiTuChu(goc) {
  const { loi } = docTuChu(docCauHinh(goc));
  if (loi.length) console.error(t('dieu-phoi', 'viec.warnAutonomy', { errors: loi.join('; ') }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [lenh, ...args] = process.argv.slice(2);
  const goc = resolve(giaTri(args, '--goc') ?? process.cwd());
  const ma = giaTri(args, '--ma');
  try {
    if (lenh === 'tao') {
      const thamSo = {
        ma,
        lan: giaTri(args, '--lan'),
        tieuDe: giaTri(args, '--tieu-de') ?? '',
        ac: moRongMa(giaTri(args, '--ac')),
        dieuKien: giaTri(args, '--dieu-kien'),
      };
      const tepYc = giaTri(args, '--yc');
      thamSo.canAnh = args.includes('--can-anh');
      // A project with no product yet makes every request an MVP; checked automatically unless --co-san-pham / --khong-co-san-pham is given
      const viec = tepYc ? taoViecTuYeuCau(goc, { ...thamSo, tepYc: resolve(goc, tepYc), coSanPham: coSanPhamTuCo(args, goc) }) : taoViec(goc, thamSo);
      nhacLoiTuChu(goc);
      nhacNhieuTieuChi(viec);
      console.log(tomTat(viec));
    } else if (lenh === 'su-kien') {
      const suKien = { loai: giaTri(args, '--loai') };
      if (SU_KIEN_CHI_HARNESS.has(suKien.loai)) throw new Error(t('dieu-phoi', 'viec.eventHarnessOnly', { type: suKien.loai }));
      const truong = { '--noi-dung': 'noi_dung', '--lat': 'lat', '--ket-qua': 'ket_qua', '--mo-ta': 'mo_ta', '--ac': 'ac', '--truong-hop': 'truong_hop', '--ghi-chu': 'ghi_chu', '--de-xuat': 'de_xuat', '--dao-nguoc': 'dao_nguoc', '--loai-cau': 'loai_cau', '--agent': 'agent', '--id': 'id', '--ly-do': 'ly_do', '--nguoi': 'nguoi' };
      for (const [co, ten] of Object.entries(truong)) if (giaTri(args, co) !== undefined) suKien[ten] = giaTri(args, co);
      if (suKien.loai === 'cau-hoi') suKien.thu_nghiem_duoc = args.includes('--thu-nghiem-duoc');
      if (suKien.loai === 'vong-sua') suKien.doi_cach = args.includes('--doi-cach');
      if (suKien.truong_hop !== undefined) suKien.truong_hop = Number(suKien.truong_hop);
      if (args.includes('--doi-cach-do')) suKien.doi_cach_do = true;
      if (suKien.loai === 'nguoi-xu-ly' && args.includes('--theo-de-xuat')) suKien.theo_de_xuat = true;
      if (suKien.loai === 'nguoi-xu-ly' && args.includes('--khong-theo-de-xuat')) suKien.theo_de_xuat = false;
      const sauGhi = ghiSuKien(goc, ma, suKien);
      console.log(t('dieu-phoi', 'viec.eventRecorded', { type: suKien.loai, code: ma }));
      // A question: say its code and whether the work carries on with the proposal or stops for the PO
      const cauHoi = suKien.loai === 'cau-hoi' ? sauGhi.su_kien.at(-1) : null;
      if (cauHoi?.tam) console.log(t('dieu-phoi', 'viec.questionProvisional', { id: cauHoi.id, pending: tamChuaDuyet(sauGhi).length, code: ma }));
      else if (cauHoi && cauHoi.thu_nghiem_duoc !== true) {
        console.log(t('dieu-phoi', 'viec.questionStops', { id: cauHoi.id }) + (cauHoi.dung_vi?.length ? t('dieu-phoi', 'viec.questionWhyStops', { reasons: cauHoi.dung_vi.join('; ') }) : ''));
      }
    } else if (lenh === 'tam') {
      const duyet = docDuyetTam(giaTri(args, '--duyet'));
      const giuHet = args.includes('--giu-het');
      const viec = Object.keys(duyet).length || giuHet ? duyetTam(goc, ma, { duyet, giuHet, nguoi: giaTri(args, '--nguoi') ?? 'PO' }) : docViec(goc, ma);
      const tep = ghiTepQuyetDinh(goc, viec);
      console.log(inQuyetDinh(viec) + (tep ? `\n\n${t('dieu-phoi', 'viec.decisionsFile', { file: tep })}` : ''));
      if (viec.ha_muc?.length) console.log(`\n${inHaMuc(viec.ha_muc)}`);
    } else if (lenh === 'buoc') {
      console.log(tomTat(capNhatBuoc(goc, ma, { ten: giaTri(args, '--ten'), trangThai: giaTri(args, '--trang-thai'), ghiChu: giaTri(args, '--ghi-chu'), boQuaAnh: giaTri(args, '--bo-qua-anh') ?? '', boQuaRunner: giaTri(args, '--bo-qua-runner') ?? '' })));
    } else if (lenh === 'ac') {
      const { viec, daThem, daBo } = capNhatAc(goc, ma, { tuDacTa: giaTri(args, '--tu-dac-ta') ?? null, them: moRongMa(giaTri(args, '--them')), bo: moRongMa(giaTri(args, '--bo')) });
      console.log(
        t('dieu-phoi', 'viec.acSummary', { code: ma, count: viec.ac.length }) +
          (daThem.length ? t('dieu-phoi', 'viec.acSummaryAdded', { count: daThem.length }) : '') +
          (daBo.length ? t('dieu-phoi', 'viec.acSummaryRemoved', { codes: daBo.join(', ') }) : '') +
          '.',
      );
      console.log(`  ${viec.ac.join(', ')}`);
      nhacNhieuTieuChi(viec);
    } else if (lenh === 'nghiem-thu' && String(ma ?? '').includes(',')) {
      // Several work items in one verdict (the fast lane's batch report): no per-item details
      if (['--ac', '--gioi-han', '--tam'].some((co) => giaTri(args, co) !== undefined) || args.includes('--tam-giu-het')) throw new Error(t('dieu-phoi', 'viec.batchNoDetails'));
      const cacMa = ma.split(',').map((x) => x.trim()).filter(Boolean);
      const ds = nghiemThuNhieu(goc, cacMa, { nguoi: giaTri(args, '--nguoi') ?? 'PO', ketLuan: giaTri(args, '--ket-luan'), ghiChu: giaTri(args, '--ghi-chu') ?? '' });
      console.log(t('dieu-phoi', 'viec.batchRecorded', { count: ds.length, verdict: giaTri(args, '--ket-luan'), codes: cacMa.join(', ') }));
      const ha = ds.flatMap((v) => v.ha_muc ?? []);
      if (ha.length) console.log(`\n${inHaMuc(ha)}`);
    } else if (lenh === 'goi') {
      // node viec.mjs goi them|bo|bat-dau|xong|qa|cham|xem --ma VIEC-001 --goi 2a[,2b] [--ac AC-01,AC-02 --rui-ro thap --tieu-de "…" --dot 1]
      const [con] = args;
      const { viec, kiemChung, ra } = lenhGoi(goc, ma, con, {
        goi: String(giaTri(args, '--goi') ?? '').split(',').map((x) => x.trim()).filter(Boolean),
        ac: moRongMa(giaTri(args, '--ac')),
        ruiRo: giaTri(args, '--rui-ro'),
        tieuDe: giaTri(args, '--tieu-de') ?? '',
        dot: giaTri(args, '--dot') === undefined ? undefined : Number(giaTri(args, '--dot')),
        boQuaRunner: giaTri(args, '--bo-qua-runner') ?? '',
        boQuaAnh: giaTri(args, '--bo-qua-anh') ?? '',
      });
      if (con === 'xong') {
        console.log(t('dieu-phoi', ra.ket_qua === 'xanh' ? 'goi.cli.green' : 'goi.cli.red', { slice: ra.goi.ma, level: ra.ruiRo.muc, reasons: ra.ruiRo.ly_do.join('; ') || '—', file: `.harness/viec/${ma}/${tepGoi(ra.goi.ma)}`, seconds: ra.cong.giay }));
      }
      for (const r of Array.isArray(ra) ? ra : ra?.ket_qua && con !== 'xong' ? [ra] : []) console.log(t('dieu-phoi', `goi.cli.${r.ket_qua}`, { slice: r.ma, state: t('dieu-phoi', `goi.state.${r.trang_thai}`), codes: (r.truot ?? []).join(', ') }));
      console.log(inBangGoi(viec, kiemChung));
      if (con === 'xong' && ra.ket_qua !== 'xanh') process.exit(1);
    } else if (lenh === 'cong' || lenh === 'soat') {
      // The fast lane's machine check and batch review live in lan-nhanh.mjs, which imports this file: run it as its own process
      const r = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'lan-nhanh.mjs'), lenh, ...args, '--goc', goc], { stdio: 'inherit' });
      process.exit(r.status ?? 1);
    } else if (lenh === 'nghiem-thu') {
      // --ac "AC-06=dat:checked the tray menu by eye" (several entries separated by ";")
      const tieuChi = {};
      for (const muc of (giaTri(args, '--ac') ?? '').split(';').map((x) => x.trim()).filter(Boolean)) {
        const [maAc, phan] = muc.split('=');
        const [ket_qua, ...cach] = (phan ?? '').split(':');
        tieuChi[maAc.trim()] = { ket_qua: ket_qua.trim(), cach: cach.join(':').trim() };
      }
      // --gioi-han "AC-35=QĐ-0014:VIEC-004;AC-33=QĐ-0014:VIEC-004" (failed criteria the PO accepts as limitations)
      const gioiHan = {};
      for (const muc of (giaTri(args, '--gioi-han') ?? '').split(';').map((x) => x.trim()).filter(Boolean)) {
        const [maAc, phan] = muc.split('=');
        const [can_cu, ...conMo] = (phan ?? '').split(':');
        gioiHan[maAc.trim()] = { can_cu: can_cu.trim(), con_mo_o: conMo.join(':').trim() || null };
      }
      const chung = { nguoi: giaTri(args, '--nguoi') ?? 'PO', ketLuan: giaTri(args, '--ket-luan'), tieuChi, gioiHan, ghiChu: giaTri(args, '--ghi-chu') ?? '', tam: docDuyetTam(giaTri(args, '--tam')), tamGiuHet: args.includes('--tam-giu-het') };
      // --dot n: the PO's verdict on one wave (its report: lap-phieu.mjs --dot n)
      const dot = giaTri(args, '--dot');
      if (dot !== undefined && !/^[1-9]\d*$/.test(dot)) throw new Error(t('dieu-phoi', 'goi.badWave', { value: dot }));
      const viec = dot ? ghiNghiemThuDot(goc, ma, Number(dot), chung) : ghiNghiemThu(goc, ma, chung);
      if (dot) console.log(t('dieu-phoi', 'viec.waveRecorded', { code: ma, wave: dot, verdict: chung.ketLuan }));
      console.log(tomTat(viec));
      if (viec.ha_muc?.length) console.log(`\n${inHaMuc(viec.ha_muc)}`);
    } else if (lenh === 'tiep') {
      // The PM only calls tiep after the previous agent has finished; an agent-bat-dau without agent-xong means that run was
      // interrupted (computer shut down, tab closed). Report on stderr so the JSON line the PM reads on stdout stays intact (debt 9, ghi-chu 01/12).
      for (const s of agentDangDo(docViec(goc, ma))) {
        console.error(
          t('dieu-phoi', 'viec.warnUnfinished', { agent: s.agent, time: new Date(s.luc).toLocaleString(t('dieu-phoi', 'common.locale'), { hour12: false }) }) +
            (s.ma_phien ? t('dieu-phoi', 'viec.warnResume', { agent: s.agent, session: s.ma_phien }) : ''),
        );
      }
      // The project has unit tests but no declared test command: the gate runs no tests at any commit (debt 4, ghi-chu PH-07).
      // Only the PO may edit the config, so remind here for the PM to call the PO, usually right after the Architect (Checkpoint 2).
      const chuaKhai = testChuaKhai({ goc, cauHinh: docCauHinh(goc), tep: tepCuaDuAn(goc) });
      if (chuaKhai) {
        console.error(
          t('dieu-phoi', 'viec.warnTestNotDeclared', { evidence: chuaKhai.dauHieu, commands: chuaKhai.thieu.map((x) => `lenh.${x}`).join(', '), how: CACH_KHAI }),
        );
      }
      nhacLoiTuChu(goc);
      const { buoc, dung } = tiepTheo(goc, ma);
      // Decisions the spec does not hold yet, and decisions the PO flipped that nobody has fixed: notes for the PM to act on
      const viecHienTai = docViec(goc, ma);
      const gom = buoc ? nhacGom(viecHienTai, buoc) : null;
      if (gom) console.error(t('dieu-phoi', `viec.warnFold.${gom.vi}`, { count: gom.so }) + t('dieu-phoi', 'viec.warnFoldHow', { code: ma }));
      const lat = latChuaSua(viecHienTai);
      if (lat.length) console.error(t('dieu-phoi', 'viec.warnFlipped', { ids: lat.map((c) => c.id).join(', '), first: lat[0].id }));
      // Fast-lane steps no agent runs one by one: the machine check, and the review afterwards in batches
      if (!dung.length && buoc?.ten === 'kiem-may') console.error(t('dieu-phoi', 'viec.hintMachine', { code: ma }));
      if (!dung.length && buoc?.ten === 'soat-sau') console.error(t('dieu-phoi', 'viec.hintAfterReview'));
      // A build step with a slice table: say what to do at slice level ({ vai, lenh, goi }), added to the JSON line below
      const goiTiep = buoc?.ten === 'xay' && viecHienTai.goi?.length ? viecGoiTiep(viecHienTai, kiemChungCua(goc, viecHienTai)) : null;
      if (!dung.length && goiTiep) console.error(t('dieu-phoi', `goi.hint.${goiTiep.lenh}`, { slices: goiTiep.goi.join(','), role: goiTiep.vai, code: ma }));
      // What may run at the same time as the next step (batch 7a): the Reviewer next to the Dev, the BA folding decisions
      // into the spec during the build. Whether the PM runs them together follows song_song (spec 7.3)
      const cungLuc = [...(goiTiep?.cung_luc ?? [])];
      if (gom && ['nguong', 'doi-cach-do'].includes(gom.vi) && buoc?.ten === 'xay') cungLuc.push({ vai: 'ba', lenh: 'gom-dac-ta' });
      if (!dung.length && cungLuc.length) {
        const ss = docTuChu(docCauHinh(goc));
        const viecCung = cungLuc.map((x) => (x.goi ? t('dieu-phoi', `goi.next.${x.lenh}`, { slices: x.goi.join(', '), role: x.vai }) : t('dieu-phoi', 'viec.foldAlongside'))).join('; ');
        console.error(t('dieu-phoi', `viec.hintParallel.${ss.mat.song_song.gia_tri}`, { what: viecCung, max: ss.tham_so.song_song_toi_da }));
      }
      // A wave whose slices are all done and that the PO has not accepted yet: its report is due (acceptance in waves)
      for (const [n, d] of Object.entries(cacDot(viecHienTai))) {
        if (d.xong && !viecHienTai.nghiem_thu_dot?.[n]) console.error(t('dieu-phoi', 'viec.hintWave', { wave: n, code: ma, criteria: d.ac.join(', ') }));
      }
      // A Retro in the middle of a long work item: after an accepted wave, or after enough learning signals (spec C7)
      const retroGiua = dung.length ? null : retroDenHan(viecHienTai, { nguong: docTuChu(docCauHinh(goc)).tham_so.retro_giua_viec, buoc });
      if (retroGiua) {
        const vi = retroGiua.dot.length ? t('dieu-phoi', 'viec.retroDue.waves', { waves: retroGiua.dot.join(', ') }) : t('dieu-phoi', 'viec.retroDue.signals', { count: retroGiua.so, max: retroGiua.nguong });
        console.error(t('dieu-phoi', 'viec.hintRetro', { why: vi, code: ma }));
      }
      if (dung.length) {
        console.log(t('dieu-phoi', 'viec.stopCallPo', { code: ma, step: buoc.ten }));
        for (const d of dung) console.log(`  (${d.truong_hop}) ${d.ten}\n      ${d.ly_do.join('\n      ')}`);
        console.log(t('dieu-phoi', 'viec.stopHowToRecord'));
        process.exit(3);
      }
      console.log(buoc ? JSON.stringify({ ...buoc, ...(goiTiep ? { goi: goiTiep } : {}), ...(cungLuc.length ? { cung_luc: cungLuc } : {}), ...(retroGiua ? { retro_giua: retroGiua } : {}) }) : 'xong');
    } else if (lenh === 'xem') {
      // Only real work items (a folder with trang-thai.json): a fresh project's .harness/viec/ holds just a .gitkeep
      const thuMucViec = join(goc, '.harness', 'viec');
      const danhSach = ma ? [ma] : existsSync(thuMucViec) ? readdirSync(thuMucViec).filter((m) => existsSync(join(thuMucViec, m, 'trang-thai.json'))) : [];
      console.log(danhSach.length ? danhSach.map((m) => tomTat(docViec(goc, m))).join('\n\n') : t('dieu-phoi', 'viec.noItems'));
    } else {
      console.log(t('dieu-phoi', 'viec.usage'));
      process.exit(2);
    }
  } catch (e) {
    console.error(t('dieu-phoi', 'common.error', { message: e.message }));
    process.exit(1);
  }
}
