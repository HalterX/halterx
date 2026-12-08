// What the platform checks of both platforms share (package N3, A17-3): the result of one rule, branch globs, the repo of a
// remote URL, the owners named in CODEOWNERS, and the API caller over glab or gh. Read only: every call is a GET.
import { spawnSync } from 'node:child_process';
import { t } from '../lib/i18n.mjs';

/** The branch kinds of the branching model (spec 6.12), with a sample name to ask the platform about. */
export const BRANCH_KINDS = Object.freeze([
  { id: 'branch-default', pattern: null, sample: null },
  { id: 'branch-story', pattern: 'story/*', sample: 'story/HALTERX-CHECK' },
  { id: 'branch-slice', pattern: 'slice/*', sample: 'slice/HALTERX-CHECK' },
  { id: 'branch-qa', pattern: 'qa/*', sample: 'qa/HALTERX-CHECK' },
  { id: 'branch-claims', pattern: 'harness/claims', sample: 'harness/claims' },
]);

/** One rule's result: state 'ok' | 'missing' | 'unreadable'; problems: message keys of what is missing; params for them. */
export const ok = (id, params = {}) => ({ id, state: 'ok', problems: [], params });
export const missing = (id, problems, params = {}) => ({ id, state: 'missing', problems, params });
export const unreadable = (id, response, params = {}) => ({ id, state: 'unreadable', problems: [], params: { ...params, status: response.status, message: response.message ?? '' } });
/** One owner that cannot approve, with the reason (noGroup, noTeam, noUser, noWrite), for the owners rule. */
export const ownerProblem = (owner, why) => t('platform-check', `owner.${why}`, { owner });
/** ok when nothing is missing. */
export const verdict = (id, problems, params = {}) => (problems.length ? missing(id, problems, params) : ok(id, params));

/** A branch glob of GitLab protected branches or GitHub rulesets ("*" matches any characters, "/" included). */
export function globMatches(glob, name) {
  const re = new RegExp(`^${glob.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return re.test(name);
}

/** { host, path } of a git remote URL (https, ssh, scp-like); null when it is not one. */
export function parseRemote(url) {
  if (!url) return null;
  const clean = (path) => path.replace(/\.git$/, '').replace(/^\/+|\/+$/g, '');
  const scp = /^[\w.-]+@([^:/]+):(?!\/)(.+)$/.exec(url);
  if (scp) return { host: scp[1], path: clean(scp[2]) };
  try {
    const u = new URL(url);
    if (!['https:', 'http:', 'ssh:'].includes(u.protocol) || !u.hostname) return null;
    const path = clean(decodeURIComponent(u.pathname));
    return path.includes('/') ? { host: u.hostname, path } : null;
  } catch {
    return null;
  }
}

/** The owners (@group/name, @team, @user) named in a CODEOWNERS text, each once, in order. */
export function codeownersOwners(text) {
  const owners = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    for (const token of line.trim().split(/\s+/).slice(1)) if (token.startsWith('@') && !owners.includes(token)) owners.push(token);
  }
  return owners;
}

/** Decodes the base64 content of a file returned by the platform's API. */
export const fileContent = (data) => (data?.content ? Buffer.from(data.content, data.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8') : '');

const enc = encodeURIComponent;
export { enc };

/**
 * A GET caller over the platform's CLI (glab api, gh api), logged in by the person: api(path, { headers }) returns
 * { status: 200, data } or { status, message } (status 0: no HTTP status; -1: the CLI is not installed).
 */
export function cliApi({ bin, host }) {
  return (path, { headers = {} } = {}) => {
    const args = ['api', '--hostname', host, ...Object.entries(headers).flatMap(([k, v]) => ['-H', `${k}: ${v}`]), path];
    const r = spawnSync(bin, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    if (r.error) return { status: -1, message: r.error.code === 'ENOENT' ? `${bin} not found` : r.error.message };
    if (r.status === 0) {
      const out = r.stdout.trim();
      try {
        return { status: 200, data: out ? JSON.parse(out) : null };
      } catch {
        return { status: 200, data: out };
      }
    }
    const err = `${r.stderr}\n${r.stdout}`;
    const code = /HTTP (\d{3})/.exec(err) ?? /"status":\s*"?(\d{3})/.exec(err);
    const message = (/"message":\s*"([^"]+)"/.exec(err)?.[1] ?? err.trim().split('\n')[0] ?? '').slice(0, 200);
    return { status: code ? Number(code[1]) : 0, message };
  };
}
