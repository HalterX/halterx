#!/usr/bin/env node
// Exports a public release of HalterX from this repository, then scans it (DEC 0008 points 5 and 9, package N4, A17-9).
// The public repository is this export with a fresh history: product files and English user documents only. This
// repository keeps the internal documents (Vietnamese spec, decisions, plans, progress) and its commit history.
//
//   node scripts/export-release.mjs --out <empty folder> [--ref <commit or tag>] [--deny-file <file>]
//   node scripts/export-release.mjs --scan <folder> [--deny-file <file>]       (scan an export again)
//
// Files are read from the git objects of --ref (HEAD by default), never from the working tree: an uncommitted or
// untracked file cannot leak into a release. The scan fails on:
//   missing      a file a public release must have (licenses, README, contribution and security policies)
//   vietnamese   a Vietnamese letter outside the pinned Halter core and the bridge that names its Vietnamese parts
//   email        an email address outside the example domains (an SSH remote and the agents' co-author address are fine)
//   identity     a name, email or account of this repository's commit history or remotes, or a term of --deny-file and
//                .release/deny.txt (company names, internal hosts; that file is never exported)
//   machine-path a path inside someone's user folder on Windows, macOS or Linux
//   gate         the export's own gate (--full, every check: K1 secrets, K3 links, K14 machine paths…) is not green
// and warns on references to internal documents that the export does not have, and on findings inside the pinned Halter
// core (vendor/halter), which only a new pin can change.
// Exit code: 0 clean (warnings allowed), 1 a finding, 2 the export or the scan could not run.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from '../core/lib/i18n.mjs';
import { VIETNAMESE } from '../core/lib/vietnamese.mjs';
import { readBlobs } from './update-vendor.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const k = (key, params) => t('scripts', `release.${key}`, params);

/** What a public release holds: folders and files of this repository. */
export const EXPORT_PATHS = [
  '.claude-plugin',
  '.dockerignore',
  '.gitattributes',
  '.githooks',
  '.github',
  '.gitignore',
  '.harness/config.json',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'NOTICE',
  'README.md',
  'SECURITY.md',
  'ci',
  'core',
  'docs/guide',
  'plugin',
  'scripts',
  'templates',
  'vendor',
];
/**
 * Public versions of files this repository keeps for itself: .release/public/<path> is exported as <path>. CLAUDE.md:
 * the map of this repository is internal; the release has a map for contributors.
 */
export const PUBLIC_DIR = '.release/public/';
/** Files a public release must have. */
export const REQUIRED = ['LICENSE', 'NOTICE', 'README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md', 'vendor/halter/LICENSE'];
/** The internal list of terms that must not appear in a release (one per line, # comments); never exported. */
export const DENY_FILE = '.release/deny.txt';
const VENDOR = 'vendor/halter/';
/** Files allowed to hold Vietnamese: the pinned core and the one bridge that knows its Vietnamese names (CLAUDE.md map). */
const VIETNAMESE_ALLOWED = (file) => file.startsWith(VENDOR) || file === 'core/lib/halter.mjs';
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** Addresses that name no one: the SSH user of a code host, the public co-author address of Claude agents. */
const PUBLIC_ADDRESS = /^(git@[a-z0-9.-]+|noreply@anthropic\.com)$/i;
const EXAMPLE_DOMAIN = /(^|\.)(example\.(com|org|net)|[a-z0-9-]+\.(test|example|invalid|localhost)|users\.noreply\.github\.com)$/i;
const MACHINE_PATH = /\b[A-Za-z]:[\\/](Users|Documents and Settings)[\\/][^\\/\s'"`]+|\/(home|Users)\/[a-z][\w.-]*\//;
/** Internal documents of this repository: a public file naming one points to nothing. */
const INTERNAL_DOC = /docs\/(tien-do|quyet-dinh|ke-hoach|huong-dan|de-xuat-halter|giong-doc|harness-agile-spec|kien-truc-harness)/;

const git = (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

/** Writes EXPORT_PATHS of ref, and PUBLIC_DIR in place of the files it replaces, into out (an empty or new folder). */
export function exportRelease({ root = ROOT, ref = 'HEAD', out }) {
  if (existsSync(out) && readdirSync(out).length) throw new Error(k('outNotEmpty', { out }));
  const commit = git(root, ['rev-parse', '--verify', `${ref}^{commit}`]).trim();
  const list = (paths) =>
    git(root, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', ...paths])
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        const [meta, path] = line.split('\t');
        const [mode, type, sha] = meta.split(' ');
        return { mode, type, sha, path };
      })
      .filter((e) => e.type === 'blob');
  const byPath = new Map(list(EXPORT_PATHS).map((e) => [e.path, e]));
  for (const e of list([PUBLIC_DIR])) byPath.set(e.path.slice(PUBLIC_DIR.length), { ...e, path: e.path.slice(PUBLIC_DIR.length) });
  const entries = [...byPath.values()];
  const blobs = readBlobs(root, [...new Set(entries.map((e) => e.sha))]);
  for (const e of entries) {
    const file = join(out, e.path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, blobs.get(e.sha));
    if (e.mode === '100755') chmodSync(file, 0o755);
  }
  return { commit, files: entries.map((e) => e.path).sort() };
}

/** Terms that identify the people and places behind this repository: commit identities, remote owners, the deny files. */
export function identityTerms({ root = ROOT, denyFiles = [] } = {}) {
  const terms = new Set();
  // Short words of the history (a test user named "t") would match everywhere; the deny files are written with care.
  const add = (term, min = 4) => {
    const v = String(term ?? '').trim();
    if (v.length >= min) terms.add(v.toLowerCase());
  };
  try {
    for (const line of git(root, ['log', '--all', '--format=%an%n%ae%n%cn%n%ce']).split('\n')) {
      add(line);
      if (line.includes('@')) add(line.split('@')[0]);
    }
  } catch {
    // no history: nothing to add
  }
  try {
    for (const url of git(root, ['remote', '-v']).split('\n').map((l) => l.split(/\s+/)[1]).filter(Boolean)) {
      // https://host/group/sub/project.git, git@host:group/project.git: the groups, unless the host is a public one,
      // where the owner is the release's own public name.
      const m = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/.exec(url);
      if (m && !/^(github\.com|gitlab\.com)$/i.test(m[1])) for (const group of m[2].split('/').slice(0, -1)) add(group);
    }
  } catch {
    // no remote
  }
  for (const file of denyFiles) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) if (line.trim() && !line.trim().startsWith('#')) add(line, 3);
  }
  return [...terms];
}

function walk(dir, base = dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, base));
    else out.push(relative(base, full).replace(/\\/g, '/'));
  }
  return out.sort();
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Scans an exported folder. Returns { findings: [{ rule, file, line, text }], warnings: [same] }. terms: identityTerms().
 * gate: run the export's own gate (false in unit tests of the text rules).
 */
export function scanRelease({ dir, terms = [], gate = true }) {
  const findings = [];
  const warnings = [];
  for (const file of REQUIRED) if (!existsSync(join(dir, file))) findings.push({ rule: 'missing', file, line: 0, text: '' });
  const termRes = terms.map((term) => ({ term, re: new RegExp(`(^|[^a-z0-9])${escape(term)}($|[^a-z0-9])`, 'i') }));
  for (const file of walk(dir)) {
    const buf = readFileSync(join(dir, file));
    if (buf.includes(0) || statSync(join(dir, file)).size > 4 * 1024 * 1024) continue;
    const inVendor = file.startsWith(VENDOR);
    buf.toString('utf8').split('\n').forEach((line, i) => {
      const hit = (rule, list = findings) => list.push({ rule, file, line: i + 1, text: line.trim().slice(0, 140) });
      if (VIETNAMESE.test(line) && !VIETNAMESE_ALLOWED(file)) hit('vietnamese');
      const emails = (line.match(EMAIL) ?? []).filter((e) => !PUBLIC_ADDRESS.test(e) && !EXAMPLE_DOMAIN.test(e.split('@')[1]));
      if (emails.length) hit('email', inVendor ? warnings : findings);
      if (termRes.some(({ re }) => re.test(line))) hit('identity', inVendor ? warnings : findings);
      if (MACHINE_PATH.test(line)) hit('machine-path', inVendor ? warnings : findings);
      if (INTERNAL_DOC.test(line) && file !== 'core/lib/halter.mjs' && !inVendor) hit('internal-doc', warnings);
    });
  }
  if (gate) {
    const r = runGate(dir);
    if (r.status !== 0) findings.push({ rule: 'gate', file: '', line: 0, text: r.summary });
  }
  return { findings, warnings };
}

/** The export's own gate, --full, in a fresh git repository of the export (staged, not committed). */
function runGate(dir) {
  if (!existsSync(join(dir, '.git'))) {
    git(dir, ['init', '-q']);
    git(dir, ['add', '-A']);
  }
  const r = spawnSync(process.execPath, [join(dir, 'core', 'gate.mjs'), '--full'], { cwd: dir, encoding: 'utf8' });
  const out = `${r.stdout}${r.stderr}`;
  const summary = [...out.split('\n').filter((l) => /^✗|^(GREEN|RED)/.test(l))].join(' | ');
  return { status: r.status ?? 2, summary };
}

export function scanReport({ findings, warnings }) {
  const line = (f) => `  ${f.rule} ${f.file}${f.line ? `:${f.line}` : ''}${f.text ? `  ${f.text}` : ''}`;
  const out = [];
  if (findings.length) out.push(k('findings', { count: findings.length }), ...findings.map(line));
  if (warnings.length) out.push(k('warnings', { count: warnings.length }), ...warnings.slice(0, 40).map(line), ...(warnings.length > 40 ? [k('more', { count: warnings.length - 40 })] : []));
  out.push(findings.length ? k('red') : k('green'));
  return out.join('\n');
}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const out = argValue(args, '--out');
  const scanDir = argValue(args, '--scan');
  const denyFiles = [join(ROOT, DENY_FILE), argValue(args, '--deny-file')].filter(Boolean);
  try {
    let dir = scanDir ? resolve(scanDir) : null;
    if (!dir) {
      if (!out) {
        console.error(k('usage'));
        process.exit(2);
      }
      dir = resolve(out);
      const { commit, files } = exportRelease({ ref: argValue(args, '--ref') ?? 'HEAD', out: dir });
      console.log(k('exported', { count: files.length, commit: commit.slice(0, 8), dir }));
    }
    const result = scanRelease({ dir, terms: identityTerms({ denyFiles }) });
    console.log(scanReport(result));
    process.exit(result.findings.length ? 1 : 0);
  } catch (e) {
    console.error(k('error', { message: e.message }));
    process.exit(2);
  }
}
