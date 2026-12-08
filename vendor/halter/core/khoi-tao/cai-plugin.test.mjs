// Tests of the plugin install (C9, stage 5 step 5.2): the local marketplace matches the plugin; a wrong scope is refused before
// calling claude.
// Real install (01/12/2026, local scope on a project scaffolded by the scaffolder): Agents (7) all loaded, ~875 tokens always on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { banDaCai, caiPlugin, phienBanTrongRepo } from './cai-plugin.mjs';
import { CODEX } from './tao-du-an.mjs';

test('the local marketplace points at the harness plugin, same name and version; the plugin has all 7 agents', () => {
  const mp = JSON.parse(readFileSync(join(CODEX, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const pl = JSON.parse(readFileSync(join(CODEX, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(mp.name, 'halter');
  const muc = mp.plugins.find((p) => p.name === 'harness');
  assert.ok(muc);
  assert.equal(muc.source, './plugin');
  assert.equal(muc.version, pl.version);
  for (const a of ['pm', 'ba', 'architect', 'dev', 'qa', 'reviewer', 'retro']) assert.ok(existsSync(join(CODEX, 'plugin', 'agents', `${a}.md`)), a);
});

test('an invalid install scope is reported, claude is not called', () => {
  assert.throws(() => caiPlugin({ scope: 'toan-cau' }), /Invalid scope/);
});

test('an old version installed at this scope is updated; the same version is left alone; none (or only in another project) installs new', () => {
  const moi = phienBanTrongRepo();
  const goc = join(CODEX, '..', 'du-an-thu');
  const gia = (daCai) => {
    const goi = [];
    const chayClaude = (thamSo) => {
      goi.push(thamSo.slice(0, 2).join(' '));
      if (thamSo[1] === 'marketplace') return { ma: 0, ra: 'halter' };
      if (thamSo[1] === 'list') return { ma: 0, ra: JSON.stringify(daCai) };
      return { ma: 0, ra: '' };
    };
    return { goi, chayClaude };
  };
  const ban = (version, scope, projectPath) => ({ id: 'harness@halter', version, scope, projectPath });

  let g = gia([ban('0.2.0', 'user')]);
  assert.match(caiPlugin({ scope: 'user', goc, chayClaude: g.chayClaude }).at(-1), new RegExp(`Updated .* from 0\\.2\\.0 to ${moi.replace(/\./g, '\\.')}`));
  assert.ok(g.goi.includes('plugin update') && !g.goi.includes('plugin install'));

  g = gia([ban(moi, 'user')]);
  assert.match(caiPlugin({ scope: 'user', goc, chayClaude: g.chayClaude }).at(-1), /nothing to do/);
  assert.ok(!g.goi.includes('plugin update') && !g.goi.includes('plugin install'));

  // An old version installed only at the local scope of another project: this project must still install new
  g = gia([ban('0.2.0', 'local', join(CODEX, '..', 'du-an-khac'))]);
  caiPlugin({ scope: 'local', goc, chayClaude: g.chayClaude });
  assert.ok(g.goi.includes('plugin install'));

  // Rename of codeX to Halter (D15): if the old marketplace name is still there, remove it, then add the new marketplace
  const goiDoiTen = [];
  caiPlugin({
    scope: 'user',
    goc,
    chayClaude: (thamSo) => {
      goiDoiTen.push(thamSo.join(' '));
      if (thamSo[1] === 'marketplace' && thamSo[2] === 'list') return { ma: 0, ra: '❯ codex-harness\n  Source: Directory' };
      if (thamSo[1] === 'list') return { ma: 0, ra: '[]' };
      return { ma: 0, ra: '' };
    },
  });
  assert.ok(goiDoiTen.includes('plugin marketplace remove codex-harness'));
  assert.ok(goiDoiTen.some((l) => l.startsWith('plugin marketplace add ')));
  assert.ok(goiDoiTen.includes('plugin install harness@halter --scope user'));

  // A claude that does not understand --json: install as new
  assert.equal(banDaCai('Installed plugins: …', { scope: 'user', goc }), null);
});
