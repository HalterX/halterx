#!/usr/bin/env node
// Install once on each person's machine (spec 6.9, step 3): run from the HalterX clone checked out at the project's tag.
//
//   node <HalterX>/scripts/install-plugin.mjs
//
// 1. Writes ~/.halterx/home: the path of this HalterX clone. /harness:init finds HalterX through it on a project that has no
//    launcher yet; a project's launcher (.harness/run.mjs) falls back to it when .harness/halterx.local is missing.
//    HALTERX_HOME, when set, wins over this file everywhere.
// 2. Adds this repo as the Claude Code marketplace "halterx" (.claude-plugin/marketplace.json → plugin/), or refreshes it.
// 3. Installs the plugin harness@halterx for the user, or updates it when another version is installed ("install" does not
//    replace an installed copy, so a session would keep reading old agents without anyone noticing).
// A machine that also has Halter's own plugin (harness@halter, the harness keeper's) keeps it: the project's committed
// .claude/settings.json turns harness@halterx on and harness@halter off, and /harness:setup checks it.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HALTERX_ROOT } from '../core/lib/halter.mjs';
import { t } from '../core/lib/i18n.mjs';
import { halterxVersion } from '../core/lib/version.mjs';

export const MARKETPLACE = 'halterx';
export const PLUGIN = `harness@${MARKETPLACE}`;
export const HOME_FILE = join(homedir(), '.halterx', 'home');
const k = (key, params) => t('install', key, params);

function runClaude(args) {
  const r = spawnSync('claude', args, { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), error: r.error };
}

/** The user-scope copy of harness@halterx in "claude plugin list --json", or null. */
export function installedCopy(listJson) {
  let list;
  try {
    list = JSON.parse(listJson);
  } catch {
    return null;
  }
  return (Array.isArray(list) ? list : []).find((p) => p.id === PLUGIN && p.scope === 'user') ?? null;
}

/** Runs the three steps. Returns the lines to print. claude: injectable for tests. */
export function installPlugin({ root = HALTERX_ROOT, homeFile = HOME_FILE, claude = runClaude } = {}) {
  const steps = [];
  const path = root.replace(/\\/g, '/');
  mkdirSync(join(homeFile, '..'), { recursive: true });
  writeFileSync(homeFile, `${path}\n`);
  steps.push(k('homeWritten', { file: homeFile, path }));

  const markets = claude(['plugin', 'marketplace', 'list']);
  if (markets.error) throw new Error(k('noClaude', { reason: markets.error.code ?? markets.error.message }));
  if (new RegExp(`(^|[^\\w-])${MARKETPLACE}([^\\w-]|$)`, 'm').test(markets.out)) {
    const up = claude(['plugin', 'marketplace', 'update', MARKETPLACE]);
    if (up.code !== 0) throw new Error(k('marketUpdateFailed', { output: up.out }));
    steps.push(k('marketUpdated', { name: MARKETPLACE }));
  } else {
    const add = claude(['plugin', 'marketplace', 'add', path]);
    if (add.code !== 0) throw new Error(k('marketAddFailed', { output: add.out }));
    steps.push(k('marketAdded', { name: MARKETPLACE, path }));
  }

  const version = halterxVersion(root);
  const copy = installedCopy(claude(['plugin', 'list', '--json']).out);
  if (copy?.version === version) steps.push(k('upToDate', { plugin: PLUGIN, version }));
  else if (copy) {
    const up = claude(['plugin', 'update', PLUGIN, '--scope', 'user', '-y']);
    if (up.code !== 0) throw new Error(k('updateFailed', { output: up.out }));
    steps.push(k('updated', { plugin: PLUGIN, from: copy.version, to: version }));
  } else {
    const add = claude(['plugin', 'install', PLUGIN, '--scope', 'user']);
    if (add.code !== 0) throw new Error(k('installFailed', { output: add.out }));
    steps.push(k('installed', { plugin: PLUGIN, version }));
  }
  return steps;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    for (const line of installPlugin()) console.log(line);
    console.log(k('done'));
  } catch (e) {
    console.error(k('error', { message: e.message }));
    process.exit(1);
  }
}
