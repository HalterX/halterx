// T14 · agent-zones: in CI, every commit of an agent stays inside that agent's write zone (spec section 8, 6.9).
// Halter's K8 guards the agents' zones (edit_permissions) only in the commit-msg hook, on the machine making the commit; T8
// leaves agents' commits to K8. So a commit pushed with --no-verify, or made by anyone holding an agent account's key, was
// never checked against the agent zones again: CI ran no check for it (hole found while writing the user guides).
// T14 runs K8's rule on every commit of the change request (--against, CI):
//   - the agent: the "Agent: <role>" trailer (a person's commit, "Agent: human", is T8's; several names are T4's);
//   - the zones: edit_permissions of the COMMITTED .harness/config.json at the target (--against): a commit cannot grant its
//     own agent a zone;
//   - an agent name with no zone is red, as in K8. There is no Override-reason for agents: a change outside the zone goes
//     through a proposal for the zone's owner.
// Mode full only: at commit time K8 already applies the same rule. Off while the committed config has no edit_permissions.
import { matchGlob } from '../lib/halter.mjs';
import { agentOf, readTrailers } from '../lib/trailers.mjs';
import { t } from '../lib/i18n.mjs';

const shortSha = (c) => (c.sha ? c.sha.slice(0, 8) : t('checks', 'commit.pending'));

export default {
  code: 'T14',
  name: 'agent-zones',
  description: "Every agent commit of a change request only edits that agent's zone (edit_permissions)",
  modes: ['full'],
  async check(ctx) {
    const zones = ctx.committedConfig.edit_permissions;
    if (!zones || typeof zones !== 'object' || !Object.keys(zones).length) return [];
    const failures = [];
    for (const commit of ctx.commitsToCheck()) {
      const agent = agentOf(readTrailers(commit.message));
      if (!agent || agent === 'human') continue; // a person (T8), no Agent line (T8, K8 at commit time), several names (T4)
      const zone = zones[agent];
      const params = { commit: shortSha(commit), agent, names: Object.keys(zones).join(', ') };
      if (!Array.isArray(zone)) {
        failures.push({ file: null, reason: t('checks', 't14.unknownAgent', params), fix: t('checks', 't14.unknownAgentFix', params) });
        continue;
      }
      for (const file of commit.files) {
        if (matchGlob(file, zone)) continue;
        failures.push({ file, reason: t('checks', 't14.outsideZone', { ...params, zone: zone.join(', ') }), fix: t('checks', 't14.outsideZoneFix', params) });
      }
    }
    return failures;
  },
};
