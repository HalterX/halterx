// "Who writes what" in the claims ledger (spec 6.11). Used by T9 on pushes to harness/claims: every new line is checked
// against the ledger as it was before that line, and against the account that made the commit.
//   claim             the holder themself; harness-ci for the claims set at CP0
//   release           the holder; the SM with a reason (work left too long)
//   transfer-request  the person asking (holder = that person)
//   transfer          the holder; with a reason, the assigner when the holder does not answer:
//                     Tech Lead for slices, architecture and spikes, PM for the BA and QA of a story; PM when the holder is
//                     the Tech Lead
//   done              harness-ci only (when the branch of the item is merged)
//   correct           the SM, with a reason, pointing at an earlier line ("target")
// The account that signs the commit must be the person in "by" (git_email in team.json), or harness-ci when by is
// "harness-ci". Agents never write the ledger.
import { CI_ACCOUNT, memberById, whoIs } from '../lib/team.mjs';
import { ULID_RE } from '../lib/ulid.mjs';
import { holderOf, OPS, parseItem, replay } from './ledger.mjs';

const hasReason = (e) => typeof e.reason === 'string' && e.reason.trim().length > 0;
const hasRole = (team, id, role) => memberById(team, id)?.roles.includes(role) ?? false;

/** Role allowed to transfer an item away from a holder who does not answer (spec 6.11). */
export function assignerRole(team, item, holder) {
  const p = parseItem(item);
  if (!p) return null;
  if (p.part === 'ba' || p.part === 'qa') return 'pm';
  return hasRole(team, holder, 'tech-lead') ? 'pm' : 'tech-lead';
}

/**
 * Problems of one new line. `before`: the lines already in the ledger (file order); `signerEmail`: committer of the commit
 * adding the line. Returns a list of { code, ...params } (empty = fine).
 */
export function entryProblems(before, entry, { team, signerEmail }) {
  const out = [];
  const add = (code, params = {}) => out.push({ code, ...params });
  if (typeof entry.id !== 'string' || !ULID_RE.test(entry.id)) add('bad-id');
  else if (before.some((e) => e.id === entry.id)) add('duplicate-id');
  if (!OPS.includes(entry.op)) return [...out, { code: 'bad-op' }];
  if (!parseItem(entry.item)) add('bad-item');
  if (Number.isNaN(Date.parse(entry.at))) add('bad-time');
  if (typeof entry.by !== 'string' || !entry.by) return [...out, { code: 'no-by' }];

  const isCiLine = entry.by === CI_ACCOUNT;
  const signer = whoIs(team, signerEmail);
  if (isCiLine ? !(signer?.kind === 'service' && signer.name === CI_ACCOUNT) : !(signer?.kind === 'person' && signer.member.id === entry.by)) {
    add('wrong-signer');
  }
  if (!isCiLine && !memberById(team, entry.by)) add('unknown-by');

  const state = replay(before);
  const holder = holderOf(state, entry.item);
  const status = state.get(entry.item)?.status ?? 'free';
  const byRole = (role) => !isCiLine && hasRole(team, entry.by, role);
  switch (entry.op) {
    case 'claim':
      if (!memberById(team, entry.holder)) add('unknown-holder');
      if (status === 'done') add('claim-done');
      else if (holder && holder !== entry.holder) add('claim-held', { holder });
      if (!isCiLine && entry.by !== entry.holder) add('claim-for-other');
      break;
    case 'release':
      if (!holder) add('not-held');
      else if (entry.by !== holder) {
        if (!byRole('sm')) add('release-not-allowed', { holder });
        else if (!hasReason(entry)) add('reason-missing');
      }
      break;
    case 'transfer-request':
      if (entry.by !== entry.holder) add('request-for-other');
      break;
    case 'transfer': {
      if (!memberById(team, entry.holder)) add('unknown-holder');
      if (!holder) add('not-held');
      else if (entry.by !== holder) {
        const role = assignerRole(team, entry.item, holder);
        if (!byRole(role)) add('transfer-not-allowed', { holder, role });
        else if (!hasReason(entry)) add('reason-missing');
      }
      break;
    }
    case 'done':
      if (!isCiLine) add('done-not-ci');
      break;
    case 'correct':
      if (!byRole('sm')) add('correct-not-sm');
      if (!hasReason(entry)) add('reason-missing');
      if (!before.some((e) => e.id === entry.target)) add('correct-bad-target');
      break;
    default:
  }
  return out;
}
