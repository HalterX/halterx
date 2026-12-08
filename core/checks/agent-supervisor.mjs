// T4 · agent-supervisor: every commit of an agent names the person supervising it and the model, and is made by that
// person's own agent account (spec 6.4, section 8, P11).
//   Agent: dev
//   On-behalf-of: dev-2                         a member of the COMMITTED team.json
//   Model: anthropic/claude-sonnet-5-5           <provider>/<model>, the model that really ran (spec 6.10)
//   committer email = an agent_git_email of dev-2 (the account dev-2-agent; its signature is checked by the platform: GitLab's push rule, GitHub's ruleset)
// Exceptions (spec section 8): a commit made by the harness-ci account (pipeline jobs, the shared runner) is valid with the
// person it works for in On-behalf-of; "Agent: reviewer" needs no On-behalf-of (the Reviewer runs in CI, P11 exception).
// Also red: a commit made by an agent account that signs as a person (Agent: human, or no Agent line), the safety rule
// "an agent never signs as a person" (spec 6.8).
// Checked one commit at a time: the commit being made (commit-msg hook) or every commit of the change request
// (CI, --against).
// Off while the committed team.json has no member (a project before /harness:init).
import { agentOf, firstValue, readTrailers } from '../lib/trailers.mjs';
import { CI_ACCOUNT, committedTeam, memberById, TEAM_FILE, whoIs } from '../lib/team.mjs';
import { t } from '../lib/i18n.mjs';

const RE_MODEL = /^[a-z0-9][a-z0-9.-]*\/[A-Za-z0-9][\w.:-]*$/;
const shortSha = (c) => (c.sha ? c.sha.slice(0, 8) : t('checks', 'commit.pending'));

export default {
  code: 'T4',
  name: 'agent-supervisor',
  description: "An agent's commit names its supervisor and model, and is made by that supervisor's agent account",
  modes: ['commit-msg', 'full'],
  async check(ctx) {
    const commits = ctx.commitsToCheck();
    if (!commits.length) return [];
    const { team, problems } = committedTeam(ctx);
    if (!team) {
      if (problems[0].code === 'missing') return [];
      return [{ file: TEAM_FILE, reason: t('checks', `team.${problems[0].code}`, { detail: problems[0].detail ?? '' }), fix: t('checks', 'team.fix') }];
    }
    const failures = [];
    const fail = (key, params) => failures.push({ file: null, reason: t('checks', `t4.${key}`, params), fix: t('checks', `t4.${key}Fix`, params) });
    for (const commit of commits) {
      const trailers = readTrailers(commit.message);
      const agent = agentOf(trailers);
      const who = whoIs(team, commit.committerEmail);
      const base = { commit: shortSha(commit), email: commit.committerEmail ?? '?' };
      if (agent === '') {
        fail('severalAgents', base);
        continue;
      }
      if (agent === null || agent === 'human') {
        if (who?.kind === 'agent') fail('agentSignsAsPerson', { ...base, person: who.member.id });
        continue;
      }
      const params = { ...base, agent };
      const isCi = who?.kind === 'service' && who.name === CI_ACCOUNT;
      const model = firstValue(trailers, 'model');
      if (!model) fail('noModel', params);
      else if (!RE_MODEL.test(model)) fail('badModel', { ...params, model });
      if (agent === 'reviewer') {
        if (!isCi) fail('reviewerNotCi', params);
        continue;
      }
      const supervisorId = firstValue(trailers, 'on-behalf-of');
      if (!supervisorId) {
        fail('noSupervisor', params);
        continue;
      }
      const supervisor = memberById(team, supervisorId);
      if (!supervisor) {
        fail('unknownSupervisor', { ...params, supervisor: supervisorId });
        continue;
      }
      if (isCi) continue;
      if (!supervisor.agentGitEmail.includes(String(commit.committerEmail ?? '').toLowerCase())) {
        fail('wrongAccount', { ...params, supervisor: supervisorId });
      }
    }
    return failures;
  },
};
