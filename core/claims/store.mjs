// Reads and writes the claims ledger through git plumbing (spec 6.11). Never touches the working tree, the index or the
// current branch: the ledger commit is built with hash-object, mktree and commit-tree on top of the head fetched from the
// remote, then pushed. The remote accepts it only if its head did not move in between (no force push): that is the lock.
// commit-tree signs the commit when the person's git config asks for it (commit.gpgSign), as a normal commit would.
import { execFileSync, spawnSync } from 'node:child_process';
import { CLAIMS_BRANCH, CLAIMS_FILE } from './ledger.mjs';

export const MAX_TRIES = 5;

function git(root, args, input) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    input,
    maxBuffer: 64 * 1024 * 1024,
    stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
}

const trackingRef = (remote) => `refs/remotes/${remote}/${CLAIMS_BRANCH}`;

/**
 * Fetches the ledger branch. Returns { head, text }: head null and text '' when the remote has no ledger yet.
 * Throws when the remote cannot be reached (claiming needs the network: no lock without it).
 */
export function fetchLedger(root, remote = 'origin') {
  const r = spawnSync('git', ['-C', root, 'fetch', '--quiet', remote, `+refs/heads/${CLAIMS_BRANCH}:${trackingRef(remote)}`], {
    encoding: 'utf8',
  });
  if (r.status !== 0) {
    if (/couldn't find remote ref/i.test(r.stderr)) {
      spawnSync('git', ['-C', root, 'update-ref', '-d', trackingRef(remote)]);
      return { head: null, text: '' };
    }
    throw new Error(`git fetch ${remote}: ${r.stderr.trim()}`);
  }
  const head = git(root, ['rev-parse', trackingRef(remote)]).trim();
  let text = '';
  try {
    text = git(root, ['show', `${head}:${CLAIMS_FILE}`]);
  } catch {
    text = '';
  }
  return { head, text: text.replace(/\r\n/g, '\n') };
}

/** Builds a ledger commit holding `text` on top of `parent` (null: first commit of the branch). Returns its sha. */
export function makeLedgerCommit(root, { parent, text, message }) {
  const blob = git(root, ['hash-object', '-w', '--stdin'], text).trim();
  const tree = git(root, ['mktree'], `100644 blob ${blob}\t${CLAIMS_FILE}\n`).trim();
  return git(root, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', '-'], message).trim();
}

/** Pushes a ledger commit. Returns 'ok', 'rejected' (the head moved: someone pushed first) or throws on another error. */
export function pushLedger(root, remote, sha) {
  const r = spawnSync('git', ['-C', root, 'push', '--porcelain', remote, `${sha}:refs/heads/${CLAIMS_BRANCH}`], { encoding: 'utf8' });
  if (r.status === 0) {
    git(root, ['update-ref', trackingRef(remote), sha]);
    return 'ok';
  }
  if (/^!/m.test(r.stdout) || /non-fast-forward|fetch first|rejected/i.test(r.stderr)) return 'rejected';
  throw new Error(`git push ${remote}: ${(r.stderr || r.stdout).trim()}`);
}

/**
 * Appends one line to the ledger, the safe way (spec 6.11 steps 1–3):
 *   fetch the head → decide(text) on what is there → write a line → push; rejected → fetch again and decide again.
 * decide(text) returns { entry, message } to write, or { refuse } to stop (any value, e.g. the item is held by someone else).
 * Returns { ok: true, entry, tries } or { ok: false, refuse, tries }. Throws after MAX_TRIES rejections or on a git error.
 */
export function appendWithRetry(root, { remote = 'origin', decide, maxTries = MAX_TRIES }) {
  for (let tries = 1; tries <= maxTries; tries++) {
    const { head, text } = fetchLedger(root, remote);
    const d = decide(text);
    if (d.refuse) return { ok: false, refuse: d.refuse, tries };
    const body = text && !text.endsWith('\n') ? `${text}\n` : text;
    const sha = makeLedgerCommit(root, { parent: head, text: `${body}${JSON.stringify(d.entry)}\n`, message: d.message });
    if (pushLedger(root, remote, sha) === 'ok') return { ok: true, entry: d.entry, tries };
  }
  throw new Error(`the ledger head kept moving: ${maxTries} pushes rejected`);
}
