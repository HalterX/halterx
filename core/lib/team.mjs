// .harness/team.json: who is on the team, with which roles and git identities (spec 6.3; schema detail 04/12/2026).
//
// {
//   "members": [
//     { "id": "dev-2", "roles": ["dev"], "git_email": ["dev-2@example.com"], "agent_git_email": ["dev-2-agent@example.com"] }
//   ],
//   "service_accounts": { "harness-ci": { "git_email": ["harness-ci@example.com"] } },
//   "delegations": [ ... ], "wip_per_person": { ... }
// }
//
// git_email: the person's own commits. agent_git_email: the person's agent account (spec 6.4, e.g. dev-2-agent), which signs
// the commits of the agents that person supervises. Only the email is personal data kept here (spec 6.3).
// Checks read the COMMITTED team.json (HEAD, or the --against ref): a commit cannot give its own author a role.

export const TEAM_FILE = '.harness/team.json';
export const PERSON_ROLES = ['po', 'pm', 'ba', 'dev', 'tech-lead', 'dev-infra', 'qa', 'sm'];
export const CI_ACCOUNT = 'harness-ci';
const RE_ID = /^[a-z][a-z0-9-]*$/;

const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const norm = (email) => String(email).trim().toLowerCase();

/**
 * Parses and validates team.json text. Returns { team, problems }: problems is a list of short English codes with details
 * ({ code, detail }); team is null when the file cannot be used at all (missing, bad JSON, no member list).
 */
export function parseTeam(text) {
  if (text == null) return { team: null, problems: [{ code: 'missing' }] };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { team: null, problems: [{ code: 'bad-json', detail: e.message }] };
  }
  if (!raw || !Array.isArray(raw.members)) return { team: null, problems: [{ code: 'no-members' }] };
  const problems = [];
  const ids = new Set();
  const emailOwner = new Map();
  const claimEmail = (email, owner) => {
    const e = norm(email);
    if (emailOwner.has(e) && emailOwner.get(e) !== owner) problems.push({ code: 'email-shared', detail: `${email}: ${emailOwner.get(e)}, ${owner}` });
    else emailOwner.set(e, owner);
  };
  const members = [];
  for (const m of raw.members) {
    const id = m?.id;
    if (typeof id !== 'string' || !RE_ID.test(id)) {
      problems.push({ code: 'bad-id', detail: JSON.stringify(id) });
      continue;
    }
    if (ids.has(id)) problems.push({ code: 'duplicate-id', detail: id });
    ids.add(id);
    const roles = asList(m.roles);
    if (!roles.length) problems.push({ code: 'no-roles', detail: id });
    for (const r of roles) if (!PERSON_ROLES.includes(r)) problems.push({ code: 'unknown-role', detail: `${id}: ${r}` });
    const gitEmail = asList(m.git_email);
    const agentEmail = asList(m.agent_git_email);
    if (!gitEmail.length) problems.push({ code: 'no-email', detail: id });
    for (const e of gitEmail) claimEmail(e, id);
    for (const e of agentEmail) claimEmail(e, `${id} (agent)`);
    members.push({ id, roles, gitEmail: gitEmail.map(norm), agentGitEmail: agentEmail.map(norm) });
  }
  const serviceAccounts = {};
  for (const [name, acc] of Object.entries(raw.service_accounts ?? {})) {
    const emails = asList(acc?.git_email).map(norm);
    for (const e of emails) claimEmail(e, name);
    serviceAccounts[name] = { gitEmail: emails };
  }
  return { team: { members, serviceAccounts, raw }, problems };
}

/** Who an email belongs to: { kind: 'person' | 'agent' | 'service', member?, name? } or null. */
export function whoIs(team, email) {
  if (!team || !email) return null;
  const e = norm(email);
  for (const m of team.members) {
    if (m.gitEmail.includes(e)) return { kind: 'person', member: m };
    if (m.agentGitEmail.includes(e)) return { kind: 'agent', member: m };
  }
  for (const [name, acc] of Object.entries(team.serviceAccounts)) if (acc.gitEmail.includes(e)) return { kind: 'service', name };
  return null;
}

export const memberById = (team, id) => team?.members.find((m) => m.id === id) ?? null;

/** Members having a role. */
export const membersWithRole = (team, role) => team?.members.filter((m) => m.roles.includes(role)) ?? [];

/** Reads the committed team.json through a check context (at ctx.teamRef when set: the ledger branch has no team.json). */
export function committedTeam(ctx) {
  return parseTeam(ctx.readCommittedFile(TEAM_FILE, ctx.teamRef ?? null));
}
