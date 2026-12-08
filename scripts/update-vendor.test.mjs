// Tests of scripts/update-vendor.mjs: copies only the listed paths of one commit, byte for byte, and writes VERSION.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { updateVendor } from './update-vendor.mjs';
import { sha256 } from '../core/lib/vendor.mjs';
import { cleanTemp } from '../core/lib/test-helpers.mjs';

function write(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
}

function fakeHalter(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'halterx-src-'));
  t.after(() => cleanTemp(root));
  const git = (...args) =>
    execFileSync('git', ['-C', root, '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  git('init', '-q');
  write(root, files);
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'c1');
  return { root, git, head: git('rev-parse', 'HEAD').trim() };
}

function target(t) {
  const root = mkdtempSync(join(tmpdir(), 'halterx-dst-'));
  t.after(() => cleanTemp(root));
  return root;
}

test('copies LICENSE, core/, plugin/ and templates/du-an/ of the commit, nothing else, and records every hash', (t) => {
  const crlf = 'line 1\r\nline 2\r\n';
  const src = fakeHalter(t, {
    LICENSE: 'Apache License\n',
    NOTICE: 'no\n',
    'core/gate.mjs': 'export {};\n',
    'core/checks/be-thu/k/ca/.secrets.env': 'KEY=x\n',
    'plugin/agents/dev.md': crlf,
    'templates/du-an/chay.mjs': 'run\n',
    'templates/other/x.md': 'no\n',
    'docs/spec.md': 'no\n',
    'reference/big.txt': 'no\n',
  });
  const root = target(t);
  const v = updateVendor({ source: src.root, ref: src.head, root });
  assert.equal(v.commit, src.head);
  assert.deepEqual(Object.keys(v.files).sort(), [
    'LICENSE',
    'core/checks/be-thu/k/ca/.secrets.env',
    'core/gate.mjs',
    'plugin/agents/dev.md',
    'templates/du-an/chay.mjs',
  ]);
  const copied = readFileSync(join(root, 'vendor/halter/plugin/agents/dev.md'));
  assert.equal(copied.toString('utf8'), crlf, 'bytes are copied as committed, line endings included');
  assert.equal(v.files['plugin/agents/dev.md'], sha256(copied));
  assert.ok(!existsSync(join(root, 'vendor/halter/docs')));
  const onDisk = JSON.parse(readFileSync(join(root, 'vendor/halter/VERSION'), 'utf8'));
  assert.deepEqual(onDisk, v);
});

test('reads the commit, not the working tree; a new pin removes files the new commit no longer has', (t) => {
  const src = fakeHalter(t, { 'core/a.mjs': 'a1\n', 'core/old.mjs': 'old\n' });
  const root = target(t);
  updateVendor({ source: src.root, ref: src.head, root });

  writeFileSync(join(src.root, 'core/a.mjs'), 'uncommitted\n');
  const again = updateVendor({ source: src.root, ref: src.head, root });
  assert.equal(readFileSync(join(root, 'vendor/halter/core/a.mjs'), 'utf8'), 'a1\n');
  assert.equal(again.files['core/a.mjs'], sha256(Buffer.from('a1\n')));

  src.git('rm', '-q', 'core/old.mjs');
  src.git('add', '-A');
  src.git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'c2');
  const v2 = updateVendor({ source: src.root, ref: 'HEAD', root });
  assert.ok(!existsSync(join(root, 'vendor/halter/core/old.mjs')));
  assert.ok(!('core/old.mjs' in v2.files));
});

test('an unknown commit is an error, and vendor/halter/ is left as it was', (t) => {
  const src = fakeHalter(t, { 'core/a.mjs': 'a\n' });
  const root = target(t);
  updateVendor({ source: src.root, ref: src.head, root });
  assert.throws(() => updateVendor({ source: src.root, ref: 'no-such-ref', root }));
  assert.equal(readFileSync(join(root, 'vendor/halter/core/a.mjs'), 'utf8'), 'a\n');
});
