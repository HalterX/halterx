// Guardrail L-0004: chupVung refuses to capture without a backdrop (no PowerShell needed to check this).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chupVung } from './man-hinh.mjs';

test('chupVung refuses when no backdrop was put up with moNenPhuKin (lesson L-0004)', () => {
  assert.throws(() => chupVung({ x: 0, y: 0, width: 10, height: 10 }, 'khong-ghi.png'), /The screen has no backdrop yet/);
});
