// scripts/publish-release.mjs: each release is one new commit with its tag on the public branch, holding exactly the
// export; refused with nothing changed when the scan finds something, the clone is dirty or the version is published.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cleanTemp } from '../core/lib/test-helpers.mjs';
import { publishRelease } from './publish-release.mjs';

const CLEAN = () => ({ findings: [], warnings: [] });

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'halterx-publish-test-'));
  t.after(() => cleanTemp(dir));
  return dir;
}

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, '-c', 'user.name=Maintainer', '-c', 'user.email=maintainer@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();

function source(t, version) {
  const root = tempDir(t);
  git(root, 'init', '-q');
  write(root, {
    'plugin/.claude-plugin/plugin.json': JSON.stringify({ name: 'harness', version }),
    'core/run.mjs': 'export const x = 1;\n',
    'core/old.mjs': 'export const old = 1;\n',
    '.githooks/pre-commit': '#!/bin/sh\nexit 0\n',
    'notes/internal.md': 'not exported\n',
    '.release/public/CLAUDE.md': 'public map\n',
  });
  git(root, 'add', '-A');
  git(root, 'update-index', '--chmod=+x', '.githooks/pre-commit');
  git(root, 'commit', '-q', '-m', 'source');
  return root;
}

function publicClone(t) {
  const dir = tempDir(t);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Maintainer');
  git(dir, 'config', 'user.email', 'maintainer@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'tag.gpgsign', 'false');
  return dir;
}

test('a release is one commit with its tag, holding exactly the export, with the executable bit of the hooks', (t) => {
  const root = source(t, '1.2.3');
  const into = publicClone(t);
  const r = publishRelease({ root, into, scan: CLEAN });
  assert.equal(r.ok, true);
  assert.equal(r.tag, 'v1.2.3');
  assert.equal(git(into, 'rev-parse', 'HEAD'), r.commit);
  assert.equal(git(into, 'rev-parse', 'v1.2.3^{commit}'), r.commit);
  assert.equal(git(into, 'cat-file', '-t', 'v1.2.3'), 'tag', 'an annotated tag');
  const tree = git(into, 'ls-tree', '-r', '--full-tree', 'HEAD').split('\n').map((l) => `${l.split(' ')[0]} ${l.split('\t')[1]}`);
  assert.deepEqual(tree.sort(), ['100644 CLAUDE.md', '100644 core/old.mjs', '100644 core/run.mjs', '100644 plugin/.claude-plugin/plugin.json', '100755 .githooks/pre-commit']);
  assert.equal(readFileSync(join(into, 'CLAUDE.md'), 'utf8').replace(/\r\n/g, '\n'), 'public map\n', 'the working tree follows the new commit');
  assert.equal(git(into, 'status', '--porcelain'), '');
  assert.equal(git(into, 'log', '-1', '--format=%s'), 'HalterX 1.2.3');
});

test('the next release is a child of the previous one (history never rewritten); removed files are gone', (t) => {
  const root = source(t, '1.2.3');
  const into = publicClone(t);
  const first = publishRelease({ root, into, scan: CLEAN });
  git(root, 'rm', '-q', 'core/old.mjs');
  write(root, { 'plugin/.claude-plugin/plugin.json': JSON.stringify({ name: 'harness', version: '1.3.0' }) });
  git(root, 'commit', '-qam', 'next');
  const second = publishRelease({ root, into, scan: CLEAN });
  assert.equal(second.ok, true);
  assert.equal(git(into, 'rev-parse', 'HEAD^'), first.commit);
  assert.equal(git(into, 'rev-list', '--count', 'HEAD'), '2');
  assert.ok(!existsSync(join(into, 'core/old.mjs')));
  assert.equal(git(into, 'ls-tree', '-r', '--name-only', 'v1.2.3', 'core/old.mjs'), 'core/old.mjs', 'the old release keeps its files');
});

test('refused with nothing changed: findings of the scan, a dirty clone, a version already published', (t) => {
  const root = source(t, '1.2.3');
  const into = publicClone(t);
  const red = publishRelease({ root, into, scan: () => ({ findings: [{ rule: 'email', file: 'core/run.mjs', line: 1, text: '' }], warnings: [] }) });
  assert.equal(red.ok, false);
  assert.equal(git(into, 'tag', '--list'), '');
  assert.throws(() => git(into, 'rev-parse', '-q', '--verify', 'HEAD'), 'no commit was made');

  publishRelease({ root, into, scan: CLEAN });
  const head = git(into, 'rev-parse', 'HEAD');
  assert.throws(() => publishRelease({ root, into, scan: CLEAN }), /v1\.2\.3 already exists/);
  write(into, { 'notes.txt': 'local\n' });
  assert.throws(() => publishRelease({ root, into, scan: CLEAN }), /uncommitted changes/);
  assert.equal(git(into, 'rev-parse', 'HEAD'), head);
  assert.throws(() => publishRelease({ root, into: tempDir(t), scan: CLEAN }), /not a git repository/);
});
