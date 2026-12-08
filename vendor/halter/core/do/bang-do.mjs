#!/usr/bin/env node
// C8 metrics board: 7 quality metrics that tell whether the harness is getting better, and 7 speed and autonomy numbers
// (batch 8) that tell whether raising autonomy bought speed. Spec: docs/harness-spec.md section 5 (C8).
// It only READS existing data, writes nothing: git, the learning log (.harness/so-hoc.jsonl), the cost log
// (.harness/chi-phi.jsonl), the state and assessment of each work item (.harness/viec/<ma>/trang-thai.json, danh-gia.json),
// the gate's time log in the git directory and the PM's session transcripts (phien-pm.mjs).
// A metric without data says "no data yet" instead of guessing a 0.
//
//   node core/do/bang-do.mjs [--goc <du-an>] [--ngay 30] [--json]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cacCauHoi } from '../dieu-phoi/quyet-dinh-tam.mjs';
import { docSoHoc } from '../hoc/so-hoc.mjs';
import { t } from '../lib/i18n.mjs';
import { docThoiGianCong } from '../lib/thoi-gian-cong.mjs';
import { phienPm } from './phien-pm.mjs';

/** Lesson kinds counted as "the PO had to correct" (a product decision is the PO choosing a direction, not fixing an agent's mistake). */
export const LOAI_SUA = new Set(['sua-dac-ta', 'gu', 'loi-san-pham', 'loi-ky-thuat', 'cham-lech', 'doi-muc-rui-ro', 'chua-phan-loai']);
export const LOAI_LOI = new Set(['loi-san-pham', 'loi-ky-thuat']);
/**
 * Checkpoint number inside the free-text diem_dung of a step ("Điểm dừng 1: …" in data written so far; "Checkpoint 1: …" if
 * the work-item module writes it in English).
 */
export const SO_DIEM_DUNG = /(?:Điểm dừng|Checkpoint) (\d+)/;

const k = (key, params) => t('do', `bangDo.${key}`, params);
const docJson = (tep) => (existsSync(tep) ? JSON.parse(readFileSync(tep, 'utf8')) : null);
const tyLe = (tu, mau) => (mau > 0 ? tu / mau : null);

/** Every work item in .harness/viec/, with the Reviewer's assessment if any. */
export function docCacViec(goc) {
  const thuMuc = join(goc, '.harness', 'viec');
  if (!existsSync(thuMuc)) return [];
  return readdirSync(thuMuc)
    .map((ma) => ({ viec: docJson(join(thuMuc, ma, 'trang-thai.json')), danhGia: docJson(join(thuMuc, ma, 'danh-gia.json')) }))
    .filter((x) => x.viec);
}

/** Lesson source "diem-dung-3/VIEC-001" → { so: 3, ma: 'VIEC-001' }. */
function tachNguonDiemDung(nguon = '') {
  const m = /^diem-dung-(\d+)\/(.+)$/.exec(nguon.trim());
  return m ? { so: Number(m[1]), ma: m[2].trim() } : null;
}

/** Lessons whose source is checkpoint number `so` of this work item (matching the work-item code, or a request code the item mentions). */
function baiHocTaiDiemDung(baiHoc, viec, so) {
  const chuViec = JSON.stringify(viec);
  return baiHoc.filter((b) => {
    const n = tachNguonDiemDung(b.nguon);
    return n && n.so === so && (n.ma === viec.ma || new RegExp(`\\b${n.ma.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(chuViec));
  });
}

// ---------- 7 metrics ----------

export function tyLeHoanTac(goc, { ngay = 30 } = {}) {
  let tho;
  try {
    tho = execFileSync('git', ['-C', goc, 'log', `--since=${ngay} days ago`, '--format=%H%x1f%B%x1e'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return { gia_tri: null, chi_tiet: [k('noGit')] };
  }
  const cacCommit = tho.split('\x1e').map((x) => x.trim()).filter(Boolean).map((x) => {
    const [sha, than = ''] = x.split('\x1f');
    return { sha, than };
  });
  const biHoanTac = new Set();
  for (const c of cacCommit) for (const m of c.than.matchAll(/This reverts commit ([0-9a-f]{7,40})/g)) biHoanTac.add(m[1]);
  const trongKy = cacCommit.filter((c) => [...biHoanTac].some((h) => c.sha.startsWith(h)));
  return {
    gia_tri: tyLe(trongKy.length, cacCommit.length),
    tu: trongKy.length,
    mau: cacCommit.length,
    chi_tiet: [k('revertSummary', { reverted: trongKy.length, total: cacCommit.length, days: ngay }), ...trongKy.map((c) => `  ${c.sha.slice(0, 7)} ${c.than.split('\n')[0]}`)],
  };
}

export function loiLapLai(baiHoc) {
  if (!baiHoc.length) return { gia_tri: null, chi_tiet: [k('emptyLog')] };
  const ds = baiHoc.filter((b) => b.loai === 'loi-ky-thuat' && (b.so_lan ?? 1) >= 2 && b.trang_thai !== 'da-thanh-tram-kiem');
  return { gia_tri: ds.length, chi_tiet: ds.length ? ds.map((b) => `  ${k('repeatedItem', { id: b.id, times: b.so_lan, status: b.trang_thai, description: b.mo_ta })}`) : [k('noRepeated')] };
}

export function daThanhTramKiem(baiHoc) {
  const ds = baiHoc.filter((b) => b.trang_thai === 'da-thanh-tram-kiem');
  return { gia_tri: tyLe(ds.length, baiHoc.length), tu: ds.length, mau: baiHoc.length, chi_tiet: baiHoc.length ? ds.map((b) => `  ${b.id} → ${b.noi_cat ?? '?'}`) : [k('emptyLog')] };
}

/**
 * Each lesson raised at a checkpoint counts for ONE work item only: the earliest-created item that mentions the lesson's source.
 * Several items sharing one review (VIEC-002 shares Checkpoint 1 with VIEC-001) are not counted twice (harness debt "metrics
 * board double-counts Checkpoint 1", fixed 01/12/2026). Returns a function (viec, so) → lessons of that checkpoint.
 */
export function chiaBaiHocTheoDiemDung(cacViec, baiHoc) {
  const daTinh = new Map(); // lesson id → work-item code that took it
  const theoThuTu = [...cacViec].sort((a, b) => String(a.viec.tao_luc ?? a.viec.ma).localeCompare(String(b.viec.tao_luc ?? b.viec.ma)));
  for (const { viec } of theoThuTu) {
    for (const so of [1, 2, 3]) for (const b of baiHocTaiDiemDung(baiHoc, viec, so)) if (!daTinh.has(b.id)) daTinh.set(b.id, viec.ma);
  }
  return (viec, so) => baiHocTaiDiemDung(baiHoc, viec, so).filter((b) => daTinh.get(b.id) === viec.ma);
}

export function xanhGia(cacViec, baiHoc) {
  const daNghiemThu = cacViec.filter(({ viec }) => viec.nghiem_thu);
  const cuaDiemDung = chiaBaiHocTheoDiemDung(cacViec, baiHoc);
  const gia = [];
  for (const { viec } of daNghiemThu) {
    const nt = viec.nghiem_thu;
    const lyDo = [];
    if (nt.ket_luan === 'tu-choi') lyDo.push(k('rejectedAcceptance'));
    for (const [ac, kq] of Object.entries(nt.tieu_chi ?? {})) if (kq.ket_qua !== 'dat') lyDo.push(k('poGraded', { ac, result: kq.ket_qua }));
    for (const b of cuaDiemDung(viec, 3)) if (LOAI_LOI.has(b.loai)) lyDo.push(`${b.id} (${b.loai})`);
    if (lyDo.length) gia.push(`  ${viec.ma}: ${lyDo.join('; ')}`);
  }
  return {
    gia_tri: daNghiemThu.length ? gia.length : null,
    tu: gia.length,
    mau: daNghiemThu.length,
    chi_tiet: daNghiemThu.length ? [k('falseGreenSummary', { bad: gia.length, total: daNghiemThu.length }), ...gia] : [k('noAcceptanceYet')],
  };
}

/**
 * How many times the PO stepped in while an agent was running, per work item, from the cost log: mailbox messages (background
 * runner, loi_nhan_nguoi), typing and interrupting in a terminal session (nguoi_go, nguoi_ngat). Not a checkpoint, so it is
 * only listed in the details, not counted in the rate.
 */
export function chenNgangTheoViec(goc) {
  const tep = goc ? join(goc, '.harness', 'chi-phi.jsonl') : null;
  const theoViec = new Map();
  if (!tep || !existsSync(tep)) return theoViec;
  for (const d of readFileSync(tep, 'utf8').split('\n').filter((x) => x.trim())) {
    let dong;
    try {
      dong = JSON.parse(d);
    } catch {
      continue;
    }
    const v = theoViec.get(dong.ma_viec) ?? { hop_thu: 0, go: 0, ngat: 0 };
    v.hop_thu += dong.loi_nhan_nguoi ?? 0;
    v.go += dong.nguoi_go ?? 0;
    v.ngat += dong.nguoi_ngat ?? 0;
    theoViec.set(dong.ma_viec, v);
  }
  return theoViec;
}

export function tyLeCanThiep(cacViec, baiHoc, goc = null) {
  const cuaDiemDung = chiaBaiHocTheoDiemDung(cacViec, baiHoc);
  const diemDung = [];
  for (const { viec } of cacViec) {
    for (const buoc of viec.cac_buoc ?? []) {
      if (!buoc.diem_dung || buoc.trang_thai !== 'xong') continue;
      const so = Number(SO_DIEM_DUNG.exec(buoc.diem_dung)?.[1]);
      const sua = cuaDiemDung(viec, so).filter((b) => LOAI_SUA.has(b.loai)).map((b) => b.id);
      if (so === 3 && viec.nghiem_thu?.ket_luan === 'tu-choi') sua.push(k('rejectedShort'));
      diemDung.push({ ten: k('checkpointName', { ma: viec.ma, n: so }), sua });
    }
  }
  const coSua = diemDung.filter((d) => d.sua.length);
  const chen = [...chenNgangTheoViec(goc)].filter(([, v]) => v.hop_thu + v.go + v.ngat > 0);
  return {
    gia_tri: tyLe(coSua.length, diemDung.length),
    tu: coSua.length,
    mau: diemDung.length,
    chi_tiet: [
      ...diemDung.map((d) => `  ${d.ten}: ${d.sua.length ? k('editedByPo', { ids: d.sua.join(', ') }) : k('approvedNoEdits')}`),
      ...chen.map(([ma, v]) => `  ${k('steppedIn', { ma, total: v.hop_thu + v.go + v.ngat, mailbox: v.hop_thu, typed: v.go, interrupted: v.ngat })}`),
    ],
  };
}

/**
 * Compare the Reviewer's results with the PO's at acceptance, per criterion. If the PO accepted without grading any criterion
 * themselves, they are taken to follow the Reviewer; if the PO rejected without naming a criterion, that criterion is
 * "unclear" and not counted.
 */
export function dongThuan(cacViec) {
  let cung = 0;
  let tong = 0;
  const lech = [];
  for (const { viec, danhGia } of cacViec) {
    if (!viec.nghiem_thu || !danhGia?.tieu_chi) continue;
    const nt = viec.nghiem_thu;
    for (const tc of danhGia.tieu_chi) {
      const nguoi = nt.tieu_chi?.[tc.ma]?.ket_qua ?? (nt.ket_luan === 'chap-nhan' ? tc.ket_qua : null);
      if (!nguoi) continue;
      tong++;
      if (nguoi === tc.ket_qua) cung++;
      else lech.push(`  ${k('disagreement', { ma: viec.ma, ac: tc.ma, reviewer: tc.ket_qua, person: nguoi })}`);
    }
  }
  return { gia_tri: tyLe(cung, tong), tu: cung, mau: tong, chi_tiet: tong ? [k('agreementSummary', { same: cung, total: tong }), ...lech] : [k('noAgreementData')] };
}

export function chiPhiMoiViec(goc) {
  const tep = join(goc, '.harness', 'chi-phi.jsonl');
  if (!existsSync(tep)) return { gia_tri: null, chi_tiet: [k('noCostLog')] };
  const theoViec = new Map();
  for (const d of readFileSync(tep, 'utf8').split('\n').filter((x) => x.trim())) {
    const dong = JSON.parse(d);
    const v = theoViec.get(dong.ma_viec) ?? { usd: 0, lan: 0, khongRo: 0 };
    v.lan++;
    if (typeof dong.chi_phi_usd === 'number') v.usd += dong.chi_phi_usd;
    else v.khongRo++;
    theoViec.set(dong.ma_viec, v);
  }
  const gia_tri = Object.fromEntries([...theoViec].map(([ma, v]) => [ma, Math.round(v.usd * 10000) / 10000]));
  return {
    gia_tri,
    chi_tiet: [...theoViec].map(([ma, v]) => `  ${k('costItem', { ma, usd: v.usd.toFixed(4), calls: v.lan, unknown: v.khongRo ? k('unknownCost', { count: v.khongRo }) : '' })}`),
  };
}

/** Compute all 7 metrics for a project. */
export function tinhBangDo(goc, { ngay = 30 } = {}) {
  const baiHoc = [...docSoHoc(goc).values()];
  const cacViec = docCacViec(goc);
  return [
    { ma: 'hoan-tac', ten: k('metric.revert'), kieu: 'ty-le', ...tyLeHoanTac(goc, { ngay }) },
    { ma: 'loi-lap-lai', ten: k('metric.repeated'), kieu: 'dem', ...loiLapLai(baiHoc) },
    { ma: 'thanh-tram-kiem', ten: k('metric.toChecks'), kieu: 'ty-le', ...daThanhTramKiem(baiHoc) },
    { ma: 'xanh-gia', ten: k('metric.falseGreen'), kieu: 'dem', ...xanhGia(cacViec, baiHoc) },
    { ma: 'can-thiep', ten: k('metric.intervention'), kieu: 'ty-le', ...tyLeCanThiep(cacViec, baiHoc, goc) },
    { ma: 'dong-thuan', ten: k('metric.agreement'), kieu: 'ty-le', ...dongThuan(cacViec) },
    { ma: 'chi-phi', ten: k('metric.cost'), kieu: 'usd-theo-viec', ...chiPhiMoiViec(goc) },
  ];
}

// ---------- speed and autonomy (batch 8, added 06/12/2026) ----------
// Seven more numbers, read the same way: how long the work waits for the PO, how long a work item takes, how often the PO
// is asked and overrules, what closing sessions, the gate and the PM's own session cost. They tell whether raising an
// aspect of autonomy (spec 7.3) bought speed; the first seven tell whether it cost quality.

const trungVi = (ds) => {
  if (!ds.length) return null;
  const s = [...ds].sort((a, b) => a - b);
  const g = Math.floor(s.length / 2);
  return s.length % 2 ? s[g] : (s[g - 1] + s[g]) / 2;
};
const gio = (ms) => Math.round(ms / 360000) / 10;
const giay = (ms) => Math.round(ms / 100) / 10;
const khoang = (tu, den) => {
  const d = Date.parse(den) - Date.parse(tu);
  return Number.isNaN(d) || d < 0 ? null : d;
};

/**
 * The PO's wait per work item: from a question that stopped the work to the PO's answer, plus from reaching a checkpoint
 * (event toi-diem-dung, written by `tiep` once the step's agent has done its part) to the step being done. Median over the
 * work items that waited at least once.
 */
export function thoiGianChoPo(cacViec) {
  const theoViec = [];
  for (const { viec } of cacViec) {
    const sk = viec.su_kien ?? [];
    let ms = 0;
    let cau = 0;
    let diem = 0;
    for (const c of cacCauHoi(viec)) {
      if (c.trang_thai !== 'nguoi-quyet' || !c.luc) continue;
      const d = khoang(c.luc, sk[c.vi_tri_quyet]?.luc);
      if (d !== null) (ms += d), cau++;
    }
    for (const s of sk.filter((x) => x.loai === 'toi-diem-dung')) {
      const b = (viec.cac_buoc ?? []).find((x) => x.ten === s.buoc);
      const d = b?.trang_thai === 'xong' ? khoang(s.luc, b.luc) : null;
      if (d !== null) (ms += d), diem++;
    }
    if (cau + diem) theoViec.push({ ma: viec.ma, ms, cau, diem });
  }
  const tv = trungVi(theoViec.map((x) => x.ms));
  return {
    gia_tri: tv === null ? null : gio(tv),
    mau: theoViec.length,
    chi_tiet: theoViec.length ? theoViec.map((x) => `  ${k('waitItem', { ma: x.ma, hours: gio(x.ms), questions: x.cau, checkpoints: x.diem })}`) : [k('noWaitData')],
  };
}

/** Time from creating a work item to its acceptance, median over the accepted ones. */
export function taoDenNghiemThu(cacViec) {
  const ds = cacViec.map(({ viec }) => ({ ma: viec.ma, ms: khoang(viec.tao_luc, viec.nghiem_thu?.luc) })).filter((x) => x.ms !== null);
  const tv = trungVi(ds.map((x) => x.ms));
  return { gia_tri: tv === null ? null : gio(tv), mau: ds.length, chi_tiet: ds.length ? ds.map((x) => `  ${k('leadItem', { ma: x.ma, hours: gio(x.ms) })}`) : [k('noAcceptanceYet')] };
}

/** Questions asked mid-work, how many followed the agent's proposal, and how often the PO flipped one (the rate shown). */
export function cauHoiVaQuyetDinhTam(cacViec) {
  const dem = { cau: 0, dung: 0, tam: 0, duyet: 0, lat: 0 };
  const lat = [];
  for (const { viec } of cacViec) {
    for (const c of cacCauHoi(viec)) {
      dem.cau++;
      if (['cho-nguoi', 'nguoi-quyet'].includes(c.trang_thai)) dem.dung++;
      else dem.tam++;
      if (['giu', 'lat'].includes(c.trang_thai)) dem.duyet++;
      if (c.trang_thai === 'lat') dem.lat++, lat.push(`${viec.ma}/${c.id}`);
    }
  }
  return {
    gia_tri: tyLe(dem.lat, dem.duyet),
    tu: dem.lat,
    mau: dem.duyet,
    chi_tiet: dem.cau ? [k('questionsSummary', { total: dem.cau, stopped: dem.dung, provisional: dem.tam, reviewed: dem.duyet, flipped: dem.lat }), ...(lat.length ? [`  ${k('flippedList', { ids: lat.join(', ') })}`] : [])] : [k('noQuestions')],
  };
}

/** How long terminal sessions stayed open after their last turn finished (cho_dong_ms of the cost log), median. */
export function choDongPhien(goc) {
  const tep = join(goc, '.harness', 'chi-phi.jsonl');
  const ds = [];
  if (existsSync(tep)) {
    for (const d of readFileSync(tep, 'utf8').split('\n').filter((x) => x.trim())) {
      try {
        const o = JSON.parse(d);
        if (typeof o.cho_dong_ms === 'number') ds.push(o.cho_dong_ms);
      } catch {
        /* broken line */
      }
    }
  }
  const tv = trungVi(ds);
  return {
    gia_tri: tv === null ? null : giay(tv),
    mau: ds.length,
    chi_tiet: ds.length ? [k('closeSummary', { count: ds.length, max: giay(Math.max(...ds)), minutes: Math.round(ds.reduce((s, x) => s + x, 0) / 6000) / 10 })] : [k('noCloseData')],
  };
}

/** Gate durations of the last `ngay` days from the log in the git directory (core/lib/thoi-gian-cong.mjs); the value is the fast gate's median. */
export function thoiGianCongKiem(goc, { ngay = 30, bayGio = Date.now() } = {}) {
  const tu = bayGio - ngay * 86400000;
  const ds = docThoiGianCong(goc).filter((x) => typeof x.giay === 'number' && Date.parse(x.luc) >= tu);
  const theoCheDo = new Map();
  for (const x of ds) theoCheDo.set(x.che_do, [...(theoCheDo.get(x.che_do) ?? []), x.giay]);
  const nhanh = trungVi(theoCheDo.get('nhanh') ?? []);
  return {
    gia_tri: nhanh === null ? null : Math.round(nhanh * 10) / 10,
    mau: theoCheDo.get('nhanh')?.length ?? 0,
    chi_tiet: ds.length ? [...theoCheDo].map(([cheDo, g]) => `  ${k('gateMode', { mode: cheDo, count: g.length, median: Math.round(trungVi(g) * 10) / 10, max: Math.round(Math.max(...g) * 10) / 10 })}`) : [k('noGateData', { days: ngay })],
  };
}

/** Cost and time of the PM's sessions (core/do/phien-pm.mjs). */
export function chiPhiPhienPm(goc, tuyChon = {}) {
  const p = phienPm(goc, tuyChon);
  if (!p.phien.length) return { gia_tri: null, chi_tiet: [k('noPmSessions')] };
  const chuaGia = p.phien.filter((x) => x.usd == null).length;
  return {
    gia_tri: p.tong_usd,
    mau: p.phien.length,
    chi_tiet: [k('pmSummary', { count: p.phien.length, usd: p.tong_usd.toFixed(2), minutes: p.tong_phut }), ...(chuaGia ? [`  ${k('pmUnpriced', { count: chuaGia, models: p.thieu_gia.join(', ') })}`] : [])],
  };
}

/**
 * Fixes after acceptance: bug-fix work items whose request names a work item accepted before they were created (field
 * nguon_viec), plus fast-lane work items that failed their review afterwards. The count is shown out of the accepted work items.
 */
export function suaSauNghiemThu(cacViec) {
  const theoMa = new Map(cacViec.map(({ viec }) => [viec.ma, viec]));
  const ds = [];
  for (const { viec } of cacViec) {
    if (viec.lan === 'sua-loi') {
      const cu = (viec.nguon_viec ?? []).filter((m) => {
        const nt = theoMa.get(m)?.nghiem_thu;
        return nt?.ket_luan === 'chap-nhan' && String(nt.luc ?? '') <= String(viec.tao_luc ?? '');
      });
      if (cu.length) ds.push(`  ${k('fixAfter', { ma: viec.ma, of: cu.join(', ') })}`);
    }
    if ((viec.su_kien ?? []).some((s) => s.loai === 'soat-sau' && s.xanh_gia)) ds.push(`  ${k('fixReview', { ma: viec.ma })}`);
  }
  const mau = cacViec.filter(({ viec }) => viec.nghiem_thu).length;
  return { gia_tri: mau || ds.length ? ds.length : null, mau, chi_tiet: ds.length ? ds : [k('noFixAfter')] };
}

/** Compute the seven speed and autonomy numbers. tuyChonPm: passed to phienPm (tests give their own profile and prices). */
export function tinhTocDo(goc, { ngay = 30, tuyChonPm = {} } = {}) {
  const cacViec = docCacViec(goc);
  return [
    { ma: 'cho-po', ten: k('metric.poWait'), kieu: 'gio', nhom: 'toc-do', ...thoiGianChoPo(cacViec) },
    { ma: 'tao-den-nghiem-thu', ten: k('metric.leadTime'), kieu: 'gio', nhom: 'toc-do', ...taoDenNghiemThu(cacViec) },
    { ma: 'lat-quyet-dinh', ten: k('metric.flipped'), kieu: 'ty-le', nhom: 'toc-do', ...cauHoiVaQuyetDinhTam(cacViec) },
    { ma: 'cho-dong', ten: k('metric.closeWait'), kieu: 'giay', nhom: 'toc-do', ...choDongPhien(goc) },
    { ma: 'thoi-gian-cong', ten: k('metric.gateTime'), kieu: 'giay', nhom: 'toc-do', ...thoiGianCongKiem(goc, { ngay }) },
    { ma: 'phien-pm', ten: k('metric.pmSessions'), kieu: 'usd', nhom: 'toc-do', ...chiPhiPhienPm(goc, tuyChonPm) },
    { ma: 'sua-sau-nghiem-thu', ten: k('metric.fixAfter'), kieu: 'dem', nhom: 'toc-do', ...suaSauNghiemThu(cacViec) },
  ];
}

function inGiaTri(c) {
  if (c.gia_tri === null || c.gia_tri === undefined) return k('noData');
  if (c.kieu === 'ty-le') return `${Math.round(c.gia_tri * 1000) / 10}% (${c.tu}/${c.mau})`;
  if (c.kieu === 'usd-theo-viec') return k('workItems', { count: Object.keys(c.gia_tri).length });
  if (c.kieu === 'gio') return k('unit.hours', { value: c.gia_tri, count: c.mau });
  if (c.kieu === 'giay') return k('unit.seconds', { value: c.gia_tri, count: c.mau });
  if (c.kieu === 'usd') return k('unit.usd', { value: c.gia_tri.toFixed(2), count: c.mau });
  return String(c.gia_tri) + (c.mau !== undefined ? `/${c.mau}` : '');
}

export function inBangDo(chiSo, goc) {
  const dong = [k('header', { root: goc }), ''];
  chiSo.forEach((c, i) => {
    if (c.nhom && c.nhom !== chiSo[i - 1]?.nhom) dong.push('', k(`group.${c.nhom}`));
    dong.push(`${i + 1}. ${c.ten}: ${inGiaTri(c)}`);
    for (const ct of c.chi_tiet ?? []) dong.push(ct.startsWith('  ') ? `   ${ct}` : `     ${ct}`);
  });
  return dong.join('\n');
}

function giaTriCo(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const goc = resolve(giaTriCo(args, '--goc') ?? process.cwd());
  try {
    const ngay = Number(giaTriCo(args, '--ngay') ?? 30);
    const chiSo = [...tinhBangDo(goc, { ngay }), ...tinhTocDo(goc, { ngay })];
    console.log(args.includes('--json') ? JSON.stringify(chiSo, null, 2) : inBangDo(chiSo, goc));
  } catch (e) {
    console.error(t('do', 'cli.error', { message: e.message }));
    process.exit(1);
  }
}
