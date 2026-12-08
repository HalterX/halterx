// T7 · vendor-pinned: vendor/halter/ is exactly the pinned Halter commit (spec section 8, A14-3).
// Every file under vendor/halter/ must be listed in vendor/halter/VERSION with the same sha256, and every listed file must
// exist. A difference means someone edited the Halter core by hand instead of sending a proposal to Halter (rule 2).
// Hashes are over raw bytes: .gitattributes keeps vendor/halter/** out of line-ending conversion, so a converted file is red too.
// A repo without vendor/halter/ (a product repo) has nothing to check.
import { VENDOR_DIR, VERSION_FILE, parseVersion, sha256 } from '../lib/vendor.mjs';
import { t } from '../lib/i18n.mjs';

const PREFIX = `${VENDOR_DIR}/`;

export default {
  code: 'T7',
  name: 'vendor-pinned',
  description: 'vendor/halter/ matches the file list and hashes in vendor/halter/VERSION',
  modes: ['fast', 'full'],
  async check(ctx) {
    const onDisk = ctx.trackedFiles().filter((p) => p.startsWith(PREFIX) && p !== VERSION_FILE);
    const fix = t('checks', 't7.fix');
    if (!ctx.exists(VERSION_FILE)) {
      if (!onDisk.length) return [];
      return [{ file: VERSION_FILE, reason: t('checks', 't7.noVersion'), fix }];
    }
    const parsed = parseVersion(ctx.readFile(VERSION_FILE) ?? '');
    if (!parsed.ok) return [{ file: VERSION_FILE, reason: t('checks', `t7.version.${parsed.error}`), fix }];
    const listed = parsed.version.files;
    const failures = [];
    const seen = new Set();
    for (const path of onDisk) {
      const rel = path.slice(PREFIX.length);
      const bytes = ctx.readBytes(path);
      if (bytes == null) continue; // tracked but deleted on disk: reported below as missing
      seen.add(rel);
      if (!(rel in listed)) failures.push({ file: path, reason: t('checks', 't7.extra'), fix });
      else if (sha256(bytes) !== listed[rel]) failures.push({ file: path, reason: t('checks', 't7.edited'), fix });
    }
    for (const rel of Object.keys(listed).sort()) {
      if (!seen.has(rel)) failures.push({ file: `${PREFIX}${rel}`, reason: t('checks', 't7.missing'), fix });
    }
    return failures;
  },
};
