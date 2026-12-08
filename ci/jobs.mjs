#!/usr/bin/env node
// HalterX jobs of a product repo's CI, on GitLab or GitHub (spec 6.7, 6.9, 6.11; packages 1f-a, N1; DEC 0008). The
// platform's template (GitLab: ci/project.gitlab-ci.yml, included by projects) runs one line per job:
// node "$HALTERX_HOME/ci/jobs.mjs" <job>. The job runs in the project's checkout (the current folder) and reads what the
// run is about through core/platform (ciContext), never a platform's variables itself; scripts/ci-local.mjs runs the same
// jobs in Docker on a machine, with the same variables.
//
//   change-request  merge request (GitLab) or pull request (GitHub): gate --full --skip K5 --against origin/<target branch>
//                   (T4 and T8 on every commit of the change request, T9 on the item's branch and the request, T12…);
//                   "mr" and "pr" are other names of this job
//   main            push to the default branch:  gate --full --skip K5 --against <previous head>   (safety net after a merge)
//   claims          scheduled run:               the ledger check alone
// change-request and main then run the ledger check too, and the job's exit code is the worse of the two:
//           gate --full --only T9 --branch harness/claims --against <git's empty tree> --team-ref origin/<default branch>
//           in a worktree of origin/harness/claims: the whole ledger, from its first line, by the rules "who writes what".
// Why not a job on pushes to the ledger (package 1f-b1, gitlab.com 08/12/2026): the platform reads the CI file from the
// pushed commit, and the ledger branch holds only the ledger, so a push to it starts no pipeline. The ledger only matters
// when a change request is merged (T9 reads the holder there), so a bad line is caught before it can be used; rewriting
// the ledger's history is the platform's to refuse (protected branch, no force push, spec 6.7). A push that created the default branch (previous head
// all zeros) is checked against git's empty tree: every commit counts.
//
// Before the gate, the job:
//   - fetches what the checks read: the target branch, the default branch (team.json and config as committed) and the
//     claims ledger. A missing ledger is not an error here: T9 reports it on the branches that need it;
//   - stops (exit 2) when the HalterX version of this copy is not the one the project pins in .harness/config.json of the
//     checked-out commit: the project would be checked by rules it has not adopted (the include tag and the image tag
//     must move together).
// The gate is called directly, never through the project's launcher (.harness/run.mjs): editing the launcher cannot turn
// a check off in CI (spec 6.9). K5 (the project's lint, typecheck and test commands) is left to the project's own jobs:
// this image has Node and git only, and a project's toolchain belongs to its own image.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMPTY_TREE } from '../core/lib/context.mjs';
import { t } from '../core/lib/i18n.mjs';
import { ciContext, platformOf } from '../core/platform/index.mjs';
import { halterxVersion, pinnedVersion } from '../core/lib/version.mjs';

const HALTERX = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GATE = join(HALTERX, 'core', 'gate.mjs');
export const JOBS = ['change-request', 'main', 'claims'];
const JOB_NAMES = { mr: 'change-request', pr: 'change-request' };
/** The job a name stands for ("mr" and "pr" are change-request). */
export const jobOf = (name) => JOB_NAMES[name] ?? name;
export const LEDGER_BRANCH = 'harness/claims';
const k = (key, params) => t('ci', key, params);
const isZeros = (sha) => /^0+$/.test(String(sha ?? ''));

/**
 * What a job does, from the CI run (core/platform ciContext of env): { fetch: [branch], optionalFetch: [branch],
 * gate: [args] | null, ledgerGate: [args] } or { error }. gate runs in the checkout; ledgerGate in a worktree of the
 * fetched ledger, when the remote has one. No git; reads only the platform's event file (GitHub).
 */
export function jobPlan(job, env, { readFile } = {}) {
  job = jobOf(job);
  if (!JOBS.includes(job)) return { error: k('unknownJob', { job: job ?? '', jobs: JOBS.join(', ') }) };
  const ci = ciContext(env, readFile ? { readFile } : {});
  if (!ci.platform) return { error: k('unknownPlatform') };
  const { words, variables } = platformOf(ci.platform);
  const missing = (variable) => ({ error: k('missingVariable', { job, variable, platform: words.platform, ciTemplate: words.ciTemplate }) });
  const main = ci.defaultBranch || 'main';
  const before = (sha) => (isZeros(sha) ? EMPTY_TREE : sha);
  const ledgerGate = ['--full', '--only', 'T9', '--branch', LEDGER_BRANCH, '--against', EMPTY_TREE, '--team-ref', `origin/${main}`];
  if (job === 'change-request') {
    const target = ci.targetBranch;
    if (!target) return missing(variables.targetBranch);
    return {
      fetch: [...new Set([target, main])],
      optionalFetch: [LEDGER_BRANCH],
      gate: ['--full', '--skip', 'K5', '--against', `origin/${target}`],
      ledgerGate,
    };
  }
  if (job === 'main') {
    if (!ci.before) return missing(variables.before);
    return { fetch: [main], optionalFetch: [LEDGER_BRANCH], gate: ['--full', '--skip', 'K5', '--against', before(ci.before)], ledgerGate };
  }
  return { fetch: [main], optionalFetch: [LEDGER_BRANCH], gate: null, ledgerGate };
}

/** null when the project pins this HalterX version (config at ref, or in the checkout when ref is null), else the message. */
export function pinProblem(root, { ref = null, version = halterxVersion(HALTERX), env = process.env } = {}) {
  let config = null;
  try {
    const text = ref
      ? execFileSync('git', ['-C', root, 'show', `${ref}:.harness/config.json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      : readFileSync(join(root, '.harness', 'config.json'), 'utf8');
    config = JSON.parse(text);
  } catch {
    return k('noConfig');
  }
  const pinned = pinnedVersion(config);
  if (pinned !== version) return k('pinMismatch', { pinned: pinned ?? '?', version, ciPin: platformOf(ciContext(env).platform ?? 'gitlab').words.ciPin });
  return null;
}

const fetchBranch = (root, branch) =>
  spawnSync('git', ['-C', root, 'fetch', '-q', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { encoding: 'utf8' });

const hasRemoteBranch = (root, branch) =>
  spawnSync('git', ['-C', root, 'rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}^{commit}`], { encoding: 'utf8' }).status === 0;

/** Runs the gate with args in cwd; the gate's exit code, 2 when it did not exit. */
function runGate(job, args, { cwd, env, log, stdio }) {
  log(k('running', { job, command: `node ${GATE.replace(/\\/g, '/')} ${args.join(' ')}` }));
  return spawnSync(process.execPath, [GATE, ...args], { cwd, env, stdio }).status ?? 2;
}

/** The ledger check in a throwaway worktree of origin/harness/claims (the checkout stays at the pipeline's commit). */
function runLedgerGate(job, args, { root, env, log, stdio }) {
  const dir = mkdtempSync(join(tmpdir(), 'halterx-ledger-'));
  const tree = join(dir, 'ledger');
  const added = spawnSync('git', ['-C', root, 'worktree', 'add', '-q', '--detach', tree, `origin/${LEDGER_BRANCH}`], { encoding: 'utf8' });
  try {
    if (added.status !== 0) {
      log(k('error', { message: k('worktreeFailed', { branch: LEDGER_BRANCH, output: `${added.stdout ?? ''}${added.stderr ?? ''}`.trim() }) }));
      return 2;
    }
    return runGate(`${job} (${LEDGER_BRANCH})`, args, { cwd: tree, env, log, stdio });
  } finally {
    spawnSync('git', ['-C', root, 'worktree', 'remove', '--force', tree], { encoding: 'utf8' });
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Runs a job in the checkout at root. Returns the exit code: the worse of the gate's and the ledger check's (2 > 1 > 0),
 * or 2 when the job cannot run.
 */
export function runJob(job, { root = process.cwd(), env = process.env, log = console.log, stdio = 'inherit' } = {}) {
  const plan = jobPlan(job, env);
  if (plan.error) {
    log(k('error', { message: plan.error }));
    return 2;
  }
  for (const branch of plan.fetch) {
    const r = fetchBranch(root, branch);
    if (r.status !== 0) {
      log(k('error', { message: k('fetchFailed', { branch, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }) }));
      return 2;
    }
  }
  for (const branch of plan.optionalFetch) {
    if (fetchBranch(root, branch).status !== 0) log(k('noBranch', { branch }));
  }
  const pin = pinProblem(root, { env });
  if (pin) {
    log(k('error', { message: pin }));
    return 2;
  }
  const options = { root, env, log, stdio };
  const codes = [];
  if (plan.gate) codes.push(runGate(job, plan.gate, { ...options, cwd: root }));
  if (hasRemoteBranch(root, LEDGER_BRANCH)) codes.push(runLedgerGate(job, plan.ledgerGate, options));
  else if (!plan.gate) log(k('noLedger', { branch: LEDGER_BRANCH }));
  return Math.max(0, ...codes);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runJob(process.argv[2]);
}
