// Claims ledger (spec 6.11): replay, "who writes what", the CLI against a bare remote (A4-1), and T9 on real git.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { branchKind, branchOfItem, heldAt, holderAt, holderOf, newEntry, parseItem, parseLedger, replay } from './ledger.mjs';
import { assignerRole, entryProblems } from './rules.mjs';
import { fetchLedger, makeLedgerCommit } from './store.mjs';
import { EMPTY_TREE } from '../lib/context.mjs';
import { parseTeam } from '../lib/team.mjs';
import { runChecks, SOURCES } from '../gate.mjs';
import { cleanTemp } from '../lib/test-helpers.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'cli.mjs');
const ROUNDS = Number(process.env.HALTERX_A4_1_ROUNDS ?? 20);
const person = (id, roles) => ({ id, roles, git_email: [`${id}@example.com`], agent_git_email: [`${id}-agent@example.com`] });
const TEAM_JSON = {
  members: [person('dev-1', ['dev', 'tech-lead']), person('dev-2', ['dev']), person('dev-3', ['dev']), person('pm-1', ['pm']), person('sm-1', ['sm'])],
  service_accounts: { 'harness-ci': { git_email: ['harness-ci@example.com'] } },
};
const TEAM = parseTeam(JSON.stringify(TEAM_JSON)).team;
const T = (h, m = 0) => new Date(Date.UTC(2026, 11, 8, h, m));

test('items and branches: patterns of spec 6.12', () => {
  assert.deepEqual(parseItem('ABC-101/s12'), { story: 'ABC-101', part: 's12', isSlice: true });
  assert.equal(parseItem('ABC-101/s0'), null);
  assert.equal(parseItem('ABC-101/dev'), null);
  assert.deepEqual(branchKind('slice/ABC-101-s2'), { kind: 'work', item: 'ABC-101/s2' });
  assert.deepEqual(branchKind('prd/ABC-101'), { kind: 'work', item: 'ABC-101/ba' });
  assert.deepEqual(branchKind('qa/ABC-101'), { kind: 'work', item: 'ABC-101/qa' });
  assert.deepEqual(branchKind('slice/ABC-101'), { kind: 'bad-work', prefix: 'slice' });
  assert.deepEqual(branchKind('harness/claims'), { kind: 'ledger' });
  for (const b of ['main', 'story/ABC-101', 'sync/ABC-101', 'wip/dev-2/x', 'prd']) assert.equal(branchKind(b).kind, 'other', b);
  assert.equal(branchOfItem('ABC-101/arch'), 'arch/ABC-101');
  assert.equal(branchOfItem('ABC-101/s3'), 'slice/ABC-101-s3');
});

test('replay: file order wins, a claim of a held item changes nothing, correct cancels a line, done keeps the holder', () => {
  const a = newEntry({ item: 'A-1/s1', op: 'claim', holder: 'dev-2', by: 'dev-2' }, T(9));
  const late = newEntry({ item: 'A-1/s1', op: 'claim', holder: 'dev-3', by: 'dev-3' }, T(8)); // earlier clock, later in the file
  const tr = newEntry({ item: 'A-1/s1', op: 'transfer', holder: 'dev-3', by: 'dev-2' }, T(12));
  let items = replay([a, late]);
  assert.equal(holderOf(items, 'A-1/s1'), 'dev-2');
  items = replay([a, late, tr]);
  assert.equal(holderOf(items, 'A-1/s1'), 'dev-3');
  assert.ok(heldAt(items, 'A-1/s1', 'dev-2', T(10).toISOString()));
  assert.ok(!heldAt(items, 'A-1/s1', 'dev-2', T(13).getTime()));
  assert.equal(holderAt(items, 'A-1/s1', T(13).getTime()), 'dev-3');
  assert.equal(holderAt(items, 'A-1/s1', T(8).getTime()), null);
  // Git keeps commit times to the second: a commit in the second of the claim is held; the new holder wins the second of a
  // transfer.
  const msClaim = replay([newEntry({ item: 'A-2/s1', op: 'claim', holder: 'dev-2', by: 'dev-2' }, new Date(T(9).getTime() + 700))]);
  assert.ok(heldAt(msClaim, 'A-2/s1', 'dev-2', T(9).toISOString()));
  const msTransfer = replay([a, newEntry({ item: 'A-1/s1', op: 'transfer', holder: 'dev-3', by: 'dev-2' }, new Date(T(12).getTime() + 700))]);
  assert.equal(holderAt(msTransfer, 'A-1/s1', T(12).getTime()), 'dev-3');
  const fix = newEntry({ item: 'A-1/s1', op: 'correct', by: 'sm-1', reason: 'mistake', target: a.id }, T(14));
  assert.equal(holderOf(replay([a, fix]), 'A-1/s1'), null);
  const done = newEntry({ item: 'A-1/s1', op: 'done', by: 'harness-ci' }, T(15));
  items = replay([a, done, newEntry({ item: 'A-1/s1', op: 'claim', holder: 'dev-3', by: 'dev-3' }, T(16))]);
  assert.equal(items.get('A-1/s1').status, 'done');
  assert.equal(holderOf(items, 'A-1/s1'), 'dev-2');
  const { entries, bad } = parseLedger(`${JSON.stringify(a)}\r\n\nnot json\n[1]\n`);
  assert.equal(entries.length, 1);
  assert.deepEqual(bad.map((b) => b.line), [3, 4]);
});

test('who writes what: assigner role and a few rules', () => {
  assert.equal(assignerRole(TEAM, 'A-1/s1', 'dev-2'), 'tech-lead');
  assert.equal(assignerRole(TEAM, 'A-1/arch', 'dev-1'), 'pm');
  assert.equal(assignerRole(TEAM, 'A-1/qa', 'qa-1'), 'pm');
  const claim = newEntry({ item: 'A-1/s1', op: 'claim', holder: 'dev-2', by: 'dev-2' }, T(9));
  const codes = (before, e, email) => entryProblems(before, e, { team: TEAM, signerEmail: email }).map((p) => p.code);
  assert.deepEqual(codes([], claim, 'dev-2@example.com'), []);
  assert.deepEqual(codes([], claim, 'dev-2-agent@example.com'), ['wrong-signer']);
  assert.deepEqual(codes([claim], claim, 'dev-2@example.com'), ['duplicate-id']);
  const tl = newEntry({ item: 'A-1/s1', op: 'transfer', holder: 'dev-3', by: 'dev-1' }, T(12));
  assert.deepEqual(codes([claim], tl, 'dev-1@example.com'), ['reason-missing']);
  assert.deepEqual(codes([claim], { ...tl, reason: 'overdue' }, 'dev-1@example.com'), []);
  assert.deepEqual(codes([claim], { ...tl, by: 'pm-1', reason: 'x' }, 'pm-1@example.com'), ['transfer-not-allowed']);
});

// ---------- git: bare remote, clones as machines ----------
const git = (cwd, ...args) => execFileSync('git', ['-c', 'init.defaultBranch=main', ...args], { cwd, stdio: 'pipe', encoding: 'utf8' });

function setup(t) {
  const base = mkdtempSync(join(tmpdir(), 'halterx-claims-'));
  t.after(() => cleanTemp(base));
  const remote = join(base, 'remote.git');
  git(base, 'init', '-q', '--bare', remote);
  const machine = (id) => {
    const dir = join(base, id);
    git(base, 'clone', '-q', remote, dir);
    for (const [k, v] of [['user.name', id], ['user.email', `${id}@example.com`], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) {
      git(dir, 'config', k, v);
    }
    return dir;
  };
  const seed = machine('sm-1');
  mkdirSync(join(seed, '.harness'));
  writeFileSync(join(seed, '.harness', 'team.json'), JSON.stringify(TEAM_JSON));
  writeFileSync(join(seed, 'CLAUDE.md'), '# Map\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'team');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  return { base, machine, seed };
}

const cli = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args, '--root', dir], { encoding: 'utf8' });
const cliAsync = (dir, ...args) =>
  new Promise((done) => {
    const p = spawn(process.execPath, [CLI, ...args, '--root', dir]);
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => done({ code, out }));
  });

test(`A4-1: two people claim the same slice at the same moment, ${ROUNDS} times: each time exactly one holds it`, async (t) => {
  const { machine, seed } = setup(t);
  const dev2 = machine('dev-2');
  const dev3 = machine('dev-3');
  const winners = [];
  for (let i = 0; i < ROUNDS; i++) {
    const item = `ABC-${100 + i}/s1`;
    const [a, b] = await Promise.all([cliAsync(dev2, 'claim', item), cliAsync(dev3, 'claim', item)]);
    assert.deepEqual([a.code, b.code].sort(), [0, 1], `${item}\n${a.out}\n${b.out}`);
    const winner = a.code === 0 ? 'dev-2' : 'dev-3';
    assert.match(a.code === 0 ? b.out : a.out, new RegExp(`held by ${winner}`));
    winners.push(winner);
  }
  const items = replay(parseLedger(fetchLedger(seed).text).entries);
  winners.forEach((w, i) => assert.equal(holderOf(items, `ABC-${100 + i}/s1`), w));
  assert.equal(parseLedger(fetchLedger(seed).text).entries.length, ROUNDS);
});

test('CLI: release only your own item; claim again after release; refuse people not on the team', (t) => {
  const { machine } = setup(t);
  const dev2 = machine('dev-2');
  const dev3 = machine('dev-3');
  assert.equal(cli(dev2, 'claim', 'ABC-1/s1').status, 0);
  assert.equal(cli(dev2, 'claim', 'ABC-1/s1').status, 0, 'claiming what you hold is fine');
  assert.equal(cli(dev3, 'release', 'ABC-1/s1').status, 1);
  assert.equal(cli(dev2, 'release', 'ABC-1/s1').status, 0);
  assert.equal(cli(dev3, 'claim', 'ABC-1/s1').status, 0);
  assert.match(cli(dev3, 'status').stdout, /ABC-1\/s1 {2}dev-3/);
  assert.equal(cli(dev3, 'claim', 'not-an-item').status, 2);
  git(dev3, 'config', 'user.email', 'stranger@example.com');
  assert.equal(cli(dev3, 'claim', 'ABC-2/s1').status, 2);
});

test('T9 on real git: ledger pushes are checked against the previous head; a work branch against the ledger', async (t) => {
  const { machine, seed } = setup(t);
  const dev2 = machine('dev-2');
  assert.equal(cli(dev2, 'claim', 'ABC-7/s1').status, 0);
  const first = fetchLedger(seed).head;
  assert.equal(cli(dev2, 'claim', 'ABC-8/s1').status, 0);
  const halterx = SOURCES.filter((s) => s.id === 'halterx');
  const ledgerJob = (dir, against) =>
    runChecks({ root: dir, mode: 'full', against, refs: { branch: 'harness/claims', teamRef: 'origin/main' }, only: ['T9'], sources: halterx });

  // The job on a push: HEAD = new head of the ledger, --against = the head before the push.
  const { head, text } = fetchLedger(seed);
  git(seed, 'checkout', '-q', '--detach', head);
  const green = await ledgerJob(seed, first);
  assert.equal(green.exitCode, 0, green.text);

  // A line edited instead of appended.
  const edited = makeLedgerCommit(seed, { parent: head, text: text.replace('"holder":"dev-2"', '"holder":"dev-3"'), message: 'edit' });
  git(seed, 'checkout', '-q', '--detach', edited);
  const red = await ledgerJob(seed, head);
  assert.equal(red.exitCode, 1);
  assert.match(red.text, /the ledger is append-only/);

  // A rewritten history: the previous head is not an ancestor any more.
  const orphan = makeLedgerCommit(seed, { parent: null, text: '', message: 'reset' });
  git(seed, 'checkout', '-q', '--detach', orphan);
  assert.match((await ledgerJob(seed, head)).text, /was rewritten/);

  // The push that created the branch (CI_COMMIT_BEFORE_SHA all zeros): against the empty tree, every push is checked
  git(seed, 'checkout', '-q', '--detach', head);
  const created = await ledgerJob(seed, EMPTY_TREE);
  assert.equal(created.exitCode, 0, created.text);
  git(seed, 'checkout', '-q', '--detach', edited);
  const createdBad = await ledgerJob(seed, EMPTY_TREE);
  assert.equal(createdBad.exitCode, 1);
  assert.match(createdBad.text, /the ledger is append-only/);

  // A work branch on the machine of someone not holding it: a warning at commit time, red in CI.
  const dev3 = machine('dev-3');
  git(dev3, 'fetch', '-q', 'origin', '+refs/heads/harness/claims:refs/remotes/origin/harness/claims');
  git(dev3, 'switch', '-q', '-c', 'slice/ABC-7-s1');
  writeFileSync(join(dev3, 'a.js'), 'x\n');
  git(dev3, 'add', '-A');
  const msgFile = join(dev3, '.git', 'MSG');
  writeFileSync(msgFile, 'Code\n\nAgent: human\n');
  const local = await runChecks({ root: dev3, mode: 'commit-msg', commitMsgFile: msgFile, sources: halterx });
  assert.equal(local.exitCode, 0, local.text);
  assert.match(local.text, /! T9 claim-holder/);
  const main = git(dev3, 'rev-parse', 'HEAD').trim();
  git(dev3, 'commit', '-q', '-F', msgFile);
  const inCi = await runChecks({ root: dev3, mode: 'full', against: main, refs: { targetBranch: 'story/ABC-7' }, only: ['T9'], sources: halterx });
  assert.equal(inCi.exitCode, 1, inCi.text);
  assert.match(inCi.text, /held by dev-2/);
});
