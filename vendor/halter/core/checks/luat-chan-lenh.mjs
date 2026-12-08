// K10 · luat-chan-lenh: checks the rule set of the command-blocking hook (core/hooks/chan-lenh.mjs).
//   core/hooks/be-thu/xau.txt: each line is a command that MUST be blocked.
//   core/hooks/be-thu/tot.txt: each line is a command that must NOT be blocked.
// Empty lines and lines starting with # are skipped. The character ⏎ inside a line means a newline
// (to write multi-line commands such as heredocs). Spec: C3-1.
// A line "TEP <path>" tests the file-edit rule (phanXuTep) for a project without a permissions table;
// a line "TEP-DU-AN <path>" tests it for a project with an agent permissions table (quyen_sua);
// a line "AGENT <subagent_type>" tests a call of the subagent tool (phanXuAgent).
import { phanXu, phanXuAgent, phanXuTep } from '../hooks/chan-lenh.mjs';
import { t } from '../lib/i18n.mjs';

function quyetDinh(dong) {
  if (dong.startsWith('AGENT ')) return phanXuAgent(dong.slice(6).trim());
  if (dong.startsWith('TEP-DU-AN ')) return phanXuTep(dong.slice(10).trim(), { quyen_sua: { dev: ['src/**'] } });
  if (dong.startsWith('TEP ')) return phanXuTep(dong.slice(4).trim(), {});
  return phanXu(dong);
}

const docDanhSach = (s) =>
  (s ?? '')
    .split('\n')
    .map((x) => x.trim())
    .filter((x) => x && !x.startsWith('#'))
    .map((x) => x.replace(/⏎/g, '\n'));

export default {
  ma: 'K10',
  ten: 'luat-chan-lenh',
  mo_ta: 'The hook blocks every command in the bad list and lets every command in the good list through',
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    const xau = docDanhSach(ctx.docTep('core/hooks/be-thu/xau.txt'));
    const tot = docDanhSach(ctx.docTep('core/hooks/be-thu/tot.txt'));
    const loi = [];
    for (const lenh of xau) {
      if (!quyetDinh(lenh).chan) {
        loi.push({
          tep: 'core/hooks/be-thu/xau.txt',
          ly_do: t('checks', 'k10.leaked', { command: lenh }),
          cach_sua: t('checks', 'k10.leakedFix'),
        });
      }
    }
    for (const lenh of tot) {
      const r = quyetDinh(lenh);
      if (r.chan) {
        loi.push({
          tep: 'core/hooks/be-thu/tot.txt',
          ly_do: t('checks', 'k10.falseBlock', { rule: r.luat, command: lenh }),
          cach_sua: t('checks', 'k10.falseBlockFix'),
        });
      }
    }
    return loi;
  },
};
