// T10 · project-layout: files that sit where the harness does not look for them (spec 6.3, 6.9, 6.13, A14-5). Warnings
// only: the layout of an existing project is fixed once for the whole team (/harness:init --adopt), not commit by commit.
//   - a PRD outside docs/prd/ (file name with "prd" as a word);
//   - acceptance tests outside tests/acceptance/ (a folder named acceptance, acceptance-tests or Halter's nghiem-thu);
//   - a role pack (.harness/roles/<role>/) holding hooks, Claude Code or MCP config, or keys: the runner does not load
//     hooks or config from a pack, and keys never belong in the repo;
//   - a project agent or command named like a harness role (.claude/agents/dev.md…), or commands under .claude/commands/harness/
//     (the plugin's /harness:* namespace);
//   - files left in .harness/upgrade/: an upgrade change request is approved only when SM has merged them all (spec 6.9).
// Off in a repo that is not a HalterX project (no .harness/config.json).
import { HARNESS_ROLES } from '../lib/halter.mjs';
import { t } from '../lib/i18n.mjs';

const PRD_HOME = 'docs/prd/';
const ACCEPTANCE_HOME = 'tests/acceptance/';
const ACCEPTANCE_DIRS = new Set(['acceptance', 'acceptance-tests', 'nghiem-thu']);
const ROLE_PACK = /^\.harness\/roles\/[^/]+\/(.+)$/;
const PACK_HOOK_OR_CONFIG = /(^|\/)(hooks|\.githooks|\.claude)\/|(^|\/)(settings(\.local)?\.json|hooks\.json|\.mcp\.json|plugin\.json)$/;
const PACK_KEY = /(^|\/)(\.env(\..+)?|\.secrets\.env|id_(rsa|ed25519|ecdsa)[^/]*|credentials[^/]*\.json)$|\.(pem|key|p12|pfx)$/i;
const PRD_NAME = /(^|[-_. ])prd([-_. ]|$)/i;
const CLAUDE_ITEM = /^\.claude\/(agents|commands)\/([^/]+)\.md$/;
const UPGRADE_DIR = '.harness/upgrade/';

const warn = (file, key, params) => ({ file, reason: t('checks', `t10.${key}`, params), fix: t('checks', `t10.${key}Fix`, params), level: 'warning' });
const baseName = (p) => p.slice(p.lastIndexOf('/') + 1);

export default {
  code: 'T10',
  name: 'project-layout',
  description: 'Files sit where the HalterX layout expects them (warnings only)',
  modes: ['fast', 'full'],
  async check(ctx) {
    if (!ctx.exists('.harness/config.json')) return [];
    const out = [];
    for (const file of ctx.trackedFiles('T10')) {
      const pack = ROLE_PACK.exec(file);
      if (pack) {
        if (PACK_KEY.test(pack[1])) out.push(warn(file, 'packKey'));
        else if (PACK_HOOK_OR_CONFIG.test(pack[1])) out.push(warn(file, 'packHook'));
        continue;
      }
      if (file.startsWith(UPGRADE_DIR)) {
        out.push(warn(file, 'upgradeLeft'));
        continue;
      }
      const item = CLAUDE_ITEM.exec(file);
      if (item && HARNESS_ROLES.includes(item[2].toLowerCase())) {
        out.push(warn(file, item[1] === 'agents' ? 'agentRole' : 'commandRole', { role: item[2].toLowerCase() }));
        continue;
      }
      if (file.startsWith('.claude/commands/harness/')) {
        out.push(warn(file, 'commandNamespace'));
        continue;
      }
      if (file.startsWith('.harness/')) continue;
      const name = baseName(file);
      if (!file.startsWith(PRD_HOME) && /\.(md|docx?)$/i.test(name) && PRD_NAME.test(name.replace(/\.[^.]+$/, ''))) {
        out.push(warn(file, 'prdOutside'));
        continue;
      }
      const dirs = file.split('/').slice(0, -1);
      if (!file.startsWith(ACCEPTANCE_HOME) && !file.startsWith(PRD_HOME) && dirs.some((d) => ACCEPTANCE_DIRS.has(d.toLowerCase()))) {
        out.push(warn(file, 'acceptanceOutside'));
      }
    }
    return out;
  },
};
