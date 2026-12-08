// Runs the project's full gate in a child process and reads what git has not committed yet. Shared by the fast lane's
// machine check (core/dieu-phoi/lan-nhanh.mjs) and the end of a slice (`viec.mjs goi xong`, core/dieu-phoi/goi.mjs); kept
// apart from both because lan-nhanh.mjs imports viec.mjs, which must not import it back.
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { moiTruongChay } from '../review/do-xanh.mjs';

const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'gate.mjs');
const SO_DONG_CUOI = 25;

/** The full gate at HEAD, as the acceptance report runs it: { xanh, giay, cuoi } (cuoi: the last lines of its output). */
export function chayCongDayDu(goc) {
  const luc = Date.now();
  const r = spawnSync(process.execPath, [GATE, '--day-du'], { cwd: goc, encoding: 'utf8', env: moiTruongChay() });
  const dauRa = `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(/\r\n/g, '\n').trimEnd();
  return { xanh: r.status === 0, giay: Math.round((Date.now() - luc) / 1000), cuoi: dauRa.split('\n').slice(-SO_DONG_CUOI).join('\n') };
}

/** Tracked files changed and not committed, outside .harness/ (a machine check judges commits, not the working tree). */
export function chuaCommit(goc) {
  try {
    return execFileSync('git', ['-C', goc, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .map((d) => d.slice(3).trim())
      .filter((p) => p && !p.startsWith('.harness/'));
  } catch {
    return [];
  }
}
