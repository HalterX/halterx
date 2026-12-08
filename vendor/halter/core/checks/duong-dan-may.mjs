// K14 · duong-dan-may: a project's commit must not add a line holding this machine's path to Halter (D14).
// Why: D14 says a project repo holds no machine-specific path; the project finds Halter at run time (HALTER_HOME, otherwise
// .harness/halter.local, which is not committed). Until 07/12/2026 this was a written rule only: a QA script of the web
// sample project imported file:///<Halter on this machine>/core/evidence/… and the commit went through (debt 19).
// What it looks for: the Halter path named by .harness/halter.local (or the older codex.local), and outside break tests also
// the HALTER_HOME variable and the folder this gate runs from. Compared without case, with "\" or "/" (escaped or not),
// as a file:/// URL, with %20 for spaces, and in the Git Bash form /d/…
// Only lines ADDED by the change count: a line that was already there is left alone, so a project built before D14 (the two
// sample projects) does not turn red for old lines; whoever writes a new one must not. The machine's own files
// (.harness/halter.local, .claude/settings.local.json) are skipped: they hold the path on purpose and are not committed.
// Records are skipped too: what a work item left behind (.harness/viec/**: handoffs, evidence, run reports), logs (*.jsonl,
// *.log). They tell what happened on this machine (a stack trace thrown inside Halter's evidence tools names its files) and
// nobody runs or follows them later; blocking them would stop QA from committing its evidence (found on mascot-ai 07/12/2026).
// What D14 protects is what is run or followed later: code, scripts, configuration, documents.
// Halter's own repo is skipped (it is the harness, not a project).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { khop } from '../lib/glob.mjs';
import { t } from '../lib/i18n.mjs';

const GOC_HALTER = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEP_RIENG_MAY = new Set(['.harness/halter.local', '.harness/codex.local', '.claude/settings.local.json']);
const BAN_GHI = ['.harness/viec/**', '**/*.jsonl', '**/*.log'];
const DONG_TOI_DA = 100_000; // a longer line is minified or generated output, not a hand-written pointer

/** Lower case, "/" for every run of slashes or backslashes, %20 as a space: the form both sides are compared in. */
export function chuanHoa(s) {
  return s
    .replace(/%20/gi, ' ')
    .replace(/[\\/]+/g, '/')
    .toLowerCase();
}

/** The forms of one Halter path to search for; empty when the path is too short to be told apart from ordinary text. */
export function cacDang(duongDan) {
  const p = chuanHoa(String(duongDan ?? '').trim()).replace(/\/$/, '');
  if (p.split('/').filter(Boolean).length < 2 || p.length < 6) return [];
  const dang = [p];
  const o = p.match(/^([a-z]):(\/.*)$/);
  if (o) dang.push(`/${o[1]}${o[2]}`); // Git Bash: d:/ai/halter -> /d/ai/halter
  return dang;
}

const cungThuMuc = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

function duongDanHalter(ctx) {
  const nguon = [ctx.docTep('.harness/halter.local'), ctx.docTep('.harness/codex.local')];
  if (!ctx.laBeThu) nguon.push(process.env.HALTER_HOME, process.env.HARNESS_CODEX, GOC_HALTER);
  const ketQua = new Map(); // form -> path as written, for the message
  for (const n of nguon) {
    if (!n || !n.trim()) continue;
    for (const d of cacDang(n)) if (!ketQua.has(d)) ketQua.set(d, n.trim());
  }
  return ketQua;
}

export default {
  ma: 'K14',
  ten: 'duong-dan-may',
  mo_ta: "No added line holds this machine's path to Halter (D14)",
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    if (!ctx.laBeThu && cungThuMuc(ctx.goc, GOC_HALTER)) return [];
    const dang = duongDanHalter(ctx);
    if (!dang.size) return [];
    // A project inside Halter's folder (the sample projects in examples/): its own path starts with Halter's, and a log
    // line naming a file of the project is not a pointer to Halter. Its own path is taken out of the line before comparing.
    const dangGoc = cacDang(ctx.goc).filter((g) => [...dang.keys()].some((d) => g.startsWith(`${d}/`)));
    const boGoc = (n) => dangGoc.reduce((s, g) => s.split(g).join('<du-an>'), n);
    const loi = [];
    // Added lines come from one git call (ctx.dongThem): reading every changed file would cost one call each.
    for (const { tep, so, noiDung } of ctx.dongThem('K14')) {
      if (TEP_RIENG_MAY.has(tep) || khop(tep, BAN_GHI) || noiDung.length > DONG_TOI_DA) continue;
      const n = boGoc(chuanHoa(noiDung));
      const trung = [...dang.keys()].find((d) => n.includes(d));
      if (!trung) continue;
      loi.push({
        tep: `${tep}:${so}`,
        ly_do: t('checks', 'k14.machinePath', { path: dang.get(trung) }),
        cach_sua: t('checks', 'k14.fix'),
      });
    }
    return loi;
  },
};
