#!/usr/bin/env node
// C7 learning loop: the learning log is an append-only EVENT LOG (.harness/so-hoc.jsonl, guarded by K6).
// The first line of an id is a new lesson; later lines with the same id update fields (status, times seen, where filed…).
// Current state = all lines with the same id merged in order. Spec: docs/harness-spec.md section 5 (C7), P6.
//
//   node core/hoc/so-hoc.mjs xem        [--goc <du-an>] [--id L-0001]
//   node core/hoc/so-hoc.mjs hang-cho   [--goc …] [--tat-ca]            lessons waiting to be classified / approved; with
//                                                                       tu_chu.bai_hoc at theo-lo the ones waiting for the PO
//                                                                       are shown in one batch once 5 wait or the oldest waited
//                                                                       7 days (loDuyet); --tat-ca shows them before that
//   node core/hoc/so-hoc.mjs them       --nguon … --loai … --mo-ta … [--pham-vi du-an|moi-du-an]
//   node core/hoc/so-hoc.mjs gap-lai    --id L-0001 --nguon …          seen once more
//   node core/hoc/so-hoc.mjs phan-loai  --id L-0009 --loai … [--pham-vi …]
//   node core/hoc/so-hoc.mjs duyet      --id L-0001,L-0002 --nguoi PO [--tu-choi] [--ghi-chu …]
//   node core/hoc/so-hoc.mjs trang-thai --id L-0006 --trang-thai da-thanh-tram-kiem --noi-cat "…" [--ghi-chu …]
//   node core/hoc/so-hoc.mjs chenh-lech --tu <commit> --den <commit> --tep <path> --nguon diem-dung-1/YC-001
//   node core/hoc/so-hoc.mjs dong-bo-brain                              one-way summary into .brain/ (D11)
// Field names and status values stay as they are (data read by other code); CLI output goes through t('hoc', …).
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { docTuChu } from '../dieu-phoi/tu-chu.mjs';
import { docCauHinh } from '../dieu-phoi/tu-dung.mjs';
import { t } from '../lib/i18n.mjs';

export const LOAI = ['loi-ky-thuat', 'loi-san-pham', 'sua-dac-ta', 'gu', 'quyet-dinh-san-pham', 'cham-lech', 'doi-muc-rui-ro', 'chua-phan-loai'];
export const TRANG_THAI = ['cho-phan-loai', 'cho-duyet', 'da-duyet', 'tu-choi', 'da-thanh-tram-kiem', 'da-thanh-test', 'da-vao-mau', 'da-vao-ho-so-gu', 'da-vao-nhat-ky', 'luu-tru'];

const tepSo = (goc) => join(goc, '.harness', 'so-hoc.jsonl');
const homNay = () => new Date().toISOString().slice(0, 10);

/**
 * Proposed place to file a lesson (spec C7, step 3): prefer machine checks, but only once it has been seen twice
 * (do not overreact to a single small edit); product decisions alone go into the log right the first time.
 */
export function deXuatNoiCat({ loai, so_lan: soLan = 1 }) {
  switch (loai) {
    case 'loi-ky-thuat':
      return soLan >= 2 ? 'tram-kiem' : 'cho-gap-lai';
    case 'loi-san-pham':
      return 'test-hoi-quy';
    case 'sua-dac-ta':
      return 'mau-dac-ta';
    case 'gu':
      return 'ho-so-gu';
    case 'quyet-dinh-san-pham':
      return 'nhat-ky-quyet-dinh';
    case 'cham-lech':
      return 'thang-cham';
    case 'doi-muc-rui-ro':
      return 'luat-phan-lan';
    default:
      return 'can-phan-loai';
  }
}

export function docSuKien(goc) {
  const tep = tepSo(goc);
  if (!existsSync(tep)) return [];
  return readFileSync(tep, 'utf8').split('\n').filter((d) => d.trim()).map((d) => JSON.parse(d));
}

/** Current state of every lesson (Map id → merged lesson, with the number of events). */
export function docSoHoc(goc) {
  const ketQua = new Map();
  for (const sk of docSuKien(goc)) {
    const cu = ketQua.get(sk.id);
    ketQua.set(sk.id, cu ? { ...cu, ...sk, so_su_kien: cu.so_su_kien + 1 } : { ...sk, so_su_kien: 1 });
  }
  return ketQua;
}

function ghi(goc, suKien) {
  const tep = tepSo(goc);
  mkdirSync(dirname(tep), { recursive: true });
  appendFileSync(tep, `${JSON.stringify({ ...suKien, luc: new Date().toISOString() })}\n`);
  return docSoHoc(goc).get(suKien.id);
}

function canCo(goc, id) {
  const bh = docSoHoc(goc).get(id);
  if (!bh) throw new Error(t('hoc', 'errors.noLesson', { id }));
  return bh;
}

export function them(goc, { nguon, loai = 'chua-phan-loai', pham_vi = 'du-an', mo_ta, them: truongThem = {} }) {
  if (!LOAI.includes(loai)) throw new Error(t('hoc', 'errors.badKind', { kind: loai, kinds: LOAI.join(', ') }));
  if (!mo_ta && !truongThem.chenh_lech) throw new Error(t('hoc', 'errors.noDescription'));
  const so = [...docSoHoc(goc).keys()].map((id) => Number(id.slice(2))).filter(Number.isFinite);
  const id = `L-${String((so.length ? Math.max(...so) : 0) + 1).padStart(4, '0')}`;
  const so_lan = 1;
  return ghi(goc, {
    id,
    ngay: homNay(),
    nguon,
    loai,
    pham_vi,
    mo_ta: mo_ta ?? '',
    so_lan,
    de_xuat_noi_cat: deXuatNoiCat({ loai, so_lan }),
    trang_thai: loai === 'chua-phan-loai' ? 'cho-phan-loai' : 'cho-duyet',
    ...truongThem,
  });
}

/** Seen once more. A technical bug seen the second time is proposed to become a check and goes back to waiting for approval. */
export function gapLai(goc, id, nguon) {
  const bh = canCo(goc, id);
  const so_lan = (bh.so_lan ?? 1) + 1;
  const deXuat = deXuatNoiCat({ loai: bh.loai, so_lan });
  const doiDeXuat = deXuat !== bh.de_xuat_noi_cat;
  return ghi(goc, { id, so_lan, nguon_gap_lai: nguon, de_xuat_noi_cat: deXuat, ...(doiDeXuat ? { trang_thai: 'cho-duyet' } : {}) });
}

export function phanLoai(goc, id, { loai, pham_vi }) {
  const bh = canCo(goc, id);
  if (!LOAI.includes(loai) || loai === 'chua-phan-loai') throw new Error(t('hoc', 'errors.badKindForClassify', { kind: loai }));
  return ghi(goc, { id, loai, ...(pham_vi ? { pham_vi } : {}), de_xuat_noi_cat: deXuatNoiCat({ loai, so_lan: bh.so_lan }), trang_thai: 'cho-duyet' });
}

export function duyet(goc, ids, { nguoi, tuChoi = false, ghiChu = '' }) {
  if (!nguoi) throw new Error(t('hoc', 'errors.noApprover'));
  return ids.map((id) => {
    const bh = canCo(goc, id);
    if (bh.trang_thai !== 'cho-duyet') throw new Error(t('hoc', 'errors.notInQueue', { id, status: bh.trang_thai }));
    return ghi(goc, { id, trang_thai: tuChoi ? 'tu-choi' : 'da-duyet', nguoi_duyet: nguoi, ngay_duyet: homNay(), ...(ghiChu ? { ghi_chu_duyet: ghiChu } : {}) });
  });
}

/** With bai_hoc at theo-lo, the PO is asked once this many lessons wait for approval, or once the oldest has waited this many days. */
export const LO_BAI_HOC = { so: 5, ngay: 7 };

/**
 * The approval queue and whether the PO should be asked now (aspect bai_hoc, spec 7.3; batch 8). Lessons waiting to be
 * classified are the Retro's work and are not counted. Returns { che_do, cho: [lessons waiting for approval, oldest first,
 * with cho_tu: since when], den_han, vi: 'tung-bai' | 'du-so' | 'du-ngay' | null, han: the day the batch is due by age }.
 *   tung-bai: due as soon as one lesson waits (each lesson is asked on its own, as before).
 *   theo-lo:  due once LO_BAI_HOC.so lessons wait, or once the oldest has waited LO_BAI_HOC.ngay days.
 */
export function loDuyet(goc, { cauHinh = docCauHinh(goc), bayGio = new Date() } = {}) {
  const cheDo = docTuChu(cauHinh).mat.bai_hoc.gia_tri;
  const choTu = new Map();
  for (const sk of docSuKien(goc)) {
    if (sk.trang_thai === 'cho-duyet' && !choTu.has(sk.id)) choTu.set(sk.id, sk.luc ?? (sk.ngay ? `${sk.ngay}T00:00:00.000Z` : null));
    else if (sk.trang_thai && sk.trang_thai !== 'cho-duyet') choTu.delete(sk.id);
  }
  const cho = [...docSoHoc(goc).values()]
    .filter((b) => b.trang_thai === 'cho-duyet')
    .map((b) => ({ ...b, cho_tu: choTu.get(b.id) ?? null }))
    .sort((a, b) => String(a.cho_tu ?? '').localeCompare(String(b.cho_tu ?? '')));
  const cuNhat = cho.find((b) => b.cho_tu)?.cho_tu;
  const han = cuNhat ? new Date(Date.parse(cuNhat) + LO_BAI_HOC.ngay * 86400000) : null;
  let vi = null;
  if (cho.length && cheDo !== 'theo-lo') vi = 'tung-bai';
  else if (cho.length >= LO_BAI_HOC.so) vi = 'du-so';
  else if (cho.length && (!han || han <= bayGio)) vi = 'du-ngay';
  return { che_do: cheDo, cho, den_han: Boolean(vi), vi, han: han ? han.toISOString().slice(0, 10) : null };
}

/** File an approved lesson in a concrete place (check, test, template, taste profile, log). Not approved: it cannot be filed. */
export function datTrangThai(goc, id, { trangThai, noiCat = '', ghiChu = '' }) {
  if (!TRANG_THAI.includes(trangThai)) throw new Error(t('hoc', 'errors.badStatus', { status: trangThai, statuses: TRANG_THAI.join(', ') }));
  const bh = canCo(goc, id);
  const canDuyetTruoc = !['cho-phan-loai', 'cho-duyet', 'da-duyet', 'tu-choi', 'luu-tru'].includes(trangThai);
  if (canDuyetTruoc && bh.trang_thai !== 'da-duyet') throw new Error(t('hoc', 'errors.notApproved', { id, status: bh.trang_thai }));
  if (canDuyetTruoc && !noiCat) throw new Error(t('hoc', 'errors.noPlace'));
  return ghi(goc, { id, trang_thai: trangThai, ...(noiCat ? { noi_cat: noiCat } : {}), ...(ghiChu ? { ghi_chu: ghiChu } : {}) });
}

/** Step 1 of the learning loop: take the difference between the agent's proposal (commit tu) and the PO's final version (commit den). */
export function chenhLech(goc, { tu, den, tep, nguon }) {
  const git = (...a) => execFileSync('git', ['-C', goc, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  // No change: --numstat returns an empty string (not "0 0"): the PO changed nothing, no lesson.
  const thongKe = git('diff', '--numstat', tu, den, '--', tep).trim();
  if (!thongKe) return null;
  const [them_, bot] = thongKe.split(/\s+/);
  const doan = git('diff', '-U0', tu, den, '--', tep)
    .split('\n')
    .filter((d) => /^[+-]/.test(d) && !/^(\+\+\+|---)/.test(d))
    .slice(0, 40);
  return them(goc, {
    nguon,
    loai: 'chua-phan-loai',
    mo_ta: t('hoc', 'chenhLech.description', { file: tep, added: them_, removed: bot }),
    them: { chenh_lech: { tu, den, tep, so_dong_them: Number(them_), so_dong_bot: Number(bot), doan } },
  });
}

/** ONE-WAY sync of the summary into .brain/ (D11). Writes only its own file, never touches brain.json or session.json. */
export function dongBoBrain(goc) {
  if (!existsSync(join(goc, '.brain'))) return null;
  const ds = [...docSoHoc(goc).values()].filter((b) => b.trang_thai !== 'tu-choi' && b.trang_thai !== 'luu-tru');
  const dong = [
    t('hoc', 'brain.header'),
    '',
    ...ds.map((b) => `- ${b.id} [${b.trang_thai}] ${b.mo_ta}${b.noi_cat ? ` → ${b.noi_cat}` : ''}`),
    '',
  ];
  const tep = join(goc, '.brain', 'harness-so-hoc.md');
  writeFileSync(tep, dong.join('\n'));
  return tep;
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

function inBaiHoc(b) {
  const filed = b.noi_cat ? t('hoc', 'print.filed', { place: b.noi_cat }) : '';
  return t('hoc', 'print.lesson', { id: b.id, status: b.trang_thai, kind: b.loai, times: b.so_lan, scope: b.pham_vi, description: b.mo_ta, proposal: b.de_xuat_noi_cat, filed });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [lenh, ...args] = process.argv.slice(2);
  const goc = resolve(giaTri(args, '--goc') ?? process.cwd());
  const id = giaTri(args, '--id');
  try {
    if (lenh === 'xem') {
      const ds = [...docSoHoc(goc).values()].filter((b) => !id || b.id === id);
      console.log(ds.length ? ds.map(inBaiHoc).join('\n') : t('hoc', 'cli.empty'));
    } else if (lenh === 'hang-cho') {
      // bai_hoc at theo-lo: lessons waiting for approval are shown to the PO in one batch once it is due (--tat-ca shows them anyway)
      const lo = loDuyet(goc);
      const phanLoaiCho = [...docSoHoc(goc).values()].filter((b) => b.trang_thai === 'cho-phan-loai');
      const hien = lo.che_do !== 'theo-lo' || lo.den_han || args.includes('--tat-ca') ? lo.cho : [];
      const ds = [...phanLoaiCho, ...hien];
      if (ds.length) console.log(ds.map(inBaiHoc).join('\n'));
      if (lo.che_do === 'theo-lo' && lo.cho.length) {
        if (ds.length) console.log('');
        if (lo.den_han) console.log(t('hoc', `batch.due.${lo.vi}`, { count: lo.cho.length, ids: lo.cho.map((b) => b.id).join(','), days: LO_BAI_HOC.ngay }));
        else console.log(t('hoc', 'batch.notDue', { count: lo.cho.length, need: LO_BAI_HOC.so, date: lo.han ?? '—' }));
      }
      if (!ds.length && !lo.cho.length) console.log(t('hoc', 'cli.noneWaiting'));
    } else if (lenh === 'them') {
      console.log(inBaiHoc(them(goc, { nguon: giaTri(args, '--nguon'), loai: giaTri(args, '--loai'), pham_vi: giaTri(args, '--pham-vi'), mo_ta: giaTri(args, '--mo-ta') })));
    } else if (lenh === 'gap-lai') {
      console.log(inBaiHoc(gapLai(goc, id, giaTri(args, '--nguon'))));
    } else if (lenh === 'phan-loai') {
      console.log(inBaiHoc(phanLoai(goc, id, { loai: giaTri(args, '--loai'), pham_vi: giaTri(args, '--pham-vi') })));
    } else if (lenh === 'duyet') {
      const ds = duyet(goc, (id ?? '').split(',').map((x) => x.trim()).filter(Boolean), { nguoi: giaTri(args, '--nguoi'), tuChoi: args.includes('--tu-choi'), ghiChu: giaTri(args, '--ghi-chu') });
      console.log(ds.map(inBaiHoc).join('\n'));
    } else if (lenh === 'trang-thai') {
      console.log(inBaiHoc(datTrangThai(goc, id, { trangThai: giaTri(args, '--trang-thai'), noiCat: giaTri(args, '--noi-cat'), ghiChu: giaTri(args, '--ghi-chu') })));
    } else if (lenh === 'chenh-lech') {
      const bh = chenhLech(goc, { tu: giaTri(args, '--tu'), den: giaTri(args, '--den'), tep: giaTri(args, '--tep'), nguon: giaTri(args, '--nguon') });
      console.log(bh ? inBaiHoc(bh) : t('hoc', 'cli.noDiff'));
    } else if (lenh === 'dong-bo-brain') {
      const tep = dongBoBrain(goc);
      console.log(tep ? t('hoc', 'cli.brainWritten', { file: tep }) : t('hoc', 'cli.noBrain'));
    } else {
      console.log(t('hoc', 'cli.commands'));
      process.exit(2);
    }
  } catch (e) {
    console.error(t('hoc', 'cli.error', { message: e.message }));
    process.exit(1);
  }
}
