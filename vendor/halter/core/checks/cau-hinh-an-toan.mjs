// K9 · cau-hinh-an-toan: Claude Code permission files must not pre-approve dangerous commands.
// Reads .claude/settings.json, .claude/settings.local.json (even when gitignored) and every other
// .claude/settings*.json in the repo (e.g. under templates/).
// Lesson from project DuAnC: "allow" entries for deploy/seed to prod bypassed the very rule "must ask first".
// Spec: C3-2, P1.
import { t } from '../lib/i18n.mjs';

const RE_NGUY_HIEM = /(?:\bprod(?:uction)?\b|\bdeploy\b|\bseed\b|--force\b|\bpush\s+-f\b|\brm\s+-[a-z]*r|reset\s+--hard|--no-verify|\.secrets\.env)/i;
const TEP_CO_DINH = ['.claude/settings.json', '.claude/settings.local.json'];

export default {
  ma: 'K9',
  ten: 'cau-hinh-an-toan',
  mo_ta: 'permissions.allow holds no dangerous command; permission-bypass mode is not enabled',
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    const tep = new Set(TEP_CO_DINH.filter((p) => ctx.tonTai(p)));
    for (const p of ctx.tepDuocTheoDoi('K9')) if (/(^|\/)\.claude\/settings[^/]*\.json$/.test(p)) tep.add(p);
    const loi = [];
    for (const rel of tep) {
      let cauHinh;
      try {
        cauHinh = JSON.parse(ctx.docTep(rel));
      } catch (e) {
        loi.push({ tep: rel, ly_do: t('checks', 'k9.badJson', { error: e.message }), cach_sua: t('checks', 'k9.badJsonFix') });
        continue;
      }
      const quyen = cauHinh?.permissions ?? {};
      for (const dong of quyen.allow ?? []) {
        if (RE_NGUY_HIEM.test(dong)) {
          loi.push({
            tep: rel,
            ly_do: t('checks', 'k9.dangerousAllow', { entry: dong }),
            cach_sua: t('checks', 'k9.dangerousAllowFix'),
          });
        }
      }
      if (quyen.defaultMode === 'bypassPermissions') {
        loi.push({
          tep: rel,
          ly_do: t('checks', 'k9.bypass'),
          cach_sua: t('checks', 'k9.bypassFix'),
        });
      }
    }
    return loi;
  },
};
