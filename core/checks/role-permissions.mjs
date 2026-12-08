// T8 · role-permissions: a PERSON edits only the zones of their roles (spec section 8, A2-1a).
// Runs with Halter's K8, which keeps guarding the agents' zones (edit_permissions). T8 adds the people:
//   - who: the author email of the commit, looked up in the COMMITTED team.json (a commit cannot give its author a role);
//   - zones: role_zones of the COMMITTED .harness/config.json; a file matching a zone may be edited only by a person having
//     one of the "write" roles of the LAST zone it matches (same rule as CODEOWNERS); files outside every zone are free;
//   - a commit outside its zones needs a line "Override-reason: <why>" in its trailers. Then T8 only warns (shown on the
//     report), and T1 (stage 3) requires the approval of the zone's owner role on the change request.
// Commits of agents (Agent: <role>, other than human) are left to K8 and T4.
// Checked one commit at a time (spec 6.5): the commit being made (commit-msg hook) or every commit of the change request
// (CI, --against).
// Off while the committed config has no role_zones.
import { matchGlob } from '../lib/halter.mjs';
import { agentOf, firstValue, readTrailers } from '../lib/trailers.mjs';
import { committedTeam, TEAM_FILE, whoIs } from '../lib/team.mjs';
import { t } from '../lib/i18n.mjs';

const shortSha = (c) => (c.sha ? c.sha.slice(0, 8) : t('checks', 'commit.pending'));

export default {
  code: 'T8',
  name: 'role-permissions',
  description: "A person's commit only edits the zones of that person's roles (role_zones)",
  modes: ['commit-msg', 'full'],
  async check(ctx) {
    const zones = ctx.committedConfig.role_zones;
    if (!Array.isArray(zones) || !zones.length) return [];
    const commits = ctx.commitsToCheck();
    if (!commits.length) return [];
    const { team, problems } = committedTeam(ctx);
    if (!team) {
      return [{ file: TEAM_FILE, reason: t('checks', `team.${problems[0].code}`, { detail: problems[0].detail ?? '' }), fix: t('checks', 'team.fix') }];
    }
    const failures = [];
    for (const commit of commits) {
      const trailers = readTrailers(commit.message);
      const agent = agentOf(trailers);
      if (agent !== null && agent !== 'human') continue; // an agent's commit: K8 and T4
      const who = whoIs(team, commit.authorEmail);
      if (!who || who.kind !== 'person') {
        failures.push({
          file: null,
          reason: t('checks', 't8.unknownAuthor', { commit: shortSha(commit), email: commit.authorEmail ?? '?' }),
          fix: t('checks', 't8.unknownAuthorFix'),
        });
        continue;
      }
      const { member } = who;
      const override = firstValue(trailers, 'override-reason');
      for (const file of commit.files) {
        // The LAST matching zone decides, as the last matching line does in CODEOWNERS: a nested zone (src/acceptance/**
        // after src/**) is not opened by the general one.
        const zone = zones.findLast((z) => matchGlob(file, [z.path]));
        if (!zone) continue;
        const write = zone.write ?? [];
        if (write.some((r) => member.roles.includes(r))) continue;
        const owners = write.join(', ') || '—';
        const params = { commit: shortSha(commit), person: member.id, roles: member.roles.join(', '), owners };
        if (override) {
          failures.push({ file, reason: t('checks', 't8.overridden', { ...params, why: override }), fix: t('checks', 't8.overriddenFix', params), level: 'warning' });
        } else {
          failures.push({ file, reason: t('checks', 't8.outsideZone', params), fix: t('checks', 't8.outsideZoneFix', params) });
        }
      }
    }
    return failures;
  },
};
