// A1-1: three clones append events to one story on three branches; merging keeps every event, without a conflict.
// The remote is a bare repo on this machine. *.jsonl merge=union comes from the project template's .gitattributes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendEvent, eventsFile, parseEvents, readEvents } from './events.mjs';
import { ULID_RE } from './ulid.mjs';
import { cleanTemp } from './test-helpers.mjs';

const TEMPLATE_GITATTRIBUTES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'templates', 'project', '.gitattributes');

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com',
    '-c', 'init.defaultBranch=main', ...args], { cwd, stdio: 'pipe', encoding: 'utf8' });

test('appendEvent writes one JSON line with a ULID; parseEvents sorts by id and reports bad lines', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'halterx-events-'));
  t.after(() => cleanTemp(root));
  const e1 = appendEvent(root, 'ABC-101', { type: 'step-started', by: 'dev-2', step: 's1' }, new Date(Date.UTC(2026, 11, 8, 9)));
  const e0 = appendEvent(root, 'ABC-101', { type: 'step-started', by: 'dev-1' }, new Date(Date.UTC(2026, 11, 8, 8)));
  assert.match(e1.id, ULID_RE);
  assert.equal(e1.step, 's1');
  assert.deepEqual(readEvents(root, 'ABC-101').events.map((e) => e.id), [e0.id, e1.id]);
  assert.throws(() => appendEvent(root, '../x', { type: 'a', by: 'b' }), /story/);
  assert.throws(() => appendEvent(root, 'ABC-1', { type: 'a' }), /by/);
  const { events, bad } = parseEvents(`${JSON.stringify(e1)}\r\n\n<<<<<<< HEAD\n{"no":"id"}\n`);
  assert.equal(events.length, 1);
  assert.deepEqual(bad.map((b) => b.line), [3, 4]);
});

test('A1-1: three clones, three branches, one story: merged without conflict and without losing an event', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'halterx-a1-1-'));
  t.after(() => cleanTemp(base));
  const remote = join(base, 'remote.git');
  git(base, 'init', '-q', '--bare', remote);
  const seed = join(base, 'seed');
  git(base, 'clone', '-q', remote, seed);
  copyFileSync(TEMPLATE_GITATTRIBUTES, join(seed, '.gitattributes'));
  appendEvent(seed, 'ABC-101', { type: 'story-ready', by: 'po-1' });
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'seed');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');

  const people = ['ba-1', 'dev-2', 'qa-1'];
  for (const who of people) {
    const dir = join(base, who);
    git(base, 'clone', '-q', remote, dir);
    git(dir, 'switch', '-q', '-c', `feature/ABC-101-${who}`);
    for (let i = 0; i < 3; i++) appendEvent(dir, 'ABC-101', { type: 'note', by: who, n: i });
    git(dir, 'commit', '-q', '-am', `events of ${who}`);
    git(dir, 'push', '-q', 'origin', 'HEAD');
  }

  const main = join(base, people[0]);
  git(main, 'fetch', '-q', 'origin');
  git(main, 'switch', '-q', 'main');
  for (const who of people) git(main, 'merge', '-q', '--no-edit', `origin/feature/ABC-101-${who}`); // throws on a conflict
  assert.equal(git(main, 'diff', '--name-only', '--diff-filter=U').trim(), '');

  const { events, bad } = readEvents(main, 'ABC-101');
  assert.deepEqual(bad, []);
  assert.equal(events.length, 1 + people.length * 3);
  assert.equal(new Set(events.map((e) => e.id)).size, events.length);
  for (const who of people) assert.deepEqual(events.filter((e) => e.by === who).map((e) => e.n), [0, 1, 2]);
  assert.equal(git(main, 'check-attr', 'merge', eventsFile('ABC-101')).trim().split(': ').at(-1), 'union');
});
