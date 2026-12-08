// K8 · quyen-sua: each agent may only edit inside its own write zone (spec section 6.2, P2).
// Runs in the commit-msg hook because it needs the commit message to know who is committing.
// Enabled only when the COMMITTED .harness/config.json has "quyen_sua": { "<agent>": ["<glob>", ...] }.
// It reads the committed permissions table, not the file on disk: otherwise an agent could edit the config to grant itself
// permission in that very commit and pass (hole found in stage 3). The root commit (installing the harness) has no rules yet.
// The commit message must have a line "Agent: <ten>"; the PO uses "Agent: nguoi" (the hook stops agents from signing as the PO).
// That line must be in the LAST PARAGRAPH (the trailer block, no blank line in between), with a single name. Seen in ghi-chu
// 01/12 (debt 8): the agent wrote "Agent: dev", a blank line, then "Co-Authored-By: …", so git did not treat Agent as a
// trailer; K8 used to take the first "Agent:" line anywhere and let it pass. It is not required to be the very last line,
// because Claude Code always appends Co-Authored-By at the end: "Agent: dev" right above that line is correct.
import { khop } from '../lib/glob.mjs';
import { t } from '../lib/i18n.mjs';

const RE_AGENT = /^Agent:\s*([\w-]+)\s*$/i;

/** Reads the Agent signature of a commit message: { tenCacDong (every name, in order), trongDoanCuoi (names in the last paragraph) }. */
export function docChuKy(thongDiep) {
  // Lines starting with # are git comments that may still be in the message file when the hook runs
  const dong = String(thongDiep ?? '').replace(/\r\n/g, '\n').split('\n').filter((d) => !d.startsWith('#'));
  let cuoi = dong.length - 1;
  while (cuoi >= 0 && !dong[cuoi].trim()) cuoi--;
  let dau = cuoi;
  while (dau > 0 && dong[dau - 1].trim()) dau--;
  const ten = (ds) => ds.map((d) => RE_AGENT.exec(d.trim())?.[1]?.toLowerCase()).filter(Boolean);
  return { tenCacDong: ten(dong), trongDoanCuoi: ten(dong.slice(dau, cuoi + 1)) };
}

export default {
  ma: 'K8',
  ten: 'quyen-sua',
  mo_ta: "An agent's commit only touches directories in that agent's write zone",
  che_do: ['commit-msg'],
  async kiem(ctx) {
    const quyen = ctx.cauHinhDaCommit.quyen_sua;
    if (!quyen) return [];
    const { tenCacDong, trongDoanCuoi } = docChuKy(ctx.thongDiepCommit);
    const viDu = t('checks', 'k8.example');
    const cacTen = Object.keys(quyen).join(', ');
    if (!tenCacDong.length) {
      return [{
        tep: null,
        ly_do: t('checks', 'k8.missingAgent'),
        cach_sua: t('checks', 'k8.missingAgentFix', { example: viDu, names: cacTen }),
      }];
    }
    if (new Set(tenCacDong).size > 1) {
      return [{
        tep: null,
        ly_do: t('checks', 'k8.multipleAgents', { names: [...new Set(tenCacDong)].join(', ') }),
        cach_sua: t('checks', 'k8.multipleAgentsFix', { example: viDu }),
      }];
    }
    if (!trongDoanCuoi.length) {
      return [{
        tep: null,
        ly_do: t('checks', 'k8.notInTrailer', { name: tenCacDong[0] }),
        cach_sua: t('checks', 'k8.notInTrailerFix', { name: tenCacDong[0], example: viDu }),
      }];
    }
    const ten = trongDoanCuoi[0];
    if (ten === 'nguoi') return [];
    const vung = quyen[ten];
    if (!vung) {
      return [{
        tep: null,
        ly_do: t('checks', 'k8.unknownAgent', { name: ten }),
        cach_sua: t('checks', 'k8.unknownAgentFix', { names: cacTen }),
      }];
    }
    return ctx
      .thayDoi()
      .filter(({ tep }) => !khop(tep, vung))
      .map(({ tep }) => ({
        tep,
        ly_do: t('checks', 'k8.outsideZone', { name: ten, zone: vung.join(', ') }),
        cach_sua: t('checks', 'k8.outsideZoneFix'),
      }));
  },
};
