// Risk screen of a fast-lane work item (spec C6, aspect lan_nhanh of section 7.3; added 06/12/2026).
// A bug fix or small tweak completes by itself, and is reviewed afterwards, only when its change is small and touches
// nothing risky. Anything else is escalated to the full chain (QA, Reviewer, the PO's acceptance). The screen reads the
// work item's diff (its base commit to HEAD) and its events; it never relies on what an agent says about the change.
//
// A work item passes when all of this holds:
//   - no changed file matches rui_ro_cao of the config;
//   - outside tests and .harness/, at most tu_chu.lan_nhanh_tran_tep files (default 8) and tu_chu.lan_nhanh_tran_dong
//     changed lines (default 200, added plus removed);
//   - no dependency changed (a lock file, or a dependency section of package.json, pyproject.toml, Cargo.toml, go.mod);
//   - no can-tai-nguyen event (it needs an account, a key, payment or a real system);
//   - no question about an always-stop subject (kind, or keywords in the question and the proposal).
// The rules are a pure function (sangLanNhanh); git is read by docDiff and thuVienDoi.
//
// Risk of one slice (mucRuiRoGoi, added 06/12/2026; used by goi.mjs when the Dev has finished a slice): the higher of the
// level the Architect planned and the level its diff shows. The diff is high when a file matches rui_ro_cao; medium when a
// file matches rui_ro_trung_binh, a dependency changed, or the slice changed more than tu_chu.goi_tran_tep files or
// tu_chu.goi_tran_dong lines outside tests (defaults 10 and 400); low otherwise.
import { execFileSync } from 'node:child_process';
import { khop } from '../lib/glob.mjs';
import { t } from '../lib/i18n.mjs';
import { doTuKhoa, LOAI_CAU_LUON_DUNG } from './quyet-dinh-tam.mjs';

const TEP_TEST_MAC_DINH = ['tests/**', 'test/**', '**/__tests__/**', '**/*.test.*', '**/*.spec.*'];
/** Files that pin dependencies: a change to any of them is a dependency change. */
const TEP_KHOA_THU_VIEN = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'npm-shrinkwrap.json', 'bun.lockb', 'poetry.lock', 'Pipfile.lock', 'uv.lock', 'Cargo.lock', 'go.sum', 'composer.lock', 'Gemfile.lock'];
/** Files that declare dependencies next to other settings: only their dependency part counts. */
const TEP_KHAI_THU_VIEN = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'composer.json', 'Gemfile', 'Pipfile'];
const TEP_KHAI_THU_VIEN_CA_TEP = [/^requirements[^/]*\.txt$/];
const MUC_PACKAGE = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundledDependencies', 'overrides', 'resolutions'];

const T = (khoa, thamSo) => t('dieu-phoi', `ruiRo.${khoa}`, thamSo);
const tenTep = (p) => p.split('/').pop();

function git(goc, thamSo) {
  return execFileSync('git', ['-C', goc, ...thamSo], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
}

/**
 * The files changed between two commits, with their line counts: [{ tep, them, xoa }] (a binary file counts 0 lines).
 * Renames are read as a removal and an addition, so both paths are screened.
 */
export function docDiff(goc, tu, den = 'HEAD') {
  const ra = [];
  const phan = git(goc, ['diff', '--numstat', '--no-renames', '-z', tu, den]).split('\0').filter(Boolean);
  for (const dong of phan) {
    const m = dong.match(/^(-|\d+)\t(-|\d+)\t(.+)$/s);
    if (m) ra.push({ tep: m[3], them: m[1] === '-' ? 0 : Number(m[1]), xoa: m[2] === '-' ? 0 : Number(m[2]) });
  }
  return ra;
}

const noiDungTai = (goc, commit, tep) => {
  try {
    return git(goc, ['show', `${commit}:${tep}`]);
  } catch {
    return null;
  }
};

/** The dependency part of a declaring file, as text to compare (null when the file is absent). */
function phanThuVien(tep, noiDung) {
  if (noiDung == null) return null;
  if (tenTep(tep) === 'package.json') {
    try {
      const pkg = JSON.parse(noiDung);
      return JSON.stringify(MUC_PACKAGE.map((k) => pkg[k] ?? null));
    } catch {
      return noiDung;
    }
  }
  // Other formats: the lines that name dependencies (a section header, or a line inside a dependency section)
  const dong = [];
  let trongMuc = false;
  for (const d of noiDung.split(/\r?\n/)) {
    const muc = d.match(/^\s*\[([^\]]+)\]/);
    if (muc) trongMuc = /depend|require|packages/i.test(muc[1]);
    if (trongMuc || /^\s*(require|replace|gem|dependencies)\b/i.test(d)) dong.push(d.trim());
  }
  return dong.join('\n');
}

/** Dependency files whose dependencies changed between two commits. doi: the changed files (docDiff). */
export function thuVienDoi(goc, tu, den, doi) {
  const ra = [];
  for (const { tep } of doi) {
    const ten = tenTep(tep);
    if (TEP_KHOA_THU_VIEN.includes(ten) || TEP_KHAI_THU_VIEN_CA_TEP.some((re) => re.test(ten))) ra.push(tep);
    else if (TEP_KHAI_THU_VIEN.includes(ten) && phanThuVien(tep, noiDungTai(goc, tu, tep)) !== phanThuVien(tep, noiDungTai(goc, den, tep))) ra.push(tep);
  }
  return ra;
}

/** The ceilings of the screen, from the work item's frozen values when present, otherwise from the config numbers. */
export function tranLanNhanh(thamSo = {}) {
  return { tep: thamSo.lan_nhanh_tran_tep ?? 8, dong: thamSo.lan_nhanh_tran_dong ?? 200 };
}

/**
 * The screen itself (pure). doi: [{ tep, them, xoa }]; thuVien: dependency files that changed; suKien: the work item's
 * events; cauHinh: rui_ro_cao and tep_test; tran: { tep, dong }.
 * Returns { qua, ly_do: [text], so_tep, so_dong, rui_ro_cao: [files], thu_vien: [files] }.
 */
export function sangLanNhanh({ doi = [], thuVien = [], suKien = [], cauHinh = {}, tran = tranLanNhanh() }) {
  const lyDo = [];
  const trongDuAn = doi.filter((d) => !d.tep.startsWith('.harness/'));
  const ruiRoCao = doi.filter((d) => khop(d.tep, cauHinh.rui_ro_cao ?? [])).map((d) => d.tep);
  if (ruiRoCao.length) lyDo.push(T('why.highRisk', { files: ruiRoCao.slice(0, 5).join(', ') }));
  const code = trongDuAn.filter((d) => !khop(d.tep, cauHinh.tep_test ?? TEP_TEST_MAC_DINH));
  const soDong = code.reduce((s, d) => s + d.them + d.xoa, 0);
  if (code.length > tran.tep) lyDo.push(T('why.tooManyFiles', { count: code.length, max: tran.tep }));
  if (soDong > tran.dong) lyDo.push(T('why.tooManyLines', { count: soDong, max: tran.dong }));
  if (thuVien.length) lyDo.push(T('why.dependencies', { files: thuVien.join(', ') }));
  const taiNguyen = suKien.filter((s) => s.loai === 'can-tai-nguyen');
  if (taiNguyen.length) lyDo.push(T('why.resources', { count: taiNguyen.length }));
  const cauCam = suKien.filter(
    (s) => s.loai === 'cau-hoi' && s.thu_nghiem_duoc !== true && (LOAI_CAU_LUON_DUNG.includes(s.loai_cau) || doTuKhoa(`${s.noi_dung ?? ''}\n${s.de_xuat ?? ''}`).length),
  );
  if (cauCam.length) lyDo.push(T('why.alwaysStopQuestion', { ids: cauCam.map((s) => s.id ?? '?').join(', ') }));
  return { qua: !lyDo.length, ly_do: lyDo, so_tep: code.length, so_dong: soDong, rui_ro_cao: ruiRoCao, thu_vien: thuVien };
}

/** Risk levels of a slice, lowest first. */
export const MUC_RUI_RO = ['thap', 'trung-binh', 'cao'];
/** The higher of two levels (an unknown level counts as high: unknown never means less checking). */
export const mucCaoHon = (a, b) => MUC_RUI_RO[Math.max(...[a, b].map((m) => (MUC_RUI_RO.includes(m) ? MUC_RUI_RO.indexOf(m) : 2)))];

/** The size ceilings of a slice, from the config numbers (or a work item's frozen ones). */
export function tranGoi(thamSo = {}) {
  return { tep: thamSo.goi_tran_tep ?? 10, dong: thamSo.goi_tran_dong ?? 400 };
}

/**
 * The real risk of a slice (pure). keHoach: the level the Architect planned; doi, thuVien: as for sangLanNhanh; cauHinh:
 * rui_ro_cao, rui_ro_trung_binh and tep_test; tran: { tep, dong }. Returns { muc, theo_diff, ly_do: [text], so_tep, so_dong }.
 */
export function mucRuiRoGoi({ keHoach = 'cao', doi = [], thuVien = [], cauHinh = {}, tran = tranGoi() }) {
  const cao = [];
  const vua = [];
  const trongDuAn = doi.filter((d) => !d.tep.startsWith('.harness/'));
  const ruiRoCao = doi.filter((d) => khop(d.tep, cauHinh.rui_ro_cao ?? [])).map((d) => d.tep);
  if (ruiRoCao.length) cao.push(T('why.highRisk', { files: ruiRoCao.slice(0, 5).join(', ') }));
  const ruiRoVua = trongDuAn.filter((d) => khop(d.tep, cauHinh.rui_ro_trung_binh ?? [])).map((d) => d.tep);
  if (ruiRoVua.length) vua.push(T('why.mediumRisk', { files: ruiRoVua.slice(0, 5).join(', ') }));
  const code = trongDuAn.filter((d) => !khop(d.tep, cauHinh.tep_test ?? TEP_TEST_MAC_DINH));
  const soDong = code.reduce((s, d) => s + d.them + d.xoa, 0);
  if (code.length > tran.tep) vua.push(T('why.tooManyFiles', { count: code.length, max: tran.tep }));
  if (soDong > tran.dong) vua.push(T('why.tooManyLines', { count: soDong, max: tran.dong }));
  if (thuVien.length) vua.push(T('why.dependencies', { files: thuVien.join(', ') }));
  const theoDiff = cao.length ? 'cao' : vua.length ? 'trung-binh' : 'thap';
  const muc = mucCaoHon(keHoach, theoDiff);
  const lyDo = [...cao, ...vua];
  if (muc !== theoDiff) lyDo.unshift(T('why.planned', { level: keHoach }));
  return { muc, theo_diff: theoDiff, ly_do: lyDo, so_tep: code.length, so_dong: soDong };
}
