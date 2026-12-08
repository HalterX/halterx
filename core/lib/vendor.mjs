// The pinned copy of the Halter core in vendor/halter/ (spec 6.9, Q15).
// vendor/halter/VERSION records the source commit and the sha256 of every copied file. Nobody edits this directory by hand:
// T7 (vendor-pinned) compares every file with this list. Shared by scripts/update-vendor.mjs and T7.
import { createHash } from 'node:crypto';

export const VENDOR_DIR = 'vendor/halter';
export const VERSION_FILE = `${VENDOR_DIR}/VERSION`;

/**
 * Paths of the Halter repo copied into vendor/halter/ (plan for stage 1, Q-2). LICENSE: the Halter core's license, which a
 * public release must carry (DEC 0008, package N4); a commit without it copies the rest.
 */
export const VENDOR_PATHS = ['LICENSE', 'core', 'plugin', 'templates/du-an'];

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Parses the content of VERSION. Returns { ok: true, version } or { ok: false, error } (error is a short English code:
 * "bad-json" or "no-files"), so that callers decide how to report it.
 */
export function parseVersion(text) {
  let version;
  try {
    version = JSON.parse(text);
  } catch {
    return { ok: false, error: 'bad-json' };
  }
  if (!version || typeof version.files !== 'object' || version.files === null || Array.isArray(version.files)) {
    return { ok: false, error: 'no-files' };
  }
  return { ok: true, version };
}
