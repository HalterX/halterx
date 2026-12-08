// T12 · codeowners-in-sync: CODEOWNERS is exactly what HalterX generates from .harness/config.json and .harness/team.json
// (spec 6.7, A1-2). A hand edit of CODEOWNERS could drop a required approver (e.g. QA on tests/acceptance/), and the
// platform (GitLab or GitHub) would enforce the edited file. Added 04/12/2026 (package 1b): spec section 8 had no check for A1-2.
// Off while the project declares no role_zones (nothing to generate yet); then a CODEOWNERS file is the project's own.
import { CODEOWNERS_FILE, generateCodeowners, zoneProblems } from '../codeowners.mjs';
import { parseTeam, TEAM_FILE } from '../lib/team.mjs';
import { t } from '../lib/i18n.mjs';

export default {
  code: 'T12',
  name: 'codeowners-in-sync',
  description: 'CODEOWNERS equals the file generated from role_zones and team.json',
  modes: ['fast', 'full'],
  async check(ctx) {
    if (ctx.config.role_zones === undefined) return [];
    const fix = t('checks', 't12.fix');
    const zp = zoneProblems(ctx.config.role_zones);
    if (zp.length) {
      return zp.map((p) => ({ file: '.harness/config.json', reason: t('checks', `t12.error.${p.code}`, { detail: p.detail ?? '' }), fix: t('checks', 't12.configFix') }));
    }
    const { team } = parseTeam(ctx.readFile(TEAM_FILE));
    const { text, error } = generateCodeowners(ctx.config, team);
    if (error) {
      return [{ file: error.code === 'no-team' ? TEAM_FILE : '.harness/config.json', reason: t('checks', `t12.error.${error.code}`, { detail: error.detail ?? '' }), fix: t('checks', 't12.configFix') }];
    }
    const current = ctx.readFile(CODEOWNERS_FILE);
    if (current == null) return [{ file: CODEOWNERS_FILE, reason: t('checks', 't12.missing'), fix }];
    if (current !== text) return [{ file: CODEOWNERS_FILE, reason: t('checks', 't12.outOfSync'), fix }];
    return [];
  },
};
