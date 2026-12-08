// The CI templates of a product repo and their jobs (packages 1f-a, N2): ci/project.gitlab-ci.yml, HalterX's reusable
// workflow .github/workflows/halterx.yml, ci/jobs.mjs, scripts/ci-local.mjs. The jobs run here on real git repos with
// GitLab's variables, and with GitHub's variables and event file, without Docker; the local Docker runs of the same jobs
// are recorded in the maintainers' progress notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { JOBS, jobPlan, LEDGER_BRANCH, pinProblem, runJob } from '../ci/jobs.mjs';
import { dockerRunArgs, EVENT_PATH, parseArgs, pipelineFor } from './ci-local.mjs';
import { newEntry } from '../core/claims/ledger.mjs';
import { makeLedgerCommit } from '../core/claims/store.mjs';
import { applyInit, planInit } from '../core/init.mjs';
import { EMPTY_TREE } from '../core/lib/context.mjs';
import { HALTERX_ROOT } from '../core/lib/halter.mjs';
import { cleanTemp } from '../core/lib/test-helpers.mjs';
import { halterxVersion } from '../core/lib/version.mjs';

const ZEROS = '0'.repeat(40);
// The test process's own CI variables (HalterX's CI runs these tests) must not leak into a job's run.
const hostEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CI_|GITLAB_|GITHUB_)/.test(key)));
const gl = (vars) => ({ GITLAB_CI: 'true', ...vars });
const git = (root, ...args) => execFileSync('git', ['-C', root, '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('jobPlan: what each job fetches and how it calls the gate; K5 is left to the project\'s jobs', () => {
  const mr = jobPlan('mr', gl({ CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'story/ABC-1', CI_DEFAULT_BRANCH: 'main' }));
  assert.deepEqual(mr.fetch, ['story/ABC-1', 'main']);
  assert.deepEqual(mr.optionalFetch, [LEDGER_BRANCH]);
  assert.deepEqual(mr.gate, ['--full', '--skip', 'K5', '--against', 'origin/story/ABC-1']);
  assert.deepEqual(jobPlan('change-request', gl({ CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'main' })).fetch, ['main'], 'main fetched once');

  assert.deepEqual(jobPlan('main', gl({ CI_COMMIT_BEFORE_SHA: 'abc123' })).gate, ['--full', '--skip', 'K5', '--against', 'abc123']);
  assert.equal(jobPlan('main', gl({ CI_COMMIT_BEFORE_SHA: ZEROS })).gate[4], EMPTY_TREE, 'a push that created the branch: every commit');

  // The ledger has no .gitlab-ci.yml, so a push to it starts no pipeline (1f-b1): MR, main and the schedule check it whole.
  const ledgerGate = ['--full', '--only', 'T9', '--branch', LEDGER_BRANCH, '--against', EMPTY_TREE, '--team-ref', 'origin/trunk'];
  assert.deepEqual(jobPlan('mr', gl({ CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'main', CI_DEFAULT_BRANCH: 'trunk' })).ledgerGate, ledgerGate);
  assert.deepEqual(jobPlan('main', gl({ CI_COMMIT_BEFORE_SHA: 'abc123', CI_DEFAULT_BRANCH: 'trunk' })).ledgerGate, ledgerGate);
  const claims = jobPlan('claims', gl({ CI_DEFAULT_BRANCH: 'trunk' }));
  assert.equal(claims.gate, null, 'the scheduled job checks the ledger alone');
  assert.deepEqual(claims.ledgerGate, ledgerGate);
  assert.deepEqual([claims.fetch, claims.optionalFetch], [['trunk'], [LEDGER_BRANCH]]);

  assert.match(jobPlan('mr', gl({})).error, /needs the GitLab variable CI_MERGE_REQUEST_TARGET_BRANCH_NAME: check the job's rules in ci\/project\.gitlab-ci\.yml/);
  assert.match(jobPlan('main', gl({})).error, /CI_COMMIT_BEFORE_SHA/);
  assert.match(jobPlan('deploy', gl({})).error, /unknown job "deploy"/);
  assert.match(jobPlan('mr', {}).error, /cannot tell the CI platform/, 'outside GitLab CI and GitHub Actions a job does not guess');
});

test('the template\'s jobs call jobs that exist, and the project template includes the template', () => {
  const template = readFileSync(join(HALTERX_ROOT, 'ci', 'project.gitlab-ci.yml'), 'utf8');
  const called = [...template.matchAll(/ci\/jobs\.mjs" ([\w-]+)/g)].map((m) => m[1]);
  assert.deepEqual(called.sort(), [...JOBS].sort());
  assert.match(template, /GIT_DEPTH: "0"/);
  const project = readFileSync(join(HALTERX_ROOT, 'templates', 'project', '.gitlab-ci.yml'), 'utf8');
  const file = /file: "\/(.+)"/.exec(project)[1];
  assert.ok(existsSync(join(HALTERX_ROOT, file)), file);
});

test('N2: HalterX\'s reusable workflow runs each job on its event; the project workflow calls it on those events', () => {
  const reusable = readFileSync(join(HALTERX_ROOT, '.github', 'workflows', 'halterx.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(reusable, /^on:\n {2}workflow_call:\n {4}inputs:\n {6}image:\n/m);
  const jobs = [...reusable.matchAll(/^ {2}([\w-]+):\n {4}if: (.+)\n[\s\S]*?ci\/jobs\.mjs" ([\w-]+)\n/gm)].map((m) => [m[1], m[2], m[3]]);
  assert.deepEqual(jobs, [
    ['gate', "github.event_name == 'pull_request'", 'change-request'],
    ['main', "github.event_name == 'push' && github.ref_name == github.event.repository.default_branch", 'main'],
    ['claims', "github.event_name == 'schedule'", 'claims'],
  ]);
  assert.deepEqual([...new Set(jobs.map((j) => j[2]))].sort(), [...JOBS].sort());
  assert.equal((reusable.match(/container: \$\{\{ inputs\.image \}\}/g) ?? []).length, 3, 'every job runs in the pinned image');
  assert.equal((reusable.match(/fetch-depth: 0/g) ?? []).length, 3, 'whole history: the checks walk commits and fetch branches');
  // The pull request's own head: GitHub's merge commit for it is nobody's in team.json, so T4 and T8 would be red.
  assert.match(reusable, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);

  const project = readFileSync(join(HALTERX_ROOT, 'templates', 'project', '.github', 'workflows', 'halterx.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(project, /^on:\n {2}pull_request:\n {2}push:\n {4}branches: \[\{\{DEFAULT_BRANCH\}\}\]\n {2}schedule:\n {4}- cron: /m);
  const uses = /uses: \{\{HALTERX_REPO\}\}\/(.+)@v\{\{VERSION\}\}/.exec(project)[1];
  assert.ok(existsSync(join(HALTERX_ROOT, uses)), uses);
  assert.match(project, /image: ghcr\.io\/\{\{HALTERX_IMAGE_REPO\}\}:v\{\{VERSION\}\}/);
});

/** A product repo installed by init on a bare remote: main, a good slice branch, a branch with a commit out of role. */
function project(t, platform = 'gitlab') {
  const base = mkdtempSync(join(tmpdir(), 'halterx-ci-'));
  t.after(() => cleanTemp(base));
  const remote = join(base, 'remote.git');
  const work = join(base, 'work');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  mkdirSync(work);
  git(work, 'init', '-q', '-b', 'main');
  git(work, 'config', 'user.name', 'Dev 1');
  git(work, 'config', 'user.email', 'dev-1@example.com');
  git(work, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(work, 'README.md'), '# calc\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'Seed');
  applyInit(planInit({ root: work, group: '@acme/calc-{role}', platform, ciProject: 'acme/halterx' }));
  const team = { members: [{ id: 'dev-1', roles: ['dev', 'sm'], git_email: ['dev-1@example.com'], agent_git_email: ['dev-1-agent@example.com'] }] };
  writeFileSync(join(work, '.harness', 'team.json'), `${JSON.stringify(team, null, 2)}\n`);
  execFileSync(process.execPath, [join(HALTERX_ROOT, 'core', 'codeowners.mjs'), '--root', work, '--write']);
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'Install the HalterX project layer', '-m', 'Agent: human');
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '-q', 'origin', 'main');

  const ledger = makeLedgerCommit(work, { parent: null, text: `${JSON.stringify(newEntry({ item: 'CALC-1/s1', op: 'claim', holder: 'dev-1', by: 'dev-1' }))}\n`, message: 'claim' });
  git(work, 'push', '-q', 'origin', `${ledger}:refs/heads/${LEDGER_BRANCH}`);

  git(work, 'switch', '-q', '-c', 'slice/CALC-1-s1');
  mkdirSync(join(work, 'src'));
  writeFileSync(join(work, 'src', 'math.mjs'), 'export const add = (a, b) => a + b;\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'Add add()', '-m', 'Agent: human');
  git(work, 'push', '-q', 'origin', 'slice/CALC-1-s1');

  git(work, 'switch', '-q', '-c', 'docs/prd-draft', 'main');
  mkdirSync(join(work, 'docs', 'prd'), { recursive: true });
  writeFileSync(join(work, 'docs', 'prd', 'CALC-1.md'), '# PRD written by a developer\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'Draft the PRD', '-m', 'Agent: human');
  git(work, 'push', '-q', 'origin', 'docs/prd-draft');

  /** A fresh clone at a branch's head, the way a runner checks out the pipeline's commit. */
  const checkout = (name, branch) => {
    const dir = join(base, name);
    execFileSync('git', ['clone', '-q', '--no-checkout', remote, dir]);
    git(dir, 'checkout', '-q', '--detach', `origin/${branch}`);
    return dir;
  };
  return { base, remote, work, ledger, checkout };
}

test('1f-a jobs on real git: an MR within the rules is green, a commit out of the person\'s role is red, the ledger is checked', (t) => {
  const p = project(t);
  const lines = [];
  const quiet = { log: (l) => lines.push(l), stdio: 'pipe' };
  const mrEnv = (source) => ({
    ...hostEnv(),
    GITLAB_CI: 'true',
    CI_PIPELINE_SOURCE: 'merge_request_event',
    CI_DEFAULT_BRANCH: 'main',
    CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: source,
    CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'main',
  });

  const green = p.checkout('ci-slice', 'slice/CALC-1-s1');
  assert.equal(runJob('mr', { root: green, env: mrEnv('slice/CALC-1-s1'), ...quiet }), 0, lines.join('\n'));
  assert.match(lines.join('\n'), /--full --skip K5 --against origin\/main/);
  assert.match(lines.join('\n'), /job mr \(harness\/claims\): .*--only T9 --branch harness\/claims --against 4b825dc/, 'the MR job checks the ledger too');
  assert.equal(git(green, 'worktree', 'list').split('\n').length, 1, 'the ledger worktree is removed');

  const red = p.checkout('ci-prd', 'docs/prd-draft');
  assert.equal(runJob('mr', { root: red, env: mrEnv('docs/prd-draft'), ...quiet }), 1, 'T8: dev-1 has no ba role');

  // The scheduled ledger check, on the default branch.
  const scheduleEnv = { ...hostEnv(), GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'schedule', CI_DEFAULT_BRANCH: 'main', CI_COMMIT_BRANCH: 'main' };
  lines.length = 0;
  assert.equal(runJob('claims', { root: p.checkout('ci-schedule', 'main'), env: scheduleEnv, ...quiet }), 0, lines.join('\n'));
  assert.doesNotMatch(lines.join('\n'), /--skip K5/, 'the scheduled job runs the ledger check alone');

  // Someone edits a line of the ledger: the next MR is red even though its own commits are fine, and so is the schedule.
  const edited = `${JSON.stringify(newEntry({ item: 'CALC-1/s1', op: 'claim', holder: 'dev-2', by: 'dev-1' }))}\n`;
  const bad = makeLedgerCommit(p.work, { parent: p.ledger, text: edited, message: 'rewrite the claim' });
  git(p.work, 'push', '-q', 'origin', `${bad}:refs/heads/${LEDGER_BRANCH}`);
  lines.length = 0;
  assert.equal(runJob('mr', { root: p.checkout('ci-slice-2', 'slice/CALC-1-s1'), env: mrEnv('slice/CALC-1-s1'), ...quiet }), 1, lines.join('\n'));
  assert.equal(runJob('claims', { root: p.checkout('ci-schedule-2', 'main'), env: scheduleEnv, ...quiet }), 1);
});

test('1f-b1 jobs: no ledger on the remote yet, the scheduled job has nothing to check (green)', (t) => {
  const p = project(t);
  git(p.work, 'push', '-q', 'origin', '--delete', LEDGER_BRANCH);
  const lines = [];
  const env = { ...hostEnv(), GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'schedule', CI_DEFAULT_BRANCH: 'main', CI_COMMIT_BRANCH: 'main' };
  assert.equal(runJob('claims', { root: p.checkout('ci-none', 'main'), env, log: (l) => lines.push(l), stdio: 'pipe' }), 0);
  assert.match(lines.join('\n'), /no harness\/claims on the remote yet/);
});

test('1f-a jobs: a project pinned to another HalterX version, or a job outside its pipeline, stops before the gate (exit 2)', (t) => {
  const p = project(t);
  assert.equal(pinProblem(p.work), null);
  assert.match(pinProblem(p.work, { version: '9.9.9' }), new RegExp(`pins HalterX ${halterxVersion().replace(/\./g, '\\.')} .* this image has HalterX 9\\.9\\.9`));
  const config = join(p.work, '.harness', 'config.json');
  const c = JSON.parse(readFileSync(config, 'utf8'));
  c.harness.version = '0.0.1';
  writeFileSync(config, JSON.stringify(c));
  const lines = [];
  const env = { ...hostEnv(), GITLAB_CI: 'true', CI_COMMIT_BEFORE_SHA: ZEROS };
  assert.equal(runJob('main', { root: p.work, env, log: (l) => lines.push(l), stdio: 'pipe' }), 2);
  assert.match(lines.join('\n'), /pins HalterX 0\.0\.1/);
  assert.equal(runJob('mr', { root: p.work, env: {}, log: () => {}, stdio: 'pipe' }), 2);
});

test('ci-local: GitLab variables of each pipeline, and a runner-like clone in the container', () => {
  const heads = { main: 'a'.repeat(40), 'slice/X-1-s1': 'b'.repeat(40), [LEDGER_BRANCH]: 'c'.repeat(40) };
  const headOf = (b) => heads[b] ?? null;
  const mr = pipelineFor({ ...parseArgs(['mr', '--remote', '/r', '--source', 'slice/X-1-s1']), headOf });
  assert.equal(mr.commit, heads['slice/X-1-s1']);
  assert.deepEqual(
    [mr.env.CI_PIPELINE_SOURCE, mr.env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME, mr.env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME],
    ['merge_request_event', 'slice/X-1-s1', 'main'],
  );
  const claims = pipelineFor({ ...parseArgs(['claims', '--remote', '/r']), headOf });
  assert.deepEqual(
    [claims.env.CI_PIPELINE_SOURCE, claims.env.CI_COMMIT_BRANCH, claims.env.CI_COMMIT_BEFORE_SHA, claims.commit],
    ['schedule', 'main', undefined, heads.main],
    'the ledger check runs in a schedule on the default branch',
  );
  assert.match(pipelineFor({ ...parseArgs(['mr', '--remote', '/r', '--source', 'nope']), headOf }).error, /branch nope is not on the remote/);
  assert.match(pipelineFor({ ...parseArgs(['main', '--remote', '/r']), headOf }).error, /needs --before/);
  assert.match(pipelineFor({ ...parseArgs(['mr']), headOf }).error, /needs --remote/);

  const remote = join(tmpdir(), 'trial', 'remote.git');
  const args = dockerRunArgs({ image: 'img', remote, job: 'mr', pipeline: mr });
  assert.equal(args[args.indexOf('-v') + 1], `${remote.replace(/\\/g, '/')}:/remote:ro`, 'Docker Desktop takes forward slashes');
  assert.ok(args.includes(`CI_COMMIT_SHA=${heads['slice/X-1-s1']}`));
  assert.ok(!args.some((a) => a.startsWith('HALTERX_EVENT_JSON=')), 'GitLab has no event file');
  assert.match(args.at(-4), /git clone -q --no-checkout \/remote "\$0"; cd "\$0"; git checkout -q --detach "\$1"; exec node "\$HALTERX_HOME\/ci\/jobs\.mjs" "\$2"$/);
  assert.deepEqual(args.slice(-3), ['/builds/project', heads['slice/X-1-s1'], 'mr']);
});

test('N2 ci-local --platform github: GitHub\'s variables and event file of each run, written in the container', () => {
  const heads = { main: 'a'.repeat(40), 'slice/X-1-s1': 'b'.repeat(40) };
  const headOf = (b) => heads[b] ?? null;
  const gh = (...argv) => pipelineFor({ ...parseArgs([...argv, '--remote', '/r', '--platform', 'github']), headOf });
  const pr = gh('pr', '--source', 'slice/X-1-s1');
  assert.equal(pr.commit, heads['slice/X-1-s1'], 'the pull request\'s own head');
  assert.deepEqual(
    [pr.env.GITHUB_ACTIONS, pr.env.GITHUB_EVENT_NAME, pr.env.GITHUB_HEAD_REF, pr.env.GITHUB_BASE_REF, pr.env.GITHUB_EVENT_PATH],
    ['true', 'pull_request', 'slice/X-1-s1', 'main', EVENT_PATH],
  );
  assert.equal(pr.env.GITLAB_CI, undefined);
  assert.deepEqual(pr.event.pull_request.head, { ref: 'slice/X-1-s1', sha: heads['slice/X-1-s1'] });
  assert.equal(pr.event.repository.default_branch, 'main');
  const push = gh('main', '--before', 'c'.repeat(40), '--default', 'trunk');
  assert.match(push.error ?? '', /branch trunk is not on the remote/, 'the default branch is the one pushed to');
  const push2 = gh('main', '--before', 'c'.repeat(40));
  assert.deepEqual([push2.env.GITHUB_EVENT_NAME, push2.env.GITHUB_REF_NAME, push2.event.before, push2.event.after], ['push', 'main', 'c'.repeat(40), heads.main]);
  const schedule = gh('claims');
  assert.deepEqual([schedule.env.GITHUB_EVENT_NAME, schedule.env.GITHUB_REF_NAME, schedule.event.repository], ['schedule', 'main', undefined]);
  assert.match(pipelineFor({ ...parseArgs(['claims', '--remote', '/r', '--platform', 'bitbucket']), headOf }).error, /--platform "bitbucket" is not known/);

  const args = dockerRunArgs({ image: 'img', remote: '/r', job: 'pr', pipeline: pr });
  const event = args.find((a) => a.startsWith('HALTERX_EVENT_JSON='));
  assert.deepEqual(JSON.parse(event.slice('HALTERX_EVENT_JSON='.length)), pr.event);
  assert.match(args.at(-4), /^set -e; if \[ -n "\$HALTERX_EVENT_JSON" \]; then printf '%s' "\$HALTERX_EVENT_JSON" > "\$GITHUB_EVENT_PATH"; unset HALTERX_EVENT_JSON; fi; /);
  assert.deepEqual(args.slice(-3), ['/github/workspace', heads['slice/X-1-s1'], 'pr']);
});

test('N2 jobs on real git with GitHub\'s variables and event file, as ci-local makes them: same results as on GitLab', (t) => {
  const p = project(t, 'github');
  const heads = (branch) => git(p.remote, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`) || null;
  const lines = [];
  const quiet = { log: (l) => lines.push(l), stdio: 'pipe' };
  /** The run ci-local would start, its event file written where GITHUB_EVENT_PATH says. */
  const run = (name, branch, ...argv) => {
    const pipeline = pipelineFor({ ...parseArgs([...argv, '--remote', p.remote, '--platform', 'github']), headOf: heads });
    assert.equal(pipeline.error, undefined, pipeline.error);
    const eventFile = join(p.base, `${name}-event.json`);
    writeFileSync(eventFile, JSON.stringify(pipeline.event));
    const root = p.checkout(name, branch);
    assert.equal(git(root, 'rev-parse', 'HEAD'), pipeline.commit);
    lines.length = 0;
    return runJob(argv[0], { root, env: { ...hostEnv(), ...pipeline.env, GITHUB_EVENT_PATH: eventFile }, ...quiet });
  };
  assert.equal(JSON.parse(readFileSync(join(p.work, '.harness', 'config.json'), 'utf8')).platform, 'github');

  assert.equal(run('gh-pr', 'slice/CALC-1-s1', 'pr', '--source', 'slice/CALC-1-s1'), 0, lines.join('\n'));
  assert.match(lines.join('\n'), /--full --skip K5 --against origin\/main/);
  assert.match(lines.join('\n'), /--only T9 --branch harness\/claims/, 'the pull request job checks the ledger too');
  assert.equal(run('gh-pr-red', 'docs/prd-draft', 'pr', '--source', 'docs/prd-draft'), 1, 'T8: dev-1 has no ba role');
  assert.equal(run('gh-schedule', 'main', 'claims'), 0, lines.join('\n'));
  assert.doesNotMatch(lines.join('\n'), /--skip K5/, 'the scheduled job runs the ledger check alone');
  const first = git(p.remote, 'rev-list', '--max-parents=0', 'main');
  assert.equal(run('gh-push', 'main', 'main', '--before', first), 0, lines.join('\n'));
  assert.match(lines.join('\n'), new RegExp(`--against ${first}`));

  // Someone edits a line of the ledger: the next pull request and the schedule are red.
  const edited = `${JSON.stringify(newEntry({ item: 'CALC-1/s1', op: 'claim', holder: 'dev-2', by: 'dev-1' }))}\n`;
  git(p.work, 'push', '-q', 'origin', `${makeLedgerCommit(p.work, { parent: p.ledger, text: edited, message: 'rewrite the claim' })}:refs/heads/${LEDGER_BRANCH}`);
  assert.equal(run('gh-pr-2', 'slice/CALC-1-s1', 'pr', '--source', 'slice/CALC-1-s1'), 1, lines.join('\n'));
  assert.equal(run('gh-schedule-2', 'main', 'claims'), 1, lines.join('\n'));
});
