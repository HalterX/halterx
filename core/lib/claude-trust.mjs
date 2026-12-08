// Whether Claude Code trusts a folder in a Claude profile (spec 4.5). A session that starts in a folder the profile does not
// trust yet first shows "Do you trust the files in this folder?" and waits: the runner's handoff is not sent until someone
// answers in the tab. The runner and /harness:setup warn before that happens.
//
// Claude Code keeps trust in its global config file: <CLAUDE_CONFIG_DIR>/.claude.json, or ~/.claude.json for the default
// profile, under projects["<folder, forward slashes>"].hasTrustDialogAccepted. A trusted parent folder counts for the
// folders below it.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/** Claude Code's global config file of a profile (configDir null: the default profile). */
export const claudeGlobalConfig = (configDir, home = homedir()) => (configDir ? join(configDir, '.claude.json') : join(home, '.claude.json'));

const key = (p, win) => {
  const k = resolve(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return win ? k.toLowerCase() : k;
};

/**
 * 'trusted', 'untrusted' (no config file yet, or neither the folder nor a parent is trusted) or 'unknown' (the file cannot
 * be read as Claude Code's config: say nothing rather than warn wrongly).
 */
export function folderTrust(root, configDir, { home = homedir(), win = process.platform === 'win32' } = {}) {
  const file = claudeGlobalConfig(configDir, home);
  if (!existsSync(file)) return 'untrusted';
  let projects;
  try {
    projects = JSON.parse(readFileSync(file, 'utf8'))?.projects;
  } catch {
    return 'unknown';
  }
  if (!projects || typeof projects !== 'object') return 'unknown';
  const trusted = new Set(Object.entries(projects).filter(([, v]) => v?.hasTrustDialogAccepted === true).map(([k]) => key(k, win)));
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    if (trusted.has(key(dir, win))) return 'trusted';
    if (dirname(dir) === dir) return 'untrusted';
  }
}
