#!/usr/bin/env node
// Launcher of the HalterX harness in a product repo (spec 6.9). Committed, identical on every machine: it holds no path of any
// machine. /harness:init copies it from <HalterX>/templates/project/.harness/run.mjs.
//
//   node .harness/run.mjs gate --fast                      the gate (the git hooks call it this way)
//   node .harness/run.mjs claim ABC-101/s1                 the claims ledger; also release, status
//   node .harness/run.mjs setup                            link this clone to HalterX on this machine (/harness:setup)
//   node .harness/run.mjs guard                            the command-blocking hook (Claude Code PreToolUse)
//   node .harness/run.mjs halter <file in Halter's core/>  a script of the pinned Halter core, with its arguments
//   node .harness/run.mjs link-status [--hook]             is this clone linked on this machine? (needs no HalterX)
// Every command but link-status goes to <HalterX>/core/cli.mjs, run in the project root.
//
// HalterX on this machine: the HALTERX_HOME variable, else .harness/halterx.local (written by /harness:setup, not committed),
// else ~/.halterx/home (written by the install command). Not found: exit code 2 with how to fix it, so a git hook blocks the
// commit instead of skipping the gate.
//
// link-status: a fresh clone is not linked (git does not copy core.hooksPath; .claude/settings.local.json is not committed).
// The committed .claude/settings.json runs "link-status --hook" at each Claude Code session start: when something is
// missing it tells the person (systemMessage) and Claude (additionalContext) to run /harness:setup. Without --hook it prints
// the same text and exits with 1. Its messages are written here, not in HalterX's catalog: it must work without HalterX.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readText = (path) => (existsSync(path) ? readFileSync(path, 'utf8').trim() : '');
const candidates = [
  process.env.HALTERX_HOME,
  readText(join(root, '.harness', 'halterx.local')),
  readText(join(homedir(), '.halterx', 'home')),
].filter(Boolean);
const halterx = candidates.find((p) => existsSync(join(p, 'core', 'cli.mjs'))) ?? null;
const [command, ...rest] = process.argv.slice(2);

function linkProblems() {
  const missing = [];
  if (!halterx) missing.push(candidates.length ? `HalterX not found at ${candidates.map((p) => `"${p}"`).join(', ')}` : 'this machine has no path to HalterX');
  const git = (...a) => spawnSync('git', ['-C', root, ...a], { encoding: 'utf8' });
  if (git('rev-parse', '--git-dir').status === 0) {
    const hooksPath = (git('config', '--local', '--get', 'core.hooksPath').stdout ?? '').trim();
    const preCommit = hooksPath ? join(root, hooksPath, 'pre-commit') : resolve(root, (git('rev-parse', '--git-path', 'hooks/pre-commit').stdout ?? '').trim());
    const callsGate = existsSync(preCommit) && readFileSync(preCommit, 'utf8').includes('.harness/run.mjs gate');
    if (!callsGate) missing.push(existsSync(preCommit) ? `git hook pre-commit (${preCommit.replace(/\\/g, '/')}) does not call the gate` : 'git hooks are off (core.hooksPath not set), so commits skip the gate');
  }
  const guarded = ['settings.json', 'settings.local.json'].some((f) => readText(join(root, '.claude', f)).includes('.harness/run.mjs guard'));
  if (!guarded) missing.push('no command-blocking hook in .claude/settings.local.json, so Claude sessions here run without guard rails');
  return missing;
}

if (command === 'link-status') {
  const missing = linkProblems();
  if (!missing.length) process.exit(0);
  const forPerson = `[harness] This clone is not linked with HalterX on this machine: ${missing.join('; ')}.\nFix: run /harness:setup in Claude Code (or "node .harness/run.mjs setup" if HalterX was found), then open a new session.`;
  if (!rest.includes('--hook')) {
    console.log(forPerson);
    process.exit(1);
  }
  const forClaude = `${forPerson}\nBefore anything else, tell the person this warning and the command above. While the clone is not linked: do not commit, and do not run harness agents or commands in this project.`;
  console.log(JSON.stringify({ systemMessage: forPerson, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: forClaude } }));
  process.exit(0);
}

if (!halterx) {
  console.error(`[harness] HalterX is not on this machine${candidates.length ? ` (no core/cli.mjs at ${candidates.join(', ')})` : ''}.\nFix: clone HalterX at the tag the project pins, run "node <HalterX>/scripts/install-plugin.mjs", then /harness:setup; or set HALTERX_HOME.`);
  process.exit(2);
}
if (!command) {
  console.error('Usage: node .harness/run.mjs gate | claim | release | status | setup | guard | halter <file> | link-status [--hook] …');
  process.exit(2);
}
const r = spawnSync(process.execPath, [join(halterx, 'core', 'cli.mjs'), command, ...rest], { cwd: root, stdio: 'inherit' });
process.exit(r.status ?? 1);
