// The one place that knows the Halter core's own (Vietnamese) names: everything else in HalterX imports Halter through here.
// HalterX uses the pinned core as a library and does not wait for Halter to change (DEC 0005): this bridge is permanent.
// Updating the pin only touches this file (and its tests) when Halter renames something.
//
// What it bridges:
//   - check template:  { ma, ten, mo_ta, che_do, kiem } -> { code, id, name, description, modes, check }
//   - check names:     shown in English (HALTER_CHECK_NAMES); Halter's name stays the id (file, break-test folder)
//   - modes:           nhanh / day-du / commit-msg     -> fast / full / commit-msg
//   - failures:        { tep, ly_do, cach_sua }         -> { file, reason, fix }
//   - commit message:  "Agent: human" (HalterX) is read by Halter's K8 as "Agent: nguoi" (toHalterTrailers)
//   - config keys:     a HalterX project writes English keys (proposal 0001, 4.3); Halter checks read their own keys,
//                      so the Halter keys are added to the config object Halter's context holds (only where absent).
//   - break tests:     core/checks/be-thu/<ten>/<ca>/, green cases "xanh-…" (Halter) vs break-tests/, "green-…" (HalterX);
//                      HalterX's own cases for a core check are written in HalterX's case format (englishCaseContext)
//   - K14:             machine-paths also finds this machine's path to HalterX, with HalterX's message (machinePaths)
//   - blocking hook:   phanXu / phanXuAgent / phanXuTep -> guardCommand / guardAgent / guardFile ({ block, rule, reason, fix })
//   - scaffolder:      hookCuMay, gopCaiDatClaude, doanLenh, timLuatKhac, vanTay… -> oldHooks, mergeClaudeSettings, guessCommands…
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as halterMachinePaths from '../../vendor/halter/core/checks/duong-dan-may.mjs';
import { khop } from '../../vendor/halter/core/lib/glob.mjs';
import { taoNguCanh } from '../../vendor/halter/core/lib/ngu-canh.mjs';
import * as halterGuard from '../../vendor/halter/core/hooks/chan-lenh.mjs';
import * as halterScaffold from '../../vendor/halter/core/khoi-tao/tao-du-an.mjs';
import * as halterPreview from '../../vendor/halter/core/khoi-tao/xem-truoc.mjs';
import * as halterVersionStamp from '../../vendor/halter/core/khoi-tao/phien-ban.mjs';
import { t, withPlatformWords } from './i18n.mjs';

export const HALTERX_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HALTER_ROOT = join(HALTERX_ROOT, 'vendor', 'halter');
export const HALTER_CHECKS_DIR = join(HALTER_ROOT, 'core', 'checks');
export const HALTER_BREAK_TESTS_DIR = join(HALTER_CHECKS_DIR, 'be-thu');
export const HALTER_GREEN_PREFIX = 'xanh-';

/** Halter's decision folder in a project (proposal 0001: docs/decisions/, the name HalterX projects use). */
export const HALTER_DECISIONS_DIR = 'docs/quyet-dinh';

/** Halter checks about the harness source itself (every check has break tests; hook rule lists). See gate.mjs. */
export const HALTER_SELF_CHECKS = new Set(['K7', 'K10']);

export const matchGlob = (path, globs) => khop(path, globs);

const MODE_TO_HALTER = { fast: 'nhanh', full: 'day-du', 'commit-msg': 'commit-msg' };
const MODE_FROM_HALTER = { nhanh: 'fast', 'day-du': 'full', 'commit-msg': 'commit-msg' };

export const toHalterMode = (mode) => MODE_TO_HALTER[mode];

/**
 * English names of Halter's checks, shown in every report (proposal 0001, 4.8; DEC 0005: the product speaks English).
 * Halter's own name stays the check's id: its file name and its break-test folder in vendor/halter/.
 */
export const HALTER_CHECK_NAMES = {
  'quet-bi-mat': 'secret-scan',
  'test-bi-noi': 'loosened-tests',
  'con-tro-tai-lieu': 'doc-links',
  'ban-do-ngan': 'short-map',
  'lenh-du-an': 'project-commands',
  'so-hoc-chi-them': 'append-only-logs',
  'moi-tram-co-be-thu': 'every-check-has-break-tests',
  'quyen-sua': 'edit-permissions',
  'cau-hinh-an-toan': 'safe-settings',
  'luat-chan-lenh': 'block-rules',
  'electron-setposition': 'electron-setposition',
  'bang-chung-da-nghiem-thu': 'accepted-evidence-frozen',
  'tien-do-gon': 'compact-progress',
  'duong-dan-may': 'machine-paths',
};

// ---------- Messages of the core checks ----------
// The core's English messages name the core's own config keys, folders and signature (lenh.test_tep, .harness/viec/…,
// "Agent: nguoi"), which a HalterX project does not have. The core reads a language pack when HALTER_LANG and
// HALTER_LANG_PACK are set, and falls back to its English text key by key; so HalterX keeps its wording of those messages in
// core/i18n/core-en/<namespace>.json and sets both variables while a core check runs (the gate runs checks one at a time).
// "{changeRequest}", "{cr}", "{platform}" in that wording are left by the core and filled from the platform (fromHalterFailure).
// A person who set HALTER_LANG chose the core's messages themselves: left alone.
export const CORE_MESSAGES = { HALTER_LANG: 'core-en', HALTER_LANG_PACK: join(HALTERX_ROOT, 'core', 'i18n') };

/** Runs fn (a core check) with HalterX's wording of the core's messages; returns what fn returns (a promise is awaited). */
export function withCoreMessages(fn) {
  if (process.env.HALTER_LANG !== undefined) return fn();
  const before = process.env.HALTER_LANG_PACK;
  Object.assign(process.env, CORE_MESSAGES);
  const restore = () => {
    delete process.env.HALTER_LANG;
    if (before === undefined) delete process.env.HALTER_LANG_PACK;
    else process.env.HALTER_LANG_PACK = before;
  };
  let result;
  try {
    result = fn();
  } catch (e) {
    restore();
    throw e;
  }
  if (result && typeof result.then === 'function') return result.finally(restore);
  restore();
  return result;
}

/** Halter checks HalterX runs through its own wrapper (by Halter's check name). */
const HALTERX_WRAPPERS = { 'duong-dan-may': machinePaths };

/** Halter check module -> the gate's check record. Returns null when the module does not follow Halter's template. */
export function fromHalterCheck(mod) {
  const c = mod?.default;
  if (!c || !c.ma || !c.ten || !Array.isArray(c.che_do) || typeof c.kiem !== 'function') return null;
  const wrapper = HALTERX_WRAPPERS[c.ten];
  return {
    code: c.ma,
    id: c.ten,
    name: HALTER_CHECK_NAMES[c.ten] ?? c.ten,
    description: c.mo_ta ?? '',
    modes: c.che_do.map((m) => MODE_FROM_HALTER[m]).filter(Boolean),
    run: (ctx) => withCoreMessages(() => (wrapper ? wrapper(c, ctx) : c.kiem(ctx))),
  };
}

// ---------- K14 machine-paths in a HalterX project (DEC 0006) ----------
// Halter's K14 finds an added line holding this machine's path to Halter. In a HalterX project the harness on the machine is
// HalterX, found at run time through HALTERX_HOME, .harness/halterx.local (not committed) or ~/.halterx/home (see
// templates/project/.harness/run.mjs); the pinned core lies inside it. The wrapper keeps Halter's findings and adds every
// added line holding a path to HalterX, with HalterX's message (launcher run.mjs, key ignore_by_check). A line both find is
// reported once, with HalterX's message. Skipped, besides what Halter skips: the machine's own files and the records of a
// work item (evidence, reports), and HalterX's own repo (the harness, not a project: its documents name paths on purpose).
const MACHINE_FILES = new Set(['.harness/halterx.local', '.harness/halter.local', '.claude/settings.local.json']);
const RECORDS = ['.harness/work-items/*/evidence/**', '.harness/work-items/*/report.*', '**/*.jsonl', '**/*.log'];
const LONGEST_LINE = 100_000; // a longer line is minified or generated output, not a hand-written pointer
const sameDir = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
const readTrimmed = (path) => {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return '';
  }
};

/** The forms of this machine's paths to HalterX (form -> path as written). A break test reads only its .harness/halterx.local. */
function halterxPathForms(ctx) {
  const sources = [ctx.docTep('.harness/halterx.local')];
  if (!ctx.laBeThu) sources.push(process.env.HALTERX_HOME, readTrimmed(join(homedir(), '.halterx', 'home')), HALTERX_ROOT);
  const forms = new Map();
  for (const s of sources) {
    const path = String(s ?? '').trim();
    if (!path) continue;
    for (const f of halterMachinePaths.cacDang(path)) if (!forms.has(f)) forms.set(f, path);
  }
  return forms;
}

async function machinePaths(check, ctx) {
  if (!ctx.laBeThu && sameDir(ctx.goc, HALTERX_ROOT)) return [];
  const found = await check.kiem(ctx);
  const forms = halterxPathForms(ctx);
  if (!forms.size) return found;
  // A project inside HalterX's folder: its own path starts with HalterX's and is not a pointer to HalterX (same as Halter's K14)
  const own = halterMachinePaths.cacDang(ctx.goc).filter((g) => [...forms.keys()].some((f) => g.startsWith(`${f}/`)));
  const withoutOwn = (line) => own.reduce((s, g) => s.split(g).join('<project>'), line);
  const byLine = new Map(found.map((f) => [f.tep, f]));
  for (const { tep, so, noiDung } of ctx.dongThem('K14')) {
    if (MACHINE_FILES.has(tep) || khop(tep, RECORDS) || noiDung.length > LONGEST_LINE) continue;
    const line = withoutOwn(halterMachinePaths.chuanHoa(noiDung));
    const form = [...forms.keys()].find((f) => line.includes(f));
    if (!form) continue;
    const at = `${tep}:${so}`;
    byLine.set(at, { tep: at, ly_do: t('checks', 'machinePaths.reason', { path: forms.get(form) }), cach_sua: t('checks', 'machinePaths.fix') });
  }
  return [...byLine.values()];
}

/**
 * Context for one of HalterX's own break-test cases of a core check (core/checks/core-break-tests/<English name>/<case>/).
 * The case is written in HalterX's format (CASE.md, _changes/before|after, _committed/, _committed-config.json); Halter's
 * context reads its own names, so the case is copied to a temp folder under those names. Call dispose() when done.
 */
const CASE_NAMES = [
  ['CASE.md', 'MO-TA.md'],
  ['_changes/before', '_thay-doi/truoc'],
  ['_changes/after', '_thay-doi/sau'],
  ['_committed-config.json', '_cau-hinh-da-commit.json'],
  ['_committed', '_da-commit'],
];
export function englishCaseContext({ root, mode = 'full' }) {
  const copy = mkdtempSync(join(tmpdir(), 'halterx-core-case-'));
  const dispose = () => rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
  try {
    cpSync(root, copy, { recursive: true });
    for (const [en, halter] of CASE_NAMES) {
      if (!existsSync(join(copy, en))) continue;
      mkdirSync(dirname(join(copy, halter)), { recursive: true });
      renameSync(join(copy, en), join(copy, halter));
    }
    rmSync(join(copy, '_changes'), { recursive: true, force: true });
    return { ctx: halterContext({ root: copy, mode, isBreakTest: true }), dispose };
  } catch (e) {
    dispose();
    throw e;
  }
}

/** Halter failure -> { file, reason, fix, level }. Fields that are not strings are kept as they are, the gate validates them. */
export function fromHalterFailure(f) {
  if (!f || typeof f !== 'object') return f;
  return { file: f.tep ?? null, reason: withPlatformWords(f.ly_do), fix: withPlatformWords(f.cach_sua), level: f.level };
}

const AGENT_RUN_PARALLEL = { 'on-approval': 'nguoi-duyet' };

/** Adds Halter's key for every English key the config has (proposal 0001, 4.3), in place, never overwriting. */
export function addHalterKeys(config) {
  if (!config || typeof config !== 'object') return config;
  const put = (key, value) => {
    if (value !== undefined && config[key] === undefined) config[key] = value;
  };
  put('bo_qua', config.ignore);
  put('bo_qua_theo_tram', config.ignore_by_check);
  put('tep_test', config.test_files);
  put('chi_ghi_them', config.append_only);
  put('ban_do', config.map_files);
  put('quyen_sua', config.edit_permissions);
  if (Array.isArray(config.soft_rules_off)) put('chan_lenh_tat', config.soft_rules_off.map((id) => TO_HALTER_RULE[id] ?? id));
  put('muc_tu_chu', config.autonomy_level);
  put('rui_ro_cao', config.high_risk);
  put('tran_ngan_sach_usd', config.budget_cap_usd);
  put('tran_thoi_gian_phut', config.time_cap_minutes);
  if (config.commands && typeof config.commands === 'object') {
    const { test_fast: testFast, test_files: testFiles, ...rest } = config.commands;
    put('lenh', {
      ...rest,
      ...(testFast !== undefined ? { test_nhanh: testFast } : {}),
      ...(testFiles !== undefined ? { test_tep: testFiles } : {}),
    });
  }
  if (config.agent_run && typeof config.agent_run === 'object') {
    const a = config.agent_run;
    const run = {};
    if (a.mode !== undefined) run.che_do = a.mode;
    if (a.code_mode !== undefined) run.code_mode = a.code_mode;
    if (a.auto_close_seconds !== undefined) run.tu_dong_giay = a.auto_close_seconds;
    if (a.auto_close_done_seconds !== undefined) run.tu_dong_xong_giay = a.auto_close_done_seconds;
    if (a.parallel !== undefined) run.song_song = AGENT_RUN_PARALLEL[a.parallel] ?? a.parallel;
    put('chay_agent', run);
  }
  return config;
}

/**
 * A commit message as Halter reads it. A person signs "Agent: human" in HalterX (spec 6.4, proposal 0001); Halter's K8 knows
 * the old name "Agent: nguoi" only. The Agent line stays required (K8): an agent cannot leave it out to escape its zone, and
 * the guard stops an agent from writing "Agent: human" (core/hooks/guard.mjs).
 */
export const toHalterTrailers = (message) => (typeof message === 'string' ? message.replace(/^(Agent:[ \t]*)human([ \t]*)$/gim, '$1nguoi$2') : message);

/**
 * Halter's context for a real repo (or a Halter break-test case, which already uses Halter's keys and file names).
 * Halter's context keeps the config object in a closure (its ignore patterns read it), so the keys are added in place.
 */
export function halterContext({ root, mode = 'fast', isBreakTest = false, against = null, commitMsgFile = null }) {
  const base = taoNguCanh({ goc: root, laBeThu: isBreakTest, cheDo: toHalterMode(mode), soVoi: against, tepCommitMsg: commitMsgFile });
  if (isBreakTest) return base;
  addHalterKeys(base.cauHinh);
  return Object.create(base, {
    thongDiepCommit: { value: toHalterTrailers(base.thongDiepCommit) },
    cauHinhDaCommit: {
      get() {
        return addHalterKeys(base.cauHinhDaCommit);
      },
    },
  });
}

// ---------- Halter's command-blocking hook (core/hooks/chan-lenh.mjs), used by HalterX's guard (core/hooks/guard.mjs) ----------
// Decision: { block: false } or { block: true, rule, reason, fix }. rule is Halter's rule id (e.g. "push-ep").
/** Halter's rule ids -> HalterX's English ids (proposal 0001). soft_rules_off in a HalterX config uses the English ids. */
export const GUARD_RULE_IDS = {
  'push-ep': 'force-push',
  'bo-qua-cong-kiem': 'skip-gate',
  'xoa-thay-doi': 'discard-changes',
  'xoa-manh': 'recursive-delete',
  'moi-truong-that': 'production',
  'cong-cu-phat-hanh': 'deploy-tool',
  'doc-bi-mat': 'read-secrets',
  'ky-ten-nguoi': 'sign-as-person',
  'nang-cap-chi-nguoi': 'upgrade-person-only',
  'cho-phep-nen': 'compact-log',
  'nuot-exit-code': 'pipe-hides-exit-code',
  'sed-i': 'sed-in-place',
  'node-e-gach-cheo': 'node-e-backslash',
  'heredoc-khong-nhay': 'unquoted-heredoc',
  'agent-qua-runner': 'agent-via-runner',
  'sua-cau-hinh-git': 'edit-git-config',
  'vung-chi-nguoi': 'person-only-zone',
  'ha-muc-chi-nguoi': 'lowered-autonomy-person-only',
};
const TO_HALTER_RULE = Object.fromEntries(Object.entries(GUARD_RULE_IDS).map(([h, e]) => [e, h]));
const fromHalterDecision = (r) =>
  r?.chan ? { block: true, rule: GUARD_RULE_IDS[r.luat] ?? r.luat, reason: r.ly_do, fix: r.cach_lam } : { block: false };
const halterConfig = (config) => addHalterKeys({ ...(config ?? {}) });

/** Halter's decision for one shell command (reads the commit message file of git commit -F too). */
export const guardCommand = (command, config, { cwd } = {}) => fromHalterDecision(halterGuard.phanXu(command, halterConfig(config), { cwd }));
/** Halter's decision for one call of the subagent tool (Agent, formerly Task). */
export const guardAgent = (type) => fromHalterDecision(halterGuard.phanXuAgent(type));
/** Halter's decision for one file edit; rel is relative to the project root. */
export const guardFile = (rel, config) => fromHalterDecision(halterGuard.phanXuTep(rel, halterConfig(config)));
/** The harness roles (agents harness:<role> of the plugin). */
export const HARNESS_ROLES = halterGuard.VAI_HARNESS;
/** The message file of "git commit -F <file>" in a command, resolved against cwd; null if none. */
export const commitMessageFile = (command, cwd) => halterGuard.tepThongDiepCommit(command, cwd);

// ---------- Halter's scaffolder helpers (core/khoi-tao/), used by HalterX's init and setup ----------
/** The project's own hooks in .git/hooks/ on this machine (not .sample files), sorted; [] if not a git repo yet. */
export const oldHooks = (root) => halterScaffold.hookCuMay(root);
/** Client hooks forwarded to the old hooks, besides pre-commit and commit-msg (those two run the gate too). */
export const FORWARDED_HOOKS = halterScaffold.HOOK_CHUYEN;
/** An existing .claude/settings.json merged with the harness's: deny rules united, harness hooks added after the old ones. */
export const mergeClaudeSettings = (old, harness) => halterScaffold.gopCaiDatClaude(old, harness);
/** Existing project: the folder has commits or files besides .git. HalterX checks its own config before (init.mjs). */
export const hasExistingWork = (root) => halterScaffold.laDuAnCoSan(root);
/** Proposed code zone of Dev for an existing project: each root code folder as "<folder>/**", each root file by name. */
export const existingCodeZone = (root) => halterScaffold.vungCodeCoSan(root);
/** Fingerprint of a file's content (line endings normalised): the same as Halter's version stamp. */
export const fingerprint = (text) => halterVersionStamp.vanTay(text);
/** Guessed commands: { test, lint, typecheck }, each { command, source } or null. */
export function guessCommands(root) {
  const g = halterPreview.doanLenh(root);
  const one = (x) => (x ? { command: x.lenh, source: x.nguon } : null);
  return { test: one(g.test), lint: one(g.lint), typecheck: one(g.typecheck) };
}
/** AI rules and tools the project already has: { ruleFiles, claude: { agents, commands, skills }, hookManagers, ci }. */
export function existingAiRules(root) {
  const c = halterPreview.timTaiNguyenClaude(root);
  return {
    ruleFiles: halterPreview.timLuatKhac(root),
    claude: { agents: c.agents, commands: c.commands, skills: c.skills },
    hookManagers: halterPreview.timKhungHook(root),
    ci: halterPreview.timCi(root),
  };
}
/** What K1 (secrets) and K3 (broken links) say about the repo as it is, read only: [{ code, file, reason }]. */
export async function previewChecks(root) {
  return (await halterPreview.kiemRepoCu(root)).map((x) => ({ code: x.ma, file: x.tep, reason: x.ly_do }));
}

// ---------- Halter's runner helpers (core/runner/, core/dieu-phoi/khoa-git.mjs), used by HalterX's runner (core/runner/) ----------
// Loaded on demand: the command-blocking hook imports this file at every tool call and must stay light.
let runnerCore = null;

/**
 * The pure parts of Halter's interactive runner, with English names (spec 11: price table, transcript, cost, auto close).
 * HalterX writes the rest itself: its own closing marks, events, running list, prompt and hook (core/runner/).
 */
export async function loadRunnerCore() {
  if (runnerCore) return runnerCore;
  const [interactive, headless, profile, gitLock] = await Promise.all([
    import('../../vendor/halter/core/runner/chay-tuong-tac.mjs'),
    import('../../vendor/halter/core/runner/chay-agent.mjs'),
    import('../../vendor/halter/core/runner/ho-so-claude.mjs'),
    import('../../vendor/halter/core/dieu-phoi/khoa-git.mjs'),
  ]);
  const LOCK_STATES = { 'khong-co': 'none', moi: 'new', 'dang-dung': 'in-use', 'khong-ro': 'unknown', 'bo-lai': 'abandoned' };
  const PROFILE_SOURCES = { 'doi-so': 'argument', phien: 'session', 'bien-moi-truong': 'environment', 'mac-dinh': 'default' };
  const tokens = (u) => ({ input: u.vao, output: u.ra, cache_read: u.doc_cache, cache_write: u.ghi_cache });
  runnerCore = {
    /** Environment without the parent session's CLAUDECODE / CLAUDE_* variables and without ELECTRON_RUN_AS_NODE. */
    cleanEnv: (env) => headless.moiTruongSach(env),
    /** Default tools of an agent (read, edit, node/npm/npx/git), and the forbidden ones (git push). */
    DEFAULT_TOOLS: [...headless.CONG_CU_MAC_DINH],
    FORBIDDEN_TOOLS: [...headless.CONG_CU_CAM_MAC_DINH],
    /** Command names a tool list lets a Bash command start with: ['Bash(node:*)'] gives ['node']. */
    bashCommands: (tools) => headless.lenhBashChoPhep(tools),
    /** [program, args] to spawn: a .mjs fake claude runs through node. */
    spawnArgs: (bin, args) => headless.lenhGoi(bin, args),
    /** Short commit id at HEAD, or null. */
    headCommit: (root) => headless.headGit(root),
    /** Commits between two heads, at most 5 lines "id subject". */
    newCommits: (root, before, after) => headless.commitMoi(root, before, after),
    /** Claude Code config folder in use (CLAUDE_CONFIG_DIR or ~/.claude). */
    claudeConfigDir: (env) => interactive.thuMucCauHinh(env),
    /** A session's transcript file, or null. */
    findTranscript: (session, configDir) => interactive.timTranscript(session, configDir),
    /** What a transcript says, counted from `since` (ms). byModel stays in the core's shape: give it to sessionCost. */
    readTranscript(text, { since = 0 } = {}) {
      const r = interactive.docTranscript(text, { tuLuc: since });
      return {
        turns: r.luot,
        tools: r.cong_cu,
        tokens: tokens(r.token),
        byModel: r.theo_model,
        tokensByModel: Object.fromEntries(
          Object.entries(r.theo_model).map(([m, u]) => [m, { input: u.vao, output: u.ra, cache_read: u.doc_cache, cache_write_5m: u.ghi_cache_5m, cache_write_1h: u.ghi_cache_1h }]),
        ),
        typed: r.nguoi_go,
        interrupts: r.nguoi_ngat,
        report: r.bao_cao,
        model: r.model,
        lastActivityAt: r.luc_hoat_dong,
        lastPersonAt: r.luc_nguoi,
        reportAt: r.luc_bao_cao,
      };
    },
    /** The price table derived from real runs, or null. */
    priceTable: () => interactive.docBangGia(),
    /** { usd, missing: [model] } of a session: usd null when a model has no price. */
    sessionCost(byModel, table) {
      const r = interactive.tienCuaPhien(byModel, table);
      return { usd: r.usd, missing: r.thieuGia };
    },
    /**
     * Whether to close the session now. autoClose: seconds after any finished turn (0 = off); autoCloseDone: seconds after a
     * report that ends with the done mark (mark === 'done'); a message the person typed after the turn keeps it open.
     */
    shouldAutoClose: ({ autoClose, autoCloseDone, mark, turnDoneAt, lastActivityAt, lastPersonAt, now = Date.now() }) =>
      interactive.nenTuDong({ tuDong: autoClose, tuDongXong: autoCloseDone, dau: mark === 'done' ? 'xong' : null, lucXong: turnDoneAt, lucHoatDong: lastActivityAt, lucNguoi: lastPersonAt, bayGio: now }),
    /** The Claude profile for the agent: explicit folder > the person's session (SessionStart hook) > CLAUDE_CONFIG_DIR > default. */
    chooseProfile({ env = process.env, explicit = null } = {}) {
      const p = profile.chonHoSo({ env, roRang: explicit });
      return { dir: p.thuMuc ?? null, source: PROFILE_SOURCES[p.nguon] ?? p.nguon };
    },
    /** env with CLAUDE_CONFIG_DIR set to the profile (removed for the default profile). */
    applyProfile: (env, p) => profile.apHoSo(env, { thuMuc: p.dir }),
    /** Minutes after which git's index lock counts as left behind (when no git process runs). */
    GIT_LOCK_OLD_MINUTES: gitLock.TUOI_BO_LAI_PHUT,
    /**
     * git's index lock of a repo: { state, file, ageMinutes, gitPids }. state: none, new (younger than GIT_LOCK_OLD_MINUTES),
     * in-use (a git process runs), unknown (the process list cannot be read), abandoned. Never removes anything.
     */
    gitLock(root, options = {}) {
      const r = gitLock.xetKhoaGit(root, { ...(options.now ? { bayGio: options.now } : {}), ...(options.gitProcesses ? { tienTrinhGit: options.gitProcesses } : {}) });
      return { state: LOCK_STATES[r.trang_thai] ?? r.trang_thai, file: r.tep, ageMinutes: r.tuoi_phut, gitPids: r.git };
    },
  };
  return runnerCore;
}
