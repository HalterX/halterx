// Helpers shared by tests only.
import { rmSync } from 'node:fs';

/**
 * Removes a temp folder. Windows may hold a file or folder for a while (antivirus, a git or node process ending), so retry;
 * if it is still locked, leave it: a left-over temp folder is harmless and must not fail a test that passed.
 */
export function cleanTemp(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (e) {
    if (process.platform !== 'win32' || !['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(e.code)) throw e;
  }
}
