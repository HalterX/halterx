// The plugin, the one-time install on a machine (spec 6.9 step 3) and HalterX's single entry point core/cli.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installedCopy, installPlugin, PLUGIN } from './install-plugin.mjs';
import { COMMANDS, resolveCommand } from '../core/cli.mjs';
import { HARNESS_ROLES, HALTERX_ROOT } from '../core/lib/halter.mjs';
import { halterxVersion } from '../core/lib/version.mjs';
import { cleanTemp } from '../core/lib/test-helpers.mjs';
import { profileFile } from '../core/runner/runs.mjs';

const VERSION = halterxVersion();

/** A fake "claude" CLI: answers by the first words of the command line, records every call. */
function fakeClaude({ markets = '', list = '[]', fail = null, missing = false } = {}) {
  const calls = [];
  const run = (args) => {
    calls.push(args.join(' '));
    if (missing) return { code: null, out: '', error: Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }) };
    const line = args.join(' ');
    if (fail && line.startsWith(fail)) return { code: 1, out: 'boom' };
    if (line === 'plugin marketplace list') return { code: 0, out: markets };
    if (line === 'plugin list --json') return { code: 0, out: list };
    return { code: 0, out: '' };
  };
  return { run, calls };
}

function withHome(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'halterx-home-'));
  try {
    return fn(join(dir, '.halterx', 'home'));
  } finally {
    cleanTemp(dir);
  }
}

test('the plugin: marketplace halterx serves plugin harness; one agent per harness role, HalterX\'s own (DEC 0005)', () => {
  const market = JSON.parse(readFileSync(join(HALTERX_ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  assert.equal(market.name, 'halterx');
  assert.deepEqual(market.plugins.map((p) => [p.name, p.source]), [['harness', './plugin']]);
  const plugin = JSON.parse(readFileSync(join(HALTERX_ROOT, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(plugin.name, 'harness');
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/);
  const ours = join(HALTERX_ROOT, 'plugin', 'agents');
  assert.deepEqual(readdirSync(ours).sort(), [...HARNESS_ROLES].map((r) => `${r}.md`).sort(), 'one agent file per harness role');
  for (const role of HARNESS_ROLES) {
    const text = readFileSync(join(ours, `${role}.md`), 'utf8');
    assert.match(text, new RegExp(`^---\\nname: ${role}\\ndescription: .+\\n`), `${role}.md: front matter with name and description`);
    assert.doesNotMatch(text, /\.harness\/chay\.mjs|gate --nhanh|tests\/don-vi|tests\/nghiem-thu|quyen_sua\./, `${role}.md: HalterX project names`);
  }
  assert.match(readFileSync(join(ours, 'dev.md'), 'utf8'), /On-behalf-of: <supervisor id>.*Model: <provider>\/<model>/, 'dev writes the T4 trailers');
  for (const f of readdirSync(join(HALTERX_ROOT, 'plugin', 'commands'))) {
    const text = readFileSync(join(HALTERX_ROOT, 'plugin', 'commands', f), 'utf8');
    assert.match(text, /^---\n[\s\S]*?description:/, `${f} has a description`);
  }
});

test('install: a fresh machine adds the marketplace and installs for the user', () =>
  withHome((homeFile) => {
    const claude = fakeClaude();
    const steps = installPlugin({ homeFile, claude: claude.run });
    assert.equal(readFileSync(homeFile, 'utf8'), `${HALTERX_ROOT.replace(/\\/g, '/')}\n`);
    assert.deepEqual(claude.calls, [
      'plugin marketplace list',
      `plugin marketplace add ${HALTERX_ROOT.replace(/\\/g, '/')}`,
      'plugin list --json',
      `plugin install ${PLUGIN} --scope user`,
    ]);
    assert.equal(steps.length, 3);
  }));

test('install: an older copy is updated, the same version is left alone', () =>
  withHome((homeFile) => {
    const older = fakeClaude({ markets: '  ❯ halterx\n    Source: Directory (D:/x)\n', list: JSON.stringify([{ id: PLUGIN, scope: 'user', version: '0.0.1' }]) });
    const steps = installPlugin({ homeFile, claude: older.run });
    assert.ok(older.calls.includes('plugin marketplace update halterx'));
    assert.ok(older.calls.includes(`plugin update ${PLUGIN} --scope user -y`));
    assert.match(steps.at(-1), new RegExp(`0\\.0\\.1 to ${VERSION.replace(/\./g, '\\.')}`));
    const same = fakeClaude({ markets: 'halterx', list: JSON.stringify([{ id: PLUGIN, scope: 'user', version: VERSION }]) });
    installPlugin({ homeFile, claude: same.run });
    assert.ok(!same.calls.some((c) => c.startsWith('plugin install') || c.startsWith('plugin update')));
  }));

test('install: errors stop with a message (no claude, a failing step)', () =>
  withHome((homeFile) => {
    assert.throws(() => installPlugin({ homeFile, claude: fakeClaude({ missing: true }).run }), /ENOENT.*Install Claude Code/s);
    assert.throws(() => installPlugin({ homeFile, claude: fakeClaude({ fail: 'plugin install' }).run }), /Could not install the plugin:\nboom/);
    assert.equal(installedCopy('not json'), null);
    assert.equal(installedCopy(JSON.stringify([{ id: PLUGIN, scope: 'project', version: '1.0.0' }])), null, 'only the user-scope copy counts');
  }));

test('cli: every command maps to a script; halter <file> stays inside the pinned core', () => {
  for (const name of Object.keys(COMMANDS)) assert.ok(resolveCommand([name]), name);
  assert.deepEqual(resolveCommand(['claim', 'ABC-1/s1'])[1], ['claim', 'ABC-1/s1']);
  assert.deepEqual(resolveCommand(['gate', '--fast'])[1], ['--fast']);
  assert.equal(resolveCommand(['nope']), null);
  assert.ok(resolveCommand(['halter', 'hooks/ghi-ho-so-claude.mjs']));
  assert.equal(resolveCommand(['halter', '../../core/gate.mjs']), null);
  assert.equal(resolveCommand(['halter']), null);
});

test('cli: Halter\'s profile hook writes the profile file of the project folder, never into the HalterX clone', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'halterx-cli-'));
  t.after(() => cleanTemp(base));
  const project = join(base, 'calc');
  const state = join(base, 'state');
  const profile = join(base, 'profile');
  mkdirSync(project);
  mkdirSync(profile);
  const inVendor = join(HALTERX_ROOT, 'vendor', 'halter', '.harness', 'phien', 'ho-so-claude.json');
  const before = existsSync(inVendor) ? statSync(inVendor).mtimeMs : null;
  const env = { ...process.env, HALTERX_STATE_DIR: state, CLAUDE_CONFIG_DIR: profile };
  delete env.HARNESS_TEP_HO_SO;
  const r = spawnSync(process.execPath, [join(HALTERX_ROOT, 'core', 'cli.mjs'), 'halter', 'hooks/ghi-ho-so-claude.mjs'], {
    cwd: project,
    env,
    input: JSON.stringify({ session_id: 's-1', source: 'startup' }),
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const written = JSON.parse(readFileSync(profileFile(state, project), 'utf8'));
  assert.equal(written.claude_config_dir, profile);
  assert.equal(written.ma_phien, 's-1');
  assert.equal(existsSync(inVendor) ? statSync(inVendor).mtimeMs : null, before, 'nothing written in vendor/halter/');
});
