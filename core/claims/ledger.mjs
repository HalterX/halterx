// The claims ledger (spec 6.11): branch harness/claims of the product repo, one file claims.jsonl, one line per claim,
// release or transfer. The branch is protected (no force push, no delete), so a push is accepted only when it continues the
// head the server has: checking "is it free" and writing "it is mine" happen in one step (A4-1).
//   { "id": "<ULID>", "item": "ABC-101/s1", "op": "claim", "holder": "dev-2", "by": "dev-2", "at": "<ISO time>", "reason": null }
// op: claim, release, transfer-request, transfer, done, correct ("target": id of the line it cancels).
// Lines count in FILE ORDER (the order of pushes), not by id or time: clocks of machines differ, the branch does not.
import { ulid } from '../lib/ulid.mjs';

export const CLAIMS_BRANCH = 'harness/claims';
export const CLAIMS_FILE = 'claims.jsonl';
export const OPS = ['claim', 'release', 'transfer-request', 'transfer', 'done', 'correct'];

const STORY = '[A-Za-z][A-Za-z0-9_]*-\\d+';
const RE_ITEM = new RegExp(`^(${STORY})/(ba|qa|arch|spike|s[1-9]\\d*)$`);
const RE_SLICE_BRANCH = new RegExp(`^slice/(${STORY})-(s[1-9]\\d*)$`);
const RE_STORY_BRANCH = new RegExp(`^(prd|arch|qa|spike)/(${STORY})$`);
/** Branch prefix of a work item → part of the item (spec 6.12). slice/ is handled apart (story-slice). */
const PREFIX_PART = { prd: 'ba', arch: 'arch', qa: 'qa', spike: 'spike' };
export const WORK_PREFIXES = ['prd', 'arch', 'qa', 'spike', 'slice'];

/** "ABC-101/s1" → { story: "ABC-101", part: "s1", isSlice: true }, or null. */
export function parseItem(item) {
  const m = RE_ITEM.exec(String(item ?? ''));
  return m ? { story: m[1], part: m[2], isSlice: /^s\d/.test(m[2]) } : null;
}

/**
 * What a branch is (spec 6.12):
 *   { kind: 'work', item }           a branch of a work item: prd/, arch/, qa/, spike/<story>, slice/<story>-<sN>
 *   { kind: 'bad-work', prefix }     starts like a work branch but does not follow the pattern
 *   { kind: 'ledger' }               harness/claims
 *   { kind: 'other' }                main, story/, sync/, sprint/, config/, wip/... (T9 does not apply)
 */
export function branchKind(branch) {
  if (branch === CLAIMS_BRANCH) return { kind: 'ledger' };
  const slice = RE_SLICE_BRANCH.exec(branch);
  if (slice) return { kind: 'work', item: `${slice[1]}/${slice[2]}` };
  const story = RE_STORY_BRANCH.exec(branch);
  if (story) return { kind: 'work', item: `${story[2]}/${PREFIX_PART[story[1]]}` };
  const prefix = String(branch).split('/')[0];
  if (String(branch).includes('/') && WORK_PREFIXES.includes(prefix)) return { kind: 'bad-work', prefix };
  return { kind: 'other' };
}

/** The branch of a work item, for messages: "ABC-101/s1" → "slice/ABC-101-s1". */
export function branchOfItem(item) {
  const p = parseItem(item);
  if (!p) return null;
  if (p.isSlice) return `slice/${p.story}-${p.part}`;
  const prefix = Object.keys(PREFIX_PART).find((k) => PREFIX_PART[k] === p.part);
  return `${prefix}/${p.story}`;
}

/** Parses claims.jsonl. Returns { entries (file order), bad: [{ line, text }] }. */
export function parseLedger(text) {
  const entries = [];
  const bad = [];
  String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .forEach((line, i) => {
      if (!line.trim()) return;
      try {
        const e = JSON.parse(line);
        if (e && typeof e === 'object' && !Array.isArray(e)) entries.push(e);
        else bad.push({ line: i + 1, text: line });
      } catch {
        bad.push({ line: i + 1, text: line });
      }
    });
  return { entries, bad };
}

const time = (at) => {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : ms;
};

/**
 * Who holds what, from the lines in file order. A line cancelled by a "correct" line is skipped. A claim of an item someone
 * else holds changes nothing (the first holder stays): the ledger check reports such a line, the SM corrects it.
 * Returns Map<item, { holder, since, status: 'held'|'free'|'done', intervals: [{ holder, from, to }] }> (from/to in ms;
 * to null = still held). "done" keeps the holder (the work was theirs); nobody can claim a done item.
 */
export function replay(entries) {
  const cancelled = new Set(entries.filter((e) => e.op === 'correct' && e.target).map((e) => e.target));
  const items = new Map();
  const open = (s, holder, at) => {
    s.holder = holder;
    s.since = at;
    s.status = 'held';
    s.intervals.push({ holder, from: time(at), to: null });
  };
  const close = (s, at) => {
    const last = s.intervals.at(-1);
    if (last && last.to === null) last.to = time(at);
  };
  for (const e of entries) {
    if (e.op === 'correct' || cancelled.has(e.id)) continue;
    if (!parseItem(e.item)) continue;
    if (!items.has(e.item)) items.set(e.item, { holder: null, since: null, status: 'free', intervals: [] });
    const s = items.get(e.item);
    if (s.status === 'done') continue;
    if (e.op === 'claim' && s.status === 'free' && e.holder) open(s, e.holder, e.at);
    else if (e.op === 'release' && s.status === 'held') {
      close(s, e.at);
      Object.assign(s, { holder: null, since: null, status: 'free' });
    } else if (e.op === 'transfer' && s.status === 'held' && e.holder) {
      close(s, e.at);
      open(s, e.holder, e.at);
    } else if (e.op === 'done' && s.status === 'held') s.status = 'done';
  }
  return items;
}

/** Current holder of an item, or null. */
export const holderOf = (items, item) => (items.get(item)?.status === 'free' ? null : items.get(item)?.holder ?? null);

// Git keeps commit times to the second; ledger times have milliseconds. Interval bounds are compared to the second, so a
// commit made in the same second as the claim counts as held; in the second of a transfer, the new holder holds it.
const second = (ms) => Math.floor(ms / 1000) * 1000;
const within = (iv, t) => iv.from !== null && second(iv.from) <= t && (iv.to === null || t < second(iv.to));
const toMs = (at) => (typeof at === 'number' ? at : time(at) ?? Date.now());

/** Did personId hold item at time `at` (ISO string or ms)? A done item stays with its last holder. */
export function heldAt(items, item, personId, at) {
  const t = toMs(at);
  return items.get(item)?.intervals.some((iv) => iv.holder === personId && within(iv, t)) ?? false;
}

/** Who held item at time `at`, or null. */
export function holderAt(items, item, at) {
  const t = toMs(at);
  return items.get(item)?.intervals.find((iv) => within(iv, t))?.holder ?? null;
}

/** A new ledger line. */
export function newEntry({ item, op, holder = null, by, reason = null, target }, now = new Date()) {
  const e = { id: ulid(now.getTime()), item, op, holder, by, at: now.toISOString(), reason };
  if (target) e.target = target;
  return e;
}
