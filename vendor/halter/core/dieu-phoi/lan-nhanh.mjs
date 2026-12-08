// Fast lane that completes by itself, reviewed afterwards (spec 7.2, C6; aspect lan_nhanh of section 7.3; added 06/12/2026).
//
// Before, a bug fix or a small tweak went Dev → QA → Reviewer → Checkpoint 3 → Retro like any feature: one bug cost about
// eight agent runs and hours of the PO's waiting. With the work item's lan_nhanh at tu-hoan-thanh, its steps are
//   y-tuong → xay → [chup-anh] → kiem-may → phat-hanh → soat-sau
//   - xay: the Dev reproduces the bug with a failing test, fixes it, the test passes;
//   - chup-anh: only when the change is visible on screen, QA records images before and after;
//   - kiem-may: this file, `viec.mjs cong`. The machine runs the full gate at HEAD, proves the work item's tests red at its
//     base commit and green at HEAD (core/review/do-xanh.mjs), and screens the diff for risk (rui-ro.mjs). A red gate or
//     a failed proof sends the work back to the Dev; a failed screen escalates the work item to the full chain;
//   - phat-hanh: the PO releases;
//   - soat-sau: the Reviewer reviews several such work items in one run (`viec.mjs soat`), every tu_chu.nhip_soat_sau
//     work items (default 5) or before a release. A failed review reopens the work item in the full chain and counts as
//     a false green.
// The PO then accepts the reviewed ones from one batch report (lap-phieu.mjs --lo, `viec.mjs nghiem-thu --ma A,B,C`).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { testLienQuan } from '../checks/lenh-du-an.mjs';
import { chungMinhDoXanh } from '../review/do-xanh.mjs';
import { chayCongDayDu, chuaCommit } from '../lib/chay-cong.mjs';
import { t } from '../lib/i18n.mjs';
import { docDiff, sangLanNhanh, thuVienDoi, tranLanNhanh } from './rui-ro.mjs';
import { ganHaMuc, inHaMuc, xetHaMuc } from './ha-muc.mjs';
import { docTuChu } from './tu-chu.mjs';
import { docCauHinh } from './tu-dung.mjs';
import { buocTiepTheo, commitHienTai, docViec, ghiNhatKy, ghiViec, leoThang } from './viec.mjs';

/** The machine check's full output for the Dev, in the work item's handoff folder (the PM's write zone). */
const TEP_CONG = 'giao/kiem-may.txt';
const T = (khoa, thamSo) => t('dieu-phoi', `lanNhanh.${khoa}`, thamSo);
const ngan = (c) => String(c ?? '').slice(0, 7);

export { chayCongDayDu };

/** Machine-check rounds that were red since the last green one. */
const vongDoChuaXanh = (viec) => {
  let so = 0;
  for (const s of viec.su_kien ?? []) if (s.loai === 'vong-sua' && s.lat === 'kiem-may') so = s.ket_qua === 'xanh' ? 0 : so + 1;
  return so;
};

/**
 * The machine check of a fast-lane work item (step kiem-may). Returns { ket_qua, cong, do_xanh, sang, ly_do } with ket_qua
 *   qua        every check passed: the step is done, the work item goes on to the release and the review afterwards
 *   leo-thang  the gate is green and the tests prove the fix, but the risk screen failed (or a bug fix has no test):
 *              the step is done and the work item now goes through the full chain
 *   sua-tiep   the gate is red, or the tests did not go red then green: the build step is reopened for the Dev
 * chayCong and doXanh can be replaced in tests.
 */
export function kiemMay(goc, ma, { chayCong = chayCongDayDu, doXanh = chungMinhDoXanh } = {}) {
  const truoc = docViec(goc, ma);
  if (truoc.chuoi !== 'lan-nhanh') throw new Error(T('notFastLane', { code: ma }));
  const tiep = buocTiepTheo(truoc);
  if (tiep?.ten !== 'kiem-may') throw new Error(T('notMachineStep', { code: ma, step: tiep?.ten ?? '—' }));
  const head = commitHienTai(goc);
  if (!head || !truoc.commit_goc) throw new Error(T('noGit', { code: ma }));
  if (head === truoc.commit_goc) throw new Error(T('noCommit', { code: ma, commit: ngan(head) }));
  const chua = chuaCommit(goc);
  if (chua.length) throw new Error(T('uncommitted', { files: chua.slice(0, 5).join(', ') }));

  const cauHinh = docCauHinh(goc);
  const cong = chayCong(goc);
  const doi = docDiff(goc, truoc.commit_goc, head);
  const conLai = doi.map((d) => d.tep).filter((p) => existsSync(join(goc, p)));
  const tepTest = testLienQuan({ doi: conLai, tep: conLai, mauTest: cauHinh.tep_test });
  const doXanhKq = doXanh({ goc, commitGoc: truoc.commit_goc, testTep: cauHinh.lenh?.test_tep, tepTest, mauTest: cauHinh.tep_test });
  // The ceilings frozen at creation, or the config's when lowered since (never higher than the work item started with)
  const hienTai = tranLanNhanh(docTuChu(cauHinh).tham_so);
  const luc = truoc.tran_lan_nhanh ?? hienTai;
  const tran = { tep: Math.min(luc.tep, hienTai.tep), dong: Math.min(luc.dong, hienTai.dong) };
  const sang = sangLanNhanh({ doi, thuVien: thuVienDoi(goc, truoc.commit_goc, head, doi), suKien: truoc.su_kien ?? [], cauHinh, tran });

  const lyDoSua = [
    ...(cong.xanh ? [] : [T('why.gateRed')]),
    ...(doXanhKq.ket_qua === 'khong-do' ? [T('why.notRedAtBase', { files: tepTest.join(', ') })] : []),
    ...(doXanhKq.ket_qua === 'do-o-head' ? [T('why.redAtHead', { files: tepTest.join(', '), reason: doXanhKq.ly_do })] : []),
  ];
  const lyDoLeo = [...sang.ly_do, ...(truoc.lan === 'sua-loi' && doXanhKq.ket_qua === 'khong-co-test' ? [T('why.bugWithoutTest')] : [])];
  const ketQua = lyDoSua.length ? 'sua-tiep' : lyDoLeo.length ? 'leo-thang' : 'qua';
  const lucGhi = new Date().toISOString();

  const viec = docViec(goc, ma);
  viec.su_kien = [
    ...(viec.su_kien ?? []),
    {
      loai: 'cong-kiem',
      commit: head,
      ket_qua: ketQua,
      xanh: cong.xanh,
      giay: cong.giay,
      do_xanh: { ket_qua: doXanhKq.ket_qua, tep: doXanhKq.tep, ly_do: doXanhKq.ly_do, giay: doXanhKq.giay },
      sang: { qua: sang.qua, ly_do: sang.ly_do, so_tep: sang.so_tep, so_dong: sang.so_dong, tep: doi.map((d) => d.tep).filter((p) => !p.startsWith('.harness/')).slice(0, 30) },
      luc: lucGhi,
    },
  ];
  const kiem = viec.cac_buoc.find((b) => b.ten === 'kiem-may');
  const xay = viec.cac_buoc.find((b) => b.ten === 'xay');
  let ghiChu;
  if (ketQua === 'sua-tiep') {
    // Back to the Dev: the build step reopens, and a red round is counted (auto-stop 2 reads it)
    ghiChu = lyDoSua.join('; ');
    Object.assign(xay, { trang_thai: 'cho', ghi_chu: T('reopened', { reasons: ghiChu, file: `.harness/viec/${ma}/${TEP_CONG}` }), mo_lai_luc: lucGhi });
    Object.assign(kiem, { trang_thai: 'cho', ghi_chu: ghiChu, luc: lucGhi });
    viec.su_kien.push({ loai: 'vong-sua', lat: 'kiem-may', ket_qua: 'do', doi_cach: false, luc: lucGhi });
  } else {
    ghiChu = T(ketQua === 'qua' ? 'passedNote' : 'escalatedNote', { commit: ngan(head), proof: doXanhKq.ket_qua, files: sang.so_tep, lines: sang.so_dong });
    Object.assign(kiem, { trang_thai: 'xong', ghi_chu: ghiChu, luc: lucGhi });
    if (vongDoChuaXanh(viec)) viec.su_kien.push({ loai: 'vong-sua', lat: 'kiem-may', ket_qua: 'xanh', luc: lucGhi });
    if (ketQua === 'leo-thang') leoThang(viec, { tu: 'kiem-may', lyDo: lyDoLeo });
  }
  ghiViec(goc, viec);
  ghiNhatKy(goc, ma, T('log', { result: ketQua, commit: ngan(head), note: ketQua === 'leo-thang' ? lyDoLeo.join('; ') : ghiChu }));
  ghiTepCong(goc, ma, { head, cong, doXanhKq, sang, lyDoSua, lyDoLeo, ketQua });
  return { ket_qua: ketQua, cong, do_xanh: doXanhKq, sang, ly_do: ketQua === 'sua-tiep' ? lyDoSua : lyDoLeo };
}

/** The machine check's details for the Dev and the Reviewer: gate output, the proof's test output, the screen. */
function ghiTepCong(goc, ma, { head, cong, doXanhKq, sang, lyDoSua, lyDoLeo, ketQua }) {
  const tep = join(goc, '.harness', 'viec', ma, TEP_CONG);
  mkdirSync(dirname(tep), { recursive: true });
  const d = [
    T('file.head', { code: ma, commit: ngan(head), result: ketQua }),
    '',
    T('file.gate', { result: T(cong.xanh ? 'green' : 'red'), seconds: cong.giay }),
    cong.cuoi,
    '',
    T('file.proof', { result: doXanhKq.ket_qua, files: doXanhKq.tep.join(', ') || '—', reason: doXanhKq.ly_do || '—' }),
    ...(doXanhKq.cuoi_goc ? [T('file.atBase'), doXanhKq.cuoi_goc] : []),
    ...(doXanhKq.cuoi_head ? [T('file.atHead'), doXanhKq.cuoi_head] : []),
    '',
    T('file.screen', { files: sang.so_tep, lines: sang.so_dong, reasons: sang.ly_do.join('; ') || '—' }),
    ...(lyDoSua.length || lyDoLeo.length ? ['', ...lyDoSua, ...lyDoLeo] : []),
  ];
  writeFileSync(tep, `${d.join('\n')}\n`);
}

/** Fast-lane work items whose machine check passed and whose review afterwards has not been recorded, by code. */
export function choSoat(goc) {
  const thuMuc = join(goc, '.harness', 'viec');
  if (!existsSync(thuMuc)) return [];
  return readdirSync(thuMuc)
    .filter((m) => existsSync(join(thuMuc, m, 'trang-thai.json')))
    .sort()
    .map((m) => docViec(goc, m))
    .filter((v) => v.chuoi === 'lan-nhanh' && v.cac_buoc.find((b) => b.ten === 'kiem-may')?.trang_thai === 'xong' && v.cac_buoc.find((b) => b.ten === 'soat-sau')?.trang_thai !== 'xong');
}

const congCuoi = (viec) => (viec.su_kien ?? []).filter((s) => s.loai === 'cong-kiem').at(-1) ?? null;

/** What `viec.mjs soat` prints: the waiting work items and whether a batch review is due. */
export function inChoSoat(goc) {
  const ds = choSoat(goc);
  if (!ds.length) return T('print.none');
  const nhip = docTuChu(docCauHinh(goc)).tham_so.nhip_soat_sau;
  const d = [T('print.head', { count: ds.length, every: nhip })];
  for (const v of ds) {
    const c = congCuoi(v);
    d.push(`  ${v.ma}  ${v.tieu_de ?? ''}`, `      ${T('print.item', { commit: ngan(c?.commit), proof: c?.do_xanh?.ket_qua ?? '—', files: c?.sang?.so_tep ?? '—', lines: c?.sang?.so_dong ?? '—' })}`);
  }
  d.push('', T(ds.length >= nhip ? 'print.due' : 'print.notDue', { count: ds.length, every: nhip }), T('print.how', { first: ds[0].ma, codes: ds.map((v) => v.ma).join(',') }));
  return d.join('\n');
}

/**
 * Records the Reviewer's batch review. cacMa: the work items the Reviewer reviewed; each must be waiting (choSoat) and have a
 * danh-gia.json grading every criterion of its list (at least one). The runner must have run the Reviewer after the latest
 * machine check of the batch (an agent-xong of the reviewer in any of them); only the PO may allow otherwise (boQuaRunner).
 * Nothing is written unless every work item is in order. A work item with any criterion not "dat" fails the review: it is
 * reopened in the full chain and counted as a false green (xanh_gia).
 */
export function ghiSoat(goc, cacMa, { boQuaRunner = '' } = {}) {
  if (!cacMa.length) throw new Error(T('needCodes'));
  const cho = new Set(choSoat(goc).map((v) => v.ma));
  const ds = cacMa.map((ma) => docViec(goc, ma));
  const loi = [];
  const danhGia = new Map();
  for (const v of ds) {
    if (!cho.has(v.ma)) {
      loi.push(T('notWaiting', { code: v.ma }));
      continue;
    }
    const tep = join(goc, '.harness', 'viec', v.ma, 'danh-gia.json');
    let dg = null;
    try {
      dg = existsSync(tep) ? JSON.parse(readFileSync(tep, 'utf8')) : null;
    } catch {
      dg = null;
    }
    const cham = (dg?.tieu_chi ?? []).filter((x) => x?.ma && ['dat', 'chua-dat', 'chua-chung-minh'].includes(x.ket_qua));
    if (!cham.length) loi.push(T('noReview', { code: v.ma, file: `.harness/viec/${v.ma}/danh-gia.json` }));
    const thieu = (v.ac ?? []).filter((m) => !cham.some((x) => x.ma === m));
    if (cham.length && thieu.length) loi.push(T('missingGrades', { code: v.ma, codes: thieu.join(', ') }));
    danhGia.set(v.ma, { dg, cham });
  }
  const moc = ds.map((v) => String(congCuoi(v)?.luc ?? '')).sort().at(-1) ?? '';
  const daChay = ds.some((v) => (v.su_kien ?? []).some((s) => s.loai === 'agent-xong' && s.agent === 'reviewer' && String(s.luc ?? '') >= moc));
  if (!daChay && !boQuaRunner.trim()) loi.push(T('notThroughRunner', { first: cacMa[0] }));
  if (loi.length) throw new Error(T('refused', { errors: loi.join('\n  ') }));

  const lucGhi = new Date().toISOString();
  const ketQua = ds.map(({ ma }) => {
    const { dg, cham } = danhGia.get(ma);
    const truot = cham.filter((x) => x.ket_qua !== 'dat').map((x) => x.ma);
    const viec = docViec(goc, ma);
    const ghiChuRunner = daChay ? '' : t('dieu-phoi', 'viec.skippedRunner', { agent: 'reviewer', reason: boQuaRunner.trim() });
    viec.su_kien = [...(viec.su_kien ?? []), { loai: 'soat-sau', ket_qua: truot.length ? 'truot' : 'dat', tieu_chi_truot: truot, muc_rui_ro: dg?.muc_rui_ro ?? null, xanh_gia: truot.length > 0, cung_lo: cacMa, luc: lucGhi }];
    if (truot.length) {
      leoThang(viec, { tu: 'soat-sau', lyDo: [T('why.reviewFailed', { codes: truot.join(', ') })], moLai: true });
    } else {
      Object.assign(viec.cac_buoc.find((b) => b.ten === 'soat-sau'), { trang_thai: 'xong', ghi_chu: T('reviewedNote', { count: cacMa.length, risk: dg?.muc_rui_ro ?? '—' }) + ghiChuRunner, luc: lucGhi });
    }
    ghiViec(goc, viec);
    ghiNhatKy(goc, ma, T('logReview', { result: truot.length ? T('failed', { codes: truot.join(', ') }) : T('passed'), batch: cacMa.join(', ') }));
    return { ma, ket_qua: truot.length ? 'truot' : 'dat', truot };
  });
  // A failed review afterwards is a false green of a work item that completed by itself: lan_nhanh goes back at once (ha-muc.mjs)
  return ganHaMuc(ketQua, xetHaMuc(goc, { loai: 'soat', cacMa }));
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

/**
 * The `cong` and `soat` commands of viec.mjs, which runs this file as a process of its own (this file imports viec.mjs).
 * Returns the exit code: 0, or 1 when the machine check sends the work back.
 */
export function chayLenhLanNhanh(lenh, { goc, ma, args }) {
  if (lenh === 'cong') {
    const kq = kiemMay(goc, ma);
    console.log(T(`cli.${kq.ket_qua}`, { code: ma, file: `.harness/viec/${ma}/${TEP_CONG}` }));
    for (const l of kq.ly_do) console.log(`  - ${l}`);
    console.log(T('cli.summary', { gate: T(kq.cong.xanh ? 'green' : 'red'), seconds: kq.cong.giay, proof: kq.do_xanh.ket_qua, files: kq.sang.so_tep, lines: kq.sang.so_dong }));
    if (['khong-khai', 'khong-dung-duoc'].includes(kq.do_xanh.ket_qua)) console.log(T(`cli.proof.${kq.do_xanh.ket_qua}`, { reason: kq.do_xanh.ly_do }));
    return kq.ket_qua === 'sua-tiep' ? 1 : 0;
  }
  if (args.includes('--ghi')) {
    const cacMa = String(ma ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const ds = ghiSoat(goc, cacMa, { boQuaRunner: giaTri(args, '--bo-qua-runner') ?? '' });
    for (const r of ds) console.log(`  ${r.ma}: ${r.ket_qua === 'dat' ? T('passed') : T('failed', { codes: r.truot.join(', ') })}`);
    const dat = ds.filter((r) => r.ket_qua === 'dat').map((r) => r.ma);
    if (dat.length) console.log(T('cli.nextAccept', { codes: dat.join(',') }));
    if (ds.ha_muc?.length) console.log(`\n${inHaMuc(ds.ha_muc)}`);
    return 0;
  }
  console.log(inChoSoat(goc));
  return 0;
}

// node core/dieu-phoi/lan-nhanh.mjs cong|soat --goc <project> [--ma …] [--ghi]   (normally reached through viec.mjs)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [lenh, ...args] = process.argv.slice(2);
  try {
    if (!['cong', 'soat'].includes(lenh)) throw new Error(t('dieu-phoi', 'viec.usage'));
    process.exit(chayLenhLanNhanh(lenh, { goc: resolve(giaTri(args, '--goc') ?? process.cwd()), ma: giaTri(args, '--ma'), args }));
  } catch (e) {
    console.error(t('dieu-phoi', 'common.error', { message: e.message }));
    process.exit(1);
  }
}
