// Where HalterX runs: GitLab or GitHub, on an equal footing (DEC 0008, spec 6.7). Everything that differs between the two
// lives in this folder: the CI variables a job reads (ciContext), the words people see (merge request or pull request),
// the CI file a project uses. The gate and the checks never read a platform's variables or name a platform themselves.
//
// Which platform:
//   - in CI, from the platform's own variable (GITLAB_CI, GITHUB_ACTIONS);
//   - on a person's machine, from "platform" in the project's .harness/config.json (written by /harness:init);
//   - otherwise GitLab, the platform of every project made before DEC 0008.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import * as github from './github.mjs';
import * as gitlab from './gitlab.mjs';

export const PLATFORMS = Object.freeze({ gitlab, github });
export const PLATFORM_NAMES = Object.freeze(Object.keys(PLATFORMS));
export const DEFAULT_PLATFORM = 'gitlab';

/** The platform module for a name; throws on an unknown name. */
export function platformOf(name) {
  const platform = PLATFORMS[name];
  if (!platform) throw new Error(`unknown platform "${name}" (known: ${PLATFORM_NAMES.join(', ')})`);
  return platform;
}

/** The platform whose CI this process runs in, from its variables; null outside CI. */
export function detectPlatform(env = process.env) {
  if (env.GITHUB_ACTIONS === 'true') return 'github';
  if (env.GITLAB_CI === 'true') return 'gitlab';
  return null;
}

const configured = new Map();

/** "platform" of the nearest .harness/config.json at or above dir; null when there is none or it is not a known name. */
export function configuredPlatform(dir = process.cwd()) {
  const start = resolve(dir);
  if (configured.has(start)) return configured.get(start);
  let found = null;
  for (let d = start; ; d = dirname(d)) {
    const file = join(d, '.harness', 'config.json');
    if (existsSync(file)) {
      try {
        const name = JSON.parse(readFileSync(file, 'utf8'))?.platform;
        found = PLATFORM_NAMES.includes(name) ? name : null;
      } catch {
        found = null;
      }
      break;
    }
    if (dirname(d) === d) break;
  }
  configured.set(start, found);
  return found;
}

let chosen = null;

/** Sets the platform of this process (a --platform flag, a test); null goes back to finding it. */
export function setPlatform(name) {
  if (name !== null) platformOf(name);
  chosen = name;
}

/** The platform of this process: set by setPlatform, else the CI's, else the project's config, else GitLab. */
export function currentPlatform({ env = process.env, dir = process.cwd() } = {}) {
  return chosen ?? detectPlatform(env) ?? configuredPlatform(dir) ?? DEFAULT_PLATFORM;
}

/**
 * Words for messages of a platform, the current one by default: { platform, cr, changeRequest, ciFile, ciTemplate, ciPin,
 * ownersGroup, ciRun, ciGuide, ciSettings }.
 */
export const wordsOf = (name = currentPlatform()) => platformOf(name).words;

/** The platform a remote URL points to (github.com or a host named gitlab…); null when the URL does not tell. */
export function platformOfRemote(url) {
  if (!url) return null;
  if (/github\.com[:/]/i.test(url)) return 'github';
  if (/gitlab/i.test(url)) return 'gitlab';
  return null;
}

const readText = (path) => readFileSync(path, 'utf8');

/**
 * What the CI run is about, the same shape on every platform:
 *   { platform, event: 'change-request' | 'push' | 'schedule' | 'manual' | null, branch, targetBranch, before, defaultBranch }
 * branch: the branch checked (a change request's source branch); targetBranch: a change request's target; before: the
 * previous head of a push (all zeros when the push created the branch). Outside CI: { platform: null } and nulls.
 */
export function ciContext(env = process.env, { platform = detectPlatform(env), readFile = readText } = {}) {
  if (!platform) return { platform: null, event: null, branch: null, targetBranch: null, before: null, defaultBranch: null };
  return { platform, ...platformOf(platform).ciContext(env, { readFile }) };
}
