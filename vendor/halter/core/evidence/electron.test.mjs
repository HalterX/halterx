// Tests for the Electron launcher's environment (the launch itself is exercised by the sample desktop app's acceptance tests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moiTruongApp } from './electron.mjs';

test('the app under test does not inherit ELECTRON_RUN_AS_NODE (any letter case); a test may still ask for it', () => {
  assert.deepEqual(moiTruongApp({ PATH: 'p', ELECTRON_RUN_AS_NODE: '1', Electron_Run_As_Node: '1' }, { CONG: '9333' }), { PATH: 'p', CONG: '9333' });
  assert.deepEqual(moiTruongApp({ PATH: 'p' }, { ELECTRON_RUN_AS_NODE: '1' }), { PATH: 'p', ELECTRON_RUN_AS_NODE: '1' });
});
