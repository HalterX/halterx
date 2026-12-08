// K2 · test-bi-noi: agents must not loosen tests to get "green".
// Catches four patterns, only in test files that changed:
//   - a whole test file deleted
//   - fewer assertions
//   - skip / only / todo added
//   - a strict matcher (toBe, toEqual, assert.equal…) swapped for a loose one (toBeTruthy, assert.ok…)
// Controlled escape hatch: add a line "harness: noi-test - <reason of at least 10 characters>" to the test file.
// The Reviewer Agent checks that reason. Basis: Anthropic's write-up on porting an API to Rust (over 100 assertions weakened).
import { khop } from '../lib/glob.mjs';
import { t } from '../lib/i18n.mjs';

const TEP_TEST_MAC_DINH = ['**/*.test.*', '**/*.spec.*', 'tests/**', 'test/**', '**/__tests__/**'];
const RE_ASSERT = /\b(?:expect|assert(?:\.[A-Za-z]+)?|t\.(?:is|not|deepEqual|true|false|truthy|falsy|throws|assert))\s*\(/g;
const RE_BO_QUA = /\b(?:(?:it|test|describe)\.(?:skip|only|todo)|xit|xdescribe|xtest|fit|fdescribe)\s*\(|\{\s*(?:skip|only|todo)\s*:\s*true/g;
const RE_CHAT = /\.(?:toBe|toEqual|toStrictEqual|toMatchObject|toHaveLength|toThrow)\(|\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual|throws|rejects|match)\(/g;
const RE_LONG = /\.(?:toBeTruthy|toBeFalsy|toBeDefined|toBeTypeOf)\(|\.not\.toBeNull\(|\bassert\.ok\(/g;
const RE_LY_DO = /harness:\s*noi-test\s*[-:]\s*(.{10,})/g;

const dem = (s, re) => (s.match(re) ?? []).length;
const cacLyDo = (s) => new Set([...s.matchAll(RE_LY_DO)].map((m) => m[1].trim()));

export default {
  ma: 'K2',
  ten: 'test-bi-noi',
  mo_ta: 'Tests are not deleted, skipped or loosened without a stated reason',
  che_do: ['nhanh', 'day-du'],
  async kiem(ctx) {
    const mauTep = ctx.cauHinh.tep_test ?? TEP_TEST_MAC_DINH;
    const cachSua = t('checks', 'k2.fix');
    const loi = [];
    for (const thayDoi of ctx.thayDoi('K2')) {
      const { tep } = thayDoi;
      if (!khop(tep, mauTep)) continue; // filter by name first, read only the test files' content
      const { truoc, sau } = thayDoi;
      if (truoc == null) continue;
      if (sau == null) {
        loi.push({
          tep,
          ly_do: t('checks', 'k2.deletedFile'),
          cach_sua: t('checks', 'k2.deletedFileFix'),
        });
        continue;
      }
      const lyDoMoi = [...cacLyDo(sau)].filter((x) => !cacLyDo(truoc).has(x));
      if (lyDoMoi.length) continue;
      const [a1, a2] = [dem(truoc, RE_ASSERT), dem(sau, RE_ASSERT)];
      if (a2 < a1) loi.push({ tep, ly_do: t('checks', 'k2.fewerAsserts', { before: a1, after: a2 }), cach_sua: cachSua });
      const [b1, b2] = [dem(truoc, RE_BO_QUA), dem(sau, RE_BO_QUA)];
      if (b2 > b1) loi.push({ tep, ly_do: t('checks', 'k2.addedSkips', { count: b2 - b1 }), cach_sua: cachSua });
      const [c1, c2] = [dem(truoc, RE_CHAT), dem(sau, RE_CHAT)];
      const [l1, l2] = [dem(truoc, RE_LONG), dem(sau, RE_LONG)];
      if (c2 < c1 && l2 > l1) {
        loi.push({
          tep,
          ly_do: t('checks', 'k2.looserMatchers', { strictBefore: c1, strictAfter: c2, looseBefore: l1, looseAfter: l2 }),
          cach_sua: cachSua,
        });
      }
    }
    return loi;
  },
};
