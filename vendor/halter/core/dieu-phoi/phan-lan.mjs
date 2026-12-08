#!/usr/bin/env node
// C6 full version: classifies a request (format of spec section 8.1) into the 5 lanes of spec section 7.2, with
// deterministic rules that record their reasons. When the rules are unsure they return chac_chan=false: the PM Agent must
// ask the PO instead of guessing (the PO can always pick a different lane).
// It also detects whether the request needs real resources (an account, a key, payment, a real system): auto-stop case 3.
// Spec: docs/harness-spec.md section 5 (C6), section 7.2. Sample set with answer key: core/dieu-phoi/mau-phan-lan/.
//
// The rules depend on the language of the request (labels such as "Want:", keyword lists), so they are not in this file:
// they live in a rules catalog for the active language, core/i18n/en/phan-lan-rules.json, or
// <pack>/<lang>/phan-lan-rules.json when a language pack is configured (decision D16, see core/lib/i18n.mjs).
//
//   node core/dieu-phoi/phan-lan.mjs <request .md file> [--goc <project>] [--khong-co-san-pham | --co-san-pham] [--json]
//   Without a flag it checks whether the project (--goc, default the current directory) has a product yet: see duAnChuaCoSanPham.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { activeLanguage, HALTER, t } from '../lib/i18n.mjs';

/** Root-level directories and files that belong to the harness skeleton or the docs, not to the product. */
const KHUNG = new Set(['.git', '.harness', '.githooks', '.claude', 'docs', 'CLAUDE.md', 'README.md', '.gitignore', '.gitattributes', '.secrets.env', 'tests']);

/**
 * The project has no product yet: no work item in .harness/viec/ and no file outside the harness skeleton (tests/ only has
 * empty directories kept by .gitkeep). Then every request is an MVP. Nobody checked this before, so a freshly scaffolded
 * project got "unsure" and the PO had to pick the lane (ghi-chu 01/12, the PO's follow-up question no. 1).
 */
export function duAnChuaCoSanPham(goc) {
  const thuMucViec = join(goc, '.harness', 'viec');
  if (existsSync(thuMucViec) && readdirSync(thuMucViec).some((m) => existsSync(join(thuMucViec, m, 'trang-thai.json')))) return false;
  if (!existsSync(goc) || readdirSync(goc).some((t) => !KHUNG.has(t))) return false;
  const chiCoGiu = (thuMuc) =>
    readdirSync(thuMuc, { withFileTypes: true }).every((m) => (m.isDirectory() ? chiCoGiu(join(thuMuc, m.name)) : m.name === '.gitkeep'));
  return !existsSync(join(goc, 'tests')) || chiCoGiu(join(goc, 'tests'));
}

/** Classification context from command-line flags; without a flag, check the project. */
export function coSanPhamTuCo(args, goc) {
  if (args.includes('--khong-co-san-pham')) return false;
  if (args.includes('--co-san-pham')) return true;
  return !duAnChuaCoSanPham(goc);
}

const LAN_HOP_LE = ['chinh-nho', 'sua-loi', 'tinh-nang', 'module-moi', 'mvp'];
const KHOA_TEN_LAN = { 'chinh-nho': 'smallTweak', 'sua-loi': 'bugFix', 'tinh-nang': 'newFeature', 'module-moi': 'newModule', mvp: 'mvp' };

/** Display name of a lane in the active language (lane ids stay as they are in data and on the command line). */
export const tenLan = (lan) => (KHOA_TEN_LAN[lan] ? t('dieu-phoi', `lane.${KHOA_TEN_LAN[lan]}`) : lan);

/** Word boundary that works for any script: JS \b treats accented letters as "not a letter", so use lookarounds on \p{L}. */
const tu = (mau) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${mau})(?![\\p{L}\\p{N}])`, 'u');

const TEP_LUAT = 'phan-lan-rules.json';
const luatDaDich = new Map();

/**
 * Rules for the active language, compiled: <pack>/<lang>/phan-lan-rules.json when the pack has it, otherwise the English
 * rules of this repo. The whole file is replaced (no per-key fallback), so one request is never judged by mixed languages.
 * Catalog fields: nhan { muon, lan, bo_qua } line labels; phu_dinh: negated bug phrases removed before looking for bug signs;
 * dau_hieu { mvp, loi, module, chinhNho, tinhNang, giaoDien (optional: something seen on screen) }; tai_nguyen [{ ten, mau }] (needs real resources, auto-stop 3);
 * luon_dung [{ ten, mau }] (optional: legal, security, real data; with tai_nguyen, what a provisional decision may not touch).
 */
export function luatPhanLan(env = process.env) {
  const { lang, pack } = activeLanguage(env);
  const tepGoi = lang !== 'en' ? join(pack, lang, TEP_LUAT) : null;
  const tep = tepGoi && existsSync(tepGoi) ? tepGoi : join(HALTER, 'core', 'i18n', 'en', TEP_LUAT);
  if (!luatDaDich.has(tep)) {
    const luat = JSON.parse(readFileSync(tep, 'utf8'));
    luatDaDich.set(tep, {
      nhan: luat.nhan,
      phuDinh: new RegExp(luat.phu_dinh, 'gu'),
      dauHieu: Object.fromEntries(Object.entries(luat.dau_hieu).map(([loai, ds]) => [loai, ds.map(tu)])),
      taiNguyen: luat.tai_nguyen.map(({ ten, mau }) => [ten, tu(mau)]),
      // Subjects a question about which always stops for the PO (quyet-dinh-tam.mjs); a pack without the field has none
      luonDung: (luat.luon_dung ?? []).map(({ ten, mau }) => [ten, tu(mau)]),
    });
  }
  return luatDaDich.get(tep);
}

/** Splits a request file: title + the "want" line are the main part; the "out of scope", "attachments", "source" lines are ignored when detecting. */
export function tachYeuCau(noiDung, luat = luatPhanLan()) {
  const dong = noiDung.normalize('NFC').split(/\r?\n/);
  const tieuDe = (dong.find((d) => /^#\s/.test(d)) ?? '').replace(/^#\s*/, '');
  // A labelled line may be indented (stuck to the previous bullet when a blank line is missing), be a bullet, or be bold:
  // "  Out of scope: …", "- Out of scope: …", "**Out of scope:** …". Seen in ghi-chu YC-001 (debt 2): the out-of-scope line
  // was indented, so the words "log in" in it counted as needing an account, a wrong auto-stop 3.
  const nhan = (ten) => new RegExp(`^\\s*(?:[-*+]\\s+)?\\**\\s*(?:${ten})\\s*\\**\\s*:\\s*\\**\\s*`, 'i');
  const giaTriNhan = (ten) => {
    const re = nhan(ten);
    return (dong.find((d) => re.test(d)) ?? '').replace(re, '');
  };
  const muon = giaTriNhan(luat.nhan.muon);
  const lanChiDinh = giaTriNhan(luat.nhan.lan).trim();
  const reBo = nhan(luat.nhan.bo_qua);
  const conLai = dong.filter((d) => !reBo.test(d)).join('\n');
  return { tieuDe, muon, lanChiDinh, chinh: `${tieuDe}\n${muon}`.toLowerCase(), toanBo: conLai.toLowerCase() };
}

/** The phrases that actually matched in the text (so the reason is readable: "crash", "sticks out", not a regex). */
const khop = (ds, s) => [...new Set(ds.map((re) => re.exec(s)?.[0]).filter(Boolean).map((x) => `"${x}"`))];

/**
 * Classifies a request. Context: { coSanPham }: false when the project has no product yet (then every request is an MVP).
 * Returns { lan, ten_lan, chac_chan, ly_do: [], nguon: 'nguoi-chi-dinh' | 'luat', tai_nguyen: [] }.
 */
export function phanLan(noiDung, { coSanPham = true } = {}) {
  const luat = luatPhanLan();
  const yc = tachYeuCau(noiDung, luat);
  const taiNguyen = luat.taiNguyen.filter(([, re]) => re.test(yc.toanBo)).map(([ten]) => ten);
  // Signs that the request is about something seen on screen: a fast-lane work item then gets QA images (spec 7.2)
  const giaoDien = khop(luat.dauHieu.giaoDien ?? [], yc.chinh);
  const ra = (lan, chac_chan, ly_do, nguon = 'luat') => ({ lan, ten_lan: tenLan(lan), chac_chan, ly_do, nguon, tai_nguyen: taiNguyen, giao_dien: giaoDien });
  const L = (khoa) => t('dieu-phoi', `phanLan.${khoa}`);

  if (yc.lanChiDinh) {
    if (!LAN_HOP_LE.includes(yc.lanChiDinh)) throw new Error(t('dieu-phoi', 'phanLan.unknownLane', { lane: yc.lanChiDinh, lanes: LAN_HOP_LE.join(', ') }));
    return ra(yc.lanChiDinh, true, [L('reasonPoSpecified')], 'nguoi-chi-dinh');
  }
  // Remove negated bug phrases ("not broken", "without crashing") before looking for bug signs
  const chinhDeDoLoi = yc.chinh.replace(luat.phuDinh, '');
  const d = {
    mvp: khop(luat.dauHieu.mvp, yc.chinh),
    loi: khop(luat.dauHieu.loi, chinhDeDoLoi),
    module: khop(luat.dauHieu.module, yc.toanBo),
    chinhNho: khop(luat.dauHieu.chinhNho, yc.chinh),
    tinhNang: khop(luat.dauHieu.tinhNang, yc.chinh),
  };
  const lyDo = (khoa, ds) => `${L(khoa)}: ${ds.join(', ')}`;

  if (!coSanPham) return ra('mvp', true, [L('reasonNoProduct')]);
  if (d.mvp.length) return ra('mvp', d.loi.length === 0, [lyDo('signNewProduct', d.mvp), ...(d.loi.length ? [lyDo('signButBug', d.loi)] : [])]);
  if (d.loi.length) return ra('sua-loi', d.tinhNang.length === 0, [lyDo('signBug', d.loi), ...(d.tinhNang.length ? [lyDo('signButNew', d.tinhNang)] : [])]);
  if (d.module.length) return ra('module-moi', true, [lyDo('signModule', d.module)]);
  if (d.chinhNho.length && !d.tinhNang.length) return ra('chinh-nho', true, [lyDo('signSmallTweak', d.chinhNho)]);
  if (d.tinhNang.length) return ra('tinh-nang', !d.chinhNho.length, [lyDo('signNew', d.tinhNang), ...(d.chinhNho.length ? [lyDo('signButSmallTweak', d.chinhNho)] : [])]);
  return ra('tinh-nang', false, [L('reasonNoSign')]);
}

export function inKetQua(kq) {
  const dong = [
    `${t('dieu-phoi', 'phanLan.laneLine', { name: kq.ten_lan, lane: kq.lan })}${kq.chac_chan ? '' : t('dieu-phoi', 'phanLan.unsure')}`,
    ...kq.ly_do.map((x) => `  · ${x}`),
  ];
  if (kq.tai_nguyen.length) dong.push(t('dieu-phoi', 'phanLan.needsResources', { resources: kq.tai_nguyen.join(', ') }));
  return dong.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const iGoc = args.indexOf('--goc');
  const goc = resolve(iGoc >= 0 ? args[iGoc + 1] : process.cwd());
  const tep = args.find((a, i) => !a.startsWith('--') && (iGoc < 0 || i !== iGoc + 1));
  try {
    if (!tep) throw new Error(t('dieu-phoi', 'phanLan.missingFile'));
    const kq = phanLan(readFileSync(tep, 'utf8'), { coSanPham: coSanPhamTuCo(args, goc) });
    console.log(args.includes('--json') ? JSON.stringify(kq, null, 2) : inKetQua(kq));
  } catch (e) {
    console.error(t('dieu-phoi', 'common.error', { message: e.message }));
    process.exit(1);
  }
}
