#!/usr/bin/env node
// Copies the Halter core from one commit of the Halter repo into vendor/halter/ and writes vendor/halter/VERSION
// (source commit, sha256 of every file). Spec 6.9 (Q3, Q15); T7 (vendor-pinned) later checks every file against VERSION.
//
// Usage:
//   node scripts/update-vendor.mjs --source <Halter repo dir> --commit <commit or tag>
//
// Reads git objects of that commit (not the working tree of the Halter repo), so uncommitted edits there never leak in.
// Files are written byte for byte; .gitattributes marks vendor/halter/** as -text so git never converts line endings,
// and the hashes stay the same on Windows and Linux.
// Updating the pin is a change of its own: commit it alone, with the old and new commit in the message.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { t } from '../core/lib/i18n.mjs';
import { VENDOR_DIR, VENDOR_PATHS, VERSION_FILE, sha256 } from '../core/lib/vendor.mjs';

const HALTERX_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function git(dir, args, input) {
  return execFileSync('git', ['-C', dir, ...args], {
    input,
    maxBuffer: 256 * 1024 * 1024,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
}

/** Reads many blobs in one git call (one call per file is slow on Windows). Returns Map<blobSha, Buffer>. */
export function readBlobs(dir, shas) {
  const out = git(dir, ['cat-file', '--batch'], shas.map((s) => `${s}\n`).join(''));
  const blobs = new Map();
  let pos = 0;
  while (pos < out.length) {
    const nl = out.indexOf(0x0a, pos);
    const [sha, type, size] = out.subarray(pos, nl).toString('utf8').split(' ');
    if (type !== 'blob') throw new Error(t('scripts', 'vendor.notBlob', { sha }));
    const start = nl + 1;
    const end = start + Number(size);
    blobs.set(sha, out.subarray(start, end));
    pos = end + 1; // content is followed by one newline
  }
  return blobs;
}

/**
 * Copies VENDOR_PATHS of `ref` in the Halter repo `source` into <root>/vendor/halter/. Returns the VERSION object written.
 */
export function updateVendor({ source, ref, root = HALTERX_ROOT }) {
  const commit = git(source, ['rev-parse', '--verify', `${ref}^{commit}`]).toString('utf8').trim();
  const commitDate = git(source, ['log', '-1', '--format=%cI', commit]).toString('utf8').trim();
  const entries = git(source, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', ...VENDOR_PATHS])
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split('\t');
      const [mode, type, sha] = meta.split(' ');
      return { mode, type, sha, path };
    });
  const odd = entries.find((e) => e.type !== 'blob' || !['100644', '100755'].includes(e.mode));
  if (odd) throw new Error(t('scripts', 'vendor.unsupportedEntry', { path: odd.path, mode: odd.mode }));
  if (!entries.length) throw new Error(t('scripts', 'vendor.empty', { commit, paths: VENDOR_PATHS.join(', ') }));

  const blobs = readBlobs(source, [...new Set(entries.map((e) => e.sha))]);
  const target = join(root, VENDOR_DIR);
  rmSync(target, { recursive: true, force: true });
  const files = {};
  for (const e of [...entries].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const content = blobs.get(e.sha);
    const file = join(target, e.path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    files[e.path] = sha256(content);
  }
  const version = { source: 'Halter', commit, commit_date: commitDate, paths: VENDOR_PATHS, files };
  writeFileSync(join(root, VERSION_FILE), `${JSON.stringify(version, null, 2)}\n`);
  return version;
}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const source = argValue(args, '--source');
  const ref = argValue(args, '--commit');
  if (!source || !ref) {
    console.error(t('scripts', 'vendor.usage'));
    process.exit(2);
  }
  try {
    const v = updateVendor({ source: resolve(source), ref });
    console.log(t('scripts', 'vendor.done', { files: Object.keys(v.files).length, commit: v.commit.slice(0, 7), dir: VENDOR_DIR }));
  } catch (e) {
    console.error(t('scripts', 'vendor.failed', { message: e.message }));
    process.exit(2);
  }
}
