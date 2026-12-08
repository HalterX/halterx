// DEC 0005: everything HalterX puts into a project or prints to people is English. This test scans the tracked files of the
// folders that ship (code, catalogs, templates, plugin, CI, hooks, break tests) and fails on any Vietnamese letter.
// Not scanned: vendor/ (the pinned Halter core, a library), docs/ (HalterX's own documents, in Vietnamese), tools/ (the
// narration tool of the architecture page), the root CLAUDE.md (instructions for building HalterX, in Vietnamese).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { HALTERX_ROOT } from '../core/lib/halter.mjs';
import { VIETNAMESE, vietnameseLines } from '../core/lib/vietnamese.mjs';

export const SHIPPED = ['core', 'scripts', 'templates', 'plugin', 'ci', '.githooks', '.claude-plugin', '.github', 'docs/guide', 'LICENSE', 'NOTICE', 'README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md', 'CHANGELOG.md', '.gitignore', '.release/public'];

test('the scanner catches Vietnamese letters, composed or decomposed, and passes plain English', () => {
  // Written with escapes, since this file is scanned too.
  assert.ok(VIETNAMESE.test('C\u1ed5ng ki\u1ec3m'), 'precomposed tone marks');
  assert.ok(VIETNAMESE.test('g\u00f3i'), 'Latin-1 vowel with a tone mark');
  assert.ok(VIETNAMESE.test('\u0111'));
  assert.ok(VIETNAMESE.test('go\u0301i'), 'decomposed form');
  assert.ok(!VIETNAMESE.test('GREEN: 16 checks \u2713 \u2717 \u23ce \u2014 \u201cquotes\u201d \u2026'));
});

test('DEC 0005: no Vietnamese in the files HalterX ships (code, messages, templates, plugin, CI, break tests)', () => {
  const files = execFileSync('git', ['-C', HALTERX_ROOT, 'ls-files', '--cached', '--others', '--exclude-standard', '--', ...SHIPPED], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  assert.ok(files.length > 100, 'the scan sees the shipped files');
  const found = vietnameseLines(HALTERX_ROOT, files);
  assert.deepEqual(found, [], found.map((f) => `${f.file}:${f.line}: ${f.text}`).join('\n'));
});
