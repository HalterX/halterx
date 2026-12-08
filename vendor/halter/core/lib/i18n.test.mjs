// Tests for the language layer (D16): English by default, a pack outside the repo overrides keys, missing keys fall back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activeLanguage, clearI18nCache, HALTER, localizedPath, t } from './i18n.mjs';
import { xoaThuMucTam } from './xoa-thu-muc-tam.mjs';

test('English under the test runner and with HALTER_LANG=en, on any machine (even one with .halter-lang.local); unknown keys are visible', () => {
  assert.equal(activeLanguage({ NODE_TEST_CONTEXT: 'child' }).lang, 'en');
  assert.equal(activeLanguage({ HALTER_LANG: 'en', HALTER_LANG_PACK: 'x' }).lang, 'en');
  assert.equal(activeLanguage({ NODE_TEST_CONTEXT: 'child', HALTER_LANG_PACK: 'x' }).lang, 'en');
  assert.equal(t('i18n-test', 'missing-key', {}, { HALTER_LANG: 'en' }), 'i18n-test:missing-key');
});

test('a language pack outside the repo overrides keys; missing keys fall back to English', (tc) => {
  const pack = mkdtempSync(join(tmpdir(), 'halter-lang-'));
  tc.after(() => xoaThuMucTam(pack));
  mkdirSync(join(pack, 'xx'));
  writeFileSync(join(pack, 'xx', 'gate.json'), JSON.stringify({ 'result.green': 'GRUEN ({checks})' }));
  clearI18nCache();
  const env = { HALTER_LANG: 'xx', HALTER_LANG_PACK: pack };
  assert.deepEqual(activeLanguage(env), { lang: 'xx', pack });
  assert.equal(t('gate', 'result.green', { checks: 3 }, env), 'GRUEN (3)');
  // Not in the pack: English text of the same key, or the visible "ns:key" if English lacks it too
  assert.notEqual(t('gate', 'no-such-key', {}, env), '');
  clearI18nCache();
});

test('localizedPath: the pack copy of a file when the active language has it, otherwise the repo file', (tc) => {
  const pack = mkdtempSync(join(tmpdir(), 'halter-lang-'));
  tc.after(() => xoaThuMucTam(pack));
  mkdirSync(join(pack, 'xx', 'templates', 'du-an'), { recursive: true });
  writeFileSync(join(pack, 'xx', 'templates', 'du-an', 'CLAUDE.md.mau'), '# xx\n');
  const env = { HALTER_LANG: 'xx', HALTER_LANG_PACK: pack };
  assert.equal(localizedPath('templates/du-an/CLAUDE.md.mau', env), join(pack, 'xx', 'templates/du-an/CLAUDE.md.mau'));
  assert.equal(localizedPath('templates/du-an/chay.mjs', env), join(HALTER, 'templates/du-an/chay.mjs'));
  assert.equal(localizedPath('templates/du-an/CLAUDE.md.mau', { HALTER_LANG: 'en', HALTER_LANG_PACK: pack }), join(HALTER, 'templates/du-an/CLAUDE.md.mau'));
});
