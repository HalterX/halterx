#!/usr/bin/env node
// /harness:platform-check: reads the project's settings on GitLab or GitHub and reports each rule HalterX needs that is
// missing (spec 6.7, package N3, A17-3). Read only: GET calls through the platform's CLI, logged in by the person
// (glab auth login, gh auth login). Run in the product repo:
//
//   node .harness/run.mjs platform-check [--platform gitlab|github] [--repo <group/project | owner/repo>] [--host <host>]
//                                        [--cli <path to glab or gh>] [--root DIR]
//
// The repo and host come from the origin remote, the platform from .harness/config.json (else the remote); the flags
// override them. The owners checked are the ones in the project's CODEOWNERS.
// A rule the API does not let this person read is reported as "not readable", never as missing: some settings need
// Maintainer (GitLab) or admin (GitHub) rights.
// Exit code: 0 every rule in place (or not readable), 1 a rule is missing, 2 the check could not run.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from './lib/i18n.mjs';
import { cliApi, codeownersOwners, parseRemote } from './platform/check-common.mjs';
import { checkGithub } from './platform/check-github.mjs';
import { checkGitlab } from './platform/check-gitlab.mjs';
import { PLATFORM_NAMES, platformOfRemote, wordsOf } from './platform/index.mjs';

const CHECKS = { gitlab: checkGitlab, github: checkGithub };
const DEFAULT_CLI = { gitlab: 'glab', github: 'gh' };
const CLI_ENV = { gitlab: 'HALTERX_GLAB', github: 'HALTERX_GH' };
const k = (key, params) => t('platform-check', key, params);

/** A rule's text in its platform's words: core/i18n/en/check-<platform>.json. */
const ruleText = (platform, key, params) => t(`check-${platform}`, key, params);

/** The report of a check's results, and its exit code. */
export function report({ platform, repo, results }) {
  const w = wordsOf(platform);
  const out = [k('title', { platform: w.platform, repo: repo.path, branch: repo.defaultBranch })];
  const count = { ok: 0, missing: 0, unreadable: 0 };
  for (const r of results) {
    count[r.state] += 1;
    if (r.state === 'ok') out.push(k('lineOk', { id: r.id, text: ruleText(platform, `${r.id}.ok`, r.params) }));
    else if (r.state === 'missing') {
      out.push(k('lineMissing', { id: r.id, text: r.problems.map((p) => ruleText(platform, `${r.id}.${p}`, r.params)).join(' ') }));
      out.push(k('lineFix', { fix: ruleText(platform, `${r.id}.fix`, r.params) }));
    } else {
      const detail = r.params.status > 0 ? `HTTP ${r.params.status}${r.params.message ? `: ${r.params.message}` : ''}` : r.params.message || '?';
      out.push(k('lineUnreadable', { id: r.id, detail, hint: ruleText(platform, `${r.id}.unreadable`, r.params) }));
    }
  }
  out.push('', k('summary', count), ruleText(platform, 'plans'));
  return { text: out.join('\n'), exitCode: count.missing ? 1 : 0 };
}

const git = (root, args) => {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};

/** What to check: { platform, host, path, owners } or { error } (a message). */
export function target({ root, platform = null, repo = null, host = null }) {
  let configured = null;
  try {
    configured = JSON.parse(readFileSync(join(root, '.harness', 'config.json'), 'utf8')).platform ?? null;
  } catch {
    configured = null;
  }
  const remote = parseRemote(git(root, ['remote', 'get-url', 'origin']));
  const chosen = platform ?? configured ?? platformOfRemote(remote ? `https://${remote.host}/` : null);
  if (!chosen) return { error: k('noPlatform') };
  if (!PLATFORM_NAMES.includes(chosen)) return { error: k('badPlatform', { value: chosen, names: PLATFORM_NAMES.join(', ') }) };
  const path = repo ?? remote?.path;
  const where = host ?? remote?.host ?? (chosen === 'github' ? 'github.com' : 'gitlab.com');
  if (!path) return { error: k('noRepo') };
  const file = join(root, 'CODEOWNERS');
  const owners = existsSync(file) ? codeownersOwners(readFileSync(file, 'utf8')) : [];
  return { platform: chosen, host: where, path, owners };
}

/** Runs the check: { text, exitCode }. api: a GET caller (tests); otherwise the platform's CLI. */
export function platformCheck({ root, platform, repo, host, cli = null, api = null, env = process.env }) {
  const what = target({ root, platform, repo, host });
  if (what.error) return { text: k('error', { message: what.error }), exitCode: 2 };
  const bin = cli ?? env[CLI_ENV[what.platform]] ?? DEFAULT_CLI[what.platform];
  const call = api ?? cliApi({ bin, host: what.host });
  const result = CHECKS[what.platform]({ api: call, path: what.path, owners: what.owners });
  if (result.error) {
    const key = result.error.status === -1 ? 'noCli' : 'cannotReadRepo';
    return { text: k('error', { message: k(key, { bin, repo: what.path, host: what.host, platform: wordsOf(what.platform).platform, status: result.error.status, detail: result.error.message }) }), exitCode: 2 };
  }
  return report({ platform: what.platform, repo: result.repo, results: result.results });
}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const { text, exitCode } = platformCheck({
    root: resolve(argValue(args, '--root') ?? process.cwd()),
    platform: argValue(args, '--platform'),
    repo: argValue(args, '--repo'),
    host: argValue(args, '--host'),
    cli: argValue(args, '--cli'),
  });
  (exitCode === 2 ? console.error : console.log)(text);
  process.exit(exitCode);
}
