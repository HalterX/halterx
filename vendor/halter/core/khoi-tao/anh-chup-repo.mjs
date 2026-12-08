// Snapshot of a repo that already had work, for its first progress file (03/12/2026; spec C1-11).
//
// Installing the harness into an existing repo, or an upgrade that creates a missing docs/tien-do.md, used to write the
// template's "Just scaffolded, no work items yet": wrong for a repo with a history (mascot-ai had five work items). Now the
// first progress file gets, computed by git and by looking at files (no AI, nothing invented):
//   - commits (count, first and last date, the 10 latest), the current branch and the other local branches not merged into it,
//     uncommitted changes at that moment, progress notes the repo already had (pointers only, their content is not copied);
//   - the generated block of the harness's own work items (core/dieu-phoi/tien-do.mjs), when there are any;
// and docs/tien-do-luu.md gets a first entry pointing to the earlier history in git (not copied).
// The PM then rewrites "Where we are" from it, for the PO to approve. No work item is made up from the history: such items
// would have no runner run and no evidence.
//
// The same summary can be printed at any time, for a repo whose progress file already exists (an upgrade does not rewrite
// it), e.g. so the PM can rewrite a wrong "Where we are" (03/12/2026). Prints only; writes nothing into the project:
//   node core/khoi-tao/anh-chup-repo.mjs [--goc <project>]          default: the current folder
//   node .harness/chay.mjs khoi-tao/anh-chup-repo.mjs --goc .     the same, from a project
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { t } from '../lib/i18n.mjs';

const k = (key, params) => t('khoi-tao', `anhChup.${key}`, params);

/** Today's date, dd/mm/yyyy. */
export const ngayHomNay = () => {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};
const git = (goc, thamSo) => execFileSync('git', ['-C', goc, ...thamSo], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\s+$/, '');
const thu = (fn, macDinh) => {
  try {
    return fn();
  } catch {
    return macDinh;
  }
};
const NGAY = '--date=format:%d/%m/%Y';

/** Names of progress notes a repo may already have, at its root or in docs/ (case ignored). */
const TEN_TIEN_DO = /^(todo|changelog|changes|history|roadmap|handoff|handover|progress|status|notes|next[-_]?steps?)(\.(md|txt|markdown))?$/i;
/** Folders kept by other tools for session memory and handover. */
const THU_MUC_TIEN_DO = ['.brain', '.ai', 'memory-bank', '.memory'];

/** Progress notes the repo already has: paths relative to the repo, sorted. */
export function timTepTienDo(goc) {
  const ra = [];
  const xem = (thuMuc) => {
    const day = join(goc, thuMuc);
    if (!existsSync(day) || !statSync(day).isDirectory()) return;
    for (const f of readdirSync(day)) if (TEN_TIEN_DO.test(f) && statSync(join(day, f)).isFile()) ra.push(thuMuc ? `${thuMuc}/${f}` : f);
  };
  xem('');
  xem('docs');
  for (const d of THU_MUC_TIEN_DO) if (existsSync(join(goc, d)) && statSync(join(goc, d)).isDirectory()) ra.push(`${d}/`);
  return ra.sort();
}

/**
 * The snapshot: { coCommit, soCommit, dau, cuoi, head, nhanh, ganNhat: [{ sha, ngay, tieuDe }], nhanhKhac: [{ ten, chuaGop }],
 * chuaCommit, tepTienDo }. Works on a repo without commits, and on a folder that is not a git repo yet (no commit fields).
 * Take it BEFORE writing the harness files, or they count as uncommitted changes.
 */
export function chupRepo(goc) {
  // Only the folder's own repo: a folder inside another repo (no .git of its own) must not report that repo's history
  const laRepo = existsSync(join(goc, '.git'));
  const head = laRepo ? thu(() => git(goc, ['rev-parse', '--short', 'HEAD']), null) : null;
  const anh = { coCommit: Boolean(head), soCommit: 0, chuaCommit: 0, tepTienDo: timTepTienDo(goc), ganNhat: [], nhanhKhac: [] };
  if (laRepo) anh.chuaCommit = thu(() => git(goc, ['status', '--porcelain']).split('\n').filter(Boolean).length, 0);
  if (!head) return anh;
  anh.head = head;
  anh.soCommit = Number(git(goc, ['rev-list', '--count', 'HEAD']));
  anh.nhanh = thu(() => git(goc, ['rev-parse', '--abbrev-ref', 'HEAD']), 'HEAD');
  const ngay = git(goc, ['log', '--format=%ad', NGAY]).split('\n');
  anh.cuoi = ngay[0];
  anh.dau = ngay[ngay.length - 1];
  anh.ganNhat = git(goc, ['log', '-10', '--format=%h%x09%ad%x09%s', NGAY])
    .split('\n')
    .filter(Boolean)
    .map((d) => {
      const [sha, ngayCommit, ...tieuDe] = d.split('\t');
      return { sha, ngay: ngayCommit, tieuDe: tieuDe.join('\t') };
    });
  const nhanh = thu(() => git(goc, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']).split('\n').filter(Boolean), []);
  anh.nhanhKhac = nhanh
    .filter((b) => b !== anh.nhanh)
    .map((ten) => ({ ten, chuaGop: Number(thu(() => git(goc, ['rev-list', '--count', `HEAD..${ten}`]), '0')) }))
    .filter((b) => b.chuaGop > 0)
    .sort((a, b) => b.chuaGop - a.chuaGop || a.ten.localeCompare(b.ten))
    .slice(0, 10);
  return anh;
}

/**
 * A commit subject made harmless in a Markdown file the gate reads: no inline code or link syntax (check K3 would follow a
 * "[x](y)" link), cut to 100 characters.
 */
const anToan = (s) => {
  const gon = String(s).replace(/`/g, "'").replace(/\]\(/g, '] (').replace(/\s+/g, ' ').trim();
  return gon.length > 100 ? `${gon.slice(0, 99)}…` : gon;
};
const ma = (ds) => ds.map((x) => `\`${x}\``).join(', ');

/** The "Where we are" lines of a first progress file written into a repo that already had work. */
export function dongAnhChup(anh, ngay) {
  const dong = [k('intro', { date: ngay })];
  if (anh.coCommit) {
    // Detached HEAD (a commit checked out, not a branch): say so instead of a branch named "HEAD"
    const nhanh = anh.nhanh === 'HEAD' ? k('detached') : `\`${anh.nhanh}\``;
    dong.push(k('commits', { count: anh.soCommit, first: anh.dau, last: anh.cuoi, branch: nhanh, sha: anh.head }));
    dong.push(k('latest'));
    for (const c of anh.ganNhat) dong.push(`    - \`${c.sha}\` ${c.ngay} ${anToan(c.tieuDe)}`);
    dong.push(anh.nhanhKhac.length ? k('branches', { branch: anh.nhanh === 'HEAD' ? `\`${anh.head}\`` : nhanh, list: anh.nhanhKhac.map((b) => k('branchItem', { name: b.ten, count: b.chuaGop })).join(', ') }) : k('noBranches'));
  } else dong.push(k('noCommits'));
  if (anh.chuaCommit) dong.push(k('uncommitted', { count: anh.chuaCommit }));
  dong.push(anh.tepTienDo.length ? k('notes', { files: ma(anh.tepTienDo) }) : k('noNotes'));
  return dong;
}

/** The first entry of docs/tien-do-luu.md: where the earlier history is (git), not a copy of it. '' without commits. */
export function mucLuuTruoc(anh, ngay) {
  if (!anh.coCommit) return '';
  return [k('archiveHeading', { date: ngay }), k('archiveBody', { count: anh.soCommit, first: anh.dau, last: anh.cuoi, sha: anh.head })].join('\n');
}

/** The printed summary: a heading for the folder, the snapshot lines, and what the PM does with them. */
export function inAnhChup(goc, ngay = ngayHomNay()) {
  const [, ...dong] = dongAnhChup(chupRepo(goc), ngay);
  return [k('cliHeading', { folder: goc.replace(/\\/g, '/'), date: ngay }), ...dong, k('cliNext')].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--goc');
  const goc = resolve(i >= 0 && args[i + 1] ? args[i + 1] : process.cwd());
  if (!existsSync(goc) || !statSync(goc).isDirectory()) {
    console.error(k('cliNoFolder', { folder: goc }));
    process.exit(2);
  }
  console.log(inAnhChup(goc));
}
