// The parts of HalterX's runner that decide, without touching the machine (spec 4.5, A14-9): which item a role works on,
// the closing mark of a report, the notice appended to the agent's prompt, the arguments of claude, the agent's environment
// and the parallel-run rule. core/runner/run.mjs does the rest (checks before a run, the tab, the session, events).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseItem } from '../claims/ledger.mjs';
import { canonicalFolder } from '../lib/folder.mjs';
import { t } from '../lib/i18n.mjs';

const RE_STORY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;

/**
 * What each role runs on. ba, architect, dev and qa run on an item of the claims ledger (spec 6.11) that the supervisor
 * holds; pm, reviewer and retro run on a story and need no claim.
 */
export const ROLE_PARTS = { ba: ['ba'], architect: ['arch', 'spike'], dev: ['slice', 'spike'], qa: ['qa'] };
export const STORY_ROLES = ['pm', 'reviewer', 'retro'];
/** Roles whose agent writes into the project: two of them never share a working folder (spec 4.5). */
export const WRITER_ROLES = ['dev', 'qa', 'architect'];

/** { story, claimable } for a role and an item, or { problem } with the message when the role does not work on that item. */
export function itemFor(role, item) {
  if (STORY_ROLES.includes(role)) {
    return RE_STORY.test(String(item ?? '')) ? { story: item, claimable: false } : { problem: t('runner', 'badItem', { item: item ?? '', role, kinds: t('runner', 'kinds.story') }) };
  }
  const parsed = parseItem(item);
  const part = parsed ? (parsed.isSlice ? 'slice' : parsed.part) : null;
  if (!parsed || !ROLE_PARTS[role]?.includes(part)) return { problem: t('runner', 'badItem', { item: item ?? '', role, kinds: t('runner', `kinds.${role}`) }) };
  return { story: parsed.story, claimable: true };
}

/** Closing marks of a final report (spec 4.5), the same in every language. */
export const DONE_MARK = '[harness:done]';
export const NEEDS_HUMAN_MARK = '[harness:needs-human]';

/** The closing mark on the last non-empty line of a report: 'done', 'needs-human', or null. */
export function closingMark(report) {
  const last = String(report ?? '').split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
  const m = /\[harness:(done|needs-human)\]/i.exec(last);
  return m ? m[1].toLowerCase() : null;
}

/** Above this many characters a role's rules.md gets a warning (spec 4.5): every run pays for it in context. */
export const RULES_MAX_CHARS = 6000;

/** .harness/roles/<role>/rules.md of the project: { text, chars, tooLong }, or null when absent or empty. */
export function roleRules(root, role) {
  const file = join(root, '.harness', 'roles', role, 'rules.md');
  if (!existsSync(file)) return null;
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
  if (!text) return null;
  return { text, chars: text.length, tooLong: text.length > RULES_MAX_CHARS };
}

/** The notice appended to the agent's system prompt: runner rules, Bash rule, commit trailers, closing marks, role rules. */
export function agentNotice({ role, item, story, person, model = null, tools, forbidden, bashCommands, rules = null }) {
  const lines = [
    t('runner', 'notice.title', { role, item, story, person }),
    t('runner', 'notice.tools', { tools: tools.join(', '), forbidden: forbidden.join(', ') }),
    ...(bashCommands.length ? [t('runner', 'notice.bash', { commands: bashCommands.join(', ') }), t('runner', 'notice.powershell')] : []),
    t('runner', 'notice.refused'),
    t('runner', 'notice.background'),
    t('runner', 'notice.commit', { role, person, story, model: model ? `anthropic/${model}` : t('runner', 'notice.modelUnknown') }),
    t('runner', 'notice.finish'),
    t('runner', 'notice.closingMark', { done: DONE_MARK, needsHuman: NEEDS_HUMAN_MARK, person }),
  ];
  const parts = [lines.join('\n')];
  if (rules) parts.push(`${t('runner', 'notice.rules', { role })}\n${rules.text}`);
  return parts.join('\n\n');
}

/**
 * Arguments of claude for an interactive session. The plugin harness@halterx is installed for the user and turned on by the
 * project's committed settings (spec 6.9), so --agent harness:<role> loads this HalterX's agent. hookCommand: the Stop hook
 * that marks a finished turn (core/hooks/turn-done.mjs).
 */
export function claudeArgs({ session, role, notice, handoff, tools, forbidden, model = null, hookCommand }) {
  const args = ['--session-id', session, '--permission-mode', 'dontAsk', '--strict-mcp-config'];
  args.push('--settings', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: hookCommand }] }] } }));
  args.push('--agent', `harness:${role}`, '--append-system-prompt', notice);
  if (model) args.push('--model', model);
  args.push('--allowedTools', tools.join(','), '--disallowedTools', forbidden.join(','));
  // "--" so the multi-value flags (--allowedTools…) do not swallow the handoff
  args.push('--', handoff);
  return args;
}

/**
 * The agent's environment on top of a clean one: its commits are made with the supervisor's agent account (spec 6.4) and
 * signed with git config halterx.agentSigningKey when set; HALTERX_* tell the hooks which run this is.
 */
export function agentEnv(base, { member, signingKey = null, role, item, session, codeMode, autoClose, autoCloseDone, stateDir }) {
  const email = member.agentGitEmail[0];
  const env = {
    ...base,
    GIT_AUTHOR_NAME: `${member.id}-agent`,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: `${member.id}-agent`,
    GIT_COMMITTER_EMAIL: email,
    HALTERX_AGENT: role,
    HALTERX_ITEM: item,
    HALTERX_SUPERVISOR: member.id,
    HALTERX_SESSION: session,
    HALTERX_STATE_DIR: stateDir,
    HALTERX_AUTO_CLOSE_SECONDS: String(autoClose || 0),
    HALTERX_AUTO_CLOSE_DONE_SECONDS: String(autoCloseDone || 0),
    CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: codeMode ? '1' : '0',
  };
  if (signingKey) {
    // git reads GIT_CONFIG_COUNT/KEY_n/VALUE_n after every config file: the person's own settings stay for anything else
    const n = Number(base.GIT_CONFIG_COUNT) || 0;
    const extra = [['user.signingkey', signingKey], ['commit.gpgsign', 'true']];
    extra.forEach(([key, value], i) => {
      env[`GIT_CONFIG_KEY_${n + i}`] = key;
      env[`GIT_CONFIG_VALUE_${n + i}`] = value;
    });
    env.GIT_CONFIG_COUNT = String(n + extra.length);
  }
  return env;
}

const sameFolder = (a, b) => {
  const [x, y] = [canonicalFolder(a), canonicalFolder(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
};

/**
 * Whether a new run may start next to the runs going on this machine (spec 4.5): never two runs of one role on one item,
 * never two writing agents in one working folder. Returns null, or { key, params } of the refusal message.
 */
export function parallelProblem({ runs, root, role, item }) {
  const twin = runs.find((r) => r.role === role && r.item === item);
  if (twin) return { key: 'sameRoleItem', params: { role, item, since: twin.started, root: twin.root } };
  if (WRITER_ROLES.includes(role)) {
    const writer = runs.find((r) => WRITER_ROLES.includes(r.role) && sameFolder(r.root, root));
    if (writer) return { key: 'writerHere', params: { other: writer.role, otherItem: writer.item, since: writer.started } };
  }
  return null;
}
