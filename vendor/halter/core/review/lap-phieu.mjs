#!/usr/bin/env node
// C5: draw up the acceptance report of a work item. Harness spec section 5 (C5), principle P3.
//   node core/review/lap-phieu.mjs --goc <du-an> --ma VIEC-001 [--lap-lai]
//   node core/review/lap-phieu.mjs --goc <du-an> --lo [--ma VIEC-004,VIEC-005]   batch report of fast-lane work items (end of file)
//   node core/review/lap-phieu.mjs --goc <du-an> --ma VIEC-001 --dot 2 [--lap-lai]
//   Acceptance in waves (batch 7, 06/12/2026): the Architect groups the slices into waves (viec.mjs goi them --dot n); once
//   every slice of wave n is done, --dot n draws the report of that wave's criteria into .harness/viec/<code>/dot-<n>/
//   (phieu.md, phieu.html, and manifest.json: a copy of the work item's manifest at that moment, which K12 keeps once the PO
//   has accepted the wave with viec.mjs nghiem-thu --dot n). The final report covers every criterion as before and lists the waves.
//   A report that already records the conclusion ACCEPTED (also with known limitations) is not drawn up again unless
//   --lap-lai is given: code changed after acceptance would make the new report downgrade ACs to "unproven" and overwrite the
//   acceptance record (met 01/12/2026 with VIEC-002).
// Combines: the criteria in the spec, QA's manifest (automatic results), the Reviewer's danh-gia.json (grades), the gate result
// when the report is drawn up, and the cost of the agent calls of the work item. Outputs phieu.md (for agents) and phieu.html
// (for the PO).
// Rules:
//  - The result on the report is the REVIEWER's. Not graded yet: "chua-cham".
//  - Evidence older than the last change (a commit changed code after the evidence was collected): every criterion is
//    "chua-chung-minh".
//  - The report is "DAT" only when every criterion is "dat" and the gate is green; the work item then waits for the PO's
//    acceptance (Checkpoint 3).
//  - Provisional decisions (questions an agent settled by its own proposal, spec C6) get a part of their own, with what the
//    PO did with each. A work item without any has the same report as before.
// Language (D16): every label goes through t('review', …). phieu.md carries a machine-readable marker
// "<!-- ket_luan: <code> -->" so the accepted state is detected without parsing translated text.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cacCauHoi } from '../dieu-phoi/quyet-dinh-tam.mjs';
import { cacDot } from '../dieu-phoi/goi.mjs';
import { t } from '../lib/i18n.mjs';

const CODEX = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const r = (key, params) => t('review', key, params);
/** Result code → catalog key of its label. */
const NHAN = { dat: 'result.pass', 'chua-dat': 'result.fail', 'chua-chung-minh': 'result.unproven', 'chua-cham': 'result.ungraded' };
const nhan = (kq) => (NHAN[kq] ? r(NHAN[kq]) : undefined);
/** Conclusion code (kept unchanged in data) → catalog key of its title. */
const KET_LUAN = {
  'DA-NGHIEM-THU': 'conclusion.accepted',
  'DA-NGHIEM-THU-KEM-GIOI-HAN': 'conclusion.acceptedWithLimits',
  'DAT-CHO-NGHIEM-THU': 'conclusion.passAwaitingAcceptance',
  'CHUA-DAT': 'conclusion.fail',
  'NGUOI-TU-CHOI': 'conclusion.rejected',
};
const tenKetLuan = (ma) => (KET_LUAN[ma] ? r(KET_LUAN[ma]) : undefined);
/** Conclusions that make the report an acceptance record. */
const DA_NGHIEM_THU = ['DA-NGHIEM-THU', 'DA-NGHIEM-THU-KEM-GIOI-HAN'];
const DAU_KET_LUAN = /<!-- ket_luan: ([A-Z-]+) -->/;
const docJson = (tep) => (existsSync(tep) ? JSON.parse(readFileSync(tep, 'utf8')) : null);
const git = (goc, thamSo) => execFileSync('git', ['-C', goc, ...thamSo], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** Criteria "- **AC-xx** …" in a spec file, in order of appearance: [[code, description], …]. */
export function tieuChiTrongTep(noiDung) {
  const ketQua = [];
  for (const dong of noiDung.split(/\r?\n/)) {
    const m = dong.match(/^- \*\*(AC-\d+)\*\*\s*(?:\*\([^)]*\)\*\s*)?(.*)$/);
    if (m) ketQua.push([m[1], m[2].trim()]);
  }
  return ketQua;
}

/** Read every criterion "- **AC-xx** …" in docs/dac-ta/*.md. */
export function docTieuChi(goc) {
  const thuMuc = join(goc, 'docs', 'dac-ta');
  const ketQua = {};
  if (!existsSync(thuMuc)) return ketQua;
  for (const tep of readdirSync(thuMuc).filter((t) => t.endsWith('.md'))) {
    for (const [ma, moTa] of tieuChiTrongTep(readFileSync(join(thuMuc, tep), 'utf8'))) ketQua[ma] = moTa;
  }
  return ketQua;
}

/**
 * Whether any commit since the evidence was collected changed something outside .harness/ (and outside QA's write zone, if
 * boQua is given). QA's write zone (acceptance scripts) is part of the evidence: QA always commits the scripts AFTER measuring,
 * so that must not count as a "code change" (met in VIEC-002 full verification round 2, 01/12/2026).
 */
export function bangChungDaCu(goc, commitBangChung, boQua = []) {
  if (!commitBangChung || commitBangChung === 'chua-commit') return true;
  try {
    const loaiTru = [':(exclude).harness', ...boQua.filter((m) => !m.startsWith('.harness/')).map((m) => `:(exclude,glob)${m}`)];
    return git(goc, ['diff', '--name-only', commitBangChung, 'HEAD', '--', '.', ...loaiTru]) !== '';
  } catch {
    return true;
  }
}

/** Roles that write product code: only changes in their zones make evidence stale. */
export const VAI_VIET_CODE = ['dev', 'architect'];

/**
 * Write zones that are not product code (pm, ba, qa, reviewer, retro per quyen_sua): changes there do not make evidence stale.
 * Fixed 01/12/2026: the previous version only skipped QA's zone, so committing a new decision (docs/quyet-dinh, retro's zone)
 * after measuring made the VIEC-004 report downgrade every AC to "unproven".
 */
export function vungKhongPhaiCode(cauHinh) {
  const qs = cauHinh?.quyen_sua ?? {};
  const code = new Set(VAI_VIET_CODE.flatMap((v) => qs[v] ?? []));
  return [...new Set(Object.entries(qs).filter(([v]) => !VAI_VIET_CODE.includes(v)).flatMap(([, ds]) => ds))].filter((m) => !code.has(m));
}

/**
 * The latest manifest entry of a criterion (PH-104, VIEC-002). QA does not edit old entries but adds a new one each time it
 * measures again: "<code>-tong", "<code>-tong2" (full verification, VIEC-002) or "<code>-v2", "<code>-v3" (fix rounds,
 * VIEC-004). The manifest is append-only, so take the entry WRITTEN LAST among "<code>", "<code>-tongN", "<code>-vN".
 * Fixed 01/12/2026: the first version only accepted "-tongN", so the VIEC-004 report took the round-1 entry (measured on old
 * code) and downgraded every AC to "unproven".
 * Entries with other suffixes (like "-tong2-lan-dau", "-60s", "-QA-moi-v3") are side records, not used as the result.
 */
export function mucQaMoiNhat(manifest, maAc) {
  const ds = manifest?.tieu_chi ?? [];
  const mau = new RegExp(`^${maAc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:-(?:tong\\d*|v\\d+))?$`);
  let tot = null;
  for (const t of ds) if (mau.test(t.ma)) tot = t;
  return tot;
}

/**
 * Whether the existing report is already an acceptance record (conclusion ACCEPTED, also with known limitations).
 * Reports since 02/12/2026 carry the marker "<!-- ket_luan: <code> -->", which decides. Older reports have none: their
 * conclusion row is found by its label and title in the active language (on a machine with the Vietnamese pack, old
 * Vietnamese reports "| Kết luận | **ĐÃ NGHIỆM THU** |" are still recognized).
 */
export function phieuDaNghiemThu(tepPhieuMd) {
  if (!existsSync(tepPhieuMd)) return false;
  const noiDung = readFileSync(tepPhieuMd, 'utf8');
  const dau = DAU_KET_LUAN.exec(noiDung);
  if (dau) return DA_NGHIEM_THU.includes(dau[1]);
  const dong = noiDung.split('\n').find((d) => d.startsWith(`| ${r('md.conclusion')} |`)) ?? '';
  return DA_NGHIEM_THU.some((ma) => dong.includes(`**${tenKetLuan(ma)}**`));
}

export function lapPhieu({ goc, ma, lapLai = false, dot = null }) {
  const thuMucViec = join(goc, '.harness', 'viec', String(ma));
  // A wave's report lives in its own folder; the wave's criteria and acceptance record replace the work item's
  const thuMucRa = dot ? join(thuMucViec, `dot-${dot}`) : thuMucViec;
  if (!lapLai && phieuDaNghiemThu(join(thuMucRa, 'phieu.md'))) {
    throw new Error(dot ? r('errors.waveAlreadyAccepted', { ma, wave: dot }) : r('errors.alreadyAccepted', { ma }));
  }
  const viec = docJson(join(thuMucViec, 'trang-thai.json'));
  if (!viec) throw new Error(r('errors.noWorkItem', { ma }));
  const cacDotViec = cacDot(viec);
  let dotNay = null;
  if (dot) {
    dotNay = cacDotViec[dot];
    if (!dotNay) throw new Error(r('errors.unknownWave', { ma, wave: dot, waves: Object.keys(cacDotViec).join(', ') || '—' }));
    const chuaXong = viec.goi.filter((g) => g.dot === dot && g.trang_thai !== 'xong').map((g) => `${g.ma} (${g.trang_thai})`);
    if (chuaXong.length) throw new Error(r('errors.waveNotDone', { ma, wave: dot, slices: chuaXong.join(', ') }));
  }
  const manifest = docJson(join(thuMucViec, 'manifest.json'));
  const danhGia = docJson(join(thuMucViec, 'danh-gia.json'));
  // An empty criteria list gives an empty report, and "every criterion passes" is then vacuously true. A code the Reviewer
  // graded that is not in the list drops off the report without anyone knowing. Both met in ghi-chu VIEC-001 (PH-03, PH-02;
  // debt 3).
  const cachGhi = r('errors.acCommand', { ma });
  if (!viec.ac?.length) throw new Error(r('errors.noAc', { ma, command: cachGhi }));
  const thieu = (danhGia?.tieu_chi ?? []).map((t) => t.ma).filter((m) => m && !viec.ac.includes(m));
  if (thieu.length) throw new Error(r('errors.unknownGraded', { codes: thieu.join(', '), ma, codesComma: thieu.join(',') }));
  const tieuChi = docTieuChi(goc);
  const vungQa = vungKhongPhaiCode(docJson(join(goc, '.harness', 'config.json')));
  // Stale or fresh evidence is judged per criterion: the measuring commit of the manifest entry (so_do.commit_do), otherwise
  // the manifest's commit
  const daCu = new Map();
  const cuTheoCommit = (c) => {
    if (!daCu.has(c)) daCu.set(c, bangChungDaCu(goc, c, vungQa));
    return daCu.get(c);
  };
  // Full gate (used before acceptance): it also runs lenh.test, and is red when the project has tests but no declared command.
  // Before 02/12 it was --nhanh, so the report showed a green gate even when the tests had never run (ghi-chu VIEC-001, debt 4).
  const cong = spawnSync(process.execPath, [join(CODEX, 'core', 'gate.mjs'), '--day-du'], { cwd: goc, encoding: 'utf8' });
  const tepChiPhi = join(goc, '.harness', 'chi-phi.jsonl');
  const chiPhi = existsSync(tepChiPhi)
    ? readFileSync(tepChiPhi, 'utf8').trim().split('\n').filter(Boolean).map((d) => JSON.parse(d)).filter((d) => d.ma_viec === ma)
    : [];
  const tongChiPhi = chiPhi.reduce((s, d) => s + (d.chi_phi_usd ?? 0), 0);
  let head = null;
  try {
    head = git(goc, ['rev-parse', '--short', 'HEAD']);
  } catch {
    /* no commit yet */
  }

  const nghiemThuCua = dot ? (viec.nghiem_thu_dot?.[dot] ?? null) : viec.nghiem_thu;
  const dsAc = dot ? viec.ac.filter((m) => dotNay.ac.includes(m)).concat(dotNay.ac.filter((m) => !viec.ac.includes(m))) : viec.ac;
  const dong = dsAc.map((maAc) => {
    const qa = mucQaMoiNhat(manifest, maAc);
    const rv = danhGia?.tieu_chi.find((t) => t.ma === maAc);
    const commitDo = qa?.so_do?.commit_do ?? manifest?.commit ?? null;
    const cu = manifest ? cuTheoCommit(commitDo) : true;
    let ketQua = rv?.ket_qua ?? 'chua-cham';
    let lyDo = rv?.ly_do ?? '';
    if (cu && ketQua === 'dat') {
      ketQua = 'chua-chung-minh';
      lyDo = r('reason.staleEvidence', { commit: String(commitDo ?? '?').slice(0, 7), reason: lyDo });
    }
    // The PO checked by hand at Checkpoint 3 a criterion the machine could not prove: say clearly it was a person, not the machine.
    let nguon = rv ? 'Reviewer' : '—';
    const nguoiKiem = nghiemThuCua?.tieu_chi?.[maAc];
    if (nguoiKiem && ketQua !== 'chua-dat') {
      ketQua = nguoiKiem.ket_qua;
      nguon = r('source.personByEye', { person: nghiemThuCua.nguoi });
      lyDo = r('reason.personChecked', { how: nguoiKiem.cach, graded: nhan(rv?.ket_qua) ?? r('result.ungradedLower') });
    }
    // The PO accepted a failing criterion as a known limitation (with a decision as its basis): the result stays, the basis is shown
    const gh = nghiemThuCua?.ket_luan === 'chap-nhan' && ketQua !== 'dat' ? nghiemThuCua.gioi_han?.[maAc] : null;
    if (gh) {
      nguon = r('source.acceptedWithLimits', { source: nguon, person: nghiemThuCua.nguoi });
      lyDo = r('reason.knownLimitation', { basis: gh.can_cu, followUp: gh.con_mo_o ? r('reason.followUp', { where: gh.con_mo_o }) : '', reason: lyDo });
    }
    return { ma: maAc, tieu_chi: tieuChi[maAc] ?? r('criterion.notInSpec'), qa: qa?.ket_qua_tu_dong ?? 'chua-chung-minh', muc_qa: qa?.ma ?? null, bang_chung_cu: cu, ket_qua: ketQua, gioi_han: gh ?? null, nguon, ly_do: lyDo, bang_chung: rv?.bang_chung?.length ? rv.bang_chung : (qa?.bang_chung ?? []) };
  });
  const xanh = cong.status === 0;
  const ketLuan = ketLuanPhieu({ dong, xanh, nghiemThu: nghiemThuCua });
  const nt = nghiemThuCua;
  const phieu = {
    viec: ma,
    ...(dot ? { dot, goi_cua_dot: dotNay.goi, tien_to: '../' } : {}),
    tieu_de: viec.tieu_de,
    commit: head,
    ket_luan: ketLuan,
    nghiem_thu: nt ?? null,
    cong_kiem: { xanh, dau_ra: (cong.stdout || cong.stderr).trim() },
    bang_chung_cu: dong.some((d) => d.bang_chung_cu),
    nguoi_cham: danhGia?.nguoi_cham ?? null,
    muc_rui_ro: danhGia?.muc_rui_ro ?? null,
    ly_do_rui_ro: danhGia?.ly_do_rui_ro ?? '',
    soat_diff: danhGia?.soat_diff ?? [],
    chi_phi_usd: Number(tongChiPhi.toFixed(4)),
    so_lan_goi_agent: chiPhi.length,
    tieu_chi: dong,
    quyet_dinh_tam: quyetDinhTamChoPhieu(viec),
    // Extra parts the Reviewer writes for the PO (if any); the old keys cau_hoi_PO, goi_y_PO_thu_tay are still read
    gioi_han_da_biet: mang(danhGia?.gioi_han_da_biet),
    phat_hien: mang(danhGia?.phat_hien),
    cau_hoi_nguoi: mang(danhGia?.cau_hoi_nguoi ?? danhGia?.cau_hoi_PO),
    goi_y_thu_tay: mang(danhGia?.goi_y_thu_tay ?? danhGia?.goi_y_PO_thu_tay),
    // The final report lists the waves and the PO's verdict on each
    dot_nghiem_thu: dot ? [] : dongDot(cacDotViec, viec.nghiem_thu_dot),
  };
  mkdirSync(thuMucRa, { recursive: true });
  writeFileSync(join(thuMucRa, 'phieu.md'), veMarkdown(phieu));
  writeFileSync(join(thuMucRa, 'phieu.html'), veHtml(phieu));
  // The wave's manifest as the PO sees it now. Once the wave is accepted the copy is never written again (K12 keeps it)
  if (dot && nt?.ket_luan !== 'chap-nhan' && existsSync(join(thuMucViec, 'manifest.json'))) copyFileSync(join(thuMucViec, 'manifest.json'), join(thuMucRa, 'manifest.json'));
  return phieu;
}

/** Rows of the waves part of the final report. */
function dongDot(cacDotViec, nghiemThuDot = {}) {
  return Object.entries(cacDotViec).map(([n, d]) => {
    const nt = nghiemThuDot?.[n];
    return { dot: n, goi: d.goi.join(', '), ac: d.ac.join(', '), nghiem_thu: nt ? r('wave.verdict', { person: nt.nguoi, verdict: phanQuyet(nt), time: nt.luc }) : d.xong ? r('wave.awaiting') : r('wave.building') };
  });
}

const mang = (x) => (Array.isArray(x) ? x : []);

/**
 * The provisional decisions of a work item as report rows: every question an agent settled by its own proposal, with what
 * the PO did with it since (not reviewed, kept, flipped and whether the fix is done). trang_thai_ma keeps the state code.
 */
export function quyetDinhTamChoPhieu(viec) {
  return cacCauHoi(viec)
    .filter((c) => ['tam', 'giu', 'lat'].includes(c.trang_thai))
    .map((c) => {
      const ma = c.trang_thai === 'lat' ? (c.da_sua ? 'lat-da-sua' : 'lat-chua-sua') : c.trang_thai;
      return { ma: c.id ?? '—', cau: c.noi_dung, lua_chon: c.de_xuat, agent: c.agent, ac: c.ac, trang_thai: r(`provisional.${ma}`, { answer: c.tra_loi ?? '' }), trang_thai_ma: ma };
    });
}

/**
 * Conclusion of the report. The report "passes" when the gate is green and every criterion is "dat" (waiting for the PO, then
 * ACCEPTED once the PO accepts). The PO accepted and every failing criterion is within a known limitation backed by a decision:
 * ACCEPTED WITH KNOWN LIMITATIONS.
 */
export function ketLuanPhieu({ dong, xanh, nghiemThu }) {
  if (nghiemThu?.ket_luan === 'tu-choi') return 'NGUOI-TU-CHOI';
  const moiTieuChiDat = dong.every((d) => d.ket_qua === 'dat');
  if (!xanh) return 'CHUA-DAT';
  if (moiTieuChiDat) return nghiemThu?.ket_luan === 'chap-nhan' ? 'DA-NGHIEM-THU' : 'DAT-CHO-NGHIEM-THU';
  if (nghiemThu?.ket_luan === 'chap-nhan' && dong.every((d) => d.ket_qua === 'dat' || d.gioi_han)) return 'DA-NGHIEM-THU-KEM-GIOI-HAN';
  return 'CHUA-DAT';
}

/**
 * Extra parts, shown on the report when present: the provisional decisions, then what the Reviewer writes for the PO.
 * cot null = bullet list. Labels are catalog keys.
 */
const PHAN_THEM = [
  { khoa: 'dot_nghiem_thu', tieu_de: 'extra.waves', cot: [['dot', 'col.wave'], ['goi', 'col.slices'], ['ac', 'col.ac'], ['nghiem_thu', 'col.poVerdict']] },
  { khoa: 'quyet_dinh_tam', tieu_de: 'extra.provisional', cot: [['ma', 'col.code'], ['cau', 'col.question'], ['lua_chon', 'col.optionTaken'], ['agent', 'col.agent'], ['ac', 'col.ac'], ['trang_thai', 'col.poReview']] },
  { khoa: 'gioi_han_da_biet', tieu_de: 'extra.limits', cot: [['ma', 'col.code'], ['mo_ta', 'col.description'], ['muc', 'col.level'], ['can_cu', 'col.basis'], ['con_mo_o', 'col.openIn'], ['ac', 'col.ac']] },
  { khoa: 'phat_hien', tieu_de: 'extra.findings', cot: [['ma', 'col.code'], ['muc', 'col.level'], ['van_de', 'col.issue'], ['de_xuat', 'col.proposal']] },
  { khoa: 'cau_hoi_nguoi', tieu_de: 'extra.questions', cot: [['cau', 'col.question'], ['de_xuat', 'col.reviewerProposal']] },
  { khoa: 'goi_y_thu_tay', tieu_de: 'extra.manualTests', cot: null },
];
const chu = (v) => (v == null ? '' : Array.isArray(v) ? v.join('; ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
/** One entry: { o: [cells…] } when it fits a table, { dong: text } when it is just a line. */
function tachMuc(muc, cot) {
  if (cot && muc && typeof muc === 'object' && !Array.isArray(muc)) {
    const o = cot.map(([k]) => chu(muc[k]));
    if (o.some(Boolean)) return { o };
  }
  return { dong: chu(muc) };
}

export function phanThemMarkdown(p) {
  const d = [];
  for (const { khoa, tieu_de, cot } of PHAN_THEM) {
    const ds = p[khoa] ?? [];
    if (!ds.length) continue;
    d.push(`## ${r(tieu_de)}`, '');
    const muc = ds.map((m) => tachMuc(m, cot));
    const bang = muc.filter((m) => m.o);
    if (bang.length) d.push(`| ${cot.map(([, k]) => r(k)).join(' | ')} |`, `|${cot.map(() => '---').join('|')}|`, ...bang.map((m) => `| ${m.o.map((x) => x.replace(/\|/g, '/').replace(/\n/g, ' ')).join(' | ')} |`), '');
    const dong = muc.filter((m) => m.dong != null);
    if (dong.length) d.push(...dong.map((m) => `- ${m.dong.replace(/\n/g, ' ')}`), '');
  }
  return d;
}

/** Summary row of the provisional decisions; no row when the work item has none. */
function dongQuyetDinhTam(p) {
  const ds = p.quyet_dinh_tam ?? [];
  if (!ds.length) return [];
  const dem = (ma) => ds.filter((q) => q.trang_thai_ma === ma).length;
  return [`| ${r('md.provisional')} | ${r('md.provisionalValue', { count: ds.length, pending: dem('tam'), open: dem('lat-chua-sua') })} |`];
}

const phanQuyet = (nt) => r(nt.ket_luan === 'chap-nhan' ? 'verdict.accept' : 'verdict.reject');

/** phieu.md of a report object (the one lapPhieu builds). */
const tieuDePhieu = (p) => (p.dot ? r('titleWave', { ma: p.viec, wave: p.dot }) : r('title', { ma: p.viec }));

export function veMarkdown(p) {
  const d = [
    `# ${tieuDePhieu(p)}`,
    `<!-- ket_luan: ${p.ket_luan} -->`,
    '',
    `${p.tieu_de}`,
    ...(p.dot ? ['', r('md.waveScope', { wave: p.dot, slices: p.goi_cua_dot.join(', ') })] : []),
    '',
    `| ${r('md.item')} | ${r('md.value')} |`,
    `|---|---|`,
    `| ${r('md.conclusion')} | **${tenKetLuan(p.ket_luan)}** |`,
    `| ${r('md.acceptor')} | ${p.nghiem_thu ? r('md.acceptorValue', { person: p.nghiem_thu.nguoi, verdict: phanQuyet(p.nghiem_thu), time: p.nghiem_thu.luc }) : r('md.notYet')} |`,
    `| Commit | ${p.commit ?? r('md.noCommit')} |`,
    `| ${r('md.gate')} | ${p.cong_kiem.xanh ? r('gate.green') : r('gate.red')} |`,
    `| ${r('md.staleEvidence')} | ${p.bang_chung_cu ? r('md.yes') : r('md.no')} |`,
    `| ${r('md.grader')} | ${p.nguoi_cham ?? r('md.notGraded')} |`,
    `| ${r('md.risk')} | ${p.muc_rui_ro ?? r('md.notGraded')} ${p.ly_do_rui_ro ? `: ${p.ly_do_rui_ro}` : ''} |`,
    `| ${r('md.cost')} | ${r('md.costValue', { usd: p.chi_phi_usd, calls: p.so_lan_goi_agent })} |`,
    ...dongQuyetDinhTam(p),
    '',
    `| ${['col.code', 'col.criterion', 'col.qaAuto', 'col.finalResult', 'col.decidedBy', 'col.reason'].map((k) => r(k)).join(' | ')} |`,
    '|---|---|---|---|---|---|',
    ...p.tieu_chi.map((t) => `| ${t.ma} | ${t.tieu_chi.replace(/\|/g, '/')} | ${nhan(t.qa)}${t.muc_qa && t.muc_qa !== t.ma ? ` (${r('qaEntry', { entry: t.muc_qa })})` : ''} | **${nhan(t.ket_qua)}** | ${t.nguon} | ${t.ly_do.replace(/\|/g, '/').replace(/\n/g, ' ')} |`),
    '',
  ];
  if (p.soat_diff.length) d.push(`## ${r('md.diffReview')}`, '', ...p.soat_diff.map((s) => `- ${chu(s)}`), '');
  d.push(...phanThemMarkdown(p));
  return `${d.join('\n')}\n`;
}

const thoat = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function veHtml(p) {
  const dat = ['DAT-CHO-NGHIEM-THU', 'DA-NGHIEM-THU', 'DA-NGHIEM-THU-KEM-GIOI-HAN'].includes(p.ket_luan);
  // A wave's report sits one folder below the evidence paths, which are relative to the work item folder
  const lienKet = (b) => (/^([a-z]+:|\/)/i.test(b) ? b : `${p.tien_to ?? ''}${b}`);
  const mau = { dat: '#1f7a4d', 'chua-dat': '#b03a2e', 'chua-chung-minh': '#b7791f', 'chua-cham': '#5b6573' };
  const hang = p.tieu_chi
    .map((t) => {
      const anh = t.bang_chung
        .filter((b) => b.endsWith('.png'))
        .map((b) => `<a href="${thoat(lienKet(b))}" target="_blank"><img src="${thoat(lienKet(b))}" alt="${thoat(b)}"></a>`)
        .join('');
      const tep = t.bang_chung.filter((b) => !b.endsWith('.png')).map((b) => `<a href="${thoat(lienKet(b))}">${thoat(b.split('/').pop())}</a>`).join(' ');
      return `<tr><td class="ma">${t.ma}</td><td>${thoat(t.tieu_chi)}</td>
<td><span class="nhan" style="--m:${mau[t.qa]}">${nhan(t.qa)}</span>${t.muc_qa && t.muc_qa !== t.ma ? `<div class="ly-do">${thoat(r('qaEntry', { entry: t.muc_qa }))}</div>` : ''}</td>
<td><span class="nhan dam" style="--m:${mau[t.ket_qua]}">${nhan(t.ket_qua)}</span><div class="ly-do"><b>${thoat(t.nguon)}:</b> ${thoat(t.ly_do)}</div></td>
<td class="bc">${anh}${tep ? `<div>${tep}</div>` : ''}</td></tr>`;
    })
    .join('\n');
  return `<!doctype html><html lang="${r('html.lang')}"><head><meta charset="utf-8"><title>${thoat(tieuDePhieu(p))}</title>
<style>
body{font:15px/1.5 "Segoe UI",system-ui,sans-serif;margin:0;padding:28px 36px;color:#1d2733;background:#f4f5f7}
h1{font-size:22px;margin:0 0 4px}.phu{color:#5b6573;margin:0 0 20px}
.tom-tat{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:20px}
.o{background:#fff;border:1px solid #dde1e6;border-radius:10px;padding:12px 14px}.o b{display:block;font-size:13px;color:#5b6573;font-weight:500}
.dau{font-size:18px;font-weight:700;color:${dat ? '#1f7a4d' : '#b03a2e'}}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #dde1e6;border-radius:10px;overflow:hidden}
th,td{text-align:left;vertical-align:top;padding:10px 12px;border-bottom:1px solid #e8ebef}th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#5b6573;background:#fafbfc}
td.ma{font-weight:700;white-space:nowrap}.nhan{display:inline-block;padding:2px 9px;border-radius:99px;font-size:12.5px;color:var(--m);border:1.5px solid var(--m);white-space:nowrap}
.nhan.dam{background:var(--m);color:#fff}.ly-do{font-size:13px;color:#3d4753;margin-top:6px;max-width:46ch}
td.bc img{height:84px;border:1px solid #dde1e6;border-radius:6px;margin:0 6px 6px 0;background:repeating-conic-gradient(#eee 0 25%,#fff 0 50%) 0/12px 12px}
.soat{background:#fff;border:1px solid #dde1e6;border-radius:10px;padding:12px 18px;margin-top:16px}
pre{background:#fff;border:1px solid #dde1e6;border-radius:10px;padding:12px;font-size:12.5px;overflow:auto}
</style></head><body>
<h1>${thoat(tieuDePhieu(p))}</h1><p class="phu">${thoat(p.tieu_de)}${p.dot ? `<br>${thoat(r('md.waveScope', { wave: p.dot, slices: p.goi_cua_dot.join(', ') }))}` : ''}</p>
<div class="tom-tat">
<div class="o"><b>${thoat(r('md.conclusion'))}</b><span class="dau">${thoat(tenKetLuan(p.ket_luan))}</span>${p.nghiem_thu ? `<div class="ly-do">${thoat(r('html.verdictNote', { person: p.nghiem_thu.nguoi, verdict: phanQuyet(p.nghiem_thu), note: p.nghiem_thu.ghi_chu }))}</div>` : ''}</div>
<div class="o"><b>${thoat(r('md.gate'))}</b>${p.cong_kiem.xanh ? r('gate.green') : r('gate.red')} · commit ${thoat(p.commit ?? '—')}${p.bang_chung_cu ? `<br><span style="color:#b7791f">${thoat(r('md.staleEvidence'))}</span>` : ''}</div>
<div class="o"><b>${thoat(r('html.riskReviewer'))}</b>${thoat(p.muc_rui_ro ?? r('result.ungradedLower'))}<div class="ly-do">${thoat(p.ly_do_rui_ro)}</div></div>
<div class="o"><b>${thoat(r('html.graderCost'))}</b>${thoat(p.nguoi_cham ?? '—')} · ${thoat(r('html.costValue', { usd: p.chi_phi_usd, calls: p.so_lan_goi_agent }))}</div>
</div>
<table><thead><tr>${['col.code', 'col.criterionSpec', 'col.qaAuto', 'col.finalResult', 'col.evidence'].map((k) => `<th>${thoat(r(k))}</th>`).join('')}</tr></thead><tbody>
${hang}
</tbody></table>
${p.soat_diff.length ? `<div class="soat"><b>${thoat(r('md.diffReview'))}</b><ul>${p.soat_diff.map((s) => `<li>${thoat(chu(s))}</li>`).join('')}</ul></div>` : ''}
${phanThemHtml(p)}
<h3>${thoat(r('html.gateOutput'))}</h3><pre>${thoat(p.cong_kiem.dau_ra)}</pre>
</body></html>
`;
}

function phanThemHtml(p) {
  return PHAN_THEM.map(({ khoa, tieu_de, cot }) => {
    const ds = p[khoa] ?? [];
    if (!ds.length) return '';
    const muc = ds.map((m) => tachMuc(m, cot));
    const bang = muc.filter((m) => m.o);
    const dong = muc.filter((m) => m.dong != null);
    return `<h3>${thoat(r(tieu_de))}</h3>${
      bang.length ? `<table><thead><tr>${cot.map(([, k]) => `<th>${thoat(r(k))}</th>`).join('')}</tr></thead><tbody>${bang.map((m) => `<tr>${m.o.map((x) => `<td>${thoat(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : ''
    }${dong.length ? `<div class="soat"><ul>${dong.map((m) => `<li>${thoat(m.dong)}</li>`).join('')}</ul></div>` : ''}`;
  }).join('\n');
}

// ---- Batch report of the fast lane (spec C5, 7.2; added 06/12/2026) ----
// Fast-lane work items complete by themselves and are reviewed afterwards in batches (core/dieu-phoi/lan-nhanh.mjs). The
// PO accepts the reviewed ones from one report: what changed, which tests went red then green, the machine check, the
// review, and the provisional decisions still to review. The work items are read from their files (this file does not load
// viec.mjs). The report goes to .harness/viec/LO-<time>/phieu.md and phieu.html (the PM's write zone, no trang-thai.json).

const buocCua = (v, ten) => v.cac_buoc?.find((b) => b.ten === ten);
const suKienCuoi = (v, loai) => (v.su_kien ?? []).filter((s) => s.loai === loai).at(-1) ?? null;

/** Fast-lane work items whose review afterwards passed and that the PO has not accepted or rejected yet, by code. */
export function viecChoNghiemThuLo(goc) {
  const thuMuc = join(goc, '.harness', 'viec');
  if (!existsSync(thuMuc)) return [];
  return readdirSync(thuMuc)
    .sort()
    .map((m) => docJson(join(thuMuc, m, 'trang-thai.json')))
    .filter((v) => v && v.chuoi === 'lan-nhanh' && buocCua(v, 'soat-sau')?.trang_thai === 'xong' && !v.nghiem_thu);
}

/** One row of the batch report for a work item. */
export function dongLo(goc, v) {
  const c = suKienCuoi(v, 'cong-kiem');
  const s = suKienCuoi(v, 'soat-sau');
  const tam = quyetDinhTamChoPhieu(v).filter((q) => q.trang_thai_ma === 'tam').length;
  return {
    ma: v.ma,
    tieu_de: v.tieu_de ?? '',
    lan: v.lan,
    xong_khi: v.dieu_kien_hoan_thanh ?? '',
    doi: c ? r('lo.change', { files: c.sang?.so_tep ?? 0, lines: c.sang?.so_dong ?? 0 }) : '—',
    tep: c?.sang?.tep ?? [],
    do_xanh: c ? r(`lo.proof.${c.do_xanh?.ket_qua ?? 'khong-dung-duoc'}`, { files: (c.do_xanh?.tep ?? []).join(', ') }) : '—',
    kiem_may: c ? r('lo.machine', { commit: String(c.commit ?? '').slice(0, 7), gate: r(c.xanh ? 'gate.green' : 'gate.red'), seconds: c.giay ?? '?' }) : '—',
    soat: s ? r('lo.review', { risk: s.muc_rui_ro ?? '—' }) : '—',
    tam,
    chi_phi_usd: Number(docChiPhi(goc).filter((d) => d.ma_viec === v.ma).reduce((t, d) => t + (d.chi_phi_usd ?? 0), 0).toFixed(4)),
  };
}

function docChiPhi(goc) {
  const tep = join(goc, '.harness', 'chi-phi.jsonl');
  return existsSync(tep) ? readFileSync(tep, 'utf8').trim().split('\n').filter(Boolean).map((d) => JSON.parse(d)) : [];
}

/**
 * Builds the batch report. cacMa: the work items to put in it (each must be waiting for acceptance); empty or null: every
 * waiting one. Runs the full gate once at HEAD. Returns { ma, viec: [rows], cong_kiem, commit, tep }.
 */
export function lapPhieuLo({ goc, cacMa = null, bayGio = new Date() }) {
  const cho = viecChoNghiemThuLo(goc);
  let ds = cho;
  if (cacMa?.length) {
    const khong = cacMa.filter((m) => !cho.some((v) => v.ma === m));
    if (khong.length) throw new Error(r('lo.notWaiting', { codes: khong.join(', ') }));
    ds = cacMa.map((m) => cho.find((v) => v.ma === m));
  }
  if (!ds.length) throw new Error(r('lo.none'));
  const cong = spawnSync(process.execPath, [join(CODEX, 'core', 'gate.mjs'), '--day-du'], { cwd: goc, encoding: 'utf8' });
  let head = null;
  try {
    head = git(goc, ['rev-parse', '--short', 'HEAD']);
  } catch {
    /* no commit yet */
  }
  const so = (n) => String(n).padStart(2, '0');
  const d = new Date(bayGio);
  const ma = `LO-${d.getFullYear()}${so(d.getMonth() + 1)}${so(d.getDate())}-${so(d.getHours())}${so(d.getMinutes())}${so(d.getSeconds())}`;
  const phieu = { ma, commit: head, cong_kiem: { xanh: cong.status === 0, dau_ra: (cong.stdout || cong.stderr || '').trim() }, viec: ds.map((v) => dongLo(goc, v)) };
  const thuMuc = join(goc, '.harness', 'viec', ma);
  mkdirSync(thuMuc, { recursive: true });
  writeFileSync(join(thuMuc, 'phieu.md'), veMarkdownLo(phieu));
  writeFileSync(join(thuMuc, 'phieu.html'), veHtmlLo(phieu));
  return { ...phieu, tep: `.harness/viec/${ma}/phieu.md` };
}

const COT_LO = [['ma', 'col.code'], ['tieu_de', 'lo.col.title'], ['xong_khi', 'lo.col.doneWhen'], ['doi', 'lo.col.change'], ['do_xanh', 'lo.col.proof'], ['kiem_may', 'lo.col.machine'], ['soat', 'lo.col.review'], ['tam', 'lo.col.provisional']];
const lenhNghiemThu = (p) => r('lo.howAccept', { codes: p.viec.map((v) => v.ma).join(','), first: p.viec[0].ma });

export function veMarkdownLo(p) {
  const o = (x) => String(x ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');
  const d = [
    `# ${r('lo.title', { ma: p.ma })}`,
    `<!-- phieu-lo: ${p.ma} -->`,
    '',
    `| ${r('md.item')} | ${r('md.value')} |`,
    '|---|---|',
    `| ${r('lo.items')} | ${p.viec.length}: ${p.viec.map((v) => v.ma).join(', ')} |`,
    `| Commit | ${p.commit ?? r('md.noCommit')} |`,
    `| ${r('lo.gateHead')} | ${p.cong_kiem.xanh ? r('gate.green') : r('gate.red')} |`,
    `| ${r('md.cost')} | ${p.viec.reduce((t, v) => t + v.chi_phi_usd, 0).toFixed(4)} USD |`,
    '',
    `| ${COT_LO.map(([, k]) => r(k)).join(' | ')} |`,
    `|${COT_LO.map(() => '---').join('|')}|`,
    ...p.viec.map((v) => `| ${COT_LO.map(([k]) => o(v[k])).join(' | ')} |`),
    '',
    `## ${r('lo.filesHead')}`,
    '',
    ...p.viec.map((v) => `- ${v.ma}: ${v.tep.length ? v.tep.join(', ') : '—'}`),
    '',
    `## ${r('lo.howHead')}`,
    '',
    ...(p.cong_kiem.xanh ? [] : [r('lo.gateRedWarning'), '']),
    ...(p.viec.some((v) => v.tam) ? [r('lo.provisionalWarning'), ''] : []),
    lenhNghiemThu(p),
    '',
  ];
  return `${d.join('\n')}\n`;
}

function veHtmlLo(p) {
  const hang = p.viec.map((v) => `<tr>${COT_LO.map(([k]) => `<td>${thoat(v[k])}</td>`).join('')}</tr>`).join('\n');
  return `<!doctype html><html lang="${r('html.lang')}"><head><meta charset="utf-8"><title>${thoat(r('lo.title', { ma: p.ma }))}</title>
<style>
body{font:15px/1.5 "Segoe UI",system-ui,sans-serif;margin:0;padding:28px 36px;color:#1d2733;background:#f4f5f7}
h1{font-size:22px;margin:0 0 12px}table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #dde1e6}
th,td{text-align:left;vertical-align:top;padding:9px 11px;border-bottom:1px solid #e8ebef;font-size:14px}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#5b6573;background:#fafbfc}
.dau{font-weight:700;color:${p.cong_kiem.xanh ? '#1f7a4d' : '#b03a2e'}}pre{background:#fff;border:1px solid #dde1e6;padding:12px;font-size:12.5px;overflow:auto}
</style></head><body>
<h1>${thoat(r('lo.title', { ma: p.ma }))}</h1>
<p>${thoat(r('lo.items'))}: ${p.viec.length} · commit ${thoat(p.commit ?? '—')} · ${thoat(r('lo.gateHead'))}: <span class="dau">${thoat(p.cong_kiem.xanh ? r('gate.green') : r('gate.red'))}</span></p>
<table><thead><tr>${COT_LO.map(([, k]) => `<th>${thoat(r(k))}</th>`).join('')}</tr></thead><tbody>
${hang}
</tbody></table>
<h3>${thoat(r('lo.howHead'))}</h3><pre>${thoat(lenhNghiemThu(p))}</pre>
<h3>${thoat(r('html.gateOutput'))}</h3><pre>${thoat(p.cong_kiem.dau_ra)}</pre>
</body></html>
`;
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    if (args.includes('--lo')) {
      // node core/review/lap-phieu.mjs --goc <project> --lo [--ma VIEC-004,VIEC-005]
      const ma = giaTri(args, '--ma');
      const p = lapPhieuLo({ goc: resolve(giaTri(args, '--goc') ?? process.cwd()), cacMa: ma ? ma.split(',').map((x) => x.trim()).filter(Boolean) : null });
      console.log(`${p.ma}: ${p.viec.map((v) => v.ma).join(', ')} → ${p.tep}`);
      console.log(lenhNghiemThu(p));
      process.exit(0);
    }
    const dot = giaTri(args, '--dot');
    if (dot !== undefined && !/^[1-9]\d*$/.test(dot)) throw new Error(r('errors.badWave', { value: dot }));
    const p = lapPhieu({ goc: resolve(giaTri(args, '--goc') ?? process.cwd()), ma: giaTri(args, '--ma'), lapLai: args.includes('--lap-lai'), dot: dot ? Number(dot) : null });
    console.log(`${p.viec}${p.dot ? ` ${r('wave.tag', { wave: p.dot })}` : ''}: ${p.ket_luan}`);
    for (const t of p.tieu_chi) console.log(`  ${t.ma}  QA ${t.qa}  →  ${t.ket_qua} (${t.nguon})`);
  } catch (e) {
    console.error(r('cli.error', { message: e.message }));
    process.exit(1);
  }
}
