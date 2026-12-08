// Version of this HalterX copy, and where a project pins it (spec 6.9).
//   HalterX version: plugin/.claude-plugin/plugin.json ("version"), the one source; a release is the git tag v<version>.
//   Halter core pinned with it: vendor/halter/VERSION ("commit").
//   A project pins the HalterX version in .harness/config.json: "harness": { "version": "0.1.0" }.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HALTERX_ROOT } from './halter.mjs';
import { parseVersion, VERSION_FILE } from './vendor.mjs';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** Version of the HalterX copy at root (default: this one). */
export function halterxVersion(root = HALTERX_ROOT) {
  return readJson(join(root, 'plugin', '.claude-plugin', 'plugin.json')).version;
}

/** Commit of the Halter core pinned in the HalterX copy at root, or null. */
export function halterCommit(root = HALTERX_ROOT) {
  try {
    const v = parseVersion(readFileSync(join(root, VERSION_FILE), 'utf8'));
    return v.ok ? v.version.commit : null;
  } catch {
    return null;
  }
}

/** Version a project pins (.harness/config.json harness.version), or null. */
export const pinnedVersion = (config) => (typeof config?.harness?.version === 'string' ? config.harness.version : null);

/** The release tag of a version. */
export const tagOf = (version) => `v${version}`;
