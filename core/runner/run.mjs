#!/usr/bin/env node
// /harness:run: runs one harness agent for the person who supervises it, in an interactive Claude Code session in a terminal
// tab, with Code Mode (spec 4.5, A14-9; package 1g). Called through the project's launcher, in the project root:
//
//   node .harness/run.mjs run <role> <item> [--prompt "<handoff>" | --prompt-file <file>] [--model <model>]
//                         [--code-mode | --no-code-mode] [--here] [--config-dir <CLAUDE_CONFIG_DIR>] [--remote <name>]
//
//   <role>  one of the 7 harness roles; <item> the claims-ledger item the person holds (ba, architect, dev, qa: e.g.
//           ABC-101/s1) or a story key (pm, reviewer, retro: e.g. ABC-101).
//   --here  run in this terminal. Without it, on Windows, a new Windows Terminal tab opens and runs the same command with
//           --here (a new tab does not inherit this process's environment, so the Claude profile goes as --config-dir).
//
// Refused before any tab opens (exit code 1; 2 for a wrong command or a clone that is not set up):
//   - the clone is not linked (no command-blocking hook in .claude/settings.local.json);
//   - the person (git email in the committed team.json) has no agent account (agent_git_email);
//   - a ledger item the person does not hold (the ledger is fetched; offline, the last fetched one is read, with a warning);
//   - a run of the same role on the same item anywhere on this machine, or a second writing agent (dev, qa, architect) in
//     the same working folder (core/runner/runs.mjs);
//   - git's index lock (.git/index.lock): left behind, or maybe in use. The runner tells the person; it never deletes it.
// Warnings: no halterx.agentSigningKey (the agent's commits are not signed); .harness/roles/<role>/rules.md too long; the
// Claude profile does not trust the folder yet (the tab first asks, and the agent waits for an answer: core/lib/claude-trust.mjs).
// The Claude profile: --config-dir, else the one this project folder's last session recorded (runs.mjs profileFile), else
// CLAUDE_CONFIG_DIR, else the default.
//
// The session: claude --agent harness:<role> with the runner's notice (tools, one Bash command at a time, commit trailers,
// closing marks, the role's rules.md), the agent's own git identity, a clean environment (no CLAUDE_* of the parent session,
// no ELECTRON_RUN_AS_NODE) and Code Mode per agent_run.code_mode. A Stop hook (core/hooks/turn-done.mjs) marks each finished
// turn; a report ending with [harness:done] closes the session after agent_run.auto_close_done_seconds (default 20) unless the
// person typed after it; otherwise after agent_run.auto_close_seconds (0: never by itself).
// Recorded in the project (not committed by the runner): events agent-started and agent-finished in
// .harness/work-items/<story>/events.jsonl, one line in .harness/costs.jsonl.
// Tests: HALTERX_CLAUDE_BIN (a fake claude), HALTERX_WT_BIN (a fake wt.exe), HALTERX_WATCH_MS, HALTERX_STATE_DIR.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { holderOf, parseLedger, replay } from '../claims/ledger.mjs';
import { fetchLedger } from '../claims/store.mjs';
import { folderTrust } from '../lib/claude-trust.mjs';
import { appendEvent, eventsFile } from '../lib/events.mjs';
import { HARNESS_ROLES, loadRunnerCore } from '../lib/halter.mjs';
import { t } from '../lib/i18n.mjs';
import { parseTeam, TEAM_FILE, whoIs } from '../lib/team.mjs';
import { listRuns, registerRun, stateDir, turnDoneFile, unregisterRun, withProfileFile } from './runs.mjs';
import { agentEnv, agentNotice, claudeArgs, closingMark, DONE_MARK, itemFor, parallelProblem, roleRules, RULES_MAX_CHARS } from './session.mjs';

const RUN_FILE = fileURLToPath(import.meta.url);
const TURN_DONE_HOOK = join(dirname(RUN_FILE), '..', 'hooks', 'turn-done.mjs');
const COSTS_FILE = '.harness/costs.jsonl';
const VALUE_FLAGS = ['--prompt', '--prompt-file', '--model', '--config-dir', '--remote', '--session'];

const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const tryGit = (root, args) => {
  try {
    return git(root, args).trim();
  } catch {
    return null;
  }
};

/** { role, item, flags: Map, switches: Set } of the command line. */
export function parseArgs(argv) {
  const positional = [];
  const flags = new Map();
  const switches = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE_FLAGS.includes(a)) flags.set(a, argv[++i]);
    else if (a.startsWith('--')) switches.add(a);
    else positional.push(a);
  }
  return { role: positional[0], item: positional[1], flags, switches };
}

function readConfig(root) {
  try {
    return JSON.parse(readFileSync(join(root, '.harness', 'config.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** The ledger text: fetched from the remote, or the copy fetched earlier when offline ({ text, offline }), text null if none. */
function readLedger(root, remote) {
  try {
    return { text: fetchLedger(root, remote).text, offline: null };
  } catch (e) {
    const text = tryGit(root, ['show', `refs/remotes/${remote}/harness/claims:claims.jsonl`]);
    return { text, offline: e.message.split('\n')[0] };
  }
}

const refuse = (exitCode, message) => ({ ok: false, exitCode, message });

/**
 * Everything checked before a run starts (and again in the tab, which may start a moment later).
 * Returns { ok: true, story, member, warnings } or { ok: false, exitCode, message }.
 */
export async function preflight({ root, role, item, remote = 'origin', state = stateDir(), core, ledger = readLedger }) {
  if (!HARNESS_ROLES.includes(role)) return refuse(2, t('runner', 'badRole', { role: role ?? '', roles: HARNESS_ROLES.join(', ') }));
  const target = itemFor(role, item);
  if (target.problem) return refuse(2, target.problem);
  if (tryGit(root, ['rev-parse', '--git-dir']) == null) return refuse(2, t('runner', 'notGitRepo', { root }));
  const local = join(root, '.claude', 'settings.local.json');
  if (!existsSync(local) || !/\.harness\/run\.mjs guard/.test(readFileSync(local, 'utf8'))) return refuse(2, t('runner', 'notLinked'));

  const { team, problems } = parseTeam(tryGit(root, ['show', `HEAD:./${TEAM_FILE}`]));
  if (!team) return refuse(2, t('runner', 'noTeam', { code: problems[0].code }));
  const email = /<([^>]*)>/.exec(tryGit(root, ['var', 'GIT_COMMITTER_IDENT']) ?? '')?.[1] ?? null;
  const who = whoIs(team, email);
  if (who?.kind !== 'person') return refuse(2, t('runner', 'notAPerson', { email: email ?? '?' }));
  const member = who.member;
  if (!member.agentGitEmail.length) return refuse(2, t('runner', 'noAgentAccount', { person: member.id }));

  const warnings = [];
  if (target.claimable) {
    const { text, offline } = ledger(root, remote);
    if (text == null) return refuse(1, t('runner', 'ledgerUnknown', { message: offline }));
    if (offline) warnings.push(t('runner', 'ledgerOffline', { message: offline, item }));
    const holder = holderOf(replay(parseLedger(text).entries), item);
    if (!holder) return refuse(1, t('runner', 'notClaimed', { item }));
    if (holder !== member.id) return refuse(1, t('runner', 'notHolder', { item, holder, person: member.id }));
  }

  const parallel = parallelProblem({ runs: listRuns(state), root, role, item });
  if (parallel) return refuse(1, t('runner', parallel.key, parallel.params));

  const lock = core.gitLock(root);
  if (lock.state !== 'none') {
    const key = { new: 'lockNew', 'in-use': 'lockInUse', unknown: 'lockUnknown', abandoned: 'lockAbandoned' }[lock.state];
    return refuse(1, t('runner', key, { file: lock.file, minutes: lock.ageMinutes, pids: (lock.gitPids ?? []).join(', ') }));
  }

  const rules = roleRules(root, role);
  if (rules?.tooLong) warnings.push(t('runner', 'rulesLong', { role, chars: rules.chars, max: RULES_MAX_CHARS }));
  if (!tryGit(root, ['config', '--get', 'halterx.agentSigningKey'])) warnings.push(t('runner', 'noSigningKey'));
  return { ok: true, story: target.story, member, warnings };
}

/** Opens a Windows Terminal tab running this command with --here. Returns the exit code, or null when wt is not available. */
function openTab({ root, argv, role, item, session, profileDir }) {
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--prompt') {
      // The handoff text goes through a file: wt reads ";" as a command separator and the text may hold anything
      const file = join(stateDir(), 'handoffs', `${session}.md`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, argv[++i] ?? '');
      rest.push('--prompt-file', file);
    } else if (argv[i] === '--prompt-file') {
      rest.push('--prompt-file', resolve(root, argv[++i] ?? ''));
    } else rest.push(argv[i]);
  }
  rest.push('--here', '--session', session);
  if (profileDir && !rest.includes('--config-dir')) rest.push('--config-dir', profileDir);
  if (rest.some((a) => String(a).includes(';'))) throw new Error(t('runner', 'semicolon'));
  const title = `harness ${role} ${item}`;
  const wt = process.env.HALTERX_WT_BIN || 'wt.exe';
  const [program, args] = /\.(?:mjs|cjs|js)$/i.test(wt) ? [process.execPath, [wt]] : [wt, []];
  const r = spawnSync(program, [...args, '-w', '0', 'new-tab', '--title', title, '-d', root, process.execPath, RUN_FILE, ...rest], { stdio: 'inherit' });
  if (r.error?.code === 'ENOENT') return null;
  return r.status ?? 1;
}

function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

const mtime = (file) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/** The session in this terminal: from agent-started to agent-finished. Returns the exit code of the runner. */
async function runSession({ root, role, item, story, member, flags, switches, core, state }) {
  const session = flags.get('--session') ?? randomUUID();
  const config = readConfig(root).agent_run ?? {};
  const codeMode = switches.has('--code-mode') || (!switches.has('--no-code-mode') && config.code_mode !== false);
  const autoClose = Number(config.auto_close_seconds ?? 0);
  const autoCloseDone = Number(config.auto_close_done_seconds ?? 20);
  const model = flags.get('--model') ?? null;
  const tools = codeMode ? [...core.DEFAULT_TOOLS, 'REPL'] : core.DEFAULT_TOOLS;
  const forbidden = core.FORBIDDEN_TOOLS;
  const notice = agentNotice({ role, item, story, person: member.id, model, tools, forbidden, bashCommands: core.bashCommands(tools), rules: roleRules(root, role) });
  const handoffFile = flags.get('--prompt-file');
  const handoff = flags.has('--prompt')
    ? flags.get('--prompt')
    : handoffFile
      ? readFileSync(resolve(root, handoffFile), 'utf8')
      : t('runner', 'handoff', { item, story, role, person: member.id });
  const profile = core.chooseProfile({ env: withProfileFile(process.env, root, state), explicit: flags.get('--config-dir') ?? null });
  console.error(`[harness] ${t('runner', 'profile', { dir: profile.dir ?? '~/.claude', source: profile.source })}`);
  const env = agentEnv(core.applyProfile(core.cleanEnv(process.env), profile), {
    member,
    signingKey: tryGit(root, ['config', '--get', 'halterx.agentSigningKey']),
    role,
    item,
    session,
    codeMode,
    autoClose,
    autoCloseDone,
    stateDir: state,
  });
  const hookCommand = `node "${TURN_DONE_HOOK.replace(/\\/g, '/')}"`;
  const args = claudeArgs({ session, role, notice, handoff, tools, forbidden, model, hookCommand });

  const record = (type, fields) => {
    try {
      appendEvent(root, story, { type, by: member.id, role, item, session, ...fields });
    } catch (e) {
      console.error(`[harness] ${t('runner', 'warning', { message: t('runner', 'eventWriteFailed', { type, message: e.message }) })}`);
    }
  };
  const started = Date.now();
  const commitBefore = core.headCommit(root);
  registerRun(state, { session, pid: process.pid, root, role, item, started: new Date(started).toISOString() });
  try {
    record('agent-started', { mode: 'terminal', code_mode: codeMode, model, commit_before: commitBefore });
    console.error(`[harness] ${t('runner', 'started', { role, item, person: member.id, codeMode: codeMode ? t('runner', 'codeMode') : '', session })}`);
    const configDir = core.claudeConfigDir(profile.dir ? { CLAUDE_CONFIG_DIR: profile.dir } : {});
    const [program, spawnArgs] = core.spawnArgs(process.env.HALTERX_CLAUDE_BIN || 'claude', args);
    const child = spawn(program, spawnArgs, { cwd: root, stdio: 'inherit', env });

    // Watch the turn-done marker: read the transcript when it changes, close by itself when the rules say so (session.mjs)
    const marker = turnDoneFile(state, session);
    let autoClosed = false;
    let mark = null;
    let lastActivityAt = 0;
    let lastPersonAt = 0;
    let transcriptSeen = 0;
    const watch = setInterval(() => {
      try {
        const turnDoneAt = mtime(marker);
        if (!turnDoneAt || turnDoneAt < started) return;
        const transcript = core.findTranscript(session, configDir);
        const changed = transcript ? mtime(transcript) : 0;
        if (transcript && changed > transcriptSeen) {
          transcriptSeen = changed;
          const r = core.readTranscript(readFileSync(transcript, 'utf8'), { since: started - 1000 });
          lastActivityAt = r.lastActivityAt;
          lastPersonAt = r.lastPersonAt;
          // A report older than the person's last message belongs to an earlier turn: its mark no longer counts
          mark = r.reportAt >= r.lastPersonAt ? closingMark(r.report) : null;
        }
        if (core.shouldAutoClose({ autoClose, autoCloseDone, mark, turnDoneAt, lastActivityAt, lastPersonAt })) {
          autoClosed = true;
          clearInterval(watch);
          killTree(child);
        }
      } catch {
        /* the next round tries again */
      }
    }, Number(process.env.HALTERX_WATCH_MS) || 5000);
    const status = await new Promise((done) => {
      child.on('exit', (code) => done(code));
      child.on('error', () => done(null));
    });
    clearInterval(watch);
    const lastTurnAt = mtime(marker) >= started ? mtime(marker) : 0;

    const transcript = core.findTranscript(session, configDir);
    const tr = transcript ? core.readTranscript(readFileSync(transcript, 'utf8'), { since: started - 1000 }) : null;
    const cost = tr ? core.sessionCost(tr.byModel, core.priceTable()) : { usd: null, missing: [] };
    const durationMs = Date.now() - started;
    const idleCloseMs = lastTurnAt ? Math.max(0, Math.round(Date.now() - lastTurnAt)) : null;
    const finalMark = tr ? closingMark(tr.report) : null;
    const costLine = {
      at: new Date().toISOString(),
      story,
      item,
      role,
      by: member.id,
      mode: 'terminal',
      code_mode: codeMode,
      model: tr?.model ?? model,
      cost_usd: cost.usd,
      cost_source: cost.usd != null ? 'tokens' : cost.missing.length ? `missing-price: ${cost.missing.join(', ')}` : null,
      tokens: tr?.tokens ?? null,
      tokens_by_model: tr?.tokensByModel ?? null,
      turns: tr?.turns ?? null,
      tools: tr?.tools ?? null,
      typed: tr?.typed ?? null,
      interrupts: tr?.interrupts ?? null,
      duration_ms: durationMs,
      idle_close_ms: idleCloseMs,
      exit: status,
      auto_closed: autoClosed,
      session,
    };
    mkdirSync(join(root, '.harness'), { recursive: true });
    appendFileSync(join(root, COSTS_FILE), `${JSON.stringify(costLine)}\n`);
    const commitAfter = core.headCommit(root);
    const ok = (status === 0 || autoClosed) && Boolean(tr);
    record('agent-finished', {
      ok,
      end: tr ? (autoClosed ? 'auto-closed' : 'closed') : 'no-transcript',
      mark: finalMark,
      idle_close_ms: idleCloseMs,
      code_mode: codeMode,
      model: costLine.model,
      cost_usd: cost.usd,
      minutes: Math.round(durationMs / 6000) / 10,
      interventions: (tr?.typed ?? 0) + (tr?.interrupts ?? 0),
      commit_before: commitBefore,
      commit_after: commitAfter,
      commits: core.newCommits(root, commitBefore, commitAfter),
      summary: String(tr?.report ?? '').replace(/\s+/g, ' ').trim().slice(0, 400),
    });
    const costText = !tr
      ? t('runner', 'costNone')
      : cost.usd != null
        ? t('runner', 'costKnown', { usd: cost.usd.toFixed(2) })
        : t('runner', 'costUnknown', { models: cost.missing.join(', ') || '?' });
    console.log(`\n[harness] ${t('runner', 'closed', { autoClosed: autoClosed ? t('runner', 'autoClosed') : '', cost: costText, events: eventsFile(story) })}`);
    return ok ? 0 : 1;
  } finally {
    unregisterRun(state, session);
  }
}

export async function main(argv, { root = process.cwd() } = {}) {
  const { role, item, flags, switches } = parseArgs(argv);
  if (switches.has('--background')) {
    console.error(t('runner', 'error', { message: t('runner', 'background') }));
    return 2;
  }
  if (!role || !item) {
    console.error(t('runner', 'usage', { roles: HARNESS_ROLES.join(', ') }));
    return 2;
  }
  const core = await loadRunnerCore();
  const state = stateDir();
  const check = await preflight({ root, role, item, remote: flags.get('--remote') ?? 'origin', state, core });
  if (!check.ok) {
    console.error(t('runner', 'refused', { role, item, message: check.message }));
    return check.exitCode;
  }
  const profile = core.chooseProfile({ env: withProfileFile(process.env, root, state), explicit: flags.get('--config-dir') ?? null });
  if (folderTrust(root, profile.dir) === 'untrusted') check.warnings.push(t('runner', 'untrustedFolder', { dir: profile.dir ?? '~/.claude', root }));
  for (const w of check.warnings) console.error(t('runner', 'warning', { message: w }));

  if (!switches.has('--here') && (process.platform === 'win32' || process.env.HALTERX_WT_BIN)) {
    const session = randomUUID();
    let code;
    try {
      code = openTab({ root, argv, role, item, session, profileDir: profile.dir });
    } catch (e) {
      console.error(t('runner', 'error', { message: e.message }));
      return 2;
    }
    if (code === 0) {
      console.log(t('runner', 'tabOpened', { role, item, session, done: DONE_MARK }));
      return 0;
    }
    if (code !== null) {
      console.error(t('runner', 'error', { message: t('runner', 'tabFailed', { code }) }));
      return 2;
    }
    console.error(t('runner', 'warning', { message: t('runner', 'noTab') }));
  }
  return runSession({ root, role, item, story: check.story, member: check.member, flags, switches, core, state });
}

if (process.argv[1] && resolve(process.argv[1]) === RUN_FILE) {
  process.exitCode = await main(process.argv.slice(2));
}
