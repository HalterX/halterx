// /harness:platform-check (package N3, A17-3): each rule HalterX needs on GitLab and on GitHub, on API answers recorded
// in the shape the platforms give them: a project set up in full, one missing every rule, one the person cannot read.
// The real runs (a GitLab project on gitlab.com, a GitHub repository) are recorded in the maintainers' progress notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { platformCheck, report, target } from '../platform-check.mjs';
import { cleanTemp } from '../lib/test-helpers.mjs';
import { codeownersOwners, globMatches, parseRemote } from './check-common.mjs';
import { checkGithub, classicSummary, rulesetSummary } from './check-github.mjs';
import { checkGitlab } from './check-gitlab.mjs';

const NOT_FOUND = { status: 404, message: 'Not Found' };
const FORBIDDEN = { status: 403, message: 'Forbidden' };
const OWNERS = ['@acme/calc-po', '@acme/calc-sm'];
const b64 = (text) => ({ content: Buffer.from(text).toString('base64'), encoding: 'base64' });
/** A GET caller answering from a table of path -> data (or a { status } failure); anything else is 404. */
const fakeApi = (table, calls = []) => (path, opts = {}) => {
  calls.push({ path, opts });
  if (!(path in table)) return NOT_FOUND;
  const v = table[path];
  return v && typeof v.status === 'number' && !('id' in v) && !('full_name' in v) ? v : { status: 200, data: v };
};
const byId = (results) => Object.fromEntries(results.map((r) => [r.id, r]));

// ---------- GitLab ----------

const GL = 'projects/acme%2Fcalc';
const protectedBranch = (name, push, { force = false, codeOwners = false } = {}) => ({
  name,
  push_access_levels: [{ access_level: push }],
  merge_access_levels: [{ access_level: 30 }],
  allow_force_push: force,
  code_owner_approval_required: codeOwners,
});
function gitlabTable(overrides = {}) {
  return {
    [GL]: {
      id: 7,
      path_with_namespace: 'acme/team/calc',
      default_branch: 'main',
      only_allow_merge_if_pipeline_succeeds: true,
      namespace: { full_path: 'acme/team' },
      shared_with_groups: [
        { group_id: 11, group_full_path: 'acme/calc-po', group_access_level: 30 },
        { group_id: 12, group_full_path: 'acme/calc-sm', group_access_level: 40 },
      ],
    },
    'projects/7/repository/files/.gitlab-ci.yml?ref=main': b64('include:\n  - project: "acme/halterx"\n    ref: "v0.4.2"\n    file: "/ci/project.gitlab-ci.yml"\n'),
    'projects/7/protected_branches?per_page=100': [
      protectedBranch('main', 0, { codeOwners: true }),
      protectedBranch('story/*', 0),
      protectedBranch('slice/*', 30),
      protectedBranch('qa/*', 30),
      protectedBranch('harness/claims', 30),
    ],
    'projects/7/push_rule': { reject_unsigned_commits: true, member_check: true },
    'projects/7/approvals': { merge_requests_author_approval: false, merge_requests_disable_committers_approval: true },
    'groups/acme%2Fcalc-po': { id: 11, full_path: 'acme/calc-po' },
    'groups/acme%2Fcalc-sm': { id: 12, full_path: 'acme/calc-sm' },
    'groups/acme': { id: 10, full_path: 'acme' },
    'groups/acme%2Fteam%2Fqa': { id: 13, full_path: 'acme/team/qa' },
    'projects/7/pipeline_schedules?per_page=100': [{ ref: 'refs/heads/main', active: true }],
    ...overrides,
  };
}

test('A17-3 GitLab: a project set up in full passes every rule', () => {
  const { repo, results } = checkGitlab({ api: fakeApi(gitlabTable()), path: 'acme/calc', owners: OWNERS });
  assert.deepEqual(repo, { path: 'acme/team/calc', defaultBranch: 'main' });
  assert.deepEqual(
    results.map((r) => [r.id, r.state]),
    ['ci-file', 'branch-default', 'branch-story', 'branch-slice', 'branch-qa', 'branch-claims', 'merge-on-green', 'signed-commits', 'author-check', 'code-owner-approval', 'approval-rules', 'owners', 'claims-schedule'].map((id) => [id, 'ok']),
    'both owner groups are invited to the project with write access',
  );
});

test('A17-3 GitLab: a project missing every rule gets each one reported with what is missing', () => {
  const table = gitlabTable({
    [GL]: { id: 7, path_with_namespace: 'acme/calc', default_branch: 'main', only_allow_merge_if_pipeline_succeeds: false, namespace: { full_path: 'other' }, shared_with_groups: [{ group_id: 12, group_full_path: 'acme/calc-sm', group_access_level: 20 }] },
    'projects/7/repository/files/.gitlab-ci.yml?ref=main': b64('test:\n  script: npm test\n'),
    'projects/7/protected_branches?per_page=100': [
      protectedBranch('main', 30, { force: true }),
      // A wildcard rule that lets Developers push to every branch, story/* included: the most permissive rule wins.
      protectedBranch('*', 30),
      protectedBranch('slice/*', 30, { force: true }),
      protectedBranch('harness/claims', 40),
    ],
    'projects/7/push_rule': { reject_unsigned_commits: false, member_check: false },
    'projects/7/approvals': { merge_requests_author_approval: true, merge_requests_disable_committers_approval: false },
    'groups/acme%2Fcalc-po': NOT_FOUND,
    'projects/7/pipeline_schedules?per_page=100': [{ ref: 'main', active: false }, { ref: 'refs/heads/develop', active: true }],
  });
  const r = byId(checkGitlab({ api: fakeApi(table), path: 'acme/calc', owners: OWNERS }).results);
  assert.ok(Object.values(r).every((x) => x.state === 'missing' || x.id === 'branch-qa'), JSON.stringify(Object.values(r).filter((x) => x.state !== 'missing')));
  assert.deepEqual(r['ci-file'].problems, ['noHalterxJobs']);
  assert.deepEqual(r['branch-default'].problems, ['forcePush', 'directPush']);
  assert.deepEqual(r['branch-story'].problems, ['directPush']);
  assert.deepEqual(r['branch-slice'].problems, ['forcePush']);
  assert.equal(r['branch-qa'].state, 'ok', 'qa/* is protected by the "*" rule, without force push');
  assert.deepEqual(r['branch-claims'].problems, ['claimsNoPush'], 'Maintainers only: Developers cannot claim');
  assert.deepEqual(r['merge-on-green'].problems, ['pipelinesMustSucceed']);
  assert.deepEqual([r['signed-commits'].problems, r['author-check'].problems], [['rejectUnsigned'], ['memberCheck']]);
  assert.deepEqual(r['code-owner-approval'].problems, ['codeOwnerApproval']);
  assert.deepEqual(r['approval-rules'].problems, ['authorApproves', 'committersApprove']);
  assert.match(r.owners.params.owners, /@acme\/calc-po is not a group; @acme\/calc-sm cannot write to the repository/);
  assert.deepEqual(r['claims-schedule'].problems, ['noSchedule']);

  const bare = byId(checkGitlab({ api: fakeApi({ ...table, 'projects/7/protected_branches?per_page=100': [], 'projects/7/push_rule': NOT_FOUND, 'projects/7/repository/files/.gitlab-ci.yml?ref=main': NOT_FOUND }), path: 'acme/calc', owners: [] }).results);
  assert.deepEqual(bare['branch-claims'].problems, ['notProtected']);
  assert.deepEqual(bare['ci-file'].problems, ['noCiFile']);
  assert.deepEqual(bare['signed-commits'].problems, ['rejectUnsigned'], 'no push rule at all: unsigned commits pass');
  assert.deepEqual(bare.owners.problems, ['noOwners']);
});

test('A17-3 GitLab: Free tier and missing rights are told apart from a missing rule', () => {
  const free = gitlabTable({
    'projects/7/protected_branches?per_page=100': gitlabTable()['projects/7/protected_branches?per_page=100'].map(({ code_owner_approval_required, ...rest }) => rest),
  });
  assert.deepEqual(byId(checkGitlab({ api: fakeApi(free), path: 'acme/calc', owners: OWNERS }).results)['code-owner-approval'].problems, ['needsPremium']);

  const developer = gitlabTable({ 'projects/7/protected_branches?per_page=100': FORBIDDEN, 'projects/7/push_rule': FORBIDDEN, 'projects/7/approvals': FORBIDDEN });
  const r = byId(checkGitlab({ api: fakeApi(developer), path: 'acme/calc', owners: OWNERS }).results);
  for (const id of ['branch-default', 'branch-story', 'branch-slice', 'branch-qa', 'branch-claims', 'signed-commits', 'author-check', 'code-owner-approval', 'approval-rules']) {
    assert.equal(r[id].state, 'unreadable', id);
    assert.equal(r[id].params.status, 403);
  }
  assert.equal(r['merge-on-green'].state, 'ok');
  assert.deepEqual(checkGitlab({ api: fakeApi({}), path: 'acme/calc' }), { error: { status: 404, message: 'Not Found' } });
});

// ---------- GitHub ----------

const GH = 'repos/acme/calc';
const rules = (...types) => types.map((t) => (typeof t === 'string' ? { type: t } : t));
const PULL_REQUEST = { type: 'pull_request', parameters: { require_code_owner_review: true, require_last_push_approval: true } };
const GATE = { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'halterx / gate' }] } };
const WORKFLOW = 'on:\n  pull_request:\n  schedule:\n    - cron: "17 * * * *"\njobs:\n  halterx:\n    uses: acme/halterx/.github/workflows/halterx.yml@v0.4.2\n';
const team = (slug, push = true) => ({
  [`orgs/acme/teams/${slug}`]: { id: 1, slug },
  [`orgs/acme/teams/${slug}/repos/acme/calc`]: { full_name: 'acme/calc', permissions: { admin: false, maintain: false, push, pull: true } },
});
function githubTable(overrides = {}) {
  return {
    [GH]: { full_name: 'acme/calc', default_branch: 'main' },
    'repos/acme/calc/contents/.github/workflows/halterx.yml?ref=main': b64(WORKFLOW),
    'repos/acme/calc/rules/branches/main': rules(PULL_REQUEST, GATE, 'non_fast_forward', 'deletion', 'required_signatures'),
    'repos/acme/calc/branches/main': { name: 'main', protected: true },
    'repos/acme/calc/rules/branches/story%2FHALTERX-CHECK': rules(PULL_REQUEST, 'non_fast_forward', 'required_signatures'),
    'repos/acme/calc/rules/branches/slice%2FHALTERX-CHECK': rules('non_fast_forward', 'required_signatures'),
    'repos/acme/calc/rules/branches/qa%2FHALTERX-CHECK': rules('non_fast_forward', 'required_signatures'),
    'repos/acme/calc/rules/branches/harness%2Fclaims': rules('non_fast_forward', 'deletion', 'required_signatures'),
    'repos/acme/calc/branches/main/protection': NOT_FOUND,
    ...team('calc-po'),
    ...team('calc-sm'),
    ...overrides,
  };
}

test('A17-3 GitHub: a repository set up with rulesets passes every rule', () => {
  const calls = [];
  const { repo, results } = checkGithub({ api: fakeApi(githubTable(), calls), path: 'acme/calc', owners: OWNERS });
  assert.deepEqual(repo, { path: 'acme/calc', defaultBranch: 'main' });
  assert.deepEqual(
    results.map((r) => [r.id, r.state]),
    ['ci-file', 'branch-default', 'branch-story', 'branch-slice', 'branch-qa', 'branch-claims', 'merge-on-green', 'signed-commits', 'code-owner-approval', 'approval-rules', 'owners', 'claims-schedule'].map((id) => [id, 'ok']),
  );
  const teamCall = calls.find((c) => c.path === 'orgs/acme/teams/calc-po/repos/acme/calc');
  assert.equal(teamCall.opts.headers.Accept, 'application/vnd.github.v3.repository+json', 'the media type that returns the team\'s permissions');
});

test('A17-3 GitHub: a repository missing every rule gets each one reported with what is missing', () => {
  const table = githubTable({
    'repos/acme/calc/contents/.github/workflows/halterx.yml?ref=main': b64('on:\n  push:\njobs:\n  test:\n    runs-on: ubuntu-latest\n'),
    'repos/acme/calc/rules/branches/main': rules({ type: 'pull_request', parameters: {} }, { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'build' }] } }),
    'repos/acme/calc/branches/main': { name: 'main', protected: false },
    'repos/acme/calc/rules/branches/story%2FHALTERX-CHECK': [],
    'repos/acme/calc/rules/branches/slice%2FHALTERX-CHECK': rules('required_signatures'),
    'repos/acme/calc/rules/branches/qa%2FHALTERX-CHECK': rules('non_fast_forward'),
    'repos/acme/calc/rules/branches/harness%2Fclaims': rules('non_fast_forward', PULL_REQUEST),
    'orgs/acme/teams/calc-po': NOT_FOUND,
    ...team('calc-sm', false),
  });
  const r = byId(checkGithub({ api: fakeApi(table), path: 'acme/calc', owners: OWNERS }).results);
  assert.deepEqual(r['ci-file'].problems, ['noHalterxJobs']);
  assert.deepEqual(r['branch-default'].problems, ['forcePush', 'deletion']);
  assert.deepEqual(r['branch-story'].problems, ['forcePush', 'noPullRequest']);
  assert.deepEqual(r['branch-slice'].problems, ['forcePush']);
  assert.equal(r['branch-qa'].state, 'ok');
  assert.deepEqual(r['branch-claims'].problems, ['deletion', 'claimsNoPush'], 'a pull request rule on the ledger blocks claims');
  assert.deepEqual(r['merge-on-green'].problems, ['noGateCheck']);
  assert.equal(r['signed-commits'].params.branches, 'main, story/*, qa/*, harness/claims');
  assert.deepEqual([r['code-owner-approval'].problems, r['approval-rules'].problems], [['codeOwnerReview'], ['lastPushApproval']]);
  assert.match(r.owners.params.owners, /^@acme\/calc-po is not a team; @acme\/calc-sm cannot write to the repository$/);
  assert.deepEqual(r['claims-schedule'].problems, ['noSchedule']);
});

test('A17-3 GitHub: classic protection of the default branch counts when readable; otherwise it is not readable, not missing', () => {
  const classic = {
    required_pull_request_reviews: { require_code_owner_reviews: true, require_last_push_approval: true },
    required_status_checks: { contexts: [], checks: [{ context: 'halterx / gate' }] },
    required_signatures: { enabled: true },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
  };
  assert.deepEqual(classicSummary(classic), { pullRequest: { codeOwners: true, lastPush: true }, noForcePush: true, noDeletion: true, noUpdate: false, statusChecks: ['halterx / gate'], signatures: true });
  const admin = byId(checkGithub({ api: fakeApi(githubTable({ 'repos/acme/calc/rules/branches/main': [], 'repos/acme/calc/branches/main/protection': classic })), path: 'acme/calc', owners: OWNERS }).results);
  assert.ok(['branch-default', 'merge-on-green', 'code-owner-approval', 'approval-rules', 'signed-commits'].every((id) => admin[id].state === 'ok'));

  const reader = byId(checkGithub({ api: fakeApi(githubTable({ 'repos/acme/calc/rules/branches/main': [] })), path: 'acme/calc', owners: OWNERS }).results);
  for (const id of ['branch-default', 'merge-on-green', 'code-owner-approval', 'approval-rules']) assert.equal(reader[id].state, 'unreadable', id);
  assert.equal(reader['signed-commits'].state, 'ok', 'the other branch kinds still have their rules');
  const noOrg = byId(checkGithub({ api: fakeApi(githubTable({ 'orgs/acme/teams/calc-po': FORBIDDEN })), path: 'acme/calc', owners: OWNERS }).results);
  assert.equal(noOrg.owners.state, 'unreadable');
  assert.deepEqual(rulesetSummary([]).statusChecks, []);
});

// ---------- the command ----------

test('platform-check: helpers, what to check, the report and its exit code', () => {
  assert.deepEqual(parseRemote('git@github.com:acme/calc.git'), { host: 'github.com', path: 'acme/calc' });
  assert.deepEqual(parseRemote('https://gitlab.example.com/team/sub/calc.git'), { host: 'gitlab.example.com', path: 'team/sub/calc' });
  assert.deepEqual(parseRemote('ssh://git@gitlab.com:2222/acme/calc.git'), { host: 'gitlab.com', path: 'acme/calc' });
  assert.equal(parseRemote('C:\\repos\\remote.git'), null);
  assert.equal(parseRemote('/srv/remote.git'), null);
  assert.ok(globMatches('story/*', 'story/ABC-1') && globMatches('*', 'harness/claims') && !globMatches('slice/*', 'qa/x') && globMatches('release-1.0', 'release-1.0'));
  assert.ok(!globMatches('release-1.0', 'release-100'), 'a dot is a dot');
  assert.deepEqual(codeownersOwners('# c\n\n/docs/** @a/po @a/ba\n/x @a/po @user\n'), ['@a/po', '@a/ba', '@user']);

  const root = mkdtempSync(join(tmpdir(), 'halterx-pcheck-'));
  try {
    execFileSync('git', ['-C', root, 'init', '-q']);
    assert.match(target({ root }).error, /cannot tell the platform/);
    execFileSync('git', ['-C', root, 'remote', 'add', 'origin', 'git@github.com:acme/calc.git']);
    writeFileSync(join(root, 'CODEOWNERS'), '/docs/** @acme/calc-po @acme/calc-sm\n');
    assert.deepEqual(target({ root }), { platform: 'github', host: 'github.com', path: 'acme/calc', owners: OWNERS });
    mkdirSync(join(root, '.harness'));
    writeFileSync(join(root, '.harness', 'config.json'), '{"platform":"gitlab"}');
    assert.equal(target({ root }).platform, 'gitlab', 'the project config decides over the remote');
    assert.equal(target({ root, platform: 'github', repo: 'o/r', host: 'ghe.example' }).host, 'ghe.example');
    assert.match(target({ root, platform: 'bitbucket' }).error, /not known/);

    const green = platformCheck({ root, platform: 'github', api: fakeApi(githubTable()) });
    assert.equal(green.exitCode, 0, green.text);
    assert.match(green.text, /^HalterX platform check \(read only\): GitHub acme\/calc, default branch main\n✓ ci-file: /);
    assert.match(green.text, /12 in place, 0 missing, 0 not readable\.\nGitHub plans: /);
    const red = platformCheck({ root, platform: 'gitlab', repo: 'acme/calc', api: fakeApi(gitlabTable({ 'projects/7/approvals': FORBIDDEN, 'projects/7/push_rule': { reject_unsigned_commits: false, member_check: true } })) });
    assert.equal(red.exitCode, 1);
    assert.match(red.text, /✗ signed-commits: Unsigned commits are accepted\.\n {4}Fix: Settings > Repository > Push rules/);
    assert.match(red.text, /\? approval-rules: cannot read \(HTTP 403: Forbidden\)\. Reading approval settings needs Maintainer rights/);
    assert.equal(platformCheck({ root, platform: 'gitlab', api: () => ({ status: -1, message: 'glab not found' }) }).exitCode, 2);
    assert.match(platformCheck({ root, platform: 'gitlab', cli: 'halterx-no-such-cli' }).text, /halterx-no-such-cli not found: install the GitLab CLI/);
  } finally {
    cleanTemp(root);
  }
});

test('platform-check: every result of both platforms has its message, in the platform\'s own words', () => {
  const runs = [
    ['gitlab', checkGitlab({ api: fakeApi(gitlabTable()), path: 'acme/calc', owners: OWNERS })],
    ['gitlab', checkGitlab({ api: fakeApi({ ...gitlabTable(), 'projects/7/protected_branches?per_page=100': [], 'projects/7/push_rule': FORBIDDEN, 'projects/7/approvals': { merge_requests_author_approval: true } }), path: 'acme/calc', owners: [] })],
    ['github', checkGithub({ api: fakeApi(githubTable()), path: 'acme/calc', owners: OWNERS })],
    ['github', checkGithub({ api: fakeApi({ [GH]: { full_name: 'acme/calc', default_branch: 'main' }, 'repos/acme/calc/rules/branches/harness%2Fclaims': rules(PULL_REQUEST) }), path: 'acme/calc', owners: ['@nobody'] })],
  ];
  for (const [platform, result] of runs) {
    const { text } = report({ platform, ...result });
    assert.doesNotMatch(text, /(platform-check|check-gitlab|check-github):/, text);
    assert.doesNotMatch(text, /\{\w+\}/, `placeholders left: ${text}`);
    assert.doesNotMatch(text, platform === 'gitlab' ? /GitHub|pull request|ruleset/i : /GitLab|merge request|protected branches/i);
  }
});

test('A17-3 GitLab owners: the group holding the project needs no invite; a subgroup of it does', () => {
  const run = (owners) => byId(checkGitlab({ api: fakeApi(gitlabTable()), path: 'acme/calc', owners }).results).owners;
  assert.equal(run(['@acme']).state, 'ok', 'members of an ancestor group inherit access');
  assert.match(run(['@acme/team/qa']).params.owners ?? '', /@acme\/team\/qa cannot write to the repository/, 'a subgroup is not an ancestor');
});

test('A17-3 GitLab owners: "@name" without a slash is a top-level group or a user; a user needs Developer access', () => {
  const users = {
    'users?username=dev1': [{ id: 21, username: 'dev1' }],
    'projects/7/members/all/21': { id: 21, access_level: 30 },
    'users?username=guest1': [{ id: 22, username: 'guest1' }],
    'projects/7/members/all/22': { id: 22, access_level: 10 },
    'users?username=nobody': [],
  };
  const run = (owners) => byId(checkGitlab({ api: fakeApi({ ...gitlabTable(), ...users }), path: 'acme/calc', owners }).results).owners;
  assert.equal(run(['@dev1']).state, 'ok');
  assert.match(run(['@guest1', '@nobody']).params.owners, /^@guest1 cannot write to the repository; @nobody is not a user with access$/);
});
