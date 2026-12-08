// /harness:init and /harness:setup on sample repos (spec 6.9, A14-2, A14-7): a new project, an existing one with real Git
// LFS hooks and a pre-commit-framework-style hook, a project with its own core.hooksPath, and the setup checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runChecks } from './gate.mjs';
import {
  applyInit,
  choosePlatform,
  CI_FILE,
  CI_FILES,
  CI_PLACEHOLDER,
  doneReport,
  hookFiles,
  mergeClaudeMd,
  mergeLines,
  NEW_CODE_ZONE,
  planInit,
  previewReport,
  REQUEST_FILE,
  VERSION_STAMP,
} from './init.mjs';
import { fingerprint, HALTERX_ROOT } from './lib/halter.mjs';
import { cleanTemp } from './lib/test-helpers.mjs';
import { halterxVersion } from './lib/version.mjs';
import { linkClone, localSettings, personalItems, pluginItems, readGitConfig, setup, trustItems, versionItems, GUARD_COMMAND } from './setup.mjs';

const GROUP = '@acme/abc-{role}';
const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryGit = (root, ...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
const hasLfs = spawnSync('git', ['lfs', 'version']).status === 0;

function repo(prefix, files = {}) {
  const root = mkdtempSync(join(tmpdir(), `halterx-${prefix}-`));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'sm-1@example.com');
  git(root, 'config', 'user.name', 'SM 1');
  git(root, 'config', 'core.autocrlf', 'false');
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}

/** Every file under root except .git, with its size: to prove a run wrote nothing. */
function snapshot(root, dir = '') {
  const out = [];
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (rel === '.git') continue;
    if (e.isDirectory()) out.push(rel, ...snapshot(root, rel));
    else out.push(`${rel}:${statSync(join(root, rel)).size}`);
  }
  return out.sort();
}

test('hook files: gate hooks run the old hook first, others forward to it', () => {
  const files = hookFiles(['pre-commit', 'pre-push', 'post-applypatch', 'Bad Name']);
  const pre = files['.githooks/pre-commit'];
  assert.ok(pre.indexOf('hooks/pre-commit"') < pre.indexOf('node .harness/run.mjs gate --fast || exit 1'));
  assert.match(pre, /"\$old" "\$@" \|\| exit 1/);
  assert.match(files['.githooks/commit-msg'], /node \.harness\/run\.mjs gate --commit-msg "\$1" \|\| exit 1/);
  assert.match(files['.githooks/pre-push'], /exec "\$old" "\$@"/);
  assert.ok(files['.githooks/post-applypatch'], 'an extra old hook gets a forwarding file');
  assert.ok(!Object.keys(files).some((f) => f.includes('Bad Name')));
});

test('CLAUDE.md and line files merge once, keeping the project text', () => {
  const template = readFileSync(join(HALTERX_ROOT, 'templates', 'project', 'CLAUDE.md.template'), 'utf8');
  const once = mergeClaudeMd('# Old project\n\nOwn rules.\n', template, 'Pointer line');
  assert.match(once, /^# Old project\n\nOwn rules\.\n\nPointer line\n\n<!-- halterx:begin/);
  assert.ok(once.trimEnd().endsWith('<!-- halterx:end -->'));
  assert.equal(mergeClaudeMd(once, template, 'Pointer line'), once);
  const gi = mergeLines('dist/\n.secrets.env\n', '.secrets.env\nnode_modules/\n# comment\n');
  assert.match(gi, /^dist\/\n\.secrets\.env\n\n# .*\nnode_modules\/\n$/);
  assert.equal(mergeLines(gi, '.secrets.env\nnode_modules/\n'), gi);
});

test('A14-7: --preview writes nothing; a new project is green right after init', async () => {
  const root = repo('new');
  try {
    const before = snapshot(root);
    const plan = planInit({ root, group: GROUP, date: '2026-12-04' });
    const report = await previewReport(plan);
    assert.deepEqual(snapshot(root), before, 'preview wrote a file');
    assert.deepEqual(plan.blockers, []);
    assert.match(report, /Will create \(\d+\): CLAUDE\.md/);

    const { created, hooksStaged } = applyInit(plan);
    assert.equal(hooksStaged, true);
    const modes = git(root, 'ls-files', '-s', '--', '.githooks').split('\n').map((l) => l.split(' ')[0]);
    assert.ok(modes.length >= 2 && modes.every((m) => m === '100755'), `init stages the hooks as executable: ${modes}`);
    assert.ok(created.includes('.harness/config.json') && created.includes('CODEOWNERS') && created.includes(VERSION_STAMP));
    const config = JSON.parse(readFileSync(join(root, '.harness/config.json'), 'utf8'));
    assert.equal(config.codeowners.group, GROUP);
    assert.equal(config.harness.version, JSON.parse(readFileSync(join(HALTERX_ROOT, 'plugin/.claude-plugin/plugin.json'), 'utf8')).version);
    const team = JSON.parse(readFileSync(join(root, '.harness/team.json'), 'utf8'));
    assert.deepEqual(team.members[0], { id: 'sm-1', roles: ['sm'], git_email: ['sm-1@example.com'] });
    const stamp = JSON.parse(readFileSync(join(root, VERSION_STAMP), 'utf8'));
    assert.equal(stamp.files['.harness/run.mjs'], fingerprint(readFileSync(join(root, '.harness/run.mjs'), 'utf8')));
    assert.ok(!('.harness/config.json' in stamp.files), 'files the team owns have no fingerprint');
    assert.ok(readFileSync(join(root, 'CLAUDE.md'), 'utf8').split('\n').length <= 100);

    const gate = await runChecks({ root, mode: 'full' });
    assert.equal(gate.exitCode, 0, gate.text);

    const again = planInit({ root, group: GROUP });
    assert.equal(again.blockers.length, 1, 'a second init stops: already installed');
  } finally {
    cleanTemp(root);
  }
});

test('A14-7: what stops init before it writes anything', () => {
  const own = repo('own-hooks', { 'app/main.py': 'print(1)\n' });
  const notGit = mkdtempSync(join(tmpdir(), 'halterx-not-git-'));
  try {
    git(own, 'config', 'core.hooksPath', '.husky');
    const before = snapshot(own);
    const plan = planInit({ root: own, group: null });
    assert.equal(plan.blockers.length, 2, plan.blockers.join('\n'));
    assert.match(plan.blockers.join('\n'), /core\.hooksPath = "\.husky"/);
    assert.match(plan.blockers.join('\n'), /--group is missing/);
    assert.throws(() => applyInit(plan));
    assert.deepEqual(snapshot(own), before);
    assert.match(planInit({ root: own, group: '@acme/abc' }).blockers.join('\n'), /must contain \{role\}/);
    assert.match(planInit({ root: notGit, group: GROUP }).blockers.join('\n'), /is not a git repo/);
    assert.match(planInit({ root: HALTERX_ROOT, group: GROUP }).blockers.join('\n'), /the HalterX repo/);
    const docsOnly = repo('docs-only', { 'README.md': '# demo\n' });
    try {
      git(docsOnly, 'add', '.');
      git(docsOnly, 'commit', '-qm', 'init');
      const plan2 = planInit({ root: docsOnly, group: GROUP });
      assert.ok(plan2.existing);
      assert.deepEqual(plan2.info.codeZone, NEW_CODE_ZONE, 'a repo with docs only gets the new-project code zone, not an empty one');
    } finally {
      cleanTemp(docsOnly);
    }
  } finally {
    cleanTemp(own);
    cleanTemp(notGit);
  }
});

test('A14-7: existing project keeps its old hooks (Git LFS, pre-commit framework); a failing old hook blocks the commit', async () => {
  const root = repo('existing', {
    'CLAUDE.md': '# Old project\n\nThe project\'s own rules.\n',
    'AGENTS.md': '# Rules for Codex\n',
    '.gitignore': 'dist/\n',
    'app/main.py': 'print("hi")\n',
    'pyproject.toml': '[tool.pytest.ini_options]\naddopts = "-q"\n',
    '.claude/agents/dev.md': '# own dev\n',
    '.pre-commit-config.yaml': 'repos: []\n',
  });
  try {
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'old work');
    if (hasLfs) git(root, 'lfs', 'install', '--local');
    else writeFileSync(join(root, '.git/hooks/pre-push'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    // What pre-commit framework installs: a sh script in .git/hooks/pre-commit; this one records that it ran, and fails on demand
    writeFileSync(
      join(root, '.git/hooks/pre-commit'),
      '#!/bin/sh\n# File generated by pre-commit: https://pre-commit.com\necho ran >> .git/old-pre-commit.log\n[ -f .git/fail-old ] && exit 1\nexit 0\n',
      { mode: 0o755 },
    );

    const plan = planInit({ root, group: GROUP, date: '2026-12-04' });
    assert.deepEqual(plan.blockers, []);
    assert.ok(plan.existing);
    assert.ok(plan.info.oldHooks.includes('pre-commit') && plan.info.oldHooks.includes('pre-push'));
    assert.deepEqual(plan.info.codeZone, ['app/**', 'pyproject.toml']);
    assert.equal(plan.info.commands.test.command, 'pytest');
    assert.deepEqual(plan.info.overlap, ['dev']);
    const report = await previewReport(plan);
    assert.match(report, /Existing git hooks on this machine \(.*pre-commit.*\)/);
    assert.match(report, /\.pre-commit-config\.yaml/);

    applyInit(plan);
    const claudeMd = readFileSync(join(root, 'CLAUDE.md'), 'utf8');
    assert.match(claudeMd, /^# Old project\n\nThe project's own rules\.\n\nThe project also has rules written for other AI tools: `AGENTS\.md`/);
    assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /^dist\/\n[\s\S]*\.harness\/halterx\.local/);
    assert.match(readFileSync(join(root, REQUEST_FILE), 'utf8'), /Same names as harness roles.*dev/);
    const config = JSON.parse(readFileSync(join(root, '.harness/config.json'), 'utf8'));
    assert.equal(config.commands.test, 'pytest');
    assert.deepEqual(config.edit_permissions.dev.slice(0, 2), ['app/**', 'pyproject.toml']);
    assert.equal(JSON.parse(readFileSync(join(root, VERSION_STAMP), 'utf8')).claude_md, 'merged');

    const { exitCode, items } = await setup({ root, userSettings: {}, profileDir: join(root, 'no-profile') });
    assert.equal(exitCode, 0, items.map((i) => `${i.status} ${i.text}`).join('\n'));
    assert.ok(items.some((i) => i.status === 'warn' && /T10 \.claude\/agents\/dev\.md/.test(i.text)), 'T10 warns about the dev agent');
    assert.ok(items.some((i) => i.status === 'warn' && /does not trust this folder yet/.test(i.text)), 'a profile that has not trusted the folder: a warning');
    assert.equal(git(root, 'config', 'core.hooksPath'), '.githooks');

    // pytest is not installed here: the project's test command belongs to the full gate, not to commits
    git(root, 'checkout', '-q', '-b', 'config/harness-init');
    git(root, 'add', '-A');
    const ok = tryGit(root, 'commit', '-q', '-m', 'Install HalterX');
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    assert.equal(readFileSync(join(root, '.git/old-pre-commit.log'), 'utf8'), 'ran\n', 'the old pre-commit hook ran');

    // Every commit carries an Agent line (K8); a person signs "Agent: human" (HalterX name, read by K8 as Halter's "nguoi")
    writeFileSync(join(root, 'notes.txt'), 'notes\n');
    git(root, 'add', 'notes.txt');
    const unsigned = tryGit(root, 'commit', '-q', '-m', 'notes');
    assert.notEqual(unsigned.status, 0, 'a commit without an Agent line is refused');
    const human = tryGit(root, 'commit', '-q', '-m', 'notes', '-m', 'Agent: human');
    assert.equal(human.status, 0, human.stderr + human.stdout);

    writeFileSync(join(root, '.git/fail-old'), '');
    writeFileSync(join(root, 'app/more.py'), 'x = 1\n');
    git(root, 'add', 'app/more.py');
    const blocked = tryGit(root, 'commit', '-q', '-m', 'more');
    assert.notEqual(blocked.status, 0, 'a failing old hook must block the commit');
    if (hasLfs) assert.match(readFileSync(join(root, '.githooks/pre-push'), 'utf8'), /exec "\$old"/);
  } finally {
    cleanTemp(root);
  }
});

test('A14-7: setup reports a clone whose pre-commit does not call the gate; the launcher says it is not linked', async () => {
  const root = repo('unlinked');
  try {
    applyInit(planInit({ root, group: GROUP }));
    writeFileSync(join(root, '.githooks/pre-commit'), '#!/bin/sh\n# File generated by pre-commit\nexit 0\n');
    const { exitCode, items } = await setup({ root, userSettings: {} });
    assert.equal(exitCode, 1);
    assert.ok(items.some((i) => i.status === 'fail' && /pre-commit does not call the gate/.test(i.text)));
    const status = spawnSync(process.execPath, [join(root, '.harness/run.mjs'), 'link-status'], { encoding: 'utf8', env: { ...process.env, HALTERX_HOME: '' } });
    assert.equal(status.status, 1);
    assert.match(status.stdout, /pre-commit .* does not call the gate/);
    const hook = spawnSync(process.execPath, [join(root, '.harness/run.mjs'), 'link-status', '--hook'], { encoding: 'utf8' });
    assert.equal(hook.status, 0);
    assert.match(JSON.parse(hook.stdout).hookSpecificOutput.additionalContext, /\/harness:setup/);
  } finally {
    cleanTemp(root);
  }
});

test('A14-1: setup warns about hooks committed without the executable bit, and only then', async () => {
  const root = repo('hook-mode');
  try {
    const report = doneReport(planInit({ root, group: GROUP }), { created: ['.githooks/pre-commit'], merged: [], hooksStaged: false });
    assert.match(report, /Could not stage the git hooks: run git add --chmod=\+x \.githooks/);
    const plan = planInit({ root, group: GROUP });
    assert.match(doneReport(plan, applyInit(plan)), /already staged with the executable bit/);
    const modeWarnings = async () =>
      (await setup({ root, userSettings: {}, profileDir: join(root, 'no-profile') })).items.filter((i) => /without the executable bit/.test(i.text));
    assert.deepEqual(await modeWarnings(), [], 'hooks staged by init: no warning');
    git(root, 'update-index', '--chmod=-x', '.githooks/pre-commit', '.githooks/commit-msg');
    const [warning, ...more] = await modeWarnings();
    assert.equal(more.length, 0);
    assert.equal(warning.status, 'warn');
    assert.match(warning.text, /^2 git hook files .*\(\.githooks\/commit-msg, \.githooks\/pre-commit\)/);
    assert.match(warning.fix, /git add --chmod=\+x \.githooks; git commit/);
  } finally {
    cleanTemp(root);
  }
});

test('setup: local hooks replace older harness hooks and keep the person\'s own', () => {
  const merged = localSettings({
    permissions: { allow: ['Bash(ls:*)'] },
    hooks: {
      PreToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "D:/old/halter/core/hooks/chan-lenh.mjs"' }] },
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-own-hook' }] },
      ],
      SessionStart: [{ hooks: [{ type: 'command', command: 'node .harness/chay.mjs halter hooks/ghi-ho-so-claude.mjs' }] }],
    },
  });
  assert.deepEqual(merged.permissions, { allow: ['Bash(ls:*)'] });
  const commands = merged.hooks.PreToolUse.flatMap((h) => h.hooks.map((x) => x.command));
  assert.deepEqual(commands, ['my-own-hook', GUARD_COMMAND]);
  assert.equal(merged.hooks.PreToolUse[1].matcher.split('|').includes('Agent'), true);
  assert.equal(merged.hooks.SessionStart.length, 1);
  assert.deepEqual(localSettings(merged), merged);
});

test('A14-2: HalterX on this machine must be the pinned version and tag', () => {
  const halterx = repo('halterx', { 'plugin/.claude-plugin/plugin.json': '{"name":"harness","version":"0.2.0"}\n' });
  try {
    const pin = (version) => versionItems({ harness: { version } }, { halterx });
    const [mismatch] = pin('0.1.0');
    assert.equal(mismatch.status, 'fail');
    assert.match(mismatch.text, /pins HalterX 0\.1\.0; this machine has 0\.2\.0/);
    assert.match(mismatch.fix, /git checkout v0\.1\.0; node scripts\/install-plugin\.mjs/);
    assert.equal(pin('0.2.0')[0].status, 'warn', 'right version, no tag');
    git(halterx, 'add', '-A');
    git(halterx, 'commit', '-q', '-m', 'v0.2.0');
    git(halterx, 'tag', 'v0.2.0');
    assert.equal(pin('0.2.0')[0].status, 'ok');
    assert.equal(versionItems({}, { halterx })[0].status, 'fail', 'no pin');
  } finally {
    cleanTemp(halterx);
  }
});

test('setup: plugins and personal settings that fight the harness', () => {
  const root = repo('plugins', {
    '.claude/settings.json': JSON.stringify({ enabledPlugins: { 'harness@halterx': true, 'harness@halter': false } }),
  });
  try {
    assert.deepEqual(pluginItems(root, {}).map((i) => i.status), ['ok']);
    const other = pluginItems(root, { enabledPlugins: { 'harness@someone': true, 'harness@halter': true } });
    assert.deepEqual(other.map((i) => i.status), ['ok', 'warn']);
    assert.match(other[1].text, /harness@someone/);
    writeFileSync(join(root, '.claude/settings.json'), '{}');
    assert.equal(pluginItems(root, {})[0].status, 'fail');

    git(root, 'config', 'alias.ci', 'commit --no-verify');
    const user = {
      permissions: { defaultMode: 'bypassPermissions' },
      hooks: { Stop: [{ hooks: [{ type: 'command', command: 'git add -A && git commit -m wip && git push' }] }] },
    };
    const personal = personalItems(readGitConfig(root), user);
    assert.equal(personal.filter((i) => i.status === 'warn').length, 3, personal.map((i) => i.text).join('\n'));
    git(root, 'config', '--unset', 'alias.ci');
    assert.deepEqual(personalItems(readGitConfig(root), {}).map((i) => i.status), ['ok']);
  } finally {
    cleanTemp(root);
  }
});

test('setup: a project hooksPath other than .githooks is not overwritten', () => {
  const root = repo('hookspath');
  try {
    git(root, 'config', 'core.hooksPath', '.husky');
    const r = linkClone(root, { config: readGitConfig(root) });
    assert.match(r.error, /\.husky/);
    assert.equal(git(root, 'config', 'core.hooksPath'), '.husky');
    assert.ok(existsSync(join(root, '.harness/halterx.local')));
  } finally {
    cleanTemp(root);
  }
});

test('1f-a: init writes .gitlab-ci.yml including HalterX at the pinned tag; an existing one is kept and the block printed', () => {
  const version = halterxVersion();
  const fresh = repo('ci-new');
  const other = repo('ci-old', { '.gitlab-ci.yml': 'build:\n  script: make\n' });
  const bare = repo('ci-bare');
  try {
    const plan = planInit({ root: fresh, group: GROUP, ciProject: 'acme/halterx' });
    const ci = plan.files[CI_FILE];
    assert.equal(ci.action, 'create');
    assert.match(ci.content, new RegExp(`HALTERX_IMAGE: "\\$CI_REGISTRY/acme/halterx:v${version.replace(/\./g, '\\.')}"`));
    assert.match(ci.content, /- project: "acme\/halterx"\n {4}ref: "v[\d.]+"\n {4}file: "\/ci\/project\.gitlab-ci\.yml"/);
    assert.ok(ci.content.includes(`ref: "v${version}"`));
    assert.equal(JSON.parse(plan.files[VERSION_STAMP].content).files[CI_FILE], fingerprint(ci.content), 'stamped for /harness:upgrade');
    const report = doneReport(plan, applyInit(plan));
    assert.doesNotMatch(report, new RegExp(CI_PLACEHOLDER));
    assert.match(report, /GitLab settings \(image, Pipelines must succeed, protected branches\): docs\/guide\/gitlab\.md in the HalterX repo\. Then check them with \/harness:platform-check\./);

    const kept = planInit({ root: other, group: GROUP, ciProject: 'acme/halterx' });
    assert.equal(kept.files[CI_FILE].action, 'keep', 'the project\'s own pipeline is never overwritten');
    const keptReport = doneReport(kept, applyInit(kept));
    assert.match(keptReport, /\.gitlab-ci\.yml was kept as it is/);
    assert.match(keptReport, /# halterx:begin[\s\S]*file: "\/ci\/project\.gitlab-ci\.yml"\n# halterx:end/);
    assert.equal(readFileSync(join(other, '.gitlab-ci.yml'), 'utf8'), 'build:\n  script: make\n');

    const placeholder = planInit({ root: bare, group: GROUP });
    assert.match(placeholder.files[CI_FILE].content, new RegExp(`project: "${CI_PLACEHOLDER}"`));
    assert.match(doneReport(placeholder, applyInit(placeholder)), /replace it \(twice\) with the path of the HalterX repo/);
  } finally {
    for (const root of [fresh, other, bare]) cleanTemp(root);
  }
});

test('N2: the platform of init: --platform, else the origin remote, else GitLab; an unknown name stops init', () => {
  assert.deepEqual(choosePlatform('github', 'https://gitlab.com/acme/app.git'), { platform: 'github', source: 'flag' });
  assert.deepEqual(choosePlatform(null, 'git@github.com:acme/app.git'), { platform: 'github', source: 'remote' });
  assert.deepEqual(choosePlatform(null, 'https://github.com/acme/app'), { platform: 'github', source: 'remote' });
  assert.deepEqual(choosePlatform(null, 'https://gitlab.example.com/team/app.git'), { platform: 'gitlab', source: 'remote' });
  assert.deepEqual(choosePlatform(null, 'https://git.example.org/team/app.git'), { platform: 'gitlab', source: 'default' });
  assert.deepEqual(choosePlatform(null, null), { platform: 'gitlab', source: 'default' });
  assert.equal(choosePlatform('bitbucket', null).error, 'bitbucket');

  const root = repo('platform');
  try {
    git(root, 'remote', 'add', 'origin', 'git@github.com:acme/app.git');
    const plan = planInit({ root, group: GROUP });
    assert.equal(plan.info.platform, 'github');
    assert.ok(CI_FILES.github in plan.files && !(CI_FILE in plan.files), 'one CI file, the platform\'s');
    assert.match(planInit({ root, group: GROUP, platform: 'bitbucket' }).blockers.join('\n'), /--platform "bitbucket" is not known: use one of gitlab, github/);
    assert.match(planInit({ root, group: null }).blockers.join('\n'), /the GitHub team name pattern/);
    assert.match(planInit({ root, group: null, platform: 'gitlab' }).blockers.join('\n'), /the GitLab group name pattern/);
  } finally {
    cleanTemp(root);
  }
});

test('N2: init --platform github writes a workflow calling HalterX at the pinned tag, in GitHub words; the gate is green', async () => {
  const version = halterxVersion();
  const fresh = repo('gh-new');
  const other = repo('gh-old', { '.github/workflows/halterx.yml': 'name: mine\n' });
  const bare = repo('gh-bare');
  const file = CI_FILES.github;
  try {
    git(fresh, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    const plan = planInit({ root: fresh, group: GROUP, platform: 'github', ciProject: 'Acme/halterx' });
    const ci = plan.files[file];
    assert.equal(ci.action, 'create');
    assert.ok(ci.content.includes(`uses: Acme/halterx/.github/workflows/halterx.yml@v${version}\n`), ci.content);
    assert.ok(ci.content.includes(`image: ghcr.io/acme/halterx:v${version}\n`), 'image names are lower case');
    assert.match(ci.content, /^ {2}pull_request:\n {2}push:\n {4}branches: \[trunk\]\n {2}schedule:\n/m, 'main job on the remote\'s default branch');
    assert.doesNotMatch(ci.content, /\{\{/);
    assert.equal(JSON.parse(plan.files[VERSION_STAMP].content).files[file], fingerprint(ci.content), 'stamped for /harness:upgrade');
    assert.equal(JSON.parse(plan.files['.harness/config.json'].content).platform, 'github');
    assert.match(plan.files['CLAUDE.md'].content, /--full` before opening a pull request\./);
    const preview = await previewReport(plan);
    assert.match(preview, /Platform: GitHub \(--platform\)/);
    assert.match(preview, /runs the "main" job on pushes to trunk/);
    const report = doneReport(plan, applyInit(plan));
    assert.match(report, /open a pull request/);
    assert.doesNotMatch(report, /merge request|\bMR\b|GitLab|\.gitlab-ci/);
    assert.match(report, /GitHub settings \(.*required status check "gate".*\): docs\/guide\/github\.md in the HalterX repo/);
    const gate = await runChecks({ root: fresh, mode: 'full' });
    assert.equal(gate.exitCode, 0, gate.text);

    const kept = planInit({ root: other, group: GROUP, platform: 'github', ciProject: 'acme/halterx' });
    assert.equal(kept.files[file].action, 'keep');
    const keptReport = doneReport(kept, applyInit(kept));
    assert.match(keptReport, /\.github\/workflows\/halterx\.yml was kept as it is/);
    assert.ok(keptReport.includes(`uses: acme/halterx/.github/workflows/halterx.yml@v${version}`), 'prints the whole workflow');
    assert.equal(readFileSync(join(other, file), 'utf8'), 'name: mine\n');

    const placeholder = planInit({ root: bare, group: GROUP, platform: 'github' });
    assert.ok(placeholder.files[file].content.includes(`uses: ${CI_PLACEHOLDER}/.github/workflows/halterx.yml@v${version}`));
    assert.ok(placeholder.files[file].content.includes(`image: ghcr.io/${CI_PLACEHOLDER}:v${version}`));
    assert.match(placeholder.files[file].content, /branches: \[main\]/, 'main when the remote does not tell');
    assert.match(doneReport(placeholder, applyInit(placeholder)), /replace it \(twice\) with the path of the HalterX repo on GitHub before the first workflow run/);
  } finally {
    for (const root of [fresh, other, bare]) cleanTemp(root);
  }
});

test('setup: the Claude profile of the agent runner trusts the folder, or a warning says the tab would wait', () => {
  const base = mkdtempSync(join(tmpdir(), 'halterx-trust-setup-'));
  try {
    const root = join(base, 'calc');
    const profile = join(base, 'profile');
    mkdirSync(root);
    mkdirSync(profile);
    const [untrusted] = trustItems(root, profile, { home: base });
    assert.equal(untrusted.status, 'warn');
    assert.match(untrusted.fix, /Yes, proceed/);
    writeFileSync(join(profile, '.claude.json'), JSON.stringify({ projects: { [root.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true } } }));
    assert.equal(trustItems(root, profile, { home: base })[0].status, 'ok');
    writeFileSync(join(profile, '.claude.json'), 'not json');
    assert.deepEqual(trustItems(root, profile, { home: base }), [], 'an unreadable config file: no line rather than a wrong one');
  } finally {
    cleanTemp(base);
  }
});
