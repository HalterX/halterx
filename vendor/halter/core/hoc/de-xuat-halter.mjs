#!/usr/bin/env node
// Proposals from a project to Halter (07/12/2026, spec C7). Halter never reads a project by itself, so faults and gaps of the
// harness seen in a project used to travel in the "harness debt" section of its progress file (80 lines at most, check K13)
// or, in creature-hunter-x, in a file of the Retro's own making inside one work item's folder. Now every project has
// .harness/de-xuat-halter.md: one section per proposal, "## <date> · <title>", with a line "trang_thai: <status>" that a
// machine can read (mo = open, the default; da-gui = handed to a Halter session; xong <Halter commit>; bo = dropped). The PM
// and the Retro write it; the PO carries it over. This command lists what is still open, from one or more projects:
//
//   node <Halter>/core/hoc/de-xuat-halter.mjs --goc <project> [--goc <project> …] [--tat-ca]
//
// Read only. Exit code 0; 2 for wrong use.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { t } from '../lib/i18n.mjs';

export const TEP_DE_XUAT_HALTER = '.harness/de-xuat-halter.md';
export const TRANG_THAI = ['mo', 'da-gui', 'xong', 'bo'];
// Still waiting for Halter: open, or handed over and not done yet
const CON_CHO = new Set(['mo', 'da-gui']);

/** The proposals of one file: [{ tieu_de, trang_thai, chi_tiet, dong }]; dong = the heading's line number (from 1). */
export function cacDeXuat(noiDung) {
  const ra = [];
  const dong = String(noiDung).replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, '')).split('\n');
  dong.forEach((d, i) => {
    const m = d.match(/^##\s+(.+?)\s*$/);
    if (m) ra.push({ tieu_de: m[1], trang_thai: 'mo', chi_tiet: null, dong: i + 1 });
    else if (ra.length) {
      const tt = d.match(/^trang_thai:\s*(\S+)(?:\s+(.*))?$/);
      if (tt) Object.assign(ra[ra.length - 1], { trang_thai: tt[1], chi_tiet: tt[2]?.trim() || null });
    }
  });
  return ra;
}

/** The proposals of project goc ([] without the file). */
export function deXuatCuaDuAn(goc) {
  const tep = join(goc, TEP_DE_XUAT_HALTER);
  return existsSync(tep) ? cacDeXuat(readFileSync(tep, 'utf8')) : [];
}

/** Those still waiting for Halter (open, or handed over and not done). A status Halter does not know counts as waiting. */
export const conCho = (ds) => ds.filter((d) => CON_CHO.has(d.trang_thai) || !TRANG_THAI.includes(d.trang_thai));

function chinh(args) {
  const goc = [];
  args.forEach((a, i) => {
    if (a === '--goc' && args[i + 1] && !args[i + 1].startsWith('--')) goc.push(resolve(args[i + 1]));
  });
  if (!goc.length) {
    console.error(t('hoc', 'deXuat.usage'));
    return 2;
  }
  const tatCa = args.includes('--tat-ca');
  for (const g of goc) {
    if (!existsSync(join(g, TEP_DE_XUAT_HALTER))) {
      console.log(t('hoc', 'deXuat.noFile', { name: basename(g), file: TEP_DE_XUAT_HALTER }));
      continue;
    }
    const ds = deXuatCuaDuAn(g);
    const hien = tatCa ? ds : conCho(ds);
    console.log(t('hoc', 'deXuat.project', { name: basename(g), file: join(g, TEP_DE_XUAT_HALTER), waiting: conCho(ds).length, total: ds.length }));
    for (const d of hien) console.log(`  - [${d.trang_thai}${d.chi_tiet ? ` ${d.chi_tiet}` : ''}] ${d.tieu_de} (${TEP_DE_XUAT_HALTER}:${d.dong})`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(chinh(process.argv.slice(2)));
