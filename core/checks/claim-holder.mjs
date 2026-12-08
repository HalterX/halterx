// T9 · claim-holder: work on a branch of a work item is done by the person holding that item in the claims ledger, at the
// time of the commit, or by that person's agent (spec 6.11, 6.12, section 8).
//
// Three parts, by branch:
//   1. A branch of a work item (prd/, arch/, qa/, spike/<story>, slice/<story>-<sN>): every commit (--against, CI) is made
//      by the holder of the item when it was committed. "Made by" = the committer account: the person's own, or the
//      person's agent account (agent_git_email). Committer, not author: the one who put the commit on this branch (a
//      cherry-pick from a wip/ branch counts at the time it was picked). Exceptions: commits of harness-ci; on a slice
//      branch, commits of the holder of <story>/qa (a one-slice story: the qa/ branch merges into the slice branch).
//      At commit time on a person's machine (commit-msg hook) the same rule only WARNS, against the ledger as last fetched.
//   2. The change request itself (CI, with a target branch): into story/* only from slice/, qa/, sync/; never from wip/ into story/* or
//      main.
//   3. The ledger branch harness/claims (job on each push, --only T9 --against <previous head> --team-ref origin/main):
//      the ledger is only appended to (no line changed or removed, history not rewritten, no other file), and every new
//      line follows "who writes what" (core/claims/rules.mjs) and is signed by the person in its "by".
// A lost ledger (branch deleted from the web UI) shows as "no ledger" on the next change-request pipeline of a work branch.
// Off while the committed team.json has no member. Other branches (main, story/, sync/, sprint/, config/, wip/…): parts 2
// only.
import { branchKind, branchOfItem, CLAIMS_FILE, heldAt, holderAt, parseItem, parseLedger, replay } from '../claims/ledger.mjs';
import { entryProblems } from '../claims/rules.mjs';
import { CI_ACCOUNT, committedTeam, TEAM_FILE, whoIs } from '../lib/team.mjs';
import { t } from '../lib/i18n.mjs';

const shortSha = (c) => (c.sha ? c.sha.slice(0, 8) : t('checks', 'commit.pending'));
const MAIN = 'main';

function changeRequestFailures(ctx) {
  const source = ctx.branch;
  const target = ctx.targetBranch;
  if (!source || !target) return [];
  const out = [];
  if (target.startsWith('story/') && !/^(slice|qa|sync)\//.test(source)) {
    out.push({ file: null, reason: t('checks', 't9.crIntoStory', { source, target }), fix: t('checks', 't9.crIntoStoryFix') });
  } else if (source.startsWith('wip/') && (target === MAIN || target.startsWith('story/'))) {
    out.push({ file: null, reason: t('checks', 't9.crFromWip', { source, target }), fix: t('checks', 't9.crFromWipFix') });
  }
  return out;
}

function ledgerFailures(ctx, team) {
  const history = ctx.claimsHistory();
  if (!history) return [];
  const out = [];
  const fail = (key, params = {}) => out.push({ file: CLAIMS_FILE, reason: t('checks', `t9.ledger.${key}`, params), fix: t('checks', `t9.ledger.${key}Fix`, params) });
  if (history.rewritten) fail('rewritten');
  let accepted = null;
  for (const c of history.commits) {
    const commit = shortSha(c);
    const before = c.before ?? '';
    if (accepted === null) accepted = parseLedger(before).entries;
    const others = c.files.filter((f) => f !== CLAIMS_FILE);
    if (others.length) fail('otherFile', { commit, files: others.join(', ') });
    if (c.after == null) {
      fail('fileRemoved', { commit });
      continue;
    }
    if (!c.after.startsWith(before)) {
      fail('edited', { commit });
      accepted = parseLedger(c.after).entries;
      continue;
    }
    const { entries, bad } = parseLedger(c.after.slice(before.length));
    for (const b of bad) fail('badLine', { commit, text: b.text.slice(0, 80) });
    for (const entry of entries) {
      for (const p of entryProblems(accepted, entry, { team, signerEmail: c.committerEmail })) {
        const params = { commit, item: entry.item ?? '?', op: entry.op ?? '?', by: entry.by ?? '?', email: c.committerEmail ?? '?', holder: p.holder ?? '', role: p.role ?? '' };
        out.push({ file: CLAIMS_FILE, reason: t('checks', `t9.ledger.rule.${p.code}`, params), fix: t('checks', 't9.ledger.ruleFix', params) });
      }
      accepted.push(entry);
    }
  }
  return out;
}

export default {
  code: 'T9',
  name: 'claim-holder',
  description: 'Work on the branch of a work item is done by the holder of that item in the claims ledger',
  modes: ['commit-msg', 'full'],
  async check(ctx) {
    const branch = ctx.branch;
    if (!branch) return [];
    const { team, problems } = committedTeam(ctx);
    const kind = branchKind(branch);
    if (!team) {
      if (problems[0].code === 'missing' && kind.kind !== 'ledger') return changeRequestFailures(ctx);
      return [{ file: TEAM_FILE, reason: t('checks', `team.${problems[0].code}`, { detail: problems[0].detail ?? '' }), fix: t('checks', kind.kind === 'ledger' ? 't9.ledger.teamFix' : 'team.fix') }];
    }
    if (kind.kind === 'ledger') return ctx.mode === 'commit-msg' ? [] : ledgerFailures(ctx, team);

    const atCommit = ctx.mode === 'commit-msg';
    const level = atCommit ? { level: 'warning' } : {};
    const failures = changeRequestFailures(ctx);
    if (kind.kind === 'bad-work') {
      failures.push({ file: null, reason: t('checks', 't9.badBranch', { branch }), fix: t('checks', 't9.badBranchFix'), ...level });
      return failures;
    }
    if (kind.kind !== 'work') return failures;

    const { item } = kind;
    const ledgerText = ctx.claimsLedger();
    if (ledgerText == null) {
      if (!atCommit) failures.push({ file: null, reason: t('checks', 't9.noLedger', { branch }), fix: t('checks', 't9.noLedgerFix') });
      return failures;
    }
    const items = replay(parseLedger(ledgerText).entries);
    const { story, isSlice } = parseItem(item);
    for (const commit of ctx.commitsToCheck()) {
      const who = whoIs(team, commit.committerEmail);
      if (who?.kind === 'service' && who.name === CI_ACCOUNT) continue;
      const person = who?.kind === 'person' || who?.kind === 'agent' ? who.member.id : null;
      const at = commit.committerDate ?? new Date().toISOString();
      if (person && heldAt(items, item, person, at)) continue;
      if (person && isSlice && heldAt(items, `${story}/qa`, person, at)) continue;
      const params = {
        commit: shortSha(commit),
        who: person ? `${person}${who.kind === 'agent' ? ' (agent)' : ''}` : commit.committerEmail ?? '?',
        item,
        branch,
        holder: holderAt(items, item, at),
        itemBranch: branchOfItem(item),
      };
      const reasonKey = params.holder ? 't9.notHolder' : 't9.notClaimed';
      failures.push({ file: null, reason: t('checks', reasonKey, params), fix: t('checks', atCommit ? 't9.notHolderLocalFix' : 't9.notHolderFix', params), ...level });
    }
    return failures;
  },
};
