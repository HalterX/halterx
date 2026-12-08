// The context the gate hands to each check.
// Two data sources:
//   - A real repo: read through git (tracked files, staged changes or changes against a ref).
//   - A break test: a miniature root folder, in which
//       _thay-doi/truoc/ and _thay-doi/sau/  describe the change (instead of git diff)
//       _commit-msg.txt                      the commit message
//       MO-TA.md                             explains the planted bug
// All content read is normalized to LF line endings (this machine has core.autocrlf on).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { khop } from './glob.mjs';
import { t } from './i18n.mjs';

const TEP_RIENG_CUA_BE_THU = new Set(['MO-TA.md', '_commit-msg.txt', '_cau-hinh-da-commit.json', '.secrets.env']);
const THU_MUC_THAY_DOI = '_thay-doi';
const THU_MUC_DA_COMMIT = '_da-commit'; // break test: the "committed" version of a file, when it differs from the one on disk
const THU_MUC_BO_QUA_KHI_DUYET = new Set(['.git', 'node_modules', THU_MUC_THAY_DOI, THU_MUC_DA_COMMIT]);

const lf = (s) => (s == null ? s : s.replace(/\r\n/g, '\n'));
const posix = (p) => p.replace(/\\/g, '/');

function docTepTuyetDoi(duongDan) {
  try {
    return lf(readFileSync(duongDan, 'utf8'));
  } catch {
    return null;
  }
}

function duyet(thuMuc, goc, ketQua = []) {
  for (const ten of readdirSync(thuMuc)) {
    if (THU_MUC_BO_QUA_KHI_DUYET.has(ten)) continue;
    const day = join(thuMuc, ten);
    if (statSync(day).isDirectory()) duyet(day, goc, ketQua);
    else ketQua.push(posix(relative(goc, day)));
  }
  return ketQua;
}

function git(goc, thamSo) {
  return execFileSync('git', ['-C', goc, ...thamSo], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gitShow(goc, dacTa) {
  try {
    return lf(git(goc, ['show', dacTa]));
  } catch {
    return null;
  }
}

function laRepoGit(goc) {
  try {
    git(goc, ['rev-parse', '--git-dir']);
    return true;
  } catch {
    return false;
  }
}

function docCauHinh(goc) {
  const tep = join(goc, '.harness', 'config.json');
  if (!existsSync(tep)) return {};
  try {
    return JSON.parse(readFileSync(tep, 'utf8'));
  } catch (e) {
    throw new Error(t('lib', 'nguCanh.badConfig', { message: e.message }));
  }
}

/** A change whose "before" and "after" contents are read only on first access. */
function thayDoiLuoi(tep, docTruoc, docSau) {
  let truoc;
  let sau;
  return {
    tep,
    get truoc() {
      if (truoc === undefined) truoc = docTruoc();
      return truoc;
    },
    get sau() {
      if (sau === undefined) sau = docSau();
      return sau;
    },
  };
}

function thayDoiTuGit(goc, soVoi) {
  const thamSo = soVoi
    ? ['diff', '--name-status', '-z', '--no-renames', soVoi]
    : ['diff', '--cached', '--name-status', '-z', '--no-renames'];
  const phan = git(goc, thamSo).split('\0').filter(Boolean);
  const ketQua = [];
  for (let i = 0; i + 1 < phan.length; i += 2) {
    const tep = posix(phan[i + 1]);
    // Read contents only when a check really needs them (each read is one git call).
    // Lesson from stage 2: reading ahead for 100+ staged files made the fast gate take 14 seconds.
    ketQua.push(
      thayDoiLuoi(
        tep,
        () => (soVoi ? gitShow(goc, `${soVoi}:${tep}`) : gitShow(goc, `HEAD:${tep}`)),
        () => (soVoi ? docTepTuyetDoi(join(goc, tep)) : gitShow(goc, `:${tep}`)),
      ),
    );
  }
  return ketQua;
}

/** Undoes git's quoting of an unusual path ("b/t\303\252n.md"): octal bytes and backslash escapes, read as UTF-8. */
function boNgoacGit(p) {
  if (!p.startsWith('"')) return p;
  const byte = [];
  const s = p.slice(1, -1);
  const thoat = { n: 10, t: 9, '"': 34, '\\': 92 };
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') {
      byte.push(...Buffer.from(s[i], 'utf8'));
    } else if (/[0-7]/.test(s[i + 1])) {
      byte.push(parseInt(s.slice(i + 1, i + 4), 8));
      i += 3;
    } else {
      byte.push(thoat[s[i + 1]] ?? s.charCodeAt(i + 1));
      i += 1;
    }
  }
  return Buffer.from(byte).toString('utf8');
}

/**
 * Lines added by the change, from one "git diff -U0" call (reading every changed file costs one git call each: 200 staged
 * files made the fast gate miss its 10-second ceiling, 07/12/2026). A deleted file adds nothing; a binary file has no lines.
 */
function dongThemTuGit(goc, soVoi) {
  const thamSo = ['-c', 'core.quotepath=false', 'diff', ...(soVoi ? [soVoi] : ['--cached']), '-U0', '--no-color', '--no-renames', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/'];
  const ketQua = [];
  let tep = null;
  let so = 0;
  for (const dong of lf(git(goc, thamSo)).split('\n')) {
    if (dong.startsWith('+++ ')) {
      // git ends the name with a tab when it holds a space, so the end of the name is clear
      const p = boNgoacGit(dong.slice(4).replace(/\t$/, ''));
      tep = p === '/dev/null' ? null : posix(p.replace(/^b\//, ''));
      continue;
    }
    const kh = dong.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (kh) {
      so = Number(kh[1]);
      continue;
    }
    if (tep && dong.startsWith('+')) ketQua.push({ tep, so: so++, noiDung: dong.slice(1) });
  }
  return ketQua;
}

/** Break test: a line of "sau" is added when the same line is not in "truoc" (the folders hold whole files, not a diff). */
function dongThemTuThayDoi(danhSach) {
  const ketQua = [];
  for (const { tep, truoc, sau } of danhSach) {
    if (sau == null) continue;
    const cu = new Set((truoc ?? '').split('\n'));
    sau.split('\n').forEach((noiDung, i) => {
      if (!cu.has(noiDung)) ketQua.push({ tep, so: i + 1, noiDung });
    });
  }
  return ketQua;
}

function thayDoiTuBeThu(goc) {
  const gocTruoc = join(goc, THU_MUC_THAY_DOI, 'truoc');
  const gocSau = join(goc, THU_MUC_THAY_DOI, 'sau');
  const danhSach = new Set([
    ...(existsSync(gocTruoc) ? duyet(gocTruoc, gocTruoc) : []),
    ...(existsSync(gocSau) ? duyet(gocSau, gocSau) : []),
  ]);
  return [...danhSach].sort().map((tep) => ({
    tep,
    truoc: docTepTuyetDoi(join(gocTruoc, tep)),
    sau: docTepTuyetDoi(join(gocSau, tep)),
  }));
}

/**
 * The COMMITTED configuration (at HEAD). Used for permission rules: the rules in force are the committed ones, so an agent
 * cannot grant itself permissions by editing .harness/config.json in that very commit.
 * No commit yet (root commit = the harness install commit): no rules yet, returns {}.
 * Break test: reads _cau-hinh-da-commit.json if present, otherwise the configuration on disk.
 */
function docCauHinhDaCommit(goc, laBeThu, dungGit, cauHinhTrenDia) {
  if (laBeThu) {
    const tep = join(goc, '_cau-hinh-da-commit.json');
    return existsSync(tep) ? JSON.parse(readFileSync(tep, 'utf8')) : cauHinhTrenDia;
  }
  if (!dungGit) return cauHinhTrenDia;
  const noiDung = gitShow(goc, 'HEAD:./.harness/config.json');
  if (noiDung == null) return {};
  try {
    return JSON.parse(noiDung);
  } catch {
    return {};
  }
}

export function taoNguCanh({ goc, laBeThu = false, cheDo = 'nhanh', soVoi = null, tepCommitMsg = null }) {
  const cauHinh = docCauHinh(goc);
  const dungGit = !laBeThu && laRepoGit(goc);
  let cauHinhDaCommit;
  let danhSachTep = null;
  let danhSachThayDoi = null;
  let danhSachDongThem = null;
  const cacCanhBao = [];
  const mauBoQua = (maTram) => [...(cauHinh.bo_qua ?? []), ...((cauHinh.bo_qua_theo_tram ?? {})[maTram] ?? [])];

  function tatCaTep() {
    if (danhSachTep) return danhSachTep;
    if (dungGit) {
      danhSachTep = git(goc, ['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter(Boolean).map(posix);
    } else {
      danhSachTep = duyet(goc, goc).filter((p) => !TEP_RIENG_CUA_BE_THU.has(p.split('/').pop()));
    }
    return danhSachTep;
  }

  return {
    goc,
    laBeThu,
    cheDo,
    cauHinh,
    /** Configuration at HEAD (see docCauHinhDaCommit); read lazily because only permission rules need it. */
    get cauHinhDaCommit() {
      if (cauHinhDaCommit === undefined) cauHinhDaCommit = docCauHinhDaCommit(goc, laBeThu, dungGit, cauHinh);
      return cauHinhDaCommit;
    },
    thongDiepCommit: laBeThu
      ? docTepTuyetDoi(join(goc, '_commit-msg.txt'))
      : tepCommitMsg
        ? docTepTuyetDoi(tepCommitMsg)
        : null,
    /** Files of the repo (tracked or new, not ignored by .gitignore), minus the configuration's ignore patterns. */
    tepDuocTheoDoi(maTram) {
      const boQua = mauBoQua(maTram);
      return tatCaTep().filter((p) => !khop(p, boQua));
    },
    /**
     * List of { tep, truoc, sau }; truoc/sau is null when the file did not exist yet or was deleted.
     * With maTram the ignore patterns are applied; without maTram everything is returned (used for edit-permission checks).
     */
    thayDoi(maTram) {
      if (!danhSachThayDoi) {
        if (laBeThu) danhSachThayDoi = thayDoiTuBeThu(goc);
        else if (dungGit) danhSachThayDoi = thayDoiTuGit(goc, soVoi);
        else danhSachThayDoi = [];
      }
      if (maTram === undefined) return danhSachThayDoi;
      const boQua = mauBoQua(maTram);
      return danhSachThayDoi.filter(({ tep }) => !khop(tep, boQua));
    },
    /**
     * Lines the change adds: list of { tep, so (line number in the new content), noiDung }. In a real repo this is one
     * "git diff -U0" call, far cheaper than reading truoc/sau of every changed file; prefer it for line-based rules.
     * With maTram the ignore patterns are applied.
     */
    dongThem(maTram) {
      if (!danhSachDongThem) {
        if (laBeThu) danhSachDongThem = dongThemTuThayDoi(this.thayDoi());
        else if (dungGit) danhSachDongThem = dongThemTuGit(goc, soVoi);
        else danhSachDongThem = [];
      }
      if (maTram === undefined) return danhSachDongThem;
      const boQua = mauBoQua(maTram);
      return danhSachDongThem.filter(({ tep }) => !khop(tep, boQua));
    },
    docTep(rel) {
      return docTepTuyetDoi(join(goc, rel));
    },
    /**
     * The COMMITTED content of a file (at HEAD, or at the --so-voi ref); null if there is none.
     * Used for rules based on the approved state, so an agent cannot dodge them by editing the file on disk without committing.
     * Break test: reads _da-commit/<rel> if present, otherwise the file on disk.
     */
    docTepDaCommit(rel) {
      if (laBeThu) {
        const banDaCommit = join(goc, THU_MUC_DA_COMMIT, rel);
        return docTepTuyetDoi(existsSync(banDaCommit) ? banDaCommit : join(goc, rel));
      }
      if (!dungGit) return docTepTuyetDoi(join(goc, rel));
      return gitShow(goc, `${soVoi ?? 'HEAD'}:./${posix(rel)}`);
    },
    tonTai(rel) {
      return existsSync(join(goc, rel));
    },
    /**
     * Something the person should know that is not a failure (05/12/2026): the gate prints it on a "!" line after the
     * check's own line and the result stays what it was. Say what was seen and what to do about it, as in ly_do and cach_sua.
     */
    canhBao(thongDiep) {
      cacCanhBao.push(String(thongDiep));
    },
    /** Warnings given so far, in order (the gate reads them after each check). */
    cacCanhBao,
  };
}
