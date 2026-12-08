#!/usr/bin/env node
// One entry point of HalterX for a project (spec 6.9): the project's launcher (.harness/run.mjs) runs this file in the
// project root, with the command and its arguments. The plugin's commands (/harness:*) call the launcher.
//
//   gate …                 core/gate.mjs (the root is the current folder)
//   claim | release | status …   core/claims/cli.mjs
//   setup …                core/setup.mjs            (/harness:setup)
//   init …                 core/init.mjs             (/harness:init; also run directly on a project without a launcher)
//   guard                  core/hooks/guard.mjs      (PreToolUse hook; the event comes on stdin)
//   run <role> <item> …    core/runner/run.mjs       (/harness:run: an agent in a supervised terminal tab)
//   codeowners …           core/codeowners.mjs
//   platform-check …       core/platform-check.mjs   (/harness:platform-check: the project's settings on GitLab or GitHub)
//   halter <file> …        a file of the pinned Halter core (vendor/halter/core/<file>), e.g. the SessionStart profile hook
// Every command runs with HARNESS_TEP_HO_SO set to this project folder's Claude profile file (core/runner/runs.mjs), so
// Halter's profile hook never writes into the HalterX clone and projects do not share one profile.
// The exit code is the command's.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from './lib/i18n.mjs';
import { withProfileFile } from './runner/runs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const COMMANDS = {
  gate: 'gate.mjs',
  claim: 'claims/cli.mjs',
  release: 'claims/cli.mjs',
  status: 'claims/cli.mjs',
  setup: 'setup.mjs',
  init: 'init.mjs',
  guard: 'hooks/guard.mjs',
  run: 'runner/run.mjs',
  codeowners: 'codeowners.mjs',
  'platform-check': 'platform-check.mjs',
};
const KEEP_COMMAND_NAME = new Set(['claim', 'release', 'status']);

/** [script, args] for a command line, or null when unknown. */
export function resolveCommand([command, ...args]) {
  if (command === 'halter') {
    const file = args[0];
    const halterCore = join(HERE, '..', 'vendor', 'halter', 'core');
    const path = file ? resolve(halterCore, file) : null;
    if (!path || !path.startsWith(halterCore) || !existsSync(path)) return null;
    return [path, args.slice(1)];
  }
  const script = COMMANDS[command];
  if (!script) return null;
  return [join(HERE, script), KEEP_COMMAND_NAME.has(command) ? [command, ...args] : args];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const line = process.argv.slice(2);
  const resolved = resolveCommand(line);
  if (!resolved) {
    console.error(t('cli', 'unknown', { command: line.join(' '), commands: [...Object.keys(COMMANDS), 'halter <file>'].join(', ') }));
    process.exit(2);
  }
  const [script, args] = resolved;
  const r = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit', env: withProfileFile(process.env, process.cwd()) });
  process.exit(r.status ?? 1);
}
