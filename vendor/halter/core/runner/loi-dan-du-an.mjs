// The project's standing instructions for agents (07/12/2026, spec C7; creature-hunter-x: approved lessons about how an agent
// should work, that no check or test can enforce, ended up in a block the PM had to copy by hand at the end of every handoff,
// kept inside one work item's folder where the next work item would not see it). They live in docs/loi-dan.md, one section
// per role ("## dev", "## qa"…) plus "## all"; the Retro writes there only lessons the PO approved. Both runners add the "all"
// section and the section of the role they run to the agent's system prompt, in every run, resumed ones included. The PM, who
// is not run by a runner, reads its own section itself.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '../lib/i18n.mjs';

export const TEP_LOI_DAN = 'docs/loi-dan.md';
// Every line is read in every run: past this many characters the runner says so (the instructions are still all given)
export const DAI_TOI_DA = 6000;

/** The sections of a standing-instructions file: { all: text, dev: text… }; headings "## <role>", comments and blanks dropped. */
export function cacPhan(noiDung) {
  const phan = {};
  let hienTai = null;
  for (const dong of String(noiDung).replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const m = dong.match(/^##\s+(\S+)\s*$/);
    if (m) {
      hienTai = m[1].toLowerCase();
      phan[hienTai] ??= [];
    } else if (hienTai) phan[hienTai].push(dong);
  }
  return Object.fromEntries(Object.entries(phan).map(([k, v]) => [k, v.join('\n').trim()]).filter(([, v]) => v));
}

/**
 * What the runner adds for role `agent` in project goc: { vanBan, dai } or null when the file has nothing for it.
 * vanBan: a title naming the file, then the "all" section and the role's section.
 */
export function loiDanDuAn(goc, agent) {
  const tep = join(goc, TEP_LOI_DAN);
  if (!existsSync(tep)) return null;
  const phan = cacPhan(readFileSync(tep, 'utf8'));
  const noiDung = [phan.all, phan[String(agent).toLowerCase()]].filter(Boolean);
  if (!noiDung.length) return null;
  const vanBan = `${t('runner', 'loiDan.title', { file: TEP_LOI_DAN, role: agent })}\n\n${noiDung.join('\n\n')}`;
  return { vanBan, dai: vanBan.length };
}

/** loiDanDuAn as text for --append-system-prompt; warns on stderr when it is long. null when there is nothing. */
export function vanBanLoiDan(goc, agent) {
  const ld = loiDanDuAn(goc, agent);
  if (!ld) return null;
  if (ld.dai > DAI_TOI_DA) console.error(t('runner', 'loiDan.long', { file: TEP_LOI_DAN, chars: ld.dai, max: DAI_TOI_DA }));
  return ld.vanBan;
}
