// The settings HalterX needs on a GitHub repository (spec 6.7, package N3, A17-3), read through the REST API. Each rule
// gives one result (check-common.mjs).
// Branch rules come from rulesets: "rules for a branch" lists every active rule applying to a branch name, readable with
// read access, for branches that do not exist yet too. Classic branch protection is read for the default branch only and
// needs admin rights; it has no branch patterns in the REST API, so story/*, slice/*, qa/* and harness/claims need rulesets.
// https://docs.github.com/rest/repos/rules  https://docs.github.com/rest/branches/branch-protection
// https://docs.github.com/rest/teams/teams#check-team-permissions-for-a-repository
import { BRANCH_KINDS, enc, fileContent, missing, ok, ownerProblem, unreadable, verdict } from './check-common.mjs';

const CI_FILE = '.github/workflows/halterx.yml';
/** The required status check of HalterX's gate job: "<caller job> / gate" when called from the project's workflow. */
const GATE_CHECK = /(^|\/\s*)gate$/;

/**
 * What a branch's rules enforce, the same shape from rulesets and classic protection:
 * { pullRequest: { codeOwners, lastPush } | null, noForcePush, noDeletion, noUpdate, statusChecks: [], signatures }.
 */
export function rulesetSummary(rules = []) {
  const s = { pullRequest: null, noForcePush: false, noDeletion: false, noUpdate: false, statusChecks: [], signatures: false };
  for (const r of rules) {
    const params = r.parameters ?? {};
    if (r.type === 'pull_request') {
      s.pullRequest = {
        codeOwners: Boolean(s.pullRequest?.codeOwners || params.require_code_owner_review),
        lastPush: Boolean(s.pullRequest?.lastPush || params.require_last_push_approval),
      };
    } else if (r.type === 'non_fast_forward') s.noForcePush = true;
    else if (r.type === 'deletion') s.noDeletion = true;
    else if (r.type === 'update') s.noUpdate = true;
    else if (r.type === 'required_signatures') s.signatures = true;
    else if (r.type === 'required_status_checks') s.statusChecks.push(...(params.required_status_checks ?? []).map((c) => c.context));
  }
  return s;
}

/** Classic branch protection in the same shape (rulesetSummary), to merge with the rulesets' rules. */
export function classicSummary(p) {
  const reviews = p.required_pull_request_reviews;
  const checks = p.required_status_checks;
  return {
    pullRequest: reviews ? { codeOwners: Boolean(reviews.require_code_owner_reviews), lastPush: Boolean(reviews.require_last_push_approval) } : null,
    noForcePush: !p.allow_force_pushes?.enabled,
    noDeletion: !p.allow_deletions?.enabled,
    noUpdate: Boolean(p.lock_branch?.enabled),
    statusChecks: checks ? [...(checks.contexts ?? []), ...(checks.checks ?? []).map((c) => c.context)] : [],
    signatures: Boolean(p.required_signatures?.enabled),
  };
}

const merge = (a, b) => ({
  pullRequest: a.pullRequest || b.pullRequest ? { codeOwners: Boolean(a.pullRequest?.codeOwners || b.pullRequest?.codeOwners), lastPush: Boolean(a.pullRequest?.lastPush || b.pullRequest?.lastPush) } : null,
  noForcePush: a.noForcePush || b.noForcePush,
  noDeletion: a.noDeletion || b.noDeletion,
  noUpdate: a.noUpdate || b.noUpdate,
  statusChecks: [...a.statusChecks, ...b.statusChecks],
  signatures: a.signatures || b.signatures,
});

/** Results of one branch kind from what its rules enforce. */
export function branchResult(kind, branch, s) {
  const problems = [];
  if (!s.noForcePush) problems.push('forcePush');
  if (kind.id === 'branch-default' || kind.id === 'branch-story') {
    if (!s.pullRequest) problems.push('noPullRequest');
  }
  if (kind.id === 'branch-default' && !s.noDeletion) problems.push('deletion');
  if (kind.id === 'branch-claims') {
    if (!s.noDeletion) problems.push('deletion');
    if (s.pullRequest || s.noUpdate) problems.push('claimsNoPush');
  }
  return verdict(kind.id, problems, { branch: kind.pattern ?? branch });
}

/**
 * Checks a GitHub repository. api: GET caller (check-common.mjs cliApi); path: "owner/repo"; owners: the CODEOWNERS
 * owners. Returns { repo: { path, defaultBranch }, results } or { error: { status, message } }.
 */
export function checkGithub({ api, path, owners = [] }) {
  const repo = api(`repos/${path}`);
  if (repo.status !== 200 || !repo.data?.full_name) return { error: { status: repo.status, message: repo.message ?? '' } };
  const r = repo.data;
  const def = r.default_branch || 'main';
  const results = [];

  // The project's HalterX workflow on the default branch: calls HalterX's workflow, runs on a schedule.
  const ci = api(`repos/${path}/contents/${CI_FILE}?ref=${enc(def)}`);
  const workflow = ci.status === 200 ? fileContent(ci.data) : '';
  if (ci.status === 404) results.push(missing('ci-file', ['noCiFile'], { file: CI_FILE, branch: def }));
  else if (ci.status !== 200) results.push(unreadable('ci-file', ci, { file: CI_FILE, branch: def }));
  else results.push(verdict('ci-file', /uses:\s*\S+\/\.github\/workflows\/halterx\.yml@/.test(workflow) ? [] : ['noHalterxJobs'], { file: CI_FILE, branch: def }));

  // Branch rules: rulesets, plus classic protection of the default branch when it can be read.
  const summaries = {};
  for (const kind of BRANCH_KINDS) {
    const branch = kind.sample ?? def;
    const rules = api(`repos/${path}/rules/branches/${enc(branch)}`);
    if (rules.status !== 200) {
      results.push(unreadable(kind.id, rules, { branch: kind.pattern ?? branch }));
      continue;
    }
    let s = rulesetSummary(rules.data ?? []);
    if (kind.id === 'branch-default') {
      const info = api(`repos/${path}/branches/${enc(def)}`);
      if (info.status === 200 && info.data?.protected) {
        const classic = api(`repos/${path}/branches/${enc(def)}/protection`);
        if (classic.status === 200) s = merge(s, classicSummary(classic.data ?? {}));
        else if (!rules.data?.length) {
          results.push(unreadable(kind.id, classic, { branch: def }));
          continue;
        }
      }
    }
    summaries[kind.id] = s;
    results.push(branchResult(kind, branch, s));
  }

  const main = summaries['branch-default'];
  const unreadDefault = { status: 0, message: 'branch rules not readable' };
  results.push(main ? verdict('merge-on-green', main.statusChecks.some((c) => GATE_CHECK.test(c)) ? [] : ['noGateCheck'], { branch: def }) : unreadable('merge-on-green', unreadDefault));

  // Signed commits on every branch kind (agents' commits land on slice/* and qa/*, the ledger's on harness/claims).
  const unsigned = BRANCH_KINDS.filter((k) => summaries[k.id] && !summaries[k.id].signatures).map((k) => k.pattern ?? def);
  results.push(unsigned.length ? missing('signed-commits', ['requireSignatures'], { branches: unsigned.join(', ') }) : ok('signed-commits'));

  results.push(main ? verdict('code-owner-approval', main.pullRequest?.codeOwners ? [] : ['codeOwnerReview'], { branch: def }) : unreadable('code-owner-approval', unreadDefault));
  // GitHub never lets authors approve their own pull request; someone who pushed the last commit is the other half.
  results.push(main ? verdict('approval-rules', main.pullRequest?.lastPush ? [] : ['lastPushApproval'], { branch: def }) : unreadable('approval-rules', unreadDefault));

  results.push(ownersResult(api, path, owners));

  if (ci.status === 200) results.push(verdict('claims-schedule', /^\s*schedule:\s*$/m.test(workflow) ? [] : ['noSchedule'], { file: CI_FILE }));
  else if (ci.status === 404) results.push(missing('claims-schedule', ['noSchedule'], { file: CI_FILE }));
  else results.push(unreadable('claims-schedule', ci, { file: CI_FILE }));

  return { repo: { path: r.full_name, defaultBranch: def }, results };
}

const WRITE = new Set(['admin', 'maintain', 'write', 'push']);

/** Each CODEOWNERS owner is a team (or user) that exists and can write to the repository. */
function ownersResult(api, path, owners) {
  if (!owners.length) return missing('owners', ['noOwners']);
  const bad = [];
  let unread = null;
  for (const owner of owners) {
    const name = owner.slice(1);
    if (!name.includes('/')) {
      const perm = api(`repos/${path}/collaborators/${enc(name)}/permission`);
      if (perm.status === 404) bad.push(ownerProblem(owner, 'noUser'));
      else if (perm.status !== 200) unread = perm;
      else if (!WRITE.has(perm.data?.permission)) bad.push(ownerProblem(owner, 'noWrite'));
      continue;
    }
    const [org, slug] = name.split('/');
    const team = api(`orgs/${enc(org)}/teams/${enc(slug)}`);
    if (team.status === 404) {
      bad.push(ownerProblem(owner, 'noTeam'));
      continue;
    }
    if (team.status !== 200) {
      unread = team;
      continue;
    }
    const access = api(`orgs/${enc(org)}/teams/${enc(slug)}/repos/${path}`, { headers: { Accept: 'application/vnd.github.v3.repository+json' } });
    if (access.status === 404) bad.push(ownerProblem(owner, 'noWrite'));
    else if (access.status !== 200) unread = access;
    else if (!Object.entries(access.data?.permissions ?? {}).some(([k, v]) => v && WRITE.has(k))) bad.push(ownerProblem(owner, 'noWrite'));
  }
  if (bad.length) return missing('owners', ['ownersMissing'], { owners: bad.join('; ') });
  if (unread) return unreadable('owners', unread);
  return ok('owners', { count: owners.length });
}
