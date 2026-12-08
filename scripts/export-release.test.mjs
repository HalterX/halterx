// scripts/export-release.mjs: a public release holds only product files of a commit, and its scan finds what must not
// be published (A17-9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { exportRelease, identityTerms, REQUIRED, scanRelease } from './export-release.mjs';

// Built at run time, so this file itself holds no Vietnamese letter, machine path or real address.
const VIETNAMESE_LINE = `const label = '${String.fromCharCode(0x54, 0x69, 0x1ebf, 0x6e)}';`;
const MACHINE_PATH = `const home = '${['C:', 'Users', 'someone', 'repo'].join('\\')}';`;
const REAL_EMAIL = ['someone', 'corp-mail.io'].join('@');
const INTERNAL_DOC = ['docs', 'tien-do.md'].join('/');

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'halterx-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const git = (root, ...args) => execFileSync('git', ['-C', root, '-c', 'user.name=Release Tester', '-c', 'user.email=release.tester@corp.test', ...args], { encoding: 'utf8' });

function repo(t, files) {
  const root = tempDir(t);
  git(root, 'init', '-q');
  write(root, files);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'first');
  return root;
}

test('the export holds the product files of the commit, never internal documents or files outside the commit', (t) => {
  const root = repo(t, {
    'README.md': '# Product\n',
    'core/run.mjs': 'export const x = 1;\n',
    '.githooks/pre-commit': '#!/bin/sh\nexit 0\n',
    'docs/guide/setup.md': '# Setup\n',
    [INTERNAL_DOC]: 'internal progress\n',
    'notes/private.md': 'internal\n',
    'CLAUDE.md': 'internal map\n',
    '.release/deny.txt': 'Acme Corp\n',
    '.release/public/CLAUDE.md': 'public map\n',
  });
  git(root, 'update-index', '--chmod=+x', '.githooks/pre-commit');
  git(root, 'commit', '-q', '-m', 'hook is executable');
  write(root, { 'core/uncommitted.mjs': 'export const y = 2;\n' });

  const out = join(tempDir(t), 'release');
  const { commit, files } = exportRelease({ root, out });
  assert.equal(commit, git(root, 'rev-parse', 'HEAD').trim());
  assert.deepEqual(files, ['.githooks/pre-commit', 'CLAUDE.md', 'README.md', 'core/run.mjs', 'docs/guide/setup.md']);
  assert.equal(readFileSync(join(out, 'core/run.mjs'), 'utf8'), 'export const x = 1;\n');
  assert.equal(readFileSync(join(out, 'CLAUDE.md'), 'utf8'), 'public map\n', 'the public version replaces the internal one');
  if (process.platform !== 'win32') assert.ok(statSync(join(out, '.githooks/pre-commit')).mode & 0o100, 'the executable bit is kept');

  assert.throws(() => exportRelease({ root, out }), /not empty/i, 'never writes into a folder that has files');
});

test('the export reads an older commit or tag, not the working tree', (t) => {
  const root = repo(t, { 'README.md': 'v1\n' });
  git(root, 'tag', 'v1');
  write(root, { 'README.md': 'v2\n' });
  git(root, 'commit', '-qam', 'second');
  const out = join(tempDir(t), 'release');
  exportRelease({ root, ref: 'v1', out });
  assert.equal(readFileSync(join(out, 'README.md'), 'utf8'), 'v1\n');
});

test('identity terms: names and emails of the history, owners of the remotes, terms of the deny files', (t) => {
  const root = repo(t, { 'README.md': 'x\n' });
  git(root, 'remote', 'add', 'origin', 'https://git.corp.test/acme-internal/product.git');
  git(root, 'remote', 'add', 'public', 'https://github.com/someorg/product.git');
  const deny = join(tempDir(t), 'deny.txt');
  writeFileSync(deny, '# company names\nACM\n\nAcme Corp\nab\n');
  const terms = identityTerms({ root, denyFiles: [deny, join(root, 'absent.txt')] });
  for (const term of ['release tester', 'release.tester@corp.test', 'release.tester', 'acme-internal', 'acm', 'acme corp']) assert.ok(terms.includes(term), term);
  assert.ok(!terms.includes('someorg'), 'an owner on github.com is the public name of the release, not a private one');
  assert.ok(!terms.includes('ab'), 'a term shorter than 3 letters would match everywhere');
});

function release(t, files) {
  const dir = tempDir(t);
  write(dir, Object.fromEntries(REQUIRED.map((f) => [f, 'text\n'])));
  write(dir, files);
  return dir;
}

test('the scan is clean on a release with the required files and nothing private', (t) => {
  const dir = release(t, {
    'core/run.mjs': `// see docs/guide/setup.md, mail ${['team', 'example.com'].join('@')}\n`,
    'core/remote.test.mjs': `// ${['git', 'github.com'].join('@')}:acme/app.git, Co-Authored-By: Claude <${['noreply', 'anthropic.com'].join('@')}>\n`,
  });
  assert.deepEqual(scanRelease({ dir, terms: ['acme corp'], gate: false }), { findings: [], warnings: [] });
});

test('the scan finds each kind of leak, with its file and line', (t) => {
  const dir = release(t, {
    'core/a.mjs': `const a = 1;\n${VIETNAMESE_LINE}\n`,
    'core/b.mjs': `// ask ${REAL_EMAIL}\n`,
    'core/c.mjs': '// built for Acme Corp\n',
    'core/d.mjs': `${MACHINE_PATH}\n`,
  });
  const { findings } = scanRelease({ dir, terms: ['acme corp'], gate: false });
  const got = findings.map((f) => `${f.rule} ${f.file}:${f.line}`).sort();
  assert.deepEqual(got, ['email core/b.mjs:1', 'identity core/c.mjs:1', 'machine-path core/d.mjs:1', 'vietnamese core/a.mjs:2']);
});

test('the scan: a missing required file is a finding; a term matches whole words only', (t) => {
  const dir = release(t, { 'core/a.mjs': '// macmeco and acmecorp are other words\n' });
  rmSync(join(dir, 'vendor/halter/LICENSE'));
  const { findings } = scanRelease({ dir, terms: ['acme corp', 'acme'], gate: false });
  assert.deepEqual(findings.map((f) => `${f.rule} ${f.file}`), ['missing vendor/halter/LICENSE']);
});

test('the scan warns, without failing, on what the release cannot change or that only points nowhere', (t) => {
  const dir = release(t, {
    'vendor/halter/core/x.mjs': `${VIETNAMESE_LINE}\n// ${REAL_EMAIL}\n${MACHINE_PATH}\n`,
    'core/lib/halter.mjs': `${VIETNAMESE_LINE}\n// ${INTERNAL_DOC} of the core\n`,
    'core/e.mjs': `// progress in ${INTERNAL_DOC}\n`,
  });
  const { findings, warnings } = scanRelease({ dir, terms: [], gate: false });
  assert.deepEqual(findings, [], 'Vietnamese is allowed in the pinned core and its bridge');
  assert.deepEqual(warnings.map((w) => `${w.rule} ${w.file}:${w.line}`).sort(), ['email vendor/halter/core/x.mjs:2', 'internal-doc core/e.mjs:1', 'machine-path vendor/halter/core/x.mjs:3']);
});
