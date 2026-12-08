#!/usr/bin/env node
// /harness:setup: links this clone of a product repo to HalterX on this machine, then checks what a team machine needs
// (spec 6.9, step 4; A14-2, A14-7). Run in the product repo, again after a fresh clone or after moving HalterX:
//
//   node .harness/run.mjs setup            (the plugin's /harness:setup runs this)
//
// Links (nothing here is committed: .gitignore of the project layer):
//   - .harness/halterx.local: this HalterX; .harness/halter.local: <HalterX>/vendor/halter (Halter scripts look for it there);
//   - .claude/settings.local.json: the command-blocking hook (PreToolUse, subagent tools included) and Halter's profile hook
//     (SessionStart), both through the launcher; older harness hooks are replaced, other local settings kept;
//   - core.hooksPath = .githooks, and the hooks really call the gate (a pre-commit file alone proves nothing: pre-commit
//     framework and husky write one too).
// Checks, each ✓ fine, ! warning, ✗ must fix (exit code 1):
//   git email in team.json with a person's role; commit signing for the person and for the person's agent account
//   (git config halterx.agentSigningKey: the key the agent runner signs with); HalterX on this machine is the version and tag
//   the project pins; the committed .claude/settings.json turns harness@halterx on and harness@halter off; personal settings
//   that fight the harness (git aliases with --no-verify, personal Claude hooks that commit or push, bypass mode, another
//   enabled plugin named harness); the clone itself (remote, uncommitted changes, behind main); T10 (files out of place);
//   the Claude profile the agent runner will use trusts this folder (else an agent's tab waits at Claude Code's trust question).
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import projectLayout from './checks/project-layout.mjs';
import { folderTrust } from './lib/claude-trust.mjs';
import { createContext } from './lib/context.mjs';
import { HALTERX_ROOT, loadRunnerCore } from './lib/halter.mjs';
import { t } from './lib/i18n.mjs';
import { parseTeam, TEAM_FILE, whoIs } from './lib/team.mjs';
import { halterxVersion, pinnedVersion, tagOf } from './lib/version.mjs';
import { withProfileFile } from './runner/runs.mjs';

const k = (key, params) => t('setup', key, params);
const slash = (p) => p.replace(/\\/g, '/');
const readText = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);

export const GUARD_COMMAND = 'node .harness/run.mjs guard';
export const PROFILE_COMMAND = 'node .harness/run.mjs halter hooks/ghi-ho-so-claude.mjs';
export const GUARD_MATCHER = 'Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit|Agent|Task';
/** Hooks written by a harness before (this one, Halter's scaffolder or an older launcher): replaced on every setup. */
const HARNESS_HOOK = /\.harness\/(run|chay)\.mjs (guard|halter hooks\/ghi-ho-so-claude)|core\/hooks\/(chan-lenh|ghi-ho-so-claude)\.mjs/;
const HOOKS_DIR = '.githooks';
const GATE_CALLS = { 'pre-commit': '.harness/run.mjs gate', 'commit-msg': '.harness/run.mjs gate --commit-msg' };

function git(root, args) {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** Every git config entry with its scope: { local: Map, global: Map, effective: Map } (keys as git prints them, lower case). */
export function readGitConfig(root) {
  const out = { local: new Map(), global: new Map(), effective: new Map() };
  for (const line of (git(root, ['config', '--list', '--show-scope']) ?? '').split('\n')) {
    const m = /^(\w+)\t([^=]+)=(.*)$/.exec(line);
    if (!m) continue;
    const [, scope, key, value] = m;
    if (out[scope]) out[scope].set(key, value);
    out.effective.set(key, value);
  }
  return out;
}

// ---------- link ----------

/** The local Claude settings with the harness hooks of this machine (other settings and hooks kept). */
export function localSettings(current) {
  const hooks = { ...(current.hooks ?? {}) };
  for (const event of Object.keys(hooks)) {
    hooks[event] = (hooks[event] ?? []).filter((h) => !(h.hooks ?? []).some((x) => HARNESS_HOOK.test(slash(String(x.command)))));
    if (!hooks[event].length) delete hooks[event];
  }
  const add = (event, entry) => (hooks[event] = [...(hooks[event] ?? []), entry]);
  add('SessionStart', { hooks: [{ type: 'command', command: PROFILE_COMMAND }] });
  add('PreToolUse', { matcher: GUARD_MATCHER, hooks: [{ type: 'command', command: GUARD_COMMAND }] });
  return { ...current, hooks };
}

/** Writes the machine-specific files and sets core.hooksPath. Returns { changed: [rel], error? }. */
export function linkClone(root, { halterx = HALTERX_ROOT, config }) {
  const changed = [];
  const put = (rel, text) => {
    const path = join(root, rel);
    if (readText(path) === text) return;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    changed.push(rel);
  };
  put('.harness/halterx.local', `${slash(halterx)}\n`);
  put('.harness/halter.local', `${slash(join(halterx, 'vendor', 'halter'))}\n`);
  let current = {};
  const localFile = join(root, '.claude', 'settings.local.json');
  if (existsSync(localFile)) {
    try {
      current = JSON.parse(readFileSync(localFile, 'utf8'));
    } catch (e) {
      return { changed, error: k('badLocalSettings', { message: e.message }) };
    }
  }
  put('.claude/settings.local.json', `${JSON.stringify(localSettings(current), null, 2)}\n`);
  const hooksPath = config.local.get('core.hookspath');
  if (hooksPath && hooksPath.replace(/\/$/, '') !== HOOKS_DIR) return { changed, error: k('ownHooksPath', { hooksPath }) };
  if (!hooksPath) {
    git(root, ['config', 'core.hooksPath', HOOKS_DIR]);
    changed.push(`git config core.hooksPath ${HOOKS_DIR}`);
  }
  if (existsSync(join(root, HOOKS_DIR)) && process.platform !== 'win32') {
    for (const f of readdirSync(join(root, HOOKS_DIR))) chmodSync(join(root, HOOKS_DIR, f), 0o755);
  }
  return { changed };
}

// ---------- checks ----------

const ok = (text) => ({ status: 'ok', text });
const warn = (text, fix) => ({ status: 'warn', text, fix });
const fail = (text, fix) => ({ status: 'fail', text, fix });

/** The git hooks really call the gate (A14-7). */
export function hookItems(root) {
  return Object.entries(GATE_CALLS).map(([name, call]) => {
    const text = readText(join(root, HOOKS_DIR, name));
    if (text === null) return fail(k('hookMissing', { hook: `${HOOKS_DIR}/${name}` }), k('hookFix'));
    return text.includes(call) ? ok(k('hookCallsGate', { hook: `${HOOKS_DIR}/${name}` })) : fail(k('hookNoGate', { hook: `${HOOKS_DIR}/${name}` }), k('hookFix'));
  }).concat(hookModeItems(root));
}

/**
 * Hooks committed without the executable bit (100644, as git records them from Windows) cannot run on Linux and Mac:
 * there linkClone makes them executable, and every clone then shows them as changed files. Only a commit fixes that.
 */
export function hookModeItems(root) {
  const plain = (git(root, ['ls-files', '-s', '--', HOOKS_DIR]) ?? '')
    .split('\n')
    .map((line) => line.match(/^100644 \S+ \d+\t(.+)$/)?.[1])
    .filter(Boolean);
  return plain.length ? [warn(k('hookNotExecutable', { count: plain.length, files: plain.join(', ') }), k('hookNotExecutableFix'))] : [];
}

export function identityItems(root, config) {
  const email = config.effective.get('user.email');
  if (!email) return [fail(k('noEmail'), k('noEmailFix'))];
  const { team } = parseTeam(readText(join(root, TEAM_FILE)));
  if (!team) return [fail(k('noTeam', { file: TEAM_FILE }), k('noTeamFix'))];
  const who = whoIs(team, email);
  if (!who) return [fail(k('emailNotInTeam', { email }), k('emailNotInTeamFix', { file: TEAM_FILE }))];
  if (who.kind !== 'person') return [fail(k('emailNotPerson', { email, kind: who.kind }), k('emailNotPersonFix'))];
  const items = [ok(k('emailInTeam', { email, id: who.member.id, roles: who.member.roles.join(', ') }))];
  if (!who.member.agentGitEmail.length) items.push(warn(k('noAgentEmail', { id: who.member.id }), k('noAgentEmailFix', { file: TEAM_FILE })));
  return items;
}

export function signingItems(config) {
  const items = [];
  const signs = config.effective.get('commit.gpgsign') === 'true' && config.effective.get('user.signingkey');
  if (!signs) items.push(warn(k('noSigning'), k('noSigningFix')));
  else if (config.effective.get('gpg.format') !== 'ssh') items.push(warn(k('signingNotSsh'), k('noSigningFix')));
  else items.push(ok(k('signing')));
  const agentKey = config.effective.get('halterx.agentsigningkey');
  if (!agentKey) items.push(warn(k('noAgentKey'), k('noAgentKeyFix')));
  else if (!existsSync(agentKey.replace(/^~(?=[/\\])/, homedir()))) items.push(warn(k('agentKeyMissing', { path: agentKey }), k('noAgentKeyFix')));
  else items.push(ok(k('agentKey', { path: agentKey })));
  return items;
}

/** HalterX on this machine is the version and tag the project pins (A14-2). */
export function versionItems(projectConfig, { halterx = HALTERX_ROOT } = {}) {
  const pinned = pinnedVersion(projectConfig);
  const local = halterxVersion(halterx);
  const update = k('updateHalterxFix', { halterx: slash(halterx), tag: tagOf(pinned ?? local) });
  if (!pinned) return [fail(k('noPin'), k('noPinFix'))];
  if (pinned !== local) return [fail(k('versionMismatch', { pinned, local }), update)];
  const tags = (git(halterx, ['tag', '--points-at', 'HEAD']) ?? '').split('\n').filter(Boolean);
  if (!tags.includes(tagOf(pinned))) return [warn(k('tagMismatch', { tag: tagOf(pinned), version: local }), update)];
  return [ok(k('versionOk', { tag: tagOf(pinned) }))];
}

const userSettingsFile = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json');
const parseJson = (text) => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

export function pluginItems(root, userSettings) {
  const items = [];
  const project = parseJson(readText(join(root, '.claude', 'settings.json')))?.enabledPlugins ?? {};
  if (project['harness@halterx'] === true && project['harness@halter'] === false) items.push(ok(k('pluginsOk')));
  else items.push(fail(k('pluginsNotSet'), k('pluginsNotSetFix')));
  const others = Object.entries(userSettings?.enabledPlugins ?? {})
    .filter(([id, on]) => on && id.startsWith('harness@') && !(id in project))
    .map(([id]) => id);
  if (others.length) items.push(warn(k('otherHarnessPlugin', { plugins: others.join(', ') }), k('otherHarnessPluginFix')));
  return items;
}

/** Personal settings that fight the harness: git aliases skipping hooks, personal Claude hooks that commit or push, bypass mode. */
export function personalItems(config, userSettings) {
  const items = [];
  const aliases = [...config.effective].filter(([key, v]) => key.startsWith('alias.') && /--no-verify|\bcommit\b.*\s-n\b/.test(v)).map(([key]) => key.slice(6));
  if (aliases.length) items.push(warn(k('aliasNoVerify', { aliases: aliases.join(', ') }), k('aliasNoVerifyFix')));
  const hookCommands = Object.values(userSettings?.hooks ?? {}).flat().flatMap((h) => (h?.hooks ?? []).map((x) => String(x.command ?? '')));
  const committing = hookCommands.filter((c) => /\bgit\b[^|;&]*\b(commit|push)\b/.test(c));
  if (committing.length) items.push(warn(k('personalHookCommits', { commands: committing.join(' | ') }), k('personalHookCommitsFix')));
  if (userSettings?.permissions?.defaultMode === 'bypassPermissions') items.push(warn(k('bypassMode'), k('bypassModeFix')));
  if (config.global.get('core.hookspath')) items.push(ok(k('globalHooksPath', { path: config.global.get('core.hookspath') })));
  return items.length ? items : [ok(k('personalOk'))];
}

/** The clone itself (spec 6.9, Q24): never merges or overwrites, only reports. */
export function cloneItems(root) {
  const items = [];
  if (!git(root, ['remote', 'get-url', 'origin'])) items.push(warn(k('noOrigin'), k('noOriginFix')));
  const dirty = (git(root, ['status', '--porcelain']) ?? '').split('\n').filter(Boolean).length;
  if (dirty) items.push(warn(k('uncommitted', { count: dirty }), k('uncommittedFix')));
  const behind = Number(git(root, ['rev-list', '--count', 'HEAD..origin/main']) ?? 0);
  if (behind) items.push(warn(k('behindMain', { count: behind }), k('behindMainFix')));
  return items.length ? items : [ok(k('cloneOk'))];
}

/** Does the Claude profile of the agent runner (profileDir; null: the default profile) trust this folder? */
export function trustItems(root, profileDir, options = {}) {
  const dir = profileDir ?? '~/.claude';
  const trust = folderTrust(root, profileDir, options);
  if (trust === 'trusted') return [ok(k('trusted', { dir }))];
  if (trust === 'untrusted') return [warn(k('untrusted', { dir }), k('untrustedFix', { dir }))];
  return [];
}

/** The Claude profile the agent runner would use in this folder (core/runner/run.mjs). */
async function runnerProfileDir(root) {
  const core = await loadRunnerCore();
  return core.chooseProfile({ env: withProfileFile(process.env, root) }).dir;
}

export async function layoutItems(root) {
  const found = await projectLayout.check(createContext({ root, mode: 'fast' }));
  if (!found.length) return [ok(k('layoutOk'))];
  return found.map((f) => warn(`T10 ${f.file}: ${f.reason}`, f.fix));
}

/** Links, then runs every check. Returns { items, exitCode }. */
export async function setup({ root, halterx = HALTERX_ROOT, userSettings = parseJson(readText(userSettingsFile())), profileDir, trustOptions = {} }) {
  root = resolve(root);
  if (git(root, ['rev-parse', '--git-dir']) === null) return { items: [fail(k('notGit', { root }), k('notGitFix'))], exitCode: 1 };
  const projectConfig = parseJson(readText(join(root, '.harness', 'config.json')));
  if (!projectConfig) return { items: [fail(k('notInstalled'), k('notInstalledFix'))], exitCode: 1 };
  let config = readGitConfig(root);
  const link = linkClone(root, { halterx, config });
  const items = [];
  if (link.error) items.push(fail(link.error, k('linkFix')));
  else items.push(ok(link.changed.length ? k('linked', { changes: link.changed.join(', ') }) : k('alreadyLinked')));
  config = readGitConfig(root);
  items.push(
    ...hookItems(root),
    ...identityItems(root, config),
    ...signingItems(config),
    ...versionItems(projectConfig, { halterx }),
    ...pluginItems(root, userSettings),
    ...personalItems(config, userSettings),
    ...cloneItems(root),
    ...trustItems(root, profileDir === undefined ? await runnerProfileDir(root) : profileDir, trustOptions),
    ...(await layoutItems(root)),
  );
  return { items, exitCode: items.some((i) => i.status === 'fail') ? 1 : 0 };
}

const MARK = { ok: '✓', warn: '!', fail: '✗' };
export function formatItems(items) {
  const lines = items.map((i) => `${MARK[i.status]} ${i.text}${i.fix ? `\n    ${k('fix', { fix: i.fix })}` : ''}`);
  const fails = items.filter((i) => i.status === 'fail').length;
  const warns = items.filter((i) => i.status === 'warn').length;
  lines.push('', fails ? k('summaryFail', { fails, warns }) : warns ? k('summaryWarn', { warns }) : k('summaryOk'));
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--root');
  const { items, exitCode } = await setup({ root: i >= 0 ? args[i + 1] : process.cwd() });
  console.log(formatItems(items));
  process.exit(exitCode);
}
