// A1-2: CODEOWNERS is generated from role_zones and team.json; the gate (T12) turns red when it is edited by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateCodeowners, zoneProblems } from './codeowners.mjs';
import { parseTeam } from './lib/team.mjs';
import { cleanTemp } from './lib/test-helpers.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'codeowners.mjs');
const person = (id, roles) => ({ id, roles, git_email: [`${id}@example.com`] });
const TEAM = { members: [person('po-1', ['po']), person('dev-1', ['dev', 'tech-lead']), person('dev-2', ['dev']), person('qa-1', ['qa']), person('sm-1', ['sm'])] };
const CONFIG = {
  role_zones: [
    { path: 'src/**', write: ['dev'], approve: [] },
    { path: 'tests/acceptance/**', write: ['qa'], approve: ['qa'] },
    { path: '/.harness/team.json', write: ['sm', 'po'], approve: ['sm', 'po'] },
  ],
  codeowners: { group: '@acme/abc-{role}' },
};

test('generateCodeowners: one line per zone with approvers, in order, then the role packs', () => {
  const { text, error } = generateCodeowners(CONFIG, parseTeam(JSON.stringify(TEAM)).team);
  assert.equal(error, undefined);
  const lines = text.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(lines, [
    '/tests/acceptance/** @acme/abc-qa',
    '/.harness/team.json @acme/abc-sm @acme/abc-po',
    '/.harness/roles/po/** @acme/abc-sm', // one PO: SM approves the pack
    '/.harness/roles/dev/** @acme/abc-dev', // two devs: their group
    '/.harness/roles/tech-lead/** @acme/abc-sm',
    '/.harness/roles/qa/** @acme/abc-sm',
    '/.harness/roles/sm/** @acme/abc-tech-lead',
  ]);
});

test('generateCodeowners and zoneProblems: errors with codes', () => {
  const { team } = parseTeam(JSON.stringify(TEAM));
  assert.equal(generateCodeowners({}, team).error.code, 'no-zones');
  assert.equal(generateCodeowners({ role_zones: [] }, team).error.code, 'no-group');
  assert.equal(generateCodeowners({ ...CONFIG, codeowners: { group: '@acme/all' } }, team).error.code, 'no-group');
  assert.equal(generateCodeowners(CONFIG, null).error.code, 'no-team');
  assert.deepEqual(zoneProblems([{ write: ['dev'] }, { path: 'a', write: 'dev' }, { path: 'b', approve: ['boss'] }]).map((p) => p.code),
    ['zone-no-path', 'zone-roles-not-list', 'zone-unknown-role']);
});

test('CLI: --write makes the file, --check passes, then fails after a hand edit', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'halterx-codeowners-'));
  t.after(() => cleanTemp(root));
  mkdirSync(join(root, '.harness'));
  writeFileSync(join(root, '.harness', 'config.json'), JSON.stringify(CONFIG));
  writeFileSync(join(root, '.harness', 'team.json'), JSON.stringify(TEAM));
  const run = (...args) => spawnSync(process.execPath, [CLI, '--root', root, ...args], { encoding: 'utf8' });
  assert.equal(run('--check').status, 1);
  assert.equal(run('--write').status, 0);
  assert.equal(run('--check').status, 0);
  const file = join(root, 'CODEOWNERS');
  writeFileSync(file, readFileSync(file, 'utf8').replace('@acme/abc-qa', '@acme/abc-dev'));
  assert.equal(run('--check').status, 1);
  writeFileSync(join(root, '.harness', 'config.json'), '{ bad');
  assert.equal(run('--check').status, 2);
});
