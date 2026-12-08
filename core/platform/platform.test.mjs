import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jobPlan } from '../../ci/jobs.mjs';
import { t } from '../lib/i18n.mjs';
import { cleanTemp } from '../lib/test-helpers.mjs';
import { ciContext, configuredPlatform, currentPlatform, detectPlatform, PLATFORM_NAMES, setPlatform, wordsOf } from './index.mjs';

const ZEROS = '0'.repeat(40);

// The same three runs on each platform: a change request from slice/X-1-s1 into story/X-1, a push to the default branch
// trunk (previous head abc123), and a scheduled run. Each entry: env and the event file (GitHub) of the run.
const RUNS = {
  gitlab: {
    changeRequest: { env: { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'merge_request_event', CI_DEFAULT_BRANCH: 'trunk', CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: 'slice/X-1-s1', CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'story/X-1' } },
    push: { env: { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'push', CI_DEFAULT_BRANCH: 'trunk', CI_COMMIT_BRANCH: 'trunk', CI_COMMIT_BEFORE_SHA: 'abc123' } },
    schedule: { env: { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'schedule', CI_DEFAULT_BRANCH: 'trunk', CI_COMMIT_BRANCH: 'trunk' } },
  },
  github: {
    changeRequest: {
      env: { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_HEAD_REF: 'slice/X-1-s1', GITHUB_BASE_REF: 'story/X-1', GITHUB_REF_NAME: '7/merge', GITHUB_EVENT_PATH: '/event.json' },
      event: { pull_request: { number: 7 }, repository: { default_branch: 'trunk' } },
    },
    push: {
      env: { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF_NAME: 'trunk', GITHUB_REF_TYPE: 'branch', GITHUB_EVENT_PATH: '/event.json' },
      event: { before: 'abc123', after: 'def456', repository: { default_branch: 'trunk' } },
    },
    schedule: {
      env: { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'schedule', GITHUB_REF_NAME: 'trunk', GITHUB_REF_TYPE: 'branch', GITHUB_EVENT_PATH: '/event.json' },
      event: { schedule: '0 * * * *' },
    },
  },
};
const readerFor = (run) => (path) => {
  assert.equal(path, '/event.json');
  return JSON.stringify(run.event ?? {});
};

test('A17-1: GitLab and GitHub runs give the same CI context and the same job plans', () => {
  const expected = {
    changeRequest: { event: 'change-request', branch: 'slice/X-1-s1', targetBranch: 'story/X-1', before: null, defaultBranch: 'trunk' },
    push: { event: 'push', branch: 'trunk', targetBranch: null, before: 'abc123', defaultBranch: 'trunk' },
    schedule: { event: 'schedule', branch: 'trunk', targetBranch: null, before: null, defaultBranch: 'trunk' },
  };
  const plans = {};
  for (const platform of PLATFORM_NAMES) {
    for (const [kind, run] of Object.entries(RUNS[platform])) {
      const readFile = readerFor(run);
      assert.equal(detectPlatform(run.env), platform);
      assert.deepEqual(ciContext(run.env, { readFile }), { platform, ...expected[kind] }, `${platform} ${kind}`);
    }
    const plan = (job, kind) => jobPlan(job, RUNS[platform][kind].env, { readFile: readerFor(RUNS[platform][kind]) });
    plans[platform] = { changeRequest: plan('change-request', 'changeRequest'), main: plan('main', 'push'), claims: plan('claims', 'schedule') };
  }
  assert.deepEqual(plans.github, plans.gitlab);
  assert.deepEqual(plans.gitlab.changeRequest.gate, ['--full', '--skip', 'K5', '--against', 'origin/story/X-1']);
  assert.deepEqual(plans.gitlab.main.gate, ['--full', '--skip', 'K5', '--against', 'abc123']);
  assert.ok(plans.gitlab.claims.ledgerGate.includes('origin/trunk'));
  assert.equal(jobPlan('pr', RUNS.github.changeRequest.env, { readFile: readerFor(RUNS.github.changeRequest) }).gate[4], 'origin/story/X-1', '"pr" names the change-request job');
});

test('A17-1: what a platform does not give stays null, and a job says which variable it needs', () => {
  const pushCreatedBranch = { ...RUNS.github.push, event: { before: ZEROS, repository: { default_branch: 'trunk' } } };
  assert.equal(ciContext(pushCreatedBranch.env, { readFile: readerFor(pushCreatedBranch) }).before, ZEROS);
  assert.equal(ciContext({ ...RUNS.github.push.env, GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.0.0' }, { readFile: () => '{}' }).branch, null, 'a tag is not a branch');
  assert.equal(ciContext({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: '/missing' }, { readFile: () => { throw new Error('ENOENT'); } }).before, null);
  assert.deepEqual(ciContext({}), { platform: null, event: null, branch: null, targetBranch: null, before: null, defaultBranch: null });

  const prWithoutBase = { ...RUNS.github.changeRequest.env, GITHUB_BASE_REF: '' };
  assert.match(jobPlan('change-request', prWithoutBase, { readFile: readerFor(RUNS.github.changeRequest) }).error, /needs the GitHub variable GITHUB_BASE_REF: check the job's rules in \.github\/workflows\/halterx\.yml/);
  assert.match(jobPlan('main', { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push' }).error, /GITHUB_EVENT_PATH/);
});

test('A17-1: the platform of a process: CI first, then the project config, then GitLab; messages use its words', (t2) => {
  const root = mkdtempSync(join(tmpdir(), 'halterx-platform-'));
  t2.after(() => {
    setPlatform(null);
    cleanTemp(root);
  });
  const project = join(root, 'project');
  mkdirSync(join(project, '.harness'), { recursive: true });
  mkdirSync(join(project, 'src', 'deep'), { recursive: true });
  writeFileSync(join(project, '.harness', 'config.json'), JSON.stringify({ platform: 'github' }));
  assert.equal(configuredPlatform(join(project, 'src', 'deep')), 'github', 'found from a subfolder');
  assert.equal(currentPlatform({ env: {}, dir: join(project, 'src') }), 'github');
  assert.equal(currentPlatform({ env: { GITLAB_CI: 'true' }, dir: project }), 'gitlab', 'the CI run wins over the config');
  assert.equal(currentPlatform({ env: {}, dir: root }), 'gitlab', 'no config: GitLab');

  setPlatform('github');
  assert.equal(t('checks', 't9.crFromWip', { source: 'wip/x', target: 'main' }).startsWith('PR from wip/x into main'), true);
  assert.match(t('setup', 'noSigning'), /GitHub rejects unsigned commits/);
  setPlatform('gitlab');
  assert.match(t('checks', 't8.unknownAuthorFix'), /through a merge request first/);
  assert.equal(wordsOf().cr, 'MR');
  assert.throws(() => setPlatform('bitbucket'), /unknown platform "bitbucket"/);
});

test('A17-1: no message names a platform itself; platform words come from core/platform', () => {
  const dir = join(import.meta.dirname, '..', 'i18n', 'en');
  // ci:unknownPlatform names both platforms on purpose: it says which CI it cannot find. check-gitlab and check-github hold
  // one platform's settings (package N3): shown only for that platform.
  const found = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const ns = file.replace(/\.json$/, '');
    for (const [key, text] of Object.entries(JSON.parse(readFileSync(join(dir, file), 'utf8')))) {
      if (`${ns}:${key}` === 'ci:unknownPlatform' || /^check-(gitlab|github)$/.test(ns)) continue;
      if (/\bMRs?\b|\bPRs?\b|merge request|pull request|GitLab|GitHub/.test(text)) found.push(`${ns}:${key}: ${text.slice(0, 80)}`);
    }
  }
  assert.deepEqual(found, []);
});
