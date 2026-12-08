// Tests of the proposals channel to Halter (de-xuat-halter.mjs, 07/12/2026): reading the file, what still waits, the command,
// the scaffolded file and who may write it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacDeXuat, conCho, TEP_DE_XUAT_HALTER } from './de-xuat-halter.mjs';
import { QUYEN_SUA, tepSinh } from '../khoi-tao/tao-du-an.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const LENH = join(dirname(fileURLToPath(import.meta.url)), 'de-xuat-halter.mjs');
const MAU = [
  '# Proposals for Halter',
  '',
  'Intro.',
  '<!-- Example:',
  '## 2026-01-01 · not a proposal',
  'trang_thai: mo',
  '-->',
  '## 2026-12-07 · K5 should retry the worker timeout',
  'trang_thai: xong 278ebef',
  'What happened.',
  '',
  '## 2026-12-07 · PM may remove an abandoned index lock',
  'No status line: open.',
  '',
  '## 2026-12-07 · Runner records the closing mark',
  'trang_thai: da-gui',
  '',
  '## 2026-12-07 · Check manifest edits against a log',
  'trang_thai: bo',
  '',
  '## 2026-12-08 · Something else',
  'trang_thai: wip',
].join('\n');

test('one proposal per "## " heading; the status line is read, open when missing; comments are skipped, line numbers kept', () => {
  const ds = cacDeXuat(MAU);
  assert.deepEqual(ds.map((d) => [d.trang_thai, d.chi_tiet, d.dong]), [['xong', '278ebef', 8], ['mo', null, 12], ['da-gui', null, 15], ['bo', null, 18], ['wip', null, 21]]);
  assert.equal(ds[1].tieu_de, '2026-12-07 · PM may remove an abandoned index lock');
});

test('still waiting: open, handed over, or a status Halter does not know; not done or dropped', () => {
  assert.deepEqual(conCho(cacDeXuat(MAU)).map((d) => d.trang_thai), ['mo', 'da-gui', 'wip']);
});

test('the command lists what waits per project, everything with --tat-ca, and says when a project has no file yet', () => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-de-xuat-'));
  try {
    const a = join(goc, 'a');
    mkdirSync(join(a, '.harness'), { recursive: true });
    writeFileSync(join(a, TEP_DE_XUAT_HALTER), MAU);
    const b = join(goc, 'b');
    mkdirSync(b);
    const r = spawnSync(process.execPath, [LENH, '--goc', a, '--goc', b], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /a: 3 of 5/);
    assert.match(r.stdout, /PM may remove an abandoned index lock \(\.harness\/de-xuat-halter\.md:12\)/);
    assert.doesNotMatch(r.stdout, /K5 should retry/);
    assert.match(r.stdout, /b: no \.harness\/de-xuat-halter\.md yet/);
    assert.match(spawnSync(process.execPath, [LENH, '--goc', a, '--tat-ca'], { encoding: 'utf8' }).stdout, /\[xong 278ebef\] 2026-12-07 · K5 should retry/);
    assert.equal(spawnSync(process.execPath, [LENH], { encoding: 'utf8' }).status, 2);
  } finally {
    xoaThuMucTam(goc);
  }
});

test('a new project gets the file with no proposal in it, and the PM and the Retro may write it', () => {
  const tep = tepSinh({ ten: 'A', moTa: '' })[TEP_DE_XUAT_HALTER];
  assert.ok(tep);
  assert.deepEqual(cacDeXuat(tep), [], 'the example sits in a comment');
  assert.ok(QUYEN_SUA.pm.includes(TEP_DE_XUAT_HALTER));
  assert.ok(QUYEN_SUA.retro.includes(TEP_DE_XUAT_HALTER));
});
