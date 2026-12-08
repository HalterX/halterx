// K4 · ban-do-ngan: CLAUDE.md must exist, be at most 100 lines and at most 8 KB.
// Why: CLAUDE.md is a map pointing into docs/, not the place that holds every rule (P8). Every session of every agent loads it.
// Size ceiling (added 02/12/2026): counting lines alone still lets the file grow by writing very long lines.
// Basis: OpenAI "Harness engineering" (an AGENTS.md of about 100 lines used as a map).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '../lib/i18n.mjs';

const GIOI_HAN = 100;
const GIOI_HAN_BYTE = 8_000;

export default {
  ma: 'K4',
  ten: 'ban-do-ngan',
  mo_ta: `CLAUDE.md exists, at most ${GIOI_HAN} lines and ${GIOI_HAN_BYTE / 1000} KB`,
  che_do: ['nhanh', 'day-du'],
  async kiem({ goc }) {
    const tep = join(goc, 'CLAUDE.md');
    if (!existsSync(tep)) {
      return [{
        tep: 'CLAUDE.md',
        ly_do: t('checks', 'k4.missing'),
        cach_sua: t('checks', 'k4.missingFix'),
      }];
    }
    const noiDung = readFileSync(tep, 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const dong = noiDung.split('\n');
    const byte = Buffer.byteLength(noiDung, 'utf8');
    const cachSua = t('checks', 'k4.fix');
    if (dong.length > GIOI_HAN) {
      return [{ tep: 'CLAUDE.md', ly_do: t('checks', 'k4.tooManyLines', { lines: dong.length, limit: GIOI_HAN }), cach_sua: cachSua }];
    }
    if (byte > GIOI_HAN_BYTE) {
      return [{ tep: 'CLAUDE.md', ly_do: t('checks', 'k4.tooManyBytes', { bytes: byte, limit: GIOI_HAN_BYTE }), cach_sua: cachSua }];
    }
    return [];
  },
};
