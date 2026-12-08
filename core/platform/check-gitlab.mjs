// The settings HalterX needs on a GitLab project (spec 6.7, package N3, A17-3), read through the REST API. Each rule gives
// one result (check-common.mjs). GitLab applies the most permissive of the protected-branch rules matching a branch, so a
// branch is judged on all its matching rules together.
// https://docs.gitlab.com/api/protected_branches/  https://docs.gitlab.com/api/project_push_rules/
// https://docs.gitlab.com/api/merge_request_approvals/  https://docs.gitlab.com/api/pipeline_schedules/
import { BRANCH_KINDS, enc, fileContent, globMatches, missing, ok, ownerProblem, unreadable, verdict } from './check-common.mjs';

const NO_ONE = 0;
const DEVELOPER = 30;
const CI_FILE = '.gitlab-ci.yml';

/** The most permissive push level of the protected-branch rules matching a branch; a user, group or deploy key counts as some. */
function pushLevel(rules) {
  let level = NO_ONE;
  for (const rule of rules) {
    for (const a of rule.push_access_levels ?? []) {
      if (a.user_id || a.group_id || a.deploy_key_id || a.member_role_id) level = Math.max(level, 1);
      else level = Math.max(level, a.access_level ?? NO_ONE);
    }
  }
  return level;
}

/** Results of one branch kind: its protected-branch rules, what is missing. */
export function branchResult(kind, branch, protectedBranches) {
  const rules = protectedBranches.filter((p) => globMatches(p.name, branch));
  const params = { branch: kind.pattern ?? branch };
  if (!rules.length) return missing(kind.id, ['notProtected'], params);
  const problems = [];
  const push = pushLevel(rules);
  if (rules.some((r) => r.allow_force_push)) problems.push('forcePush');
  if ((kind.id === 'branch-default' || kind.id === 'branch-story') && push !== NO_ONE) problems.push('directPush');
  if (kind.id === 'branch-claims' && (push === NO_ONE || push > DEVELOPER)) problems.push('claimsNoPush');
  return verdict(kind.id, problems, params);
}

/**
 * Checks a GitLab project. api: GET caller (check-common.mjs cliApi); path: "group/project"; owners: the CODEOWNERS owners.
 * Returns { repo: { path, defaultBranch }, results } or { error: { status, message } } when the project cannot be read.
 */
export function checkGitlab({ api, path, owners = [] }) {
  const project = api(`projects/${enc(path)}`);
  if (project.status !== 200 || !project.data?.id) return { error: { status: project.status, message: project.message ?? '' } };
  const p = project.data;
  const id = p.id;
  const def = p.default_branch || 'main';
  const results = [];

  // The HalterX block of .gitlab-ci.yml on the default branch.
  const ci = api(`projects/${id}/repository/files/${enc(CI_FILE)}?ref=${enc(def)}`);
  if (ci.status === 404) results.push(missing('ci-file', ['noCiFile'], { file: CI_FILE, branch: def }));
  else if (ci.status !== 200) results.push(unreadable('ci-file', ci, { file: CI_FILE, branch: def }));
  else {
    const text = fileContent(ci.data);
    results.push(verdict('ci-file', /\/ci\/project\.gitlab-ci\.yml/.test(text) ? [] : ['noHalterxJobs'], { file: CI_FILE, branch: def }));
  }

  // Protected branches of the branching model.
  const prot = api(`projects/${id}/protected_branches?per_page=100`);
  for (const kind of BRANCH_KINDS) {
    const branch = kind.sample ?? def;
    if (prot.status !== 200) results.push(unreadable(kind.id, prot, { branch: kind.pattern ?? branch }));
    else results.push(branchResult(kind, branch, prot.data ?? []));
  }

  results.push(verdict('merge-on-green', p.only_allow_merge_if_pipeline_succeeds ? [] : ['pipelinesMustSucceed']));

  // Push rules (Premium): signed commits, authors who are GitLab users.
  const rule = api(`projects/${id}/push_rule`);
  if (rule.status === 200 || rule.status === 404) {
    const r = rule.status === 200 ? rule.data ?? {} : {};
    results.push(verdict('signed-commits', r.reject_unsigned_commits ? [] : ['rejectUnsigned']));
    results.push(verdict('author-check', r.member_check ? [] : ['memberCheck']));
  } else {
    results.push(unreadable('signed-commits', rule), unreadable('author-check', rule));
  }

  // Approval by code owners on the default branch (Premium: the field exists only there).
  if (prot.status !== 200) results.push(unreadable('code-owner-approval', prot));
  else {
    const rules = (prot.data ?? []).filter((x) => globMatches(x.name, def));
    // The field exists on Premium only: without it, GitLab never requires code owners to approve.
    if (rules.length && rules.every((x) => x.code_owner_approval_required === undefined)) results.push(missing('code-owner-approval', ['needsPremium'], { branch: def }));
    else results.push(verdict('code-owner-approval', rules.some((x) => x.code_owner_approval_required) ? [] : ['codeOwnerApproval'], { branch: def }));
  }

  // Approval settings (Premium): neither the author nor someone who added commits approves.
  const approvals = api(`projects/${id}/approvals`);
  if (approvals.status !== 200) results.push(unreadable('approval-rules', approvals));
  else {
    const problems = [];
    if (approvals.data?.merge_requests_author_approval !== false) problems.push('authorApproves');
    if (approvals.data?.merge_requests_disable_committers_approval !== true) problems.push('committersApprove');
    results.push(verdict('approval-rules', problems));
  }

  results.push(ownersResult(api, p, owners));

  // The scheduled ledger check on the default branch.
  const schedules = api(`projects/${id}/pipeline_schedules?per_page=100`);
  if (schedules.status !== 200) results.push(unreadable('claims-schedule', schedules, { branch: def }));
  else {
    const active = (schedules.data ?? []).some((s) => s.active && [def, `refs/heads/${def}`].includes(s.ref));
    results.push(verdict('claims-schedule', active ? [] : ['noSchedule'], { branch: def }));
  }

  return { repo: { path: p.path_with_namespace ?? path, defaultBranch: def }, results };
}

/** Each CODEOWNERS owner is a group that exists and can write to the project (shared with it, or an ancestor group). */
function ownersResult(api, project, owners) {
  if (!owners.length) return missing('owners', ['noOwners']);
  const bad = [];
  let unread = null;
  const shared = project.shared_with_groups ?? [];
  const namespace = project.namespace?.full_path ?? '';
  for (const owner of owners) {
    const name = owner.slice(1);
    const group = api(`groups/${enc(name)}`);
    // "@name" without a slash is a top-level group or a user.
    if (group.status === 404 && !name.includes('/')) {
      const users = api(`users?username=${enc(name)}`);
      const user = users.status === 200 ? (users.data ?? [])[0] : null;
      if (users.status !== 200) unread = users;
      else if (!user) bad.push(ownerProblem(owner, 'noUser'));
      else {
        const member = api(`projects/${project.id}/members/all/${user.id}`);
        if (member.status === 404 || (member.status === 200 && (member.data?.access_level ?? 0) < DEVELOPER)) bad.push(ownerProblem(owner, 'noWrite'));
        else if (member.status !== 200) unread = member;
      }
      continue;
    }
    if (group.status === 404) bad.push(ownerProblem(owner, 'noGroup'));
    else if (group.status !== 200) unread = group;
    else {
      const path = group.data.full_path ?? name;
      const isAncestor = namespace === path || namespace.startsWith(`${path}/`);
      const share = shared.find((g) => g.group_full_path === path || g.group_id === group.data.id);
      if (!isAncestor && !(share && share.group_access_level >= DEVELOPER)) bad.push(ownerProblem(owner, 'noWrite'));
    }
  }
  if (bad.length) return missing('owners', ['ownersMissing'], { owners: bad.join('; ') });
  if (unread) return unreadable('owners', unread);
  return ok('owners', { count: owners.length });
}
