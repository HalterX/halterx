#!/usr/bin/env node
// Publishes a release of HalterX into a clone of the public repository (DEC 0008 points 5 and 9, package N6): exports --ref,
// scans the export (scripts/export-release.mjs), and only when the scan is clean adds ONE commit holding exactly the
// export on top of the public branch, with the annotated tag v<version>. It never pushes: it prints the push command.
//
//   node scripts/publish-release.mjs --into <clone of the public repository> [--ref <tag or commit>] [--deny-file <file>]
//
// The public history grows by one commit per release, made by the maintainer running this (signed when that clone signs
// commits, commit.gpgsign): it is never rewritten, so forks and pull requests keep working. This repository keeps its own
// history and internal documents; a pull request accepted on the public repository is applied here and comes out in the
// next release (CONTRIBUTING.md).
// The tree is built with git fast-import from the export, with the file modes of --ref (hooks stay executable even when
// the maintainer's machine is Windows), so the clone's working tree plays no part; it must be clean, and is updated to the
// new commit at the end.
// Refused, with nothing changed: the clone is not a git repository or has uncommitted changes, the tag exists already,
// the scan has findings.
// Exit code: 0 published (not pushed), 1 refused by the scan, 2 could not run.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from '../core/lib/i18n.mjs';
import { DENY_FILE, exportRelease, identityTerms, scanRelease, scanReport } from './export-release.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const k = (key, params) => t('scripts', `publish.${key}`, params);
const TEMP_REF = 'refs/halterx-release/tree';

const git = (dir, args, opts = {}) =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], ...opts });
const tryGit = (dir, args) => {
  try {
    return git(dir, args).trim();
  } catch {
    return null;
  }
};

/** Modes of the files of ref, by path ('100644' or '100755'). */
function modesOf(root, ref) {
  const modes = new Map();
  for (const line of git(root, ['ls-tree', '-r', '-z', '--full-tree', ref]).split('\0').filter(Boolean)) {
    const [meta, path] = line.split('\t');
    modes.set(path, meta.split(' ')[0]);
  }
  return modes;
}

/** A tree object in repo `into` holding exactly files (paths of dir), through one git fast-import. Returns its sha. */
function writeTree({ into, dir, files, modeOf }) {
  const chunks = [];
  const ident = git(into, ['var', 'GIT_COMMITTER_IDENT']).trim();
  const message = Buffer.from('release tree\n');
  chunks.push(Buffer.from(`commit ${TEMP_REF}\ncommitter ${ident}\ndata ${message.length}\n`), message, Buffer.from('deleteall\n'));
  for (const file of files) {
    const bytes = readFileSync(join(dir, file));
    chunks.push(Buffer.from(`M ${modeOf(file)} inline ${file}\ndata ${bytes.length}\n`), bytes, Buffer.from('\n'));
  }
  chunks.push(Buffer.from('done\n'));
  git(into, ['fast-import', '--quiet', '--done', '--force'], { input: Buffer.concat(chunks) });
  const tree = git(into, ['rev-parse', `${TEMP_REF}^{tree}`]).trim();
  git(into, ['update-ref', '-d', TEMP_REF]);
  return tree;
}

/**
 * Publishes ref into the public clone `into`. scan(dir) returns { findings, warnings } (default: the full release scan).
 * Returns { ok, result, version, tag, branch, commit, files }; ok false when the scan has findings (nothing changed).
 */
export function publishRelease({ root = ROOT, ref = 'HEAD', into, denyFiles = [], scan }) {
  if (tryGit(into, ['rev-parse', '--git-dir']) === null) throw new Error(k('notRepo', { dir: into }));
  if (git(into, ['status', '--porcelain']).trim()) throw new Error(k('dirty', { dir: into }));
  const work = mkdtempSync(join(tmpdir(), 'halterx-publish-'));
  try {
    const out = join(work, 'release');
    const { commit: source, files } = exportRelease({ root, ref, out });
    const version = JSON.parse(readFileSync(join(out, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version;
    const tag = `v${version}`;
    if (tryGit(into, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]) !== null) throw new Error(k('tagExists', { tag, dir: into }));
    const result = (scan ?? ((dir) => scanRelease({ dir, terms: identityTerms({ root, denyFiles }) })))(out);
    if (result.findings.length) return { ok: false, result, version, tag };

    // Modes from the source commit; a public version of a file (.release/public/<path>, exported as <path>) has its own.
    const modes = modesOf(root, source);
    const modeOf = (file) => ((modes.get(`.release/public/${file}`) ?? modes.get(file)) === '100755' ? '100755' : '100644');
    const tree = writeTree({ into, dir: out, files, modeOf });

    const parent = tryGit(into, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']);
    const branch = tryGit(into, ['symbolic-ref', '--short', 'HEAD']) ?? 'main';
    const sign = tryGit(into, ['config', '--bool', 'commit.gpgsign']) === 'true' ? ['-S'] : [];
    const message = `HalterX ${version}\n\nRelease ${version}: see CHANGELOG.md.\n`;
    const commit = git(into, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), ...sign, '-F', '-'], { input: message }).trim();
    git(into, ['update-ref', '-m', `publish ${tag}`, `refs/heads/${branch}`, commit, ...(parent ? [parent] : [])]);
    git(into, ['tag', '-a', tag, '-m', `HalterX ${version}`, commit]);
    git(into, ['reset', '-q', '--hard', commit]);
    return { ok: true, result, version, tag, branch, commit, files };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const into = argValue(args, '--into');
  if (!into) {
    console.error(k('usage'));
    process.exit(2);
  }
  try {
    const r = publishRelease({
      ref: argValue(args, '--ref') ?? 'HEAD',
      into: resolve(into),
      denyFiles: [join(ROOT, DENY_FILE), argValue(args, '--deny-file')].filter(Boolean),
    });
    console.log(scanReport(r.result));
    if (!r.ok) process.exit(1);
    console.log(k('published', { tag: r.tag, branch: r.branch, commit: r.commit.slice(0, 8), count: r.files.length, dir: resolve(into) }));
    process.exit(0);
  } catch (e) {
    console.error(k('error', { message: e.message }));
    process.exit(2);
  }
}
