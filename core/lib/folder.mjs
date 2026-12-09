// One name per folder, whatever path reaches it (spec 4.5). On macOS the temporary folders under /var are a link to
// /private/var and process.cwd() gives the real path; on Windows a junction gives a folder a second path. Comparing paths
// as text would make one folder two: the runner's parallel rule, the profile file of a folder and the Claude trust of a
// folder compare canonicalFolder() instead.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

/** The real path when the folder exists (links resolved), without a final slash; a missing folder stays as given, made absolute. */
export function canonicalFolder(path) {
  const abs = resolve(path);
  let real = abs;
  try {
    real = realpathSync.native(abs);
  } catch {
    /* not there: as given */
  }
  return real.replace(/[\\/]+$/, '');
}
