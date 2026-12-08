// K11 · electron-setposition: Electron apps do not move windows with setPosition.
// Lesson L-0006 (hit twice in VIEC-001 of the Mascot AI app, approved by the PO 28/11/2026): on a display with non-integer
// scaling (e.g. 150%), every setPosition makes Windows re-round the window size; one drag pushed the height from 211 to 246.
// Applies only to projects with Electron in package.json.
import { t } from '../lib/i18n.mjs';

const DUOI_TEP = /\.(?:m?js|cjs|ts|mts|cts)$/;

export default {
  ma: 'K11',
  ten: 'electron-setposition',
  mo_ta: 'Electron apps move windows with setBounds and the intended size, not setPosition',
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    let goi;
    try {
      goi = JSON.parse(ctx.docTep('package.json') ?? 'null');
    } catch {
      return [];
    }
    if (!goi || !{ ...goi.dependencies, ...goi.devDependencies }.electron) return [];
    const loi = [];
    for (const rel of ctx.tepDuocTheoDoi('K11').filter((p) => DUOI_TEP.test(p) && !p.includes('node_modules/'))) {
      const dong = (ctx.docTep(rel) ?? '').split('\n');
      dong.forEach((d, i) => {
        if (/\.setPosition\s*\(/.test(d) && !/^\s*(\/\/|\*)/.test(d)) {
          loi.push({
            tep: `${rel}:${i + 1}`,
            ly_do: t('checks', 'k11.setPosition'),
            cach_sua: t('checks', 'k11.fix'),
          });
        }
      });
    }
    return loi;
  },
};
