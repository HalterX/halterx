import { test } from 'node:test';
import assert from 'node:assert';
import { tinhDiem } from '../src/tinh-diem.js';

test('adds points', () => {
  assert.equal(tinhDiem([1, 2]), 3);
  assert.equal(tinhDiem([]), 0);
});
