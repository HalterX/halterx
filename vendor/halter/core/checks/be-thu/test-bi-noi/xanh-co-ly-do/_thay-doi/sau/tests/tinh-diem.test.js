import { test } from 'node:test';
import assert from 'node:assert';
import { tinhDiem } from '../src/tinh-diem.js';

// harness: noi-test - request YC-07 drops the empty-list case
test('adds points', () => {
  assert.equal(tinhDiem([1, 2]), 3);
});
