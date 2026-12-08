// Tests for choosing the agent's Claude profile from the orchestrator session (PO request 01/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apHoSo, chonHoSo, docHoSo, ghiHoSo, thuMucCuaPhien } from './ho-so-claude.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const HOOK = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'ghi-ho-so-claude.mjs');

function tam(t) {
  const d = mkdtempSync(join(tmpdir(), 'ho-so-'));
  t.after(() => xoaThuMucTam(d));
  return d;
}

test('session directory: the environment variable wins, otherwise derived from the transcript path', () => {
  const nha = join('C:', 'Users', 'u');
  assert.equal(thuMucCuaPhien({ bienMoiTruong: join(nha, '.claude-b'), transcript: join(nha, '.claude-a', 'projects', 'x', 'p.jsonl'), nha }), resolve(nha, '.claude-b'));
  assert.equal(thuMucCuaPhien({ transcript: join(nha, '.claude-a', 'projects', 'd--x', 'p.jsonl'), nha }), resolve(nha, '.claude-a'));
  // a path not shaped like <config>/projects/<project>/<session>.jsonl: no guessing
  assert.equal(thuMucCuaPhien({ transcript: join(nha, 'lung-tung', 'p.jsonl'), nha }), null);
  assert.equal(thuMucCuaPhien({ nha }), null);
});

test('the default profile ~/.claude is written as null so the runner drops CLAUDE_CONFIG_DIR instead of setting it to ~/.claude', () => {
  const nha = join('C:', 'Users', 'u');
  assert.equal(thuMucCuaPhien({ transcript: join(nha, '.claude', 'projects', 'x', 'p.jsonl'), nha }), null);
  assert.equal(thuMucCuaPhien({ bienMoiTruong: join(nha, '.claude') + '\\', nha }), null);
  const env = apHoSo({ CLAUDE_CONFIG_DIR: 'X', PATH: 'p' }, { thuMuc: null });
  assert.equal('CLAUDE_CONFIG_DIR' in env, false);
  assert.equal(env.PATH, 'p');
});

test('choosing the profile: argument > orchestrator session > environment variable > default', (t) => {
  const d = tam(t);
  const tep = join(d, 'ho-so.json');
  const phien = join(d, '.claude-phien');
  mkdirSync(phien);
  const env = { CLAUDE_CONFIG_DIR: join(d, '.claude-terminal') };

  assert.deepEqual(chonHoSo({ env: {}, tep }), { thuMuc: null, nguon: 'mac-dinh', luc: null });
  assert.equal(chonHoSo({ env, tep }).nguon, 'bien-moi-truong');

  ghiHoSo({ thuMuc: phien, maPhien: 's1', tep });
  const kq = chonHoSo({ env, tep });
  assert.equal(kq.thuMuc, phien);
  assert.equal(kq.nguon, 'phien');
  assert.equal(apHoSo(env, kq).CLAUDE_CONFIG_DIR, phien);

  assert.equal(chonHoSo({ env, tep, roRang: join(d, 'khac') }).nguon, 'doi-so');

  // the orchestrator session uses the default profile: it beats even the terminal environment variable
  ghiHoSo({ thuMuc: null, tep });
  const md = chonHoSo({ env, tep });
  assert.equal(md.nguon, 'phien');
  assert.equal(md.thuMuc, null);
  assert.equal('CLAUDE_CONFIG_DIR' in apHoSo(env, md), false);
});

test('a broken file or one pointing to a directory that no longer exists is ignored, falling back to the environment variable', (t) => {
  const d = tam(t);
  const tep = join(d, 'ho-so.json');
  writeFileSync(tep, '{ broken');
  assert.equal(docHoSo(tep), null);
  ghiHoSo({ thuMuc: join(d, 'da-xoa'), tep });
  assert.equal(docHoSo(tep), null);
  assert.equal(chonHoSo({ env: { CLAUDE_CONFIG_DIR: 'T' }, tep }).nguon, 'bien-moi-truong');
});

test('the SessionStart hook writes the profile derived from the transcript and always exits 0, even on broken input', (t) => {
  const d = tam(t);
  const tep = join(d, 'phien', 'ho-so.json');
  const cauHinh = join(d, '.claude-x');
  mkdirSync(join(cauHinh, 'projects', 'd--x'), { recursive: true });
  const env = { ...process.env, HARNESS_TEP_HO_SO: tep };
  delete env.CLAUDE_CONFIG_DIR;
  const su = { session_id: 'abc', source: 'resume', transcript_path: join(cauHinh, 'projects', 'd--x', 'abc.jsonl') };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(su), env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const b = JSON.parse(readFileSync(tep, 'utf8'));
  assert.equal(b.claude_config_dir, resolve(cauHinh));
  assert.equal(b.ma_phien, 'abc');
  assert.equal(b.nguon, 'resume');

  const r2 = spawnSync(process.execPath, [HOOK], { input: 'not json', env, encoding: 'utf8' });
  assert.equal(r2.status, 0, r2.stderr);
});
