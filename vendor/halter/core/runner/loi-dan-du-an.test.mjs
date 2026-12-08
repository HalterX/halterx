// Tests of the project's standing instructions (loi-dan-du-an.mjs, 07/12/2026): sections by role, what a role gets, the
// headless runner adding them to the system prompt (with the fake claude-gia.mjs, so no real cost), the scaffolded file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chayAgent } from './chay-agent.mjs';
import { cacPhan, loiDanDuAn, TEP_LOI_DAN } from './loi-dan-du-an.mjs';
import { QUYEN_SUA, tepSinh } from '../khoi-tao/tao-du-an.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const CLAUDE_GIA = join(dirname(fileURLToPath(import.meta.url)), 'test-stubs', 'claude-gia.mjs');
const MAU = [
  '# Standing instructions',
  '',
  'Intro text is not a section.',
  '<!-- a comment',
  '## dev',
  'is dropped -->',
  '',
  '## all',
  '- Stage files by name. (L-0003)',
  '',
  '## Dev',
  '- Rename every field of a species together. (L-0005)',
  '',
  '## qa',
  '- Check test images against the Dev images before measuring. (L-0001)',
  '',
  '## reviewer',
  '',
].join('\n');

function voiDuAn(fn) {
  return () => {
    const goc = mkdtempSync(join(tmpdir(), 'harness-loi-dan-'));
    try {
      mkdirSync(join(goc, 'docs'));
      writeFileSync(join(goc, TEP_LOI_DAN), MAU);
      fn(goc);
    } finally {
      xoaThuMucTam(goc);
    }
  };
}

test('sections by "## <role>", case ignored; intro, comments and empty sections dropped', () => {
  assert.deepEqual(cacPhan(MAU), {
    all: '- Stage files by name. (L-0003)',
    dev: '- Rename every field of a species together. (L-0005)',
    qa: '- Check test images against the Dev images before measuring. (L-0001)',
  });
});

test('a role gets the "all" section and its own, never another role\'s; nothing without the file', voiDuAn((goc) => {
  const dev = loiDanDuAn(goc, 'dev').vanBan;
  assert.match(dev, /Stage files by name/);
  assert.match(dev, /Rename every field/);
  assert.doesNotMatch(dev, /Check test images/);
  assert.match(dev, /docs\/loi-dan\.md/);
  assert.doesNotMatch(loiDanDuAn(goc, 'reviewer').vanBan, /Rename every field/);
  assert.equal(loiDanDuAn(join(goc, 'khong-co'), 'dev'), null);
}));

test('the headless runner adds them to the agent\'s system prompt', voiDuAn((goc) => {
  process.env.HARNESS_GIA_CHE_DO = 'thanh-cong';
  try {
    const { ketQua } = chayAgent({ goc, maViec: 'MVP-001', agent: 'qa', prompt: 'verify slice 1', claudeBin: CLAUDE_GIA });
    assert.match(ketQua.result, /--append-system-prompt [\s\S]*Check test images against the Dev images/);
    assert.doesNotMatch(ketQua.result, /Rename every field/);
  } finally {
    delete process.env.HARNESS_GIA_CHE_DO;
  }
}));

test('a new project gets the file with a section per role, and the Retro may write it', () => {
  const tep = tepSinh({ ten: 'A', moTa: '' })[TEP_LOI_DAN];
  assert.ok(tep);
  for (const vai of ['all', 'ba', 'architect', 'dev', 'qa', 'reviewer', 'retro', 'pm']) assert.match(tep, new RegExp(`^## ${vai}$`, 'm'));
  assert.deepEqual(cacPhan(tep), {}, 'the template gives no agent anything yet');
  assert.ok(QUYEN_SUA.retro.includes(TEP_LOI_DAN));
});
