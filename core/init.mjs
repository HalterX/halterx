#!/usr/bin/env node
// /harness:init: installs HalterX's project layer into a product repo (spec 6.3, 6.9). Run by SM, in the product repo:
//
//   node <HalterX>/core/cli.mjs init --group "@group/abc-{role}" [--platform gitlab|github] [--ci-project <owner>/halterx]
//                                    [--preview] [--name N] [--description D] [--root DIR]
//
// --platform: where the project lives (DEC 0008). Left out, it is read from the origin remote (github.com, a host named
// gitlab…), else GitLab. It is written to .harness/config.json and picks the CI file and the words of the messages.
//
// --preview writes nothing and prints what it would do (C1-9 of Halter): files, old git hooks, guessed commands, the
// project's own AI rules and Claude Code agents, CI, proposed code zone, CLAUDE.md length, K1 and K3 on the repo as it is.
//
// What it writes (never overwriting a file; CLAUDE.md, .gitignore, .gitattributes and .claude/settings.json are merged):
//   - templates/project/: the launcher .harness/run.mjs, .claude/settings.json, .gitignore, .gitattributes;
//   - CLAUDE.md: a new one, or the harness block (between halterx:begin and halterx:end) appended to the project's own, with
//     a pointer line above it to rule files for other AI tools (AGENTS.md, .cursorrules…);
//   - .harness/config.json (English keys): pinned HalterX version, platform, agent zones (edit_permissions), person zones
//     (role_zones), codeowners.group from --group, commands.test guessed from the project;
//   - .harness/team.json with the SM only (the git user of this machine), CODEOWNERS generated from both;
//   - .githooks/: pre-commit and commit-msg run this machine's old hook of the same name, then the gate; every other common
//     hook (and every other old hook) gets a forwarding file, since git stops reading .git/hooks/ once core.hooksPath is set;
//   - the CI file: the HalterX jobs taken from the HalterX repo (--ci-project, its path on the platform) at the pinned tag.
//     GitLab: .gitlab-ci.yml, the include between halterx:begin and halterx:end. GitHub: .github/workflows/halterx.yml, a
//     workflow of its own calling HalterX's reusable workflow. A project that has the file already keeps it: init prints
//     the HalterX part to add;
//   - .harness/version.json: the HalterX version, the pinned Halter commit and the fingerprint of each file the harness wrote
//     whole (the CLAUDE.md block alone when merged), for /harness:upgrade;
//   - docs/requests/R-000-existing-ai-rules.md: a draft request listing the project's own AI rules and tools, if any.
// It stops before writing anything when: the folder is not a git repo, the harness is already installed, the project sets
// its own core.hooksPath, the merged CLAUDE.md is too long, --group is missing, or git has no user.email.
// It does not link this machine (that is /harness:setup) and does not commit: SM commits on a config/ branch and opens a
// change request.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODEOWNERS_FILE, generateCodeowners } from './codeowners.mjs';
import {
  FORWARDED_HOOKS,
  HALTERX_ROOT,
  HARNESS_ROLES,
  existingAiRules,
  existingCodeZone,
  fingerprint,
  guessCommands,
  hasExistingWork,
  mergeClaudeSettings,
  oldHooks,
  previewChecks,
} from './lib/halter.mjs';
import { t } from './lib/i18n.mjs';
import { parseTeam, TEAM_FILE } from './lib/team.mjs';
import { halterCommit, halterxVersion } from './lib/version.mjs';
import { DEFAULT_PLATFORM, PLATFORM_NAMES, platformOfRemote, wordsOf } from './platform/index.mjs';

const TEMPLATE_DIR = join(HALTERX_ROOT, 'templates', 'project');
const k = (key, params) => t('init', key, params);
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;
const readTemplate = (rel) => readFileSync(join(TEMPLATE_DIR, rel), 'utf8').replace(/\r\n/g, '\n');

export const CONFIG_FILE = '.harness/config.json';
export const VERSION_STAMP = '.harness/version.json';
export const REQUEST_FILE = 'docs/requests/R-000-existing-ai-rules.md';
/** The project's CI file on each platform; its template has the same path under templates/project/. */
export const CI_FILES = Object.freeze({ gitlab: '.gitlab-ci.yml', github: '.github/workflows/halterx.yml' });
export const CI_FILE = CI_FILES.gitlab;
/** --ci-project left out: the path to fill in before the first CI run. */
export const CI_PLACEHOLDER = 'CHANGE-ME/halterx';
const CI_BEGIN = '# halterx:begin';
const CI_END = '# halterx:end';
export const GATE_HOOKS = ['pre-commit', 'commit-msg'];
export const BLOCK_BEGIN = '<!-- halterx:begin';
export const BLOCK_END = '<!-- halterx:end -->';
const BLOCK_SPLIT = '<!-- halterx:block -->';
const CLAUDE_MD_MAX = { lines: 100, bytes: 8000 };
/** Files fingerprinted in the version stamp besides the CLAUDE.md block. */
const STAMPED = /^(\.harness\/run\.mjs|\.githooks\/.+|\.claude\/settings\.json|\.gitlab-ci\.yml|\.github\/workflows\/halterx\.yml)$/;
/** Empty folders of the layout (spec 6.3), kept with .gitkeep. */
export const LAYOUT_DIRS = ['docs/requests', 'docs/prd', 'docs/decisions', 'tests/acceptance', '.harness/work-items', '.harness/sprints'];
/** Files at the project root that are not code, even when an existing project has them (besides Halter's list). */
const NOT_CODE = new Set(['CODEOWNERS', 'tests/acceptance/**']);
/** Dev's code zone in a new project, or in an existing one that has no code yet. */
export const NEW_CODE_ZONE = ['src/**', 'tests/unit/**', 'package.json', 'package-lock.json'];

// ---------- what to write ----------

/** Agent zones (K8), English paths. Every role may write proposals into its work item (rule 2 of the CLAUDE.md block). */
export function editPermissions(codeZone) {
  const shared = ['.harness/work-items/*/proposals/**', '.harness/work-items/*/events.jsonl'];
  const zones = {
    pm: ['docs/requests/**', '.harness/sprints/**', '.harness/costs.jsonl'],
    ba: ['docs/prd/**'],
    architect: ['docs/architecture.md', 'docs/spike/**', ...codeZone],
    dev: [...codeZone],
    qa: ['tests/acceptance/**', '.harness/work-items/*/evidence/**', '.harness/work-items/*/manifest.json'],
    reviewer: ['.harness/work-items/*/grading.json'],
    retro: ['.harness/lessons.jsonl', 'docs/decisions/**', 'docs/taste-profile.md'],
  };
  return Object.fromEntries(Object.entries(zones).map(([role, z]) => [role, [...z, ...shared]]));
}

/** Person zones (T8, CODEOWNERS): general zones first, the last matching zone decides (spec 6.3). */
export function roleZones(codeZone) {
  const config = ['sm', 'tech-lead'];
  return [
    ...codeZone.map((path) => ({ path, write: ['dev', 'tech-lead'], approve: [] })),
    { path: 'docs/requests/**', write: ['po', 'pm', 'ba'], approve: ['po'] },
    { path: 'docs/prd/**', write: ['ba'], approve: ['po', 'ba'] },
    { path: 'tests/acceptance/**', write: ['qa'], approve: ['qa'] },
    { path: '.githooks/**', write: config, approve: config },
    { path: '.claude/settings.json', write: config, approve: config },
    { path: '.harness/run.mjs', write: config, approve: config },
    { path: TEAM_FILE, write: ['sm', 'po'], approve: ['sm', 'po'] },
    { path: CONFIG_FILE, write: config, approve: config },
  ];
}

export function projectConfig({ version, platform = DEFAULT_PLATFORM, group, codeZone, testCommand, existing }) {
  return {
    harness: { version },
    platform,
    ignore: ['node_modules/**', 'dist/**', 'out/**', ...(existing ? ['build/**', 'coverage/**', 'vendor/**'] : [])],
    commands: { lint: '', typecheck: '', test: testCommand ?? '', test_fast: '' },
    test_files: ['tests/**', 'test/**', '**/__tests__/**', '**/*.test.*', '**/*.spec.*'],
    append_only: ['.harness/lessons.jsonl', '.harness/costs.jsonl', 'docs/decisions/**', '.harness/work-items/*/events.jsonl'],
    high_risk: [CONFIG_FILE, TEAM_FILE],
    edit_permissions: editPermissions(codeZone),
    role_zones: roleZones(codeZone),
    codeowners: { group },
    agent_run: { mode: 'terminal', code_mode: true, auto_close_seconds: 300, auto_close_done_seconds: 20, parallel: 'on-approval' },
  };
}

export const teamSkeleton = (email) => ({ members: [{ id: 'sm-1', roles: ['sm'], git_email: [email] }], wip_per_person: { default: 4 } });

/** The git hooks of .githooks/: the gate hooks run the old hook first; the others only forward to it. */
export function hookFiles(old = []) {
  const file = (...lines) => `${['#!/bin/sh', ...lines].join('\n')}\n`;
  const runOld = (name, last) => [
    `old="$(git rev-parse --git-common-dir)/hooks/${name}"`,
    last ? 'if [ -x "$old" ]; then exec "$old" "$@"; fi' : 'if [ -x "$old" ]; then "$old" "$@" || exit 1; fi',
  ];
  const out = {
    '.githooks/pre-commit': file(
      '# HalterX: the project\'s old pre-commit hook on this machine (if any), then the fast gate. A failure blocks the commit.',
      ...runOld('pre-commit'),
      'node .harness/run.mjs gate --fast || exit 1',
    ),
    '.githooks/commit-msg': file(
      '# HalterX: the project\'s old commit-msg hook on this machine (if any), then the checks that read the message.',
      ...runOld('commit-msg'),
      'node .harness/run.mjs gate --commit-msg "$1" || exit 1',
    ),
  };
  const names = [...new Set([...FORWARDED_HOOKS, ...old.filter((h) => !GATE_HOOKS.includes(h) && /^[a-z0-9-]+$/.test(h))])];
  for (const h of names) out[`.githooks/${h}`] = file('# HalterX: git reads .githooks/ only (core.hooksPath), so this forwards to the old hook of this machine.', ...runOld(h, true));
  return out;
}

/** The harness block of CLAUDE.md, between its markers. */
export function harnessBlock(template) {
  const body = template.slice(template.indexOf(BLOCK_SPLIT) + BLOCK_SPLIT.length).trim();
  return [`${BLOCK_BEGIN} (${k('markerNote')}) -->`, body, BLOCK_END].join('\n');
}

const withPointer = (pointer) => (pointer ? `${pointer}\n\n` : '');
export const newClaudeMd = (template, pointer = '') => `${template.slice(0, template.indexOf(BLOCK_SPLIT))}${withPointer(pointer)}${harnessBlock(template)}\n`;
export const mergeClaudeMd = (old, template, pointer = '') =>
  old.includes(BLOCK_BEGIN) ? old : `${old.replace(/\s+$/, '')}\n\n${withPointer(pointer)}${harnessBlock(template)}\n`;

/** An existing line file (.gitignore, .gitattributes) plus the template lines it lacks, under one comment line. */
export function mergeLines(old, template) {
  const have = new Set(old.split(/\r?\n/).map((l) => l.trim()));
  const missing = template.split('\n').filter((l) => l.trim() && !l.startsWith('#') && !have.has(l.trim()));
  return missing.length ? `${old.replace(/\s+$/, '')}\n\n${k('mergedHeader')}\n${missing.join('\n')}\n` : old;
}

function mergeSettings(old, template) {
  const merged = mergeClaudeSettings(JSON.parse(old), JSON.parse(template));
  merged.enabledPlugins = { ...(merged.enabledPlugins ?? {}), ...JSON.parse(template).enabledPlugins };
  return json(merged);
}

const MERGERS = {
  'CLAUDE.md': (old, ctx) => mergeClaudeMd(old, ctx.claudeTemplate, ctx.pointer),
  '.gitignore': (old, ctx) => mergeLines(old, ctx.templates['.gitignore']),
  '.gitattributes': (old, ctx) => mergeLines(old, ctx.templates['.gitattributes']),
  '.claude/settings.json': (old, ctx) => mergeSettings(old, ctx.templates['.claude/settings.json']),
};

/** The HalterX part of a CI file: from halterx:begin to halterx:end (GitLab), the whole file when it has no markers (GitHub). */
export function ciBlock(ciText) {
  const from = ciText.indexOf(CI_BEGIN);
  const to = ciText.indexOf(CI_END);
  if (from < 0 || to < 0) return ciText;
  return ciText.slice(from, ciText.indexOf('\n', to) + 1);
}

/** The project's CI file from its platform's template, HalterX taken from ciProject at version. */
export function ciFileText(platform, { ciProject, version, defaultBranch = 'main' }) {
  const project = ciProject ?? CI_PLACEHOLDER;
  return readTemplate(CI_FILES[platform])
    .replaceAll('{{HALTERX_PROJECT}}', project)
    .replaceAll('{{HALTERX_REPO}}', project)
    // Container registries take lower-case names only (ghcr.io/<owner>/halterx); the placeholder stays as it is, to be seen.
    .replaceAll('{{HALTERX_IMAGE_REPO}}', ciProject ? ciProject.toLowerCase() : CI_PLACEHOLDER)
    .replaceAll('{{DEFAULT_BRANCH}}', defaultBranch)
    .replaceAll('{{VERSION}}', version);
}

/**
 * The platform of the project: { platform, source: 'flag' | 'remote' | 'default', error }. error: an unknown --platform.
 */
export function choosePlatform(flag, remoteUrl) {
  if (flag) return PLATFORM_NAMES.includes(flag) ? { platform: flag, source: 'flag' } : { platform: DEFAULT_PLATFORM, source: 'flag', error: flag };
  const fromRemote = platformOfRemote(remoteUrl);
  return fromRemote ? { platform: fromRemote, source: 'remote' } : { platform: DEFAULT_PLATFORM, source: 'default' };
}

/** The words of a platform for init's messages; t() would take the platform of this process, not the project's. */
const wordsParams = (platform) => {
  const w = wordsOf(platform);
  return { platform: w.platform, cr: w.cr, changeRequest: w.changeRequest, ownersGroup: w.ownersGroup, ciRun: w.ciRun, ciGuide: w.ciGuide, ciSettings: w.ciSettings };
};
/** A message of init in the words of the project's platform. */
export const say = (platform, key, params) => k(key, { ...wordsParams(platform), ...params });

/** The draft request listing the project's own AI rules and tools; null when there is nothing. */
export function requestDraft(found, overlap, date) {
  const code = (list) => list.map((x) => `\`${x}\``).join(', ');
  const lines = [];
  if (found.ruleFiles.length) lines.push(k('request.ruleFiles', { files: code(found.ruleFiles) }));
  if (found.claude.agents.length) lines.push(k('request.agents', { items: found.claude.agents.join(', ') }));
  if (overlap.length) lines.push(k('request.agentsOverlap', { items: overlap.join(', ') }));
  if (found.claude.commands.length) lines.push(k('request.commands', { items: found.claude.commands.join(', ') }));
  if (found.claude.skills.length) lines.push(k('request.skills', { items: found.claude.skills.join(', ') }));
  if (found.hookManagers.length) lines.push(k('request.hookManagers', { files: code(found.hookManagers) }));
  if (found.ci.length) lines.push(k('request.ci', { files: code(found.ci) }));
  if (!lines.length) return null;
  const head = ['title', 'want', 'forWhom', 'doneWhen'].map((x) => k(`request.${x}`));
  return `${[...head, '', k('request.found', { date }), ...lines, '', k('request.how')].join('\n')}\n`;
}

/** Project agents and commands named like a harness role (T10 warns about them too). */
export const roleOverlap = (found) =>
  [...found.claude.agents, ...found.claude.commands.map((c) => c.replace(/\.md$/, ''))].filter((n) => HARNESS_ROLES.includes(n.toLowerCase()));

// ---------- plan, then write ----------

const git = (root, args) => {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Everything init would do, writing nothing. Returns { root, existing, files: { rel: { action, content } }, blockers,
 * info }. action: 'create' | 'merge' | 'keep'.
 */
export function planInit({
  root,
  group = null,
  platform: platformFlag = null,
  ciProject = null,
  name = null,
  description = null,
  date = today(),
  halterx = HALTERX_ROOT,
}) {
  root = resolve(root);
  const blockers = [];
  const isGit = git(root, ['rev-parse', '--git-dir']) !== null;
  const chosen = choosePlatform(platformFlag, isGit ? git(root, ['remote', 'get-url', 'origin']) : null);
  const { platform } = chosen;
  const msg = (key, params) => say(platform, key, params);
  if (resolve(halterx) === root) blockers.push(msg('blocker.onHalterx'));
  if (!isGit) blockers.push(msg('blocker.notGit', { root }));
  if (chosen.error) blockers.push(msg('blocker.badPlatform', { value: chosen.error, names: PLATFORM_NAMES.join(', ') }));
  if (existsSync(join(root, CONFIG_FILE))) blockers.push(msg('blocker.installed'));
  const hooksPath = isGit ? git(root, ['config', '--get', 'core.hooksPath']) : null;
  if (hooksPath && hooksPath.replace(/\/$/, '') !== '.githooks') blockers.push(msg('blocker.ownHooksPath', { hooksPath }));
  if (!group) blockers.push(msg('blocker.noGroup'));
  else if (!group.includes('{role}')) blockers.push(msg('blocker.badGroup', { group }));
  const email = isGit ? git(root, ['config', 'user.email']) : null;
  if (isGit && !email) blockers.push(msg('blocker.noEmail'));
  // The branch the "main" job watches on GitHub: the remote's default branch, else main.
  const originHead = isGit ? git(root, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']) : null;
  const defaultBranch = originHead?.replace(/^origin\//, '') || 'main';

  const existing = existsSync(root) && hasExistingWork(root);
  const version = halterxVersion(halterx);
  const old = oldHooks(root);
  const commands = guessCommands(root);
  const found = existingAiRules(root);
  const overlap = roleOverlap(found);
  // An existing repo with docs only (README.md…) has no code folder yet: Dev gets the new-project zone, never an empty one.
  const found0 = existing ? existingCodeZone(root).filter((z) => !NOT_CODE.has(z)) : [];
  const codeZone = found0.length ? found0 : NEW_CODE_ZONE;
  const pointer = found.ruleFiles.length ? msg('pointer',{ files: found.ruleFiles.map((f) => `\`${f}\``).join(', '), request: REQUEST_FILE }) : '';
  const templates = Object.fromEntries(['.gitignore', '.gitattributes', '.claude/settings.json', '.harness/run.mjs'].map((r) => [r, readTemplate(r)]));
  const claudeTemplate = readTemplate('CLAUDE.md.template')
    .replaceAll('{{NAME}}', name ?? basename(root))
    .replaceAll('{{DESCRIPTION}}', description ?? msg('defaultDescription'))
    .replaceAll('{{VERSION}}', version)
    .replaceAll('{{DATE}}', date)
    .replaceAll('{{CHANGE_REQUEST}}', wordsOf(platform).changeRequest);
  const ciFile = CI_FILES[platform];
  const ciText = ciFileText(platform, { ciProject, version, defaultBranch });

  const config = projectConfig({ version, platform, group: group ?? '', codeZone, testCommand: commands.test?.command, existing });
  const team = teamSkeleton(email ?? '');
  const codeowners = group?.includes('{role}') ? generateCodeowners(config, parseTeam(json(team)).team).text : '';
  const wanted = {
    'CLAUDE.md': newClaudeMd(claudeTemplate, pointer),
    ...templates,
    [CONFIG_FILE]: json(config),
    [TEAM_FILE]: json(team),
    [CODEOWNERS_FILE]: codeowners,
    [ciFile]: ciText,
    ...hookFiles(old),
    '.harness/lessons.jsonl': '',
    '.harness/costs.jsonl': '',
    ...Object.fromEntries(LAYOUT_DIRS.map((d) => [`${d}/.gitkeep`, ''])),
  };
  const request = existing ? requestDraft(found, overlap, date) : null;
  if (request) wanted[REQUEST_FILE] = request;

  const ctx = { claudeTemplate, pointer, templates };
  const files = {};
  for (const [rel, content] of Object.entries(wanted)) {
    const path = join(root, rel);
    if (!existsSync(path)) files[rel] = { action: 'create', content };
    else {
      const current = readFileSync(path, 'utf8');
      const merged = MERGERS[rel] ? MERGERS[rel](current, ctx) : current;
      files[rel] = merged === current ? { action: 'keep' } : { action: 'merge', content: merged };
    }
  }
  const claudeMd = (files['CLAUDE.md'].content ?? readFileSync(join(root, 'CLAUDE.md'), 'utf8')).replace(/\n+$/, '');
  const claudeMdSize = { lines: claudeMd.split('\n').length, bytes: Buffer.byteLength(claudeMd, 'utf8') };
  if (claudeMdSize.lines > CLAUDE_MD_MAX.lines || claudeMdSize.bytes > CLAUDE_MD_MAX.bytes) blockers.push(msg('blocker.claudeMdTooLong', claudeMdSize));

  // Version stamp: fingerprints of the files an upgrade may replace whole when the project has not changed them (the
  // launcher, git hooks, .claude/settings.json if the harness created it) and of the CLAUDE.md block. Files the team owns
  // (config, team, CODEOWNERS) or that an upgrade merges line by line (.gitignore, .gitattributes) have none.
  const stamp = { halterx: version, halter_commit: halterCommit(halterx), installed: date, claude_md: files['CLAUDE.md'].action === 'create' ? 'new' : 'merged', files: {} };
  if (files['CLAUDE.md'].action !== 'keep') stamp.files['CLAUDE.md'] = fingerprint(harnessBlock(claudeTemplate));
  for (const [rel, f] of Object.entries(files)) {
    if (f.action === 'create' && STAMPED.test(rel)) stamp.files[rel] = fingerprint(f.content);
  }
  files[VERSION_STAMP] = { action: 'create', content: json(stamp) };

  const ci = { file: ciFile, project: ciProject, kept: files[ciFile].action === 'keep', block: ciBlock(ciText), defaultBranch };
  return {
    root,
    existing,
    files,
    blockers,
    info: { platform, platformSource: chosen.source, oldHooks: old, commands, found, overlap, codeZone, claudeMdSize, request: request ? REQUEST_FILE : null, ci },
  };
}

/**
 * Writes the plan. Throws when something blocks; returns { created, merged, hooksStaged }. The git hooks written are staged
 * with the executable bit (hooksStaged: true), so the commit of the project layer records 100755 even from Windows, where
 * git ignores file modes; otherwise Linux and Mac clones get hooks that cannot run. Nothing is committed.
 */
export function applyInit(plan) {
  if (plan.blockers.length) throw new Error(plan.blockers.join('\n'));
  const created = [];
  const merged = [];
  for (const [rel, f] of Object.entries(plan.files)) {
    if (f.action === 'keep') continue;
    const path = join(plan.root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, f.content, rel.startsWith('.githooks/') ? { mode: 0o755 } : undefined);
    (f.action === 'create' ? created : merged).push(rel);
  }
  const hooks = [...created, ...merged].filter((r) => r.startsWith('.githooks/'));
  const hooksStaged = !hooks.length || git(plan.root, ['add', '--chmod=+x', '--', ...hooks]) !== null;
  return { created, merged, hooksStaged };
}

// ---------- report ----------

const list = (files) => files.join(', ');

export async function previewReport(plan) {
  const { info, files } = plan;
  const k = (key, params) => say(info.platform, key, params);
  const by = (action) => Object.keys(files).filter((r) => files[r].action === action);
  const out = [k('preview.title', { root: plan.root }), k(plan.existing ? 'preview.kindExisting' : 'preview.kindNew')];
  out.push(k(`preview.platform.${info.platformSource}`));
  for (const action of ['create', 'merge', 'keep']) if (by(action).length) out.push(k(`preview.${action}`, { count: by(action).length, files: list(by(action)) }));
  out.push(info.oldHooks.length ? k('preview.oldHooks', { hooks: list(info.oldHooks) }) : k('preview.noOldHooks'));
  if (info.found.hookManagers.length) out.push(k('preview.hookManagers', { files: list(info.found.hookManagers) }));
  const test = info.commands.test;
  out.push(test ? k('preview.commandTest', test) : k('preview.noCommandTest'));
  for (const kind of ['lint', 'typecheck']) if (info.commands[kind]) out.push(k('preview.commandHint', { kind, ...info.commands[kind] }));
  if (info.found.ruleFiles.length) out.push(k('preview.aiRules', { files: list(info.found.ruleFiles) }));
  const assets = [...info.found.claude.agents, ...info.found.claude.commands, ...info.found.claude.skills];
  if (assets.length) out.push(k('preview.claudeAssets', { items: list(assets) }));
  if (info.overlap.length) out.push(k('preview.roleOverlap', { items: list(info.overlap) }));
  if (info.found.ci.length) out.push(k('preview.ci', { files: list(info.found.ci) }));
  if (info.ci.kept) out.push(k('preview.ciKept', { file: info.ci.file }));
  else if (!info.ci.project) out.push(k('preview.ciPlaceholder', { file: info.ci.file, placeholder: CI_PLACEHOLDER }));
  if (!info.ci.kept && info.platform === 'github') out.push(k('preview.ciBranch', { file: info.ci.file, branch: info.ci.defaultBranch }));
  if (info.request) out.push(k('preview.request', { file: info.request }));
  out.push(k('preview.codeZone', { zones: list(info.codeZone) }), k('preview.claudeMd', info.claudeMdSize));
  if (existsSync(plan.root)) {
    const found = await previewChecks(plan.root);
    if (found.length) out.push(k('preview.checksTitle'), ...found.map((f) => k('preview.checkLine', f)));
    else out.push(k('preview.checksClean'));
  }
  if (plan.blockers.length) out.push(k('preview.blockersTitle'), ...plan.blockers.map((b) => `- ${b}`));
  else out.push(k('preview.ready'));
  return out.join('\n');
}

export function doneReport(plan, { created, merged, hooksStaged = true }) {
  const k = (key, params) => say(plan.info.platform, key, params);
  const version = JSON.parse(plan.files[VERSION_STAMP].content).halterx;
  const out = [k('done.title', { version, root: plan.root }), k('done.created', { count: created.length, files: list(created) })];
  if (merged.length) out.push(k('done.merged', { count: merged.length, files: list(merged) }));
  if ([...created, ...merged].some((r) => r.startsWith('.githooks/'))) out.push(k(hooksStaged ? 'done.hooksStaged' : 'done.hooksNotStaged'));
  const toAdd = [...created, ...merged].filter((r) => !r.startsWith('.githooks/')).join(' ');
  out.push('', k('done.next'), k('done.step1'), k('done.step2'), k('done.step3'), k('done.step4', { files: toAdd }));
  const ci = plan.info.ci;
  if (ci.kept) out.push('', k('done.ciKept', { file: ci.file }), ci.block.replace(/\n$/, ''));
  else if (!ci.project) out.push('', k('done.ciPlaceholder', { file: ci.file, placeholder: CI_PLACEHOLDER }));
  out.push(k('done.ciGuide'));
  return out.join('\n');
}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    const plan = planInit({
      root: argValue(args, '--root') ?? process.cwd(),
      group: argValue(args, '--group'),
      platform: argValue(args, '--platform'),
      ciProject: argValue(args, '--ci-project'),
      name: argValue(args, '--name'),
      description: argValue(args, '--description'),
    });
    if (args.includes('--preview')) {
      console.log(await previewReport(plan));
      process.exit(plan.blockers.length ? 1 : 0);
    }
    if (plan.blockers.length) {
      console.error([k('preview.blockersTitle'), ...plan.blockers.map((b) => `- ${b}`), '', k('usage')].join('\n'));
      process.exit(1);
    }
    console.log(doneReport(plan, applyInit(plan)));
  } catch (e) {
    console.error(k('error', { message: e.message }));
    process.exit(2);
  }
}
