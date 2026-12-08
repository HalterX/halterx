#!/usr/bin/env node
// Claims ledger from the command line (spec 6.11). /harness:claim of the plugin (package 1e) calls this.
//   node core/claims/cli.mjs claim <item>                    claim a work item for yourself, e.g. ABC-101/s1
//   node core/claims/cli.mjs release <item> [--reason <why>]  release an item you hold
//   node core/claims/cli.mjs status [<item>]                  who holds what (after fetching the ledger)
// Options: --root <repo> (default: current folder), --remote <name> (default: origin).
// You are the person whose git email (git var GIT_COMMITTER_IDENT) is in the committed .harness/team.json.
// Exit code: 0 done, 1 refused (held by someone else, not yours), 2 error (no network, not on the team, bad item).
// Later stages: --next, transfer-request, transfer (stage 2).
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTeam, TEAM_FILE, whoIs } from '../lib/team.mjs';
import { t } from '../lib/i18n.mjs';
import { branchOfItem, holderOf, newEntry, parseItem, parseLedger, replay } from './ledger.mjs';
import { appendWithRetry, fetchLedger } from './store.mjs';

class UsageError extends Error {}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** The person running the command: committer email looked up in the committed team.json. */
function me(root) {
  let email = null;
  try {
    email = /<([^>]*)>/.exec(git(root, ['var', 'GIT_COMMITTER_IDENT']))?.[1] ?? null;
  } catch {
    email = null;
  }
  let text = null;
  try {
    text = git(root, ['show', `HEAD:./${TEAM_FILE}`]);
  } catch {
    text = null;
  }
  const { team, problems } = parseTeam(text);
  if (!team) throw new UsageError(t('claims', 'noTeam', { code: problems[0].code }));
  const who = whoIs(team, email);
  if (who?.kind !== 'person') throw new UsageError(t('claims', 'notAPerson', { email: email ?? '?' }));
  return who.member;
}

function requireItem(item) {
  if (!parseItem(item)) throw new UsageError(t('claims', 'badItem', { item: item ?? '' }));
  return item;
}

const sinceText = (s) => (s ? new Date(s).toLocaleString('vi-VN') : '?');

export function run(args) {
  const [command, item] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
  const root = resolve(argValue(args, '--root') ?? process.cwd());
  const remote = argValue(args, '--remote') ?? 'origin';

  if (command === 'status') {
    const items = replay(parseLedger(fetchLedger(root, remote).text).entries);
    const rows = [...items.entries()]
      .filter(([key, s]) => (item ? key === item : s.status === 'held'))
      .map(([key, s]) => t('claims', `status.${s.status}`, { item: key, holder: s.holder ?? '', since: sinceText(s.since) }));
    return { exitCode: 0, text: rows.length ? rows.join('\n') : t('claims', 'status.none') };
  }

  if (command === 'claim') {
    requireItem(item);
    const person = me(root);
    const result = appendWithRetry(root, {
      remote,
      decide(text) {
        const items = replay(parseLedger(text).entries);
        const s = items.get(item);
        const holder = holderOf(items, item);
        if (s?.status === 'done') return { refuse: { exitCode: 1, text: t('claims', 'refuse.done', { item }) } };
        if (holder === person.id) return { refuse: { exitCode: 0, text: t('claims', 'refuse.alreadyYours', { item, since: sinceText(s.since) }) } };
        if (holder) return { refuse: { exitCode: 1, text: t('claims', 'refuse.held', { item, holder, since: sinceText(s.since) }) } };
        const entry = newEntry({ item, op: 'claim', holder: person.id, by: person.id });
        return { entry, message: `claim ${item} (${person.id})\n\nAgent: human\n` };
      },
    });
    if (!result.ok) return result.refuse;
    return { exitCode: 0, text: t('claims', 'claimed', { item, person: person.id, branch: branchOfItem(item), tries: result.tries }) };
  }

  if (command === 'release') {
    requireItem(item);
    const person = me(root);
    const reason = argValue(args, '--reason');
    const result = appendWithRetry(root, {
      remote,
      decide(text) {
        const holder = holderOf(replay(parseLedger(text).entries), item);
        if (holder !== person.id) return { refuse: { exitCode: 1, text: t('claims', 'refuse.notYours', { item, holder: holder ?? '—' }) } };
        const entry = newEntry({ item, op: 'release', holder: null, by: person.id, reason });
        return { entry, message: `release ${item} (${person.id})\n\nAgent: human\n` };
      },
    });
    if (!result.ok) return result.refuse;
    return { exitCode: 0, text: t('claims', 'released', { item }) };
  }

  throw new UsageError(t('claims', 'usage'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { exitCode, text } = run(process.argv.slice(2));
    console.log(text);
    process.exit(exitCode);
  } catch (e) {
    console.error(e instanceof UsageError ? e.message : t('claims', 'error', { message: e?.message ?? e }));
    process.exit(2);
  }
}
