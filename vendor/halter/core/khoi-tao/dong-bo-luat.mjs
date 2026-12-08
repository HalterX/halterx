// Rules and tools for AI that a project already has, when the harness is adopted into it (03/12/2026; spec C1-10).
//
// The harness does not merge them by itself (they are the PO's rules, in other tools' formats). The install does two things:
//   - CLAUDE.md gets one pointer line, just above the harness block, to the rule files written for other AI tools
//     (AGENTS.md, .cursorrules, …), so agents read them too; outside the block, so an upgrade keeps it;
//   - a draft request docs/yeu-cau/YC-000-dong-bo-luat.md lists everything found (rule files, the project's own Claude Code
//     agents, commands and skills, git hook managers, CI) for an agent to propose, item by item, and for the PO to decide.
// Nothing found: neither is written.
import { t } from '../lib/i18n.mjs';
import { timCi, timKhungHook, timLuatKhac, timTaiNguyenClaude } from './xem-truoc.mjs';

export const TEP_YEU_CAU_DONG_BO = 'docs/yeu-cau/YC-000-dong-bo-luat.md';

const k = (key, params) => t('khoi-tao', `dongBo.${key}`, params);
const ma = (ds) => ds.map((x) => `\`${x}\``).join(', ');

/** What the project already has: { luatKhac, claude: { agents, trungVai, commands, skills }, khung, ci }. */
export function timLuatCo(goc) {
  return { luatKhac: timLuatKhac(goc), claude: timTaiNguyenClaude(goc), khung: timKhungHook(goc), ci: timCi(goc) };
}

/** Anything worth a reconciling request. */
export const coGiDeDongBo = (l) => [l.luatKhac, l.claude.agents, l.claude.commands, l.claude.skills, l.khung, l.ci].some((x) => x.length > 0);

/** The pointer line put above the harness block of CLAUDE.md; '' when there is no other rule file. */
export const dongConTro = (luatKhac) => (luatKhac.length ? k('pointer', { files: ma(luatKhac), request: TEP_YEU_CAU_DONG_BO }) : '');

/** The draft request: a normal request file (spec 8.1), lane chinh-nho, with what was found listed under it. */
export function yeuCauDongBo(l, ngay) {
  const dong = [k('title'), k('want'), k('forWhom'), k('lane'), k('doneWhen'), k('outOfScope'), '', k('found', { date: ngay })];
  if (l.luatKhac.length) dong.push(k('ruleFiles', { files: ma(l.luatKhac) }));
  if (l.claude.agents.length) dong.push(k('agents', { agents: l.claude.agents.join(', ') }));
  if (l.claude.trungVai.length) dong.push(k('agentsOverlap', { agents: l.claude.trungVai.join(', ') }));
  if (l.claude.commands.length) dong.push(k('commands', { files: l.claude.commands.join(', ') }));
  if (l.claude.skills.length) dong.push(k('skills', { files: l.claude.skills.join(', ') }));
  if (l.khung.length) dong.push(k('hookManagers', { files: ma(l.khung) }));
  if (l.ci.length) dong.push(k('ci', { files: ma(l.ci) }));
  dong.push('', k('how'));
  return `${dong.join('\n')}\n`;
}
