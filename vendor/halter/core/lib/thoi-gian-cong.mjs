// How long each gate run took (05/12/2026): one JSON line per run in a file inside the repo's git directory, so it can never
// end up in a commit. The gate writes it; docThoiGianCong reads it back. Before, nothing recorded the time of the gate, so a
// fast gate that took 70 to 175 seconds at every commit (a project whose test_nhanh was its whole suite) showed up nowhere.
//
// A line: { luc: ISO time, che_do: 'nhanh' | 'day-du' | 'commit-msg', giay, xanh, tram: { K5: 12.3 }, canh_bao }
//   tram holds only the checks that took half a second or more; canh_bao is the number of warnings.
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const TEN_TEP = 'harness-gate-thoi-gian.jsonl';
const KICH_THUOC_TOI_DA = 1024 * 1024;
const SO_DONG_GIU = 2000;

/**
 * The repo's git directory, found without starting git (starting a process costs more than writing the line); null when
 * goc is not the root of a working tree. A linked worktree or a submodule has a .git FILE that names the directory.
 */
export function thuMucGit(goc) {
  const p = join(goc, '.git');
  try {
    if (statSync(p).isDirectory()) return p;
    const m = readFileSync(p, 'utf8').match(/^gitdir:\s*(.+)$/m);
    return m ? resolve(goc, m[1].trim()) : null;
  } catch {
    return null;
  }
}

/** Where the log of goc lives; null outside a git working tree (then nothing is recorded). */
export function tepThoiGian(goc) {
  const thuMuc = thuMucGit(goc);
  return thuMuc ? join(thuMuc, TEN_TEP) : null;
}

/** Append one run. Never throws: a log that cannot be written must not turn the gate red. Returns the file, or null. */
export function ghiThoiGianCong(goc, dong) {
  const tep = tepThoiGian(goc);
  if (!tep) return null;
  try {
    appendFileSync(tep, `${JSON.stringify(dong)}\n`);
    // Keep the file small: past 1 MiB only the most recent runs stay
    if (statSync(tep).size > KICH_THUOC_TOI_DA) {
      writeFileSync(tep, `${readFileSync(tep, 'utf8').trimEnd().split('\n').slice(-SO_DONG_GIU).join('\n')}\n`);
    }
    return tep;
  } catch {
    return null;
  }
}

/** The recorded runs, oldest first; [] when there is no log. Broken lines are skipped. */
export function docThoiGianCong(goc) {
  const tep = tepThoiGian(goc);
  if (!tep) return [];
  let noiDung;
  try {
    noiDung = readFileSync(tep, 'utf8');
  } catch {
    return [];
  }
  const ra = [];
  for (const dong of noiDung.split('\n')) {
    if (!dong.trim()) continue;
    try {
      ra.push(JSON.parse(dong));
    } catch {
      /* a line cut short by a crash */
    }
  }
  return ra;
}
