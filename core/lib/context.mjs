// The context the gate hands to each HalterX check (and, from package 1b, to each project check).
// Same shape as the Halter context, with the English names of proposal 0001 (section 4.8):
//   root, mode, isBreakTest, config, committedConfig, commitMessage,
//   trackedFiles(code), changes(code), readFile(rel), readBytes(rel), readCommittedFile(rel, ref), exists(rel)
// HalterX adds: commitsToCheck(), branch, targetBranch, teamRef, claimsLedger(), claimsHistory() (see below).
//
// Two data sources:
//   - A real repo: read through git (tracked files, staged changes, or changes against a ref).
//   - A break test: a miniature root folder, in which
//       _changes/before/ and _changes/after/   describe the change (instead of git diff)
//       _commit-msg.txt                         the commit message
//       _committed/<rel>                        the committed version of a file, when it differs from the one on disk
//       _committed-config.json                  the committed .harness/config.json, when it differs from the one on disk
//       _author.json                            identity of the commit being made: { "author_email", "committer_email" }
//       _commits.json                           commits of a change request (CI): [{ "sha", "author_email", "committer_email",
//                                               "committer_date", "message", "files": [...] }]
//       _branch.txt, _target-branch.txt         the branch checked and the target branch of its change request
//       _claims.jsonl                           the claims ledger (head of harness/claims)
//       _claims-history.json                    pushes to harness/claims (T9 ledger check): { "rewritten", "base": [lines
//                                               before the range], "commits": [{ "sha", "committer_email", "files",
//                                               "add": [lines], "after_text" (instead of before + add) }] }
//       CASE.md                                 explains the planted fault (not README.md: a case may need its own README.md)
//
// commitsToCheck() gives the commits that checks about people and agents (T4, T8, later T9) look at, one by one (spec 6.5):
//   - commit-msg mode: the commit being made (identity from git, message from the hook, files = staged changes);
//   - --against REF (CI): every non-merge commit of REF..HEAD (REF = EMPTY_TREE: every commit of HEAD);
//   - otherwise: none.
// Branch and claims (T9, spec 6.11, 6.12): the gate passes refs = { branch, targetBranch, claimsRef, teamRef } from its flags
// or the CI variables. Without refs.branch, the current branch of the repo. The ledger is read from claimsRef, else the
// last fetched origin/harness/claims, else a local harness/claims: checks never fetch.
// Text read through readFile/changes is normalized to LF (team machines have core.autocrlf on); readBytes is raw.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { matchGlob } from './halter.mjs';
import { t } from './i18n.mjs';

export const CASE_FILE = 'CASE.md';
const CASE_SPECIAL_FILES = new Set([CASE_FILE, '_commit-msg.txt', '_committed-config.json', '_author.json', '_commits.json',
  '_branch.txt', '_target-branch.txt', '_claims.jsonl', '_claims-history.json', '_mode.txt']);
const CLAIMS_REFS = ['refs/remotes/origin/harness/claims', 'refs/heads/harness/claims'];
const CLAIMS_FILE = 'claims.jsonl';
const CHANGES_DIR = '_changes';
const COMMITTED_DIR = '_committed';
const SKIP_DIRS = new Set(['.git', 'node_modules', CHANGES_DIR, COMMITTED_DIR]);

const lf = (s) => (s == null ? s : s.replace(/\r\n/g, '\n'));
const posix = (p) => p.replace(/\\/g, '/');

function readAbsolute(path) {
  try {
    return lf(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function readAbsoluteBytes(path) {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
}

function walk(dir, base, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, base, out);
    else out.push(posix(relative(base, full)));
  }
  return out;
}

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gitShow(root, spec) {
  try {
    return lf(git(root, ['show', spec]));
  } catch {
    return null;
  }
}

function isGitRepo(root) {
  try {
    git(root, ['rev-parse', '--git-dir']);
    return true;
  } catch {
    return false;
  }
}

function parseConfig(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(t('gate', 'error.badConfig', { message: e.message }));
  }
}

function lazyChange(file, readBefore, readAfter) {
  let before;
  let after;
  return {
    file,
    get before() {
      if (before === undefined) before = readBefore();
      return before;
    },
    get after() {
      if (after === undefined) after = readAfter();
      return after;
    },
  };
}

function changesFromGit(root, against) {
  const args = against
    ? ['diff', '--name-status', '-z', '--no-renames', against]
    : ['diff', '--cached', '--name-status', '-z', '--no-renames'];
  const parts = git(root, args).split('\0').filter(Boolean);
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const file = posix(parts[i + 1]);
    out.push(
      lazyChange(
        file,
        () => gitShow(root, `${against ?? 'HEAD'}:./${file}`),
        () => (against ? readAbsolute(join(root, file)) : gitShow(root, `:./${file}`)),
      ),
    );
  }
  return out;
}

function changesFromCase(root) {
  const before = join(root, CHANGES_DIR, 'before');
  const after = join(root, CHANGES_DIR, 'after');
  const files = new Set([
    ...(existsSync(before) ? walk(before, before) : []),
    ...(existsSync(after) ? walk(after, after) : []),
  ]);
  return [...files].sort().map((file) => ({
    file,
    before: readAbsolute(join(before, file)),
    after: readAbsolute(join(after, file)),
  }));
}

/** Email inside a git ident line "Name <email> time tz". */
const identEmail = (ident) => /<([^>]*)>/.exec(ident ?? '')?.[1] ?? null;

/** Non-merge commits of REF..HEAD, oldest first, each with the files it changed. One git call. */
function commitsFromGit(root, against) {
  const out = git(root, [
    'log', '--no-merges', '--reverse', '--name-only', '-z',
    '--format=%x1e%H%x1f%ae%x1f%ce%x1f%cI%x1f%B%x1f', `${against}..HEAD`,
  ]);
  return out
    .split('\x1e')
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const [sha, authorEmail, committerEmail, committerDate, message, rest = ''] = chunk.split('\x1f');
      const files = rest.split('\0').map((f) => f.replace(/^\n+/, '')).filter(Boolean).map(posix);
      return { sha, authorEmail, committerEmail, committerDate, message: lf(message), files };
    });
}

/**
 * git's empty tree: --against EMPTY_TREE compares with nothing, so every commit of HEAD is checked. CI passes it when the
 * push created the branch (CI_COMMIT_BEFORE_SHA is all zeros, e.g. the first push of harness/claims).
 */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** Pushes to the ledger branch in REF..HEAD (oldest first), with the ledger before and after each one. */
function claimsHistoryFromGit(root, against) {
  let rewritten = false;
  try {
    if (against !== EMPTY_TREE) git(root, ['merge-base', '--is-ancestor', against, 'HEAD']);
  } catch {
    rewritten = true;
  }
  const commits = commitsFromGit(root, against).map((c) => ({
    sha: c.sha,
    committerEmail: c.committerEmail,
    files: c.files,
    before: gitShow(root, `${c.sha}^:${CLAIMS_FILE}`),
    after: gitShow(root, `${c.sha}:${CLAIMS_FILE}`),
  }));
  return { rewritten, commits };
}

/** Same shape from the _claims-history.json of a break test. */
function claimsHistoryFromCase(path) {
  const h = readJsonFile(path);
  if (!h) return null;
  const line = (e) => `${JSON.stringify(e)}\n`;
  let text = (h.base ?? []).map(line).join('');
  const commits = (h.commits ?? []).map((c, i) => {
    const before = i === 0 && !(h.base ?? []).length ? null : text;
    const after = c.after_text ?? `${text}${(c.add ?? []).map(line).join('')}`;
    text = after ?? '';
    return { sha: c.sha ?? null, committerEmail: c.committer_email ?? null, files: c.files ?? [CLAIMS_FILE], before, after };
  });
  return { rewritten: Boolean(h.rewritten), commits };
}

function readJsonFile(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * @param {object} o
 * @param {string} o.root           repo root, or the folder of one break-test case
 * @param {'fast'|'full'|'commit-msg'} [o.mode]
 * @param {boolean} [o.isBreakTest]
 * @param {string|null} [o.against]  ref to compare with, instead of the staged changes
 * @param {string|null} [o.commitMsgFile]
 * @param {{ branch?: string, targetBranch?: string, claimsRef?: string, teamRef?: string }} [o.refs]
 */
export function createContext({ root, mode = 'fast', isBreakTest = false, against = null, commitMsgFile = null, refs = {} }) {
  const configPath = join(root, '.harness', 'config.json');
  const config = existsSync(configPath) ? parseConfig(readFileSync(configPath, 'utf8')) : {};
  const useGit = !isBreakTest && isGitRepo(root);
  let fileList = null;
  let changeList = null;
  let committedConfig;
  const ignoreFor = (code) => [...(config.ignore ?? []), ...((config.ignore_by_check ?? {})[code] ?? [])];

  function allFiles() {
    if (fileList) return fileList;
    fileList = useGit
      ? git(root, ['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter(Boolean).map(posix)
      : walk(root, root).filter((p) => !CASE_SPECIAL_FILES.has(p.split('/').pop()));
    return fileList;
  }

  function readCommittedConfig() {
    if (isBreakTest) {
      const p = join(root, '_committed-config.json');
      return existsSync(p) ? parseConfig(readFileSync(p, 'utf8')) : config;
    }
    if (!useGit) return config;
    const text = gitShow(root, `${against ?? 'HEAD'}:./.harness/config.json`);
    if (text == null) return {};
    try {
      return JSON.parse(text);
    } catch {
      return {};
    }
  }

  let commitList = null;
  function computeCommits(self) {
    if (isBreakTest) {
      const listed = readJsonFile(join(root, '_commits.json'));
      if (listed) {
        return listed.map((c) => ({
          sha: c.sha ?? null,
          authorEmail: c.author_email ?? null,
          committerEmail: c.committer_email ?? c.author_email ?? null,
          committerDate: c.committer_date ?? null,
          message: lf(c.message ?? ''),
          files: c.files ?? [],
        }));
      }
      if (self.commitMessage == null) return [];
      const who = readJsonFile(join(root, '_author.json')) ?? {};
      return [{
        sha: null,
        authorEmail: who.author_email ?? null,
        committerEmail: who.committer_email ?? who.author_email ?? null,
        committerDate: who.date ?? new Date().toISOString(),
        message: self.commitMessage,
        files: self.changes().map((c) => c.file),
      }];
    }
    if (!useGit) return [];
    if (mode === 'commit-msg') {
      const ident = (v) => {
        try {
          return identEmail(git(root, ['var', v]));
        } catch {
          return null;
        }
      };
      return [{
        sha: null,
        authorEmail: ident('GIT_AUTHOR_IDENT'),
        committerEmail: ident('GIT_COMMITTER_IDENT'),
        committerDate: new Date().toISOString(),
        message: self.commitMessage ?? '',
        files: self.changes().map((c) => c.file),
      }];
    }
    return against ? commitsFromGit(root, against) : [];
  }

  const caseText = (name) => (isBreakTest ? readAbsolute(join(root, name))?.trim() || null : null);
  let branch;
  function currentBranch() {
    if (isBreakTest) return caseText('_branch.txt');
    if (refs.branch) return refs.branch;
    if (!useGit) return null;
    try {
      return git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).trim() || null;
    } catch {
      return null;
    }
  }

  return {
    root,
    mode,
    isBreakTest,
    against,
    config,
    /** Branch being checked (CI: source branch of the change request); null when unknown (detached HEAD). */
    get branch() {
      if (branch === undefined) branch = currentBranch();
      return branch;
    },
    /** Target branch of the change request (CI only); null otherwise. */
    get targetBranch() {
      return isBreakTest ? caseText('_target-branch.txt') : refs.targetBranch ?? null;
    },
    /** Ref to read team.json from when the checked branch has none (the ledger branch), e.g. origin/main. */
    teamRef: refs.teamRef ?? null,
    /** Text of claims.jsonl at the head of the ledger, or null when no ledger is known on this machine. */
    claimsLedger() {
      if (isBreakTest) return readAbsolute(join(root, '_claims.jsonl'));
      if (!useGit) return null;
      for (const ref of refs.claimsRef ? [refs.claimsRef] : CLAIMS_REFS) {
        const text = gitShow(root, `${ref}:${CLAIMS_FILE}`);
        if (text != null) return text;
      }
      return null;
    },
    /** Pushes to the ledger branch being checked (--against REF): { rewritten, commits: [{ sha, committerEmail, files,
     *  before, after }] }, before/after = text of claims.jsonl (null: no file). Null without a range. */
    claimsHistory() {
      if (isBreakTest) return claimsHistoryFromCase(join(root, '_claims-history.json'));
      return useGit && against ? claimsHistoryFromGit(root, against) : null;
    },
    /** Commits to check one by one, see the header of this file.
     *  Each: { sha, authorEmail, committerEmail, committerDate, message, files }. */
    commitsToCheck() {
      if (!commitList) commitList = computeCommits(this);
      return commitList;
    },
    /** .harness/config.json as committed (HEAD, or the --against ref): rules in force cannot be changed in the same commit. */
    get committedConfig() {
      if (committedConfig === undefined) committedConfig = readCommittedConfig();
      return committedConfig;
    },
    commitMessage: isBreakTest
      ? readAbsolute(join(root, '_commit-msg.txt'))
      : commitMsgFile
        ? readAbsolute(commitMsgFile)
        : null,
    /** Files of the repo (tracked, or new and not ignored by .gitignore). With a check code, the config's ignore patterns apply. */
    trackedFiles(code) {
      if (code === undefined) return allFiles();
      const ignore = ignoreFor(code);
      return allFiles().filter((p) => !matchGlob(p, ignore));
    },
    /** List of { file, before, after }; before/after is null when the file did not exist yet or was deleted. */
    changes(code) {
      if (!changeList) changeList = isBreakTest ? changesFromCase(root) : useGit ? changesFromGit(root, against) : [];
      if (code === undefined) return changeList;
      const ignore = ignoreFor(code);
      return changeList.filter(({ file }) => !matchGlob(file, ignore));
    },
    readFile(rel) {
      return readAbsolute(join(root, rel));
    },
    readBytes(rel) {
      return readAbsoluteBytes(join(root, rel));
    },
    /** Committed content of a file (at ref, else the --against ref, else HEAD); null if none.
     *  Break test: _committed/<rel>, else the disk. */
    readCommittedFile(rel, ref = null) {
      if (isBreakTest) {
        const p = join(root, COMMITTED_DIR, rel);
        return readAbsolute(existsSync(p) ? p : join(root, rel));
      }
      if (!useGit) return readAbsolute(join(root, rel));
      return gitShow(root, `${ref ?? against ?? 'HEAD'}:./${posix(rel)}`);
    },
    exists(rel) {
      return existsSync(join(root, rel));
    },
  };
}
