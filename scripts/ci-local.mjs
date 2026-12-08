#!/usr/bin/env node
// Runs a HalterX CI job of a product repo in Docker on this machine, the way a GitLab runner or a GitHub Actions job in a
// container would (packages 1f-a, N2): the release image of this HalterX working tree (ci/Dockerfile, uncommitted changes
// included), a fresh clone of the project's remote, the commit and the platform's variables (on GitHub also the event
// file), then the same ci/jobs.mjs the platform's template calls.
//
//   node scripts/ci-local.mjs change-request --remote <bare repo> --source <branch> [--target main]   (mr, pr: the same)
//   node scripts/ci-local.mjs main           --remote <bare repo> --before <commit>
//   node scripts/ci-local.mjs claims         --remote <bare repo>     (the scheduled ledger check, on the default branch)
//   [--platform gitlab|github]  gitlab by default   [--default <branch>]  the project's default branch (main)
//   [--no-build]  reuse the image built last time
//
// The branches must be pushed to the remote: like CI, the job only sees what the remote has. The remote is mounted
// read-only. On GitHub the job checks out the change request's own head, as HalterX's workflow does. Exit code: the job's
// (0 green, 1 red, 2 the job could not run); 2 also when Docker or an argument is missing.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jobOf, JOBS } from '../ci/jobs.mjs';
import { t } from '../core/lib/i18n.mjs';
import { DEFAULT_PLATFORM, PLATFORM_NAMES } from '../core/platform/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const IMAGE = 'halterx-ci:release-local';
const VALUE_FLAGS = ['--remote', '--source', '--target', '--before', '--default', '--platform'];
/** Where the job's clone goes in the container, as on the platform's runner. */
const WORKDIR = { gitlab: '/builds/project', github: '/github/workspace' };
/** GitHub's event file, written in the container from HALTERX_EVENT_JSON before the job runs. */
export const EVENT_PATH = '/tmp/github-event.json';
const k = (key, params) => t('ci', key, params);
const slash = (p) => p.replace(/\\/g, '/');

export function parseArgs(argv) {
  const flags = new Map();
  const switches = new Set();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    if (VALUE_FLAGS.includes(argv[i])) flags.set(argv[i], argv[++i]);
    else if (argv[i].startsWith('--')) switches.add(argv[i]);
    else positional.push(argv[i]);
  }
  return { job: positional[0], flags, switches };
}

/**
 * The run a job is about, the same on every platform: { kind: 'change-request' | 'push' | 'schedule', commit, main,
 * source, target, targetHead, before }, or { error }.
 */
function runFor({ job, flags, headOf }) {
  if (!JOBS.includes(jobOf(job))) return { error: k('unknownJob', { job: job ?? '', jobs: JOBS.join(', ') }) };
  if (!flags.get('--remote')) return { error: k('localNeeds', { job, flag: '--remote' }) };
  const main = flags.get('--default') ?? 'main';
  if (jobOf(job) === 'change-request') {
    const source = flags.get('--source');
    const target = flags.get('--target') ?? main;
    if (!source) return { error: k('localNeeds', { job, flag: '--source' }) };
    const commit = headOf(source);
    if (!commit) return { error: k('localNoBranch', { branch: source }) };
    const targetHead = headOf(target);
    if (!targetHead) return { error: k('localNoBranch', { branch: target }) };
    return { kind: 'change-request', commit, main, source, target, targetHead };
  }
  const commit = headOf(main);
  if (!commit) return { error: k('localNoBranch', { branch: main }) };
  if (jobOf(job) === 'claims') return { kind: 'schedule', commit, main };
  const before = flags.get('--before');
  if (!before) return { error: k('localNeeds', { job, flag: '--before' }) };
  return { kind: 'push', commit, main, before };
}

/** Each platform's variables (and GitHub's event file) for a run. */
const SIMULATE = {
  gitlab(run) {
    const base = { CI: 'true', GITLAB_CI: 'true', CI_DEFAULT_BRANCH: run.main, CI_PROJECT_DIR: WORKDIR.gitlab, CI_COMMIT_SHA: run.commit };
    if (run.kind === 'change-request') {
      const mr = { CI_PIPELINE_SOURCE: 'merge_request_event', CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: run.source, CI_MERGE_REQUEST_TARGET_BRANCH_NAME: run.target };
      return { env: { ...base, ...mr } };
    }
    if (run.kind === 'schedule') return { env: { ...base, CI_PIPELINE_SOURCE: 'schedule', CI_COMMIT_BRANCH: run.main } };
    return { env: { ...base, CI_PIPELINE_SOURCE: 'push', CI_COMMIT_BRANCH: run.main, CI_COMMIT_BEFORE_SHA: run.before } };
  },
  github(run) {
    const base = { CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_WORKSPACE: WORKDIR.github, GITHUB_EVENT_PATH: EVENT_PATH, GITHUB_REF_TYPE: 'branch' };
    const repository = { default_branch: run.main };
    if (run.kind === 'change-request') {
      return {
        env: { ...base, GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/1/merge', GITHUB_REF_NAME: '1/merge', GITHUB_HEAD_REF: run.source, GITHUB_BASE_REF: run.target },
        event: { number: 1, pull_request: { number: 1, head: { ref: run.source, sha: run.commit }, base: { ref: run.target, sha: run.targetHead } }, repository },
      };
    }
    const onMain = { GITHUB_REF: `refs/heads/${run.main}`, GITHUB_REF_NAME: run.main, GITHUB_SHA: run.commit };
    // GitHub's schedule event carries the cron line only; the run is on the default branch.
    if (run.kind === 'schedule') return { env: { ...base, ...onMain, GITHUB_EVENT_NAME: 'schedule' }, event: { schedule: '17 * * * *' } };
    return { env: { ...base, ...onMain, GITHUB_EVENT_NAME: 'push' }, event: { ref: `refs/heads/${run.main}`, before: run.before, after: run.commit, repository } };
  },
};

/**
 * The CI run a job runs in: { platform, commit, workdir, env, event? } with the platform's variables (event: the content of
 * GitHub's event file), or { error }. headOf(branch) gives the commit of a branch on the remote, or null.
 */
export function pipelineFor({ job, flags, headOf }) {
  const platform = flags.get('--platform') ?? DEFAULT_PLATFORM;
  if (!PLATFORM_NAMES.includes(platform)) return { error: k('localUnknownPlatform', { value: platform, names: PLATFORM_NAMES.join(', ') }) };
  const run = runFor({ job, flags, headOf });
  if (run.error) return run;
  return { platform, commit: run.commit, workdir: WORKDIR[platform], ...SIMULATE[platform](run) };
}

/** docker run arguments: write the event file (GitHub), clone the remote like a runner, check out the commit, run the job. */
export function dockerRunArgs({ image = IMAGE, remote, job, pipeline }) {
  const env = pipeline.event ? { ...pipeline.env, HALTERX_EVENT_JSON: JSON.stringify(pipeline.event) } : pipeline.env;
  const envArgs = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  const script = [
    'set -e',
    `if [ -n "$HALTERX_EVENT_JSON" ]; then printf '%s' "$HALTERX_EVENT_JSON" > "$GITHUB_EVENT_PATH"; unset HALTERX_EVENT_JSON; fi`,
    'git clone -q --no-checkout /remote "$0"',
    'cd "$0"',
    'git checkout -q --detach "$1"',
    'exec node "$HALTERX_HOME/ci/jobs.mjs" "$2"',
  ].join('; ');
  return ['run', '--rm', '-v', `${slash(resolve(remote))}:/remote:ro`, ...envArgs, image, 'sh', '-c', script, pipeline.workdir, pipeline.commit, job];
}

function headOnRemote(remote, branch) {
  const r = spawnSync('git', ['-C', remote, 'rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function main(argv) {
  const { job, flags, switches } = parseArgs(argv);
  const remote = flags.get('--remote');
  if (remote && !existsSync(remote)) {
    console.error(k('error', { message: k('localNoRemote', { remote }) }));
    return 2;
  }
  const pipeline = pipelineFor({ job, flags, headOf: (branch) => headOnRemote(remote, branch) });
  if (pipeline.error) {
    console.error(k('error', { message: pipeline.error }));
    console.error(k('localUsage'));
    return 2;
  }
  const docker = (args) => spawnSync('docker', args, { stdio: 'inherit' });
  if (!switches.has('--no-build')) {
    const built = docker(['build', '-q', '--target', 'release', '-t', IMAGE, '-f', join(ROOT, 'ci', 'Dockerfile'), ROOT]);
    if (built.error || built.status !== 0) {
      console.error(k('error', { message: k('localNoDocker') }));
      return 2;
    }
  }
  console.log(k('localRunning', { job, commit: pipeline.commit.slice(0, 8) }));
  const r = docker(dockerRunArgs({ remote, job, pipeline }));
  return r.status ?? 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
