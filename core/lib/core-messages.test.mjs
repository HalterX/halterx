// HalterX's wording of the core's messages (core/i18n/core-en/, read by the core through its language pack): every key still
// exists in the pinned core, uses only the core's placeholders (and the platform words), and names nothing only the core has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { t as coreT } from '../../vendor/halter/core/lib/i18n.mjs';
import { CORE_MESSAGES, fromHalterFailure, HALTER_ROOT, HALTERX_ROOT, withCoreMessages } from './halter.mjs';

// The gate's K5 runs this suite inside a core check, so the core language may come set from the parent process.
delete process.env.HALTER_LANG;
delete process.env.HALTER_LANG_PACK;

const OURS = join(HALTERX_ROOT, 'core', 'i18n', CORE_MESSAGES.HALTER_LANG);
const CORE = join(HALTER_ROOT, 'core', 'i18n', 'en');
const read = (dir, file) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
const placeholders = (text) => new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
const PLATFORM_WORDS = new Set(['platform', 'cr', 'changeRequest']);
// Names of the core that a HalterX project does not have (its config keys, folders, signature, flags).
const CORE_ONLY = /\blenh\b|test_tep|test_nhanh|\bnguoi\b|<ten>|\.harness\/viec|de-xuat|--day-du|--nhanh|bo_qua|quyen_sua|chay\.mjs|HALTER_HOME|guide page/;

test('every override is a key of the pinned core, with only its placeholders, and no name only the core has', () => {
  const files = readdirSync(OURS).filter((f) => f.endsWith('.json'));
  assert.ok(files.length > 0);
  for (const file of files) {
    const core = read(CORE, file);
    for (const [key, text] of Object.entries(read(OURS, file))) {
      assert.ok(key in core, `${file} ${key}: no such key in the pinned core (renamed by a new pin?)`);
      const allowed = placeholders(core[key]);
      for (const p of placeholders(text)) assert.ok(allowed.has(p) || PLATFORM_WORDS.has(p), `${file} ${key}: placeholder {${p}} the core does not fill`);
      assert.doesNotMatch(text, CORE_ONLY, `${file} ${key}`);
    }
  }
});

test('while a core check runs, the core reads HalterX\'s wording; before and after, its own', async () => {
  assert.equal(process.env.HALTER_LANG, undefined);
  assert.match(coreT('checks', 'k5.fallbackRuns'), /lenh\.test_nhanh/);
  assert.equal(withCoreMessages(() => coreT('checks', 'k5.fallbackRuns')), 'commands.test_fast runs instead.');
  assert.equal(withCoreMessages(() => coreT('checks', 'k1.fix')), coreT('checks', 'k1.fix'), 'a key HalterX does not override stays the core\'s');
  const later = await withCoreMessages(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return coreT('checks', 'k5.fallbackRuns');
  });
  assert.equal(later, 'commands.test_fast runs instead.', 'an async check keeps the wording until it ends');
  assert.equal(process.env.HALTER_LANG, undefined);
  assert.equal(process.env.HALTER_LANG_PACK, undefined);
  assert.throws(() => withCoreMessages(() => { throw new Error('boom'); }), /boom/);
  assert.equal(process.env.HALTER_LANG, undefined, 'restored after a throw too');
});

test('a person who chose a core language keeps it', () => {
  process.env.HALTER_LANG = 'en';
  try {
    assert.match(withCoreMessages(() => coreT('checks', 'k5.fallbackRuns')), /lenh\.test_nhanh/);
    assert.equal(process.env.HALTER_LANG, 'en');
  } finally {
    delete process.env.HALTER_LANG;
  }
});

test('the platform words of the wording are filled in the failure', () => {
  const fix = withCoreMessages(() => coreT('checks', 'k8.unknownAgentFix', { names: 'dev, qa' }));
  assert.match(fix, /\{changeRequest\}/, 'the core leaves the platform word');
  const f = fromHalterFailure({ tep: 'a', ly_do: 'r', cach_sua: fix });
  assert.doesNotMatch(f.fix, /\{changeRequest\}/);
  assert.match(f.fix, /(merge|pull) request approved by the SM/);
});
