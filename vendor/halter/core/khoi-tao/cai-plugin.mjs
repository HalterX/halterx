#!/usr/bin/env node
// C9: install the harness plugin (7 agents) into Claude Code with ONE command (stage 5, step 5.2).
//
//   node <Halter>/core/khoi-tao/cai-plugin.mjs [--scope user|project|local] [--goc <project folder>]
//
// The Halter repo is a local marketplace (.claude-plugin/marketplace.json, named "halter") pointing at plugin/. This command:
//  1. adds that marketplace to Claude Code (skipped if already there); removes the old marketplace name "codex-harness" if it
//     is still there (D15);
//  2. installs the plugin harness@halter with the chosen scope (default user: usable in every project; project/local: only
//     the project at --goc, default the current folder); if a different version is installed, it updates it.
//     Run this command again whenever you pull a new Halter version.
// After installing, the agents are named harness:pm, harness:ba… in Claude Code. The harness runner still loads the plugin by
// itself with --plugin-dir, so running agents through the runner does not need this step; this step lets the PO and the
// orchestrator session use the agents.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { t } from '../lib/i18n.mjs';
import { CODEX } from './tao-du-an.mjs';

const MARKETPLACE = 'halter';
const PLUGIN = `harness@${MARKETPLACE}`;
// Marketplace name from before the rename to Halter (D15): it points at this same repo; remove it to avoid two copies of the agents
const MARKETPLACE_CU = 'codex-harness';
const k = (key, params) => t('khoi-tao', `caiPlugin.${key}`, params);

function goiClaude(thamSo, cwd) {
  const r = spawnSync('claude', thamSo, { cwd, encoding: 'utf8' });
  return { ma: r.status, ra: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), loi: r.error };
}

/** Plugin version in the Halter repo (plugin/.claude-plugin/plugin.json). */
export function phienBanTrongRepo() {
  return JSON.parse(readFileSync(join(CODEX, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version;
}

/**
 * The harness copy installed at exactly this scope (project/local: exactly this project) per "claude plugin list --json";
 * null if none. Unreadable output (an old claude without --json…) also returns null: then it installs as new.
 */
export function banDaCai(raJson, { scope, goc }) {
  let ds;
  try {
    ds = JSON.parse(raJson);
  } catch {
    return null;
  }
  const cung = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
  return (Array.isArray(ds) ? ds : []).find((p) => p.id === PLUGIN && p.scope === scope && (scope === 'user' || (p.projectPath && cung(p.projectPath, goc)))) ?? null;
}

export function caiPlugin({ scope = 'user', goc = process.cwd(), chayClaude = goiClaude } = {}) {
  if (!['user', 'project', 'local'].includes(scope)) throw new Error(k('badScope', { scope }));
  const ds = chayClaude(['plugin', 'marketplace', 'list'], goc);
  if (ds.loi) throw new Error(k('noClaude', { reason: ds.loi.code ?? ds.loi.message }));
  const buoc = [];
  if (ds.ra.includes(MARKETPLACE_CU)) {
    const go = chayClaude(['plugin', 'marketplace', 'remove', MARKETPLACE_CU], goc);
    if (go.ma !== 0) throw new Error(k('removeOldFailed', { name: MARKETPLACE_CU, output: go.ra }));
    buoc.push(k('removedOld', { name: MARKETPLACE_CU }));
  }
  if (!new RegExp(`(^|[^\\w-])${MARKETPLACE}([^\\w-]|$)`, 'm').test(ds.ra)) {
    const them = chayClaude(['plugin', 'marketplace', 'add', CODEX.replace(/\\/g, '/')], goc);
    if (them.ma !== 0) throw new Error(k('addFailed', { output: them.ra }));
    buoc.push(k('added', { name: MARKETPLACE, path: CODEX }));
  } else {
    buoc.push(k('alreadyAdded', { name: MARKETPLACE }));
  }
  // Installed at exactly this scope but a different version: update. "install" does not replace an installed copy, so the
  // orchestrator session would read old agent definitions (pm.md…) without anyone noticing (seen 02/12/2026: the machine
  // still had 0.2.0 while the repo was at 0.2.5).
  const moi = phienBanTrongRepo();
  const cu = banDaCai(chayClaude(['plugin', 'list', '--json'], goc).ra, { scope, goc });
  const noiCai = scope === 'user' ? k('whereUser', { scope }) : k('whereProject', { scope, project: goc });
  if (cu && cu.version === moi) {
    buoc.push(k('upToDate', { plugin: PLUGIN, version: moi, where: noiCai }));
  } else if (cu) {
    const capNhat = chayClaude(['plugin', 'update', PLUGIN, '--scope', scope, '-y'], goc);
    if (capNhat.ma !== 0) throw new Error(k('updateFailed', { output: capNhat.ra }));
    buoc.push(k('updated', { plugin: PLUGIN, from: cu.version, to: moi, where: noiCai }));
  } else {
    const cai = chayClaude(['plugin', 'install', PLUGIN, '--scope', scope], goc);
    if (cai.ma !== 0) throw new Error(k('installFailed', { output: cai.ra }));
    buoc.push(k('installed', { plugin: PLUGIN, version: moi, where: noiCai }));
  }
  return buoc;
}

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    for (const d of caiPlugin({ scope: giaTri(args, '--scope') ?? 'user', goc: resolve(giaTri(args, '--goc') ?? process.cwd()) })) console.log(d);
    console.log(k('done'));
  } catch (e) {
    console.error(t('khoi-tao', 'cli.error', { message: e.message }));
    process.exit(1);
  }
}
