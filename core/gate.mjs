#!/usr/bin/env node
// Gate of HalterX: one entry point for every deterministic check, for people and agents alike (P9).
// Runs the checks of the pinned Halter core (vendor/halter/core/checks/) and the HalterX checks (core/checks/, T1–T12),
// with one report and one exit code. Spec 11 (HalterX and Halter, DEC 0005): several check sources, warnings.
//
// Usage:
//   node core/gate.mjs [--fast | --full] [--root <dir>] [--against <ref>]
//   node core/gate.mjs --commit-msg <message file>          (commit-msg hook)
//   node core/gate.mjs --break-tests                         (every break test of every source)
//
//   --fast         (default) fast checks; changes = what is staged. pre-commit hook.
//   --full         adds slow checks (e.g. running the project's tests). CI and before acceptance.
//   --against REF  changes between REF and the working tree instead of what is staged (CI: the change request's target branch).
//   --commit-msg   only the checks that need the commit message.
//   --break-tests  normal case -> the check MUST report something; "green-…" (Halter: "xanh-…") -> it must report nothing.
//   --only T9,T4   run only these check codes (the job on pushes to harness/claims runs only T9, spec 6.7).
//   --skip K5      run every check but these codes (HalterX's CI job: the project's own jobs run its test commands, K5).
//   --branch B, --target-branch B   branch checked and target of its change request (default: what the CI run is about,
//                  read through core/platform on GitLab or GitHub; else the current branch).
//   --claims-ref R ledger to read (default: origin/harness/claims, as last fetched). --team-ref R: where to read team.json
//                  when the branch has none (the ledger branch), e.g. origin/main.
//
// Exit code: 0 green · 1 red · 2 error in the gate itself.
//
// Template of a HalterX check (core/checks/<name>.mjs), the English names of proposal 0001 (4.8):
//   export default {
//     code: 'T7', name: '<name>', description: '...', modes: ['fast', 'full', 'commit-msg'],
//     async check(ctx) { return [{ file, reason, fix, level }] }   // empty array = green; level 'warning' = shown, not red
//   }
//   A core check may also call ctx.canhBao(text): the gate prints it on a "!" line after the check; it never turns the gate red.
//   ctx: see core/lib/context.mjs. reason and fix are read by people and agents: build them with t() (core/lib/i18n.mjs).
// Break test: core/checks/break-tests/<name>/<case>/ is a miniature root folder with a CASE.md. A case named "green-…"
// must give nothing; "warn-…" must give warnings only; any other name must give at least one failure (a warning counts).
// A case runs in mode "full", or in the mode written in its _mode.txt (e.g. commit-msg).
// HalterX's own cases for a core check: core/checks/core-break-tests/<English name>/<case>/, same format and "green-…" names
// (e.g. K14 machine-paths finds paths to HalterX: core/lib/halter.mjs), run next to Halter's cases of that check.
// Sources, in load order: the Halter core, HalterX (core/checks/), the project (<root>/.harness/checks/, A12-2).
//
// Halter's self-checks K7 (every check has break tests) and K10 (hook rule lists) are about the harness source: they run
// only when the root is the HalterX repo itself, against vendor/halter/. On a product repo they would look for core/checks/
// and core/hooks/ of the product. For HalterX's own checks, the rule of K7 is applied by the gate (missingBreakTests).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext } from './lib/context.mjs';
import {
  HALTER_BREAK_TESTS_DIR,
  HALTER_CHECKS_DIR,
  HALTER_GREEN_PREFIX,
  HALTER_ROOT,
  HALTER_SELF_CHECKS,
  HALTERX_ROOT,
  fromHalterCheck,
  englishCaseContext,
  fromHalterFailure,
  halterContext,
} from './lib/halter.mjs';
import { t } from './lib/i18n.mjs';
import { ciContext } from './platform/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HALTERX_CHECKS_DIR = join(HERE, 'checks');
const GREEN_PREFIX = 'green-';
const CORE_CASES_DIR = join(HALTERX_CHECKS_DIR, 'core-break-tests');
const WARN_PREFIX = 'warn-'; // break-test case that must give warnings only (no error), e.g. T8 with Override-reason
const MODES = ['fast', 'full', 'commit-msg'];

class GateError extends Error {}

/**
 * A source of checks written with the English template: HalterX itself, and (package 1b) the project's .harness/checks/.
 * id names the source in reports (catalog key source.<id>); break tests live in <checksDir>/break-tests/.
 */
export function englishSource(id, checksDir) {
  return {
    id,
    checksDir,
    breakTestsDir: join(checksDir, 'break-tests'),
    greenPrefix: GREEN_PREFIX,
    toRecord: fromEnglishCheck,
    context: createContext,
    failure: (f) => f,
  };
}

const HALTER_SOURCE = {
  id: 'halter',
  checksDir: HALTER_CHECKS_DIR,
  breakTestsDir: HALTER_BREAK_TESTS_DIR,
  greenPrefix: HALTER_GREEN_PREFIX,
  toRecord: fromHalterCheck,
  context: halterContext,
  failure: fromHalterFailure,
  // HalterX's own cases of a core check, in HalterX's case format, in a folder named by the check's English name
  extraCases: { dir: CORE_CASES_DIR, greenPrefix: GREEN_PREFIX, byName: true, context: englishCaseContext },
};

/** Check sources, in load order (proposal 0002): the Halter core, then HalterX. The project's own come last (sourcesFor). */
export const SOURCES = [HALTER_SOURCE, englishSource('halterx', HALTERX_CHECKS_DIR)];

/** Every source for a repo: SOURCES plus the project's .harness/checks/ (A12-2). Code and name must not repeat a source's. */
export const sourcesFor = (root) => [...SOURCES, englishSource('project', join(root, '.harness', 'checks'))];

function fromEnglishCheck(mod) {
  const c = mod?.default;
  if (!c || !c.code || !c.name || !Array.isArray(c.modes) || typeof c.check !== 'function') return null;
  if (c.modes.some((m) => !MODES.includes(m))) return null;
  return { code: c.code, id: c.name, name: c.name, description: c.description ?? '', modes: c.modes, run: (ctx) => c.check(ctx) };
}

export async function loadChecks(sources = SOURCES) {
  const checks = [];
  const codes = new Map();
  const names = new Map();
  for (const source of sources) {
    if (!existsSync(source.checksDir)) continue;
    for (const file of readdirSync(source.checksDir).filter((f) => f.endsWith('.mjs')).sort()) {
      const record = source.toRecord(await import(pathToFileURL(join(source.checksDir, file)).href));
      if (!record) throw new GateError(t('gate', 'error.badTemplate', { file, source: t('gate', `source.${source.id}`) }));
      if (`${record.id}.mjs` !== file) throw new GateError(t('gate', 'error.nameMismatch', { file, name: record.id }));
      for (const [map, key] of [[codes, record.code], [names, record.name]]) {
        if (map.has(key)) throw new GateError(t('gate', 'error.duplicate', { key, a: map.get(key), b: source.id }));
        map.set(key, source.id);
      }
      checks.push({ ...record, source });
    }
  }
  return checks;
}

async function runOne(check, ctx) {
  let result;
  try {
    result = await check.run(ctx);
  } catch (e) {
    throw new GateError(t('gate', 'error.checkCrashed', { code: check.code, name: check.name, error: e?.stack ?? e }));
  }
  if (!Array.isArray(result)) throw new GateError(t('gate', 'error.notArray', { code: check.code, name: check.name }));
  const failures = result.map(check.source.failure);
  // Messages are written for agents and people to act on: a reason and a fix are mandatory (Halter C2-3).
  for (const f of failures) {
    const ok = f && typeof f.reason === 'string' && f.reason.trim() && typeof f.fix === 'string' && f.fix.trim();
    if (!ok || (f.level !== undefined && f.level !== 'warning')) {
      throw new GateError(t('gate', 'error.badFailure', { code: check.code, name: check.name, failure: JSON.stringify(f) }));
    }
  }
  return failures;
}

/** Break-test cases of one check: [{ name, root, green, context }], the source's own first, then HalterX's extra ones. */
function caseDirs(source, check) {
  const own = { dir: source.breakTestsDir, greenPrefix: source.greenPrefix, byName: false, context: (o) => ({ ctx: source.context(o) }) };
  const cases = [];
  for (const kind of [own, ...(source.extraCases ? [source.extraCases] : [])]) {
    const dir = join(kind.dir, kind.byName ? check.name : check.id);
    if (!existsSync(dir)) continue;
    for (const d of readdirSync(dir).filter((x) => statSync(join(dir, x)).isDirectory()).sort()) {
      cases.push({ name: d, root: join(dir, d), green: d.startsWith(kind.greenPrefix), context: kind.context });
    }
  }
  return cases;
}

/** The rule of Halter's K7, applied by the gate to every source except Halter (whose K7 covers its own checks). */
function missingBreakTests(checks, root) {
  const rel = (p) => {
    const base = p.startsWith(resolve(root)) ? root : HALTERX_ROOT;
    return relative(base, p).replace(/\\/g, '/');
  };
  return checks
    .filter((c) => c.source.id !== 'halter')
    .filter((c) => !caseDirs(c.source, c).some((d) => !d.green))
    .map((c) => ({
      file: rel(join(c.source.checksDir, `${c.id}.mjs`)),
      reason: t('gate', 'k7.noBreakTest', { name: c.name }),
      fix: t('gate', 'k7.fix', { name: c.id, dir: rel(c.source.breakTestsDir) }),
    }));
}

function formatCheck(check, failures) {
  const label = `${check.code} ${check.name} [${t('gate', `source.${check.source.id}`)}]`;
  const errors = failures.filter((f) => f.level !== 'warning');
  const warnings = failures.filter((f) => f.level === 'warning');
  const lines = [errors.length ? `✗ ${label}` : warnings.length ? `! ${label}` : `✓ ${label}`];
  for (const f of [...errors, ...warnings]) {
    if (f.level === 'warning') lines.push(t('gate', 'failure.warning'));
    lines.push(t('gate', 'failure.file', { file: f.file ?? t('gate', 'failure.noFile') }));
    lines.push(t('gate', 'failure.reason', { reason: f.reason }));
    lines.push(t('gate', 'failure.fix', { fix: f.fix }));
  }
  return lines.join('\n');
}

function redLogPath(root) {
  try {
    const p = execFileSync('git', ['-C', root, 'rev-parse', '--git-path', 'harness-gate-last-red.log'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return resolve(root, p);
  } catch {
    return join(root, '.harness', 'gate-last-red.log');
  }
}

/** Runs the checks of one mode on a repo. Returns { exitCode, text }. */
export async function runChecks({ root, mode, against = null, commitMsgFile = null, refs = {}, only = null, skip = null, sources = sourcesFor(root) }) {
  const started = Date.now();
  const checks = (await loadChecks(sources)).filter((c) => c.modes.includes(mode) && (!only || only.includes(c.code)) && !skip?.includes(c.code));
  const isHalterXRepo = resolve(root) === HALTERX_ROOT;
  const contexts = new Map();
  const contextFor = (source, ctxRoot) => {
    const key = `${source.id}|${ctxRoot}`;
    if (!contexts.has(key)) {
      try {
        contexts.set(key, source.context({ root: ctxRoot, mode, against, commitMsgFile, refs }));
      } catch (e) {
        throw new GateError(e.message);
      }
    }
    return contexts.get(key);
  };

  const report = [];
  let errorCount = 0;
  let redChecks = 0;
  let warningCount = 0;
  let ran = 0;
  const notesSeen = new Map();
  for (const check of checks) {
    let ctxRoot = root;
    if (check.source.id === 'halter' && HALTER_SELF_CHECKS.has(check.code)) {
      if (!isHalterXRepo) continue;
      ctxRoot = HALTER_ROOT;
    }
    ran += 1;
    const ctx = contextFor(check.source, ctxRoot);
    const failures = await runOne(check, ctx);
    const errors = failures.filter((f) => f.level !== 'warning').length;
    errorCount += errors;
    warningCount += failures.length - errors;
    if (errors) redChecks += 1;
    report.push(formatCheck(check, failures));
    // Notes a core check gives through ctx.canhBao (e.g. K5 ran a command again after a machine error): shown, never failures
    const notes = Array.isArray(ctx.cacCanhBao) ? ctx.cacCanhBao : [];
    for (const note of notes.slice(notesSeen.get(ctx) ?? 0)) report.push(t('gate', 'note', { code: check.code, name: check.name, note }));
    notesSeen.set(ctx, notes.length);
  }
  if (mode !== 'commit-msg') {
    const missing = missingBreakTests(checks, root);
    if (missing.length) {
      errorCount += missing.length;
      redChecks += 1;
      report.push(formatCheck({ code: 'K7', name: 'every-check-has-break-tests', source: { id: 'gate' } }, missing));
    }
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const summary = errorCount
    ? t('gate', 'result.red', { failures: errorCount, redChecks, checks: ran, mode, seconds })
    : t('gate', 'result.green', { checks: ran, mode, seconds });
  const warn = warningCount ? `\n${t('gate', 'result.warnings', { warnings: warningCount })}` : '';
  let text = `${report.join('\n')}\n${summary}${warn}`;
  if (errorCount) {
    const log = redLogPath(root);
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, `${new Date().toISOString()}\n${text}\n`);
    text += `\n${t('gate', 'redLog', { path: relative(process.cwd(), log) || log })}`;
  }
  return { exitCode: errorCount ? 1 : 0, text };
}

/** Runs every break test of every source. Returns { exitCode, text }. */
export async function runBreakTests({ root = process.cwd(), sources = sourcesFor(root) } = {}) {
  const started = Date.now();
  const checks = await loadChecks(sources);
  const lines = [];
  let problems = 0;
  let cases = 0;
  for (const check of checks) {
    const { source } = check;
    const label = `${check.code} ${check.name}`;
    const dirs = caseDirs(source, check);
    if (!dirs.some((d) => !d.green)) {
      problems += 1;
      lines.push(`✗ ${label}: ${t('gate', 'breakTest.noRedCase', { name: check.name })}`);
    }
    for (const { name: dir, root: caseRoot, green: expectGreen, context } of dirs) {
      cases += 1;
      let made;
      try {
        const modeFile = join(caseRoot, '_mode.txt');
        const caseMode = existsSync(modeFile) ? readFileSync(modeFile, 'utf8').trim() : 'full';
        if (!MODES.includes(caseMode)) throw new Error(`_mode.txt: ${caseMode}`);
        made = context({ root: caseRoot, mode: caseMode, isBreakTest: true });
      } catch (e) {
        throw new GateError(t('gate', 'error.breakTestCase', { check: check.name, case: dir, message: e.message }));
      }
      let failures;
      try {
        failures = await runOne(check, made.ctx);
      } finally {
        made.dispose?.();
      }
      const expectWarning = source.id !== 'halter' && dir.startsWith(WARN_PREFIX);
      const errors = failures.filter((f) => f.level !== 'warning');
      if (expectGreen && failures.length) {
        problems += 1;
        lines.push(`✗ ${label} / ${dir}: ${t('gate', 'breakTest.falseRed', { reason: failures[0].reason })}`);
      } else if (expectWarning && (errors.length || !failures.length)) {
        problems += 1;
        const why = errors.length ? t('gate', 'breakTest.warnGotError', { reason: errors[0].reason }) : t('gate', 'breakTest.missed');
        lines.push(`✗ ${label} / ${dir}: ${why}`);
      } else if (!expectGreen && !failures.length) {
        problems += 1;
        lines.push(`✗ ${label} / ${dir}: ${t('gate', 'breakTest.missed')}`);
      } else {
        const result = expectGreen
          ? t('gate', 'breakTest.greenOk')
          : expectWarning
            ? t('gate', 'breakTest.warnOk', { warnings: failures.length })
            : t('gate', 'breakTest.redOk', { failures: failures.length });
        lines.push(`✓ ${label} / ${dir}: ${result}`);
      }
    }
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  lines.push(
    problems
      ? t('gate', 'breakTest.resultFail', { problems, cases, seconds })
      : t('gate', 'breakTest.resultPass', { cases, checks: checks.length, seconds }),
  );
  return { exitCode: problems ? 1 : 0, text: lines.join('\n') };
}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

async function main(args) {
  const commitMsgFile = argValue(args, '--commit-msg');
  const root = resolve(argValue(args, '--root') ?? process.cwd());
  if (args.includes('--break-tests')) return runBreakTests({ root });
  const mode = commitMsgFile ? 'commit-msg' : args.includes('--full') ? 'full' : 'fast';
  // Branch of the change request and refs for T9: flags first, then the CI run (core/platform, spec 6.12). Unset: from the repo.
  const ci = ciContext(process.env);
  const refs = {
    branch: argValue(args, '--branch') ?? ci.branch ?? undefined,
    targetBranch: argValue(args, '--target-branch') ?? ci.targetBranch ?? undefined,
    claimsRef: argValue(args, '--claims-ref') ?? undefined,
    teamRef: argValue(args, '--team-ref') ?? undefined,
  };
  const codes = (flag) => argValue(args, flag)?.split(',').map((c) => c.trim()).filter(Boolean) ?? null;
  return runChecks({ root, mode, against: argValue(args, '--against'), commitMsgFile: commitMsgFile && resolve(commitMsgFile), refs, only: codes('--only'), skip: codes('--skip') });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { exitCode, text } = await main(process.argv.slice(2));
    console.log(text);
    process.exit(exitCode);
  } catch (e) {
    console.error(t('gate', 'error.prefix', { message: e instanceof GateError ? e.message : e?.stack ?? e }));
    process.exit(2);
  }
}
