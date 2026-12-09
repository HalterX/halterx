// Tests of the small libraries: ULID, commit trailers, team.json (1b, 1d); Claude Code folder trust (1g).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ulid, ulidTime, ULID_RE } from './ulid.mjs';
import { agentOf, firstValue, readTrailers } from './trailers.mjs';
import { memberById, membersWithRole, parseTeam, whoIs } from './team.mjs';
import { claudeGlobalConfig, folderTrust } from './claude-trust.mjs';
import { cleanTemp } from './test-helpers.mjs';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('ulid: 26 Crockford characters, time readable back, sorted within one millisecond', () => {
  const now = Date.UTC(2026, 11, 4, 9, 0, 0);
  const ids = Array.from({ length: 50 }, () => ulid(now));
  for (const id of ids) {
    assert.match(id, ULID_RE);
    assert.equal(ulidTime(id), now);
  }
  assert.deepEqual([...ids].sort(), ids);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ulid(now + 1) > ids.at(-1));
});

test('readTrailers: only the last paragraph counts; keys without case; repeated keys kept', () => {
  const msg = 'Subject\n\nAgent: dev\n\nBody line\n\nAgent: QA\nOn-Behalf-Of:  qa-1 \nStory: ABC-1\nStory: ABC-2\n# a git comment\n';
  const tr = readTrailers(msg);
  assert.deepEqual(tr.get('agent'), ['QA']);
  assert.equal(firstValue(tr, 'On-behalf-of'), 'qa-1');
  assert.deepEqual(tr.get('story'), ['ABC-1', 'ABC-2']);
  assert.equal(readTrailers('Only a subject: with a colon\n').size, 0);
  assert.equal(readTrailers('Subject\r\n\r\nAgent: dev\r\n').get('agent')[0], 'dev');
});

test('agentOf: null without Agent line, "human" for human and nguoi, "" for several values', () => {
  assert.equal(agentOf(readTrailers('s\n\nStory: A-1\n')), null);
  assert.equal(agentOf(readTrailers('s\n\nAgent: human\n')), 'human');
  assert.equal(agentOf(readTrailers('s\n\nAgent: nguoi\n')), 'human');
  assert.equal(agentOf(readTrailers('s\n\nAgent: Dev\nAgent: dev\n')), 'dev');
  assert.equal(agentOf(readTrailers('s\n\nAgent: dev\nAgent: qa\n')), '');
});

test('parseTeam: valid team, lookups by email, id and role', () => {
  const { team, problems } = parseTeam(JSON.stringify({
    members: [
      { id: 'dev-1', roles: ['dev', 'tech-lead'], git_email: 'Dev-1@Example.com', agent_git_email: ['dev-1-agent@example.com'] },
      { id: 'qa-1', roles: ['qa'], git_email: ['qa-1@example.com'] },
    ],
    service_accounts: { 'harness-ci': { git_email: ['ci@example.com'] } },
  }));
  assert.deepEqual(problems, []);
  assert.equal(whoIs(team, 'dev-1@example.com').kind, 'person');
  assert.equal(whoIs(team, 'DEV-1-AGENT@example.com').member.id, 'dev-1');
  assert.deepEqual(whoIs(team, 'ci@example.com'), { kind: 'service', name: 'harness-ci' });
  assert.equal(whoIs(team, 'nobody@example.com'), null);
  assert.equal(memberById(team, 'qa-1').roles[0], 'qa');
  assert.deepEqual(membersWithRole(team, 'tech-lead').map((m) => m.id), ['dev-1']);
});

test('parseTeam: problems are reported with codes', () => {
  assert.equal(parseTeam(null).problems[0].code, 'missing');
  assert.equal(parseTeam('{').problems[0].code, 'bad-json');
  assert.equal(parseTeam('{}').problems[0].code, 'no-members');
  const { team, problems } = parseTeam(JSON.stringify({
    members: [
      { id: 'Dev 1', roles: ['dev'], git_email: ['a@x'] },
      { id: 'dev-2', roles: ['coder'], git_email: ['b@x'] },
      { id: 'dev-2', roles: [], git_email: [] },
      { id: 'qa-1', roles: ['qa'], git_email: ['b@x'] },
    ],
  }));
  assert.ok(team);
  assert.deepEqual(problems.map((p) => p.code).sort(), ['bad-id', 'duplicate-id', 'email-shared', 'no-email', 'no-roles', 'unknown-role']);
});

test('folderTrust: the folder or a parent trusted in the profile; no config file is untrusted; a broken one says nothing', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'halterx-trust-'));
  t.after(() => cleanTemp(base));
  const profile = join(base, 'profile');
  const home = join(base, 'home');
  mkdirSync(profile);
  mkdirSync(home);
  const project = join(base, 'work', 'calc');
  const slash = (p) => p.replace(/\\/g, '/');
  const config = (projects) => writeFileSync(join(profile, '.claude.json'), JSON.stringify({ projects }));

  assert.equal(claudeGlobalConfig(profile, home), join(profile, '.claude.json'));
  assert.equal(claudeGlobalConfig(null, home), join(home, '.claude.json'), 'the default profile keeps it in the home folder');
  assert.equal(folderTrust(project, profile, { home }), 'untrusted', 'a profile without config file has trusted nothing');
  config({ [slash(join(base, 'other'))]: { hasTrustDialogAccepted: true }, [slash(project)]: { hasTrustDialogAccepted: false } });
  assert.equal(folderTrust(project, profile, { home }), 'untrusted');
  config({ [slash(project)]: { hasTrustDialogAccepted: true } });
  assert.equal(folderTrust(project, profile, { home }), 'trusted');
  config({ [slash(join(base, 'work'))]: { hasTrustDialogAccepted: true } });
  assert.equal(folderTrust(project, profile, { home }), 'trusted', 'a trusted parent counts');
  config({ [project.toUpperCase()]: { hasTrustDialogAccepted: true } });
  assert.equal(folderTrust(project, profile, { home, win: true }), 'trusted', 'Windows: case and slashes do not matter');
  writeFileSync(join(profile, '.claude.json'), '{ not json');
  assert.equal(folderTrust(project, profile, { home }), 'unknown');
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [slash(project)]: { hasTrustDialogAccepted: true } } }));
  assert.equal(folderTrust(project, null, { home }), 'trusted');
});

test('folderTrust: a folder trusted through a link is trusted by its real path, and the other way round (macOS: /var is a link to /private/var)', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'halterx-trust-link-'));
  t.after(() => cleanTemp(base));
  const profile = join(base, 'profile');
  const real = join(base, 'real', 'calc');
  const link = join(base, 'link');
  mkdirSync(profile);
  mkdirSync(real, { recursive: true });
  // a junction on Windows needs no rights; elsewhere a directory link
  symlinkSync(join(base, 'real'), link, process.platform === 'win32' ? 'junction' : 'dir');
  const viaLink = join(link, 'calc');
  const trust = (folder) => writeFileSync(join(profile, '.claude.json'), JSON.stringify({ projects: { [folder.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true } } }));

  trust(viaLink);
  assert.equal(folderTrust(real, profile), 'trusted', 'recorded through the link, asked by the real path');
  trust(real);
  assert.equal(folderTrust(viaLink, profile), 'trusted', 'recorded by the real path, asked through the link');
  trust(link);
  assert.equal(folderTrust(real, profile), 'trusted', 'a parent recorded through the link counts');
  trust(join(base, 'other'));
  assert.equal(folderTrust(viaLink, profile), 'untrusted');
});
