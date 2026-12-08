// K3 · con-tro-tai-lieu: docs must not point to files that do not exist.
//   - Markdown links [text](path) in every .md file: internal paths must exist.
//   - In map files (by default CLAUDE.md, AGENTS.md, README.md at the root), paths inside `...`
//     must exist too, when their first directory really exists in the repo.
// Idea borrowed from soi-con-tro-tai-lieu.mjs (project DuAnB). Spec: C2, P8.
import { posix } from 'node:path';
import { t } from '../lib/i18n.mjs';

const BAN_DO_MAC_DINH = ['CLAUDE.md', 'AGENTS.md', 'README.md'];
const RE_LIEN_KET = /\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const RE_MA = /`([^`\s]+)`/g;
const RE_DUONG_DAN = /^[\w.@-]+(?:\/[\w.@-]+)+\/?$/;

const boKhoiMa = (s) => s.replace(/```[\s\S]*?```/g, '');

export default {
  ma: 'K3',
  ten: 'con-tro-tai-lieu',
  mo_ta: 'Links and paths in docs point to files that exist',
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    const banDo = new Set(ctx.cauHinh.ban_do ?? BAN_DO_MAC_DINH);
    const loi = [];
    for (const rel of ctx.tepDuocTheoDoi('K3').filter((p) => p.endsWith('.md'))) {
      const noiDung = ctx.docTep(rel);
      if (noiDung == null) continue;
      const van = boKhoiMa(noiDung);
      for (const m of van.matchAll(RE_LIEN_KET)) {
        const dich = m[1];
        if (/^[a-z][a-z0-9+.-]*:/i.test(dich) || dich.startsWith('#')) continue;
        let duong = dich.split('#')[0].split('?')[0];
        if (!duong) continue;
        try {
          duong = decodeURI(duong);
        } catch {
          /* keep as is */
        }
        const dayDu = duong.startsWith('/') ? duong.slice(1) : posix.normalize(posix.join(posix.dirname(rel), duong));
        if (!ctx.tonTai(dayDu)) {
          loi.push({
            tep: rel,
            ly_do: t('checks', 'k3.brokenLink', { target: dich, path: dayDu }),
            cach_sua: t('checks', 'k3.brokenLinkFix'),
          });
        }
      }
      if (!banDo.has(rel)) continue;
      for (const m of van.matchAll(RE_MA)) {
        const tok = m[1];
        if (!RE_DUONG_DAN.test(tok)) continue;
        if (!ctx.tonTai(tok.split('/')[0])) continue;
        if (!ctx.tonTai(tok.replace(/\/$/, ''))) {
          loi.push({
            tep: rel,
            ly_do: t('checks', 'k3.brokenMapPath', { path: tok }),
            cach_sua: t('checks', 'k3.brokenMapPathFix'),
          });
        }
      }
    }
    return loi;
  },
};
