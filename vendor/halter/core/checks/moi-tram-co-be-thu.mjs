// K7 · moi-tram-co-be-thu: every check must have at least one break test.
// Why: a check that has never been shown to report red cannot be trusted (P5).
// Looks in <goc>/core/checks/; a repo without this directory has nothing to check.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '../lib/i18n.mjs';

export default {
  ma: 'K7',
  ten: 'moi-tram-co-be-thu',
  mo_ta: 'Every core/checks/<ten>.mjs has at least one directory core/checks/be-thu/<ten>/<ca>/',
  che_do: ['nhanh', 'day-du'],
  async kiem({ goc }) {
    const thuMucTram = join(goc, 'core', 'checks');
    if (!existsSync(thuMucTram)) return [];
    const loi = [];
    for (const f of readdirSync(thuMucTram).filter((x) => x.endsWith('.mjs'))) {
      const ten = f.slice(0, -'.mjs'.length);
      const thuMucBeThu = join(thuMucTram, 'be-thu', ten);
      // A case named "xanh-…" is a green case (must not report red), so it does not count as a break test.
      const ca = existsSync(thuMucBeThu)
        ? readdirSync(thuMucBeThu).filter((d) => !d.startsWith('xanh-') && statSync(join(thuMucBeThu, d)).isDirectory())
        : [];
      if (!ca.length) {
        loi.push({
          tep: `core/checks/${f}`,
          ly_do: t('checks', 'k7.noBreakTest', { name: ten }),
          cach_sua: t('checks', 'k7.fix', { name: ten }),
        });
      }
    }
    return loi;
  },
};
