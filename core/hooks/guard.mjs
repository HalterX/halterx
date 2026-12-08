#!/usr/bin/env node
// HalterX's command-blocking hook: Claude Code PreToolUse hook of every person's session in a HalterX project (spec 4.5, 6.8).
// /harness:setup wires it into .claude/settings.local.json (not committed), through the project's launcher:
//   "PreToolUse": [{ "matcher": "Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit|Agent|Task",
//                    "hooks": [{ "type": "command", "command": "node .harness/run.mjs guard" }] }]
//
// It runs every rule of Halter's hook (core/hooks/chan-lenh.mjs of the pinned core, through core/lib/halter.mjs), with:
//   - messages for the team (core/i18n/en/hooks.json, by English rule id); a rule without a HalterX message keeps Halter's;
//   - agent-via-runner: a harness agent (harness:<role>) called through the subagent tool is blocked, and the fix is the
//     runner command of that role, "/harness:run <role>" (A14-8); other subagent types still run;
//   - sign-as-human (HalterX): a session never commits with "Agent: human" (spec 6.8: an agent never signs as a person),
//     on the command line or in the message file of "git commit -F". The person commits in their own terminal.
// Rules can be turned off per project only when Halter marks them soft: .harness/config.json "soft_rules_off": [<id>].
//
// Protocol (Claude Code): the event JSON on stdin; to block, the reason on stderr and exit code 2; otherwise exit code 0.
// A broken event never blocks: the hook must not break the session.
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { commitMessageFile, guardAgent, guardCommand, guardFile, HARNESS_ROLES } from '../lib/halter.mjs';
import { t } from '../lib/i18n.mjs';

const SUBAGENT_TOOLS = ['Agent', 'Task'];
const RE_SIGN_HUMAN = /^\s*Agent:\s*human\s*$/im;
const RE_SIGN_HUMAN_INLINE = /\bAgent:\s*human\b/i;

/** HalterX's own message for a rule, or Halter's. */
function withMessages(d, params = {}) {
  if (!d.block) return d;
  const key = `rule.${d.rule}`;
  const reason = t('hooks', `${key}.reason`, params);
  const fix = t('hooks', `${key}.fix`, params);
  return {
    ...d,
    reason: reason === `hooks:${key}.reason` ? d.reason : reason,
    fix: fix === `hooks:${key}.fix` ? d.fix : fix,
  };
}

function signsAsHuman(command, cwd, readFile) {
  const s = String(command);
  if (!/\bgit\b[^\n]*\bcommit\b/.test(s)) return false;
  if (RE_SIGN_HUMAN_INLINE.test(s)) return true;
  const file = commitMessageFile(s, cwd);
  if (!file) return false;
  try {
    return RE_SIGN_HUMAN.test(readFile(file));
  } catch {
    return false;
  }
}

/**
 * Decision for one Claude Code PreToolUse event. Returns { block: false } or { block: true, rule, reason, fix }.
 * root: project root; config: parsed .harness/config.json.
 */
export function decide(event, { root, config = {}, readFile = (p) => readFileSync(p, 'utf8') } = {}) {
  const input = event?.tool_input ?? {};
  if (SUBAGENT_TOOLS.includes(event?.tool_name) && typeof input.subagent_type === 'string') {
    const d = guardAgent(input.subagent_type);
    const role = /^harness:([\w-]+)$/i.exec(input.subagent_type)?.[1]?.toLowerCase();
    return withMessages(d, { type: input.subagent_type, role: HARNESS_ROLES.includes(role) ? role : '<role>' });
  }
  if (typeof input.command === 'string') {
    const cwd = event?.cwd || root;
    if (signsAsHuman(input.command, cwd, readFile)) {
      return withMessages({ block: true, rule: 'sign-as-human', reason: '', fix: '' });
    }
    return withMessages(guardCommand(input.command, config, { cwd }));
  }
  const file = input.file_path ?? input.notebook_path;
  if (typeof file === 'string') return withMessages(guardFile(relative(root, resolve(root, file)), config));
  return { block: false };
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let event;
  try {
    event = JSON.parse(raw || '{}');
  } catch {
    process.exit(0);
  }
  const root = process.env.CLAUDE_PROJECT_DIR || event?.cwd || process.cwd();
  let config = {};
  try {
    config = JSON.parse(readFileSync(join(root, '.harness', 'config.json'), 'utf8'));
  } catch {
    config = {};
  }
  const d = decide(event, { root, config });
  if (!d.block) process.exit(0);
  process.stderr.write(`[harness] ${t('hooks', 'blocked', { rule: d.rule, reason: d.reason, fix: d.fix })}\n`);
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
