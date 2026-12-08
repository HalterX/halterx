// Tests of HalterX's runner (core/runner/, spec 4.5, A14-9) with a fake claude and a fake wt.exe written into a temp folder:
// the checks before a run, the session (closing marks, auto close, events, cost line, the agent's identity and
// environment), the tab, and the pure helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newEntry } from '../claims/ledger.mjs';
import { makeLedgerCommit } from '../claims/store.mjs';
import { parseEvents } from '../lib/events.mjs';
import { cleanTemp } from '../lib/test-helpers.mjs';
import { canonicalFolder, listRuns, profileFile, registerRun, withProfileFile } from './runs.mjs';
import { agentEnv, agentNotice, closingMark, itemFor, parallelProblem, RULES_MAX_CHARS } from './session.mjs';

const RUN = join(dirname(fileURLToPath(import.meta.url)), 'run.mjs');
const person = (id, roles, agent = true) => ({ id, roles, git_email: [`${id}@example.com`], ...(agent ? { agent_git_email: [`${id}-agent@example.com`] } : {}) });
const TEAM = { members: [person('dev-2', ['dev']), person('dev-3', ['dev']), person('qa-1', ['qa']), person('ba-1', ['ba'], false)] };

// A fake claude: logs its arguments and environment, writes a transcript with one report, runs the Stop hook given with
// --settings, then (FAKE_TYPE_AFTER) types like a person, stays FAKE_STAY_MS, (FAKE_COMMIT) commits, and exits 0.
const FAKE_CLAUDE = `import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execSync, execFileSync } from 'node:child_process';
import { join } from 'node:path';
const args = process.argv.slice(2);
const at = (f) => args[args.indexOf(f) + 1];
const session = at('--session-id');
const env = {};
for (const k of Object.keys(process.env)) if (/^(HALTERX_|GIT_|CLAUDE|ELECTRON_)/.test(k)) env[k] = process.env[k];
writeFileSync(process.env.FAKE_LOG, JSON.stringify({ args, env }));
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'fake');
mkdirSync(dir, { recursive: true });
const tr = join(dir, session + '.jsonl');
const line = (o) => appendFileSync(tr, JSON.stringify({ timestamp: new Date().toISOString(), ...o }) + '\\n');
line({ type: 'user', message: { role: 'user', content: at('--') } });
if (process.env.FAKE_COMMIT) {
  execFileSync('git', ['commit', '--allow-empty', '-q', '-m', 'Slice work'], { stdio: 'ignore' });
}
line({ type: 'assistant', message: { id: 'm1', model: 'fake-model', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: process.env.FAKE_REPORT || 'Done.' }] } });
const hook = JSON.parse(at('--settings')).hooks.Stop[0].hooks[0].command;
execSync(hook, { input: '{}', stdio: ['pipe', 'ignore', 'inherit'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (process.env.FAKE_TYPE_AFTER) {
  await wait(400);
  line({ type: 'user', message: { role: 'user', content: 'One more thing, please.' } });
}
await wait(Number(process.env.FAKE_STAY_MS || 0));
process.exit(0);
`;

const FAKE_WT = `import { writeFileSync } from 'node:fs';
writeFileSync(process.env.FAKE_WT_LOG, JSON.stringify(process.argv.slice(2)));
`;

const git = (root, ...args) => execFileSync('git', ['-C', root, '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** A product repo with a bare remote whose ledger has the given claims, a linked clone, and the fakes. */
function project(t, { claims = [['ABC-101/s1', 'dev-2']], me = 'dev-2', agentRun = {}, linked = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'halterx-run-'));
  t.after(() => cleanTemp(base));
  const remote = join(base, 'remote.git');
  const work = join(base, 'work');
  const state = join(base, 'state');
  const claude = join(base, 'claude-config');
  mkdirSync(work);
  mkdirSync(claude);
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git(work, 'init', '-q', '-b', 'main');
  git(work, 'config', 'user.name', me);
  git(work, 'config', 'user.email', `${me}@example.com`);
  git(work, 'config', 'core.autocrlf', 'false');
  const write = (rel, text) => {
    mkdirSync(dirname(join(work, rel)), { recursive: true });
    writeFileSync(join(work, rel), text);
  };
  write('.harness/team.json', `${JSON.stringify(TEAM)}\n`);
  write('.harness/config.json', `${JSON.stringify({ agent_run: { code_mode: true, auto_close_seconds: 0, auto_close_done_seconds: 1, ...agentRun } })}\n`);
  write('CLAUDE.md', '# Product\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'Start');
  if (linked) write('.claude/settings.local.json', `${JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'node .harness/run.mjs guard' }] }] } })}\n`);
  git(work, 'remote', 'add', 'origin', remote);
  const text = claims.map(([item, holder]) => JSON.stringify(newEntry({ item, op: 'claim', holder, by: holder }))).join('\n');
  const sha = makeLedgerCommit(work, { parent: null, text: text ? `${text}\n` : '', message: 'ledger' });
  git(work, 'push', '-q', 'origin', `${sha}:refs/heads/harness/claims`);
  writeFileSync(join(base, 'fake-claude.mjs'), FAKE_CLAUDE);
  writeFileSync(join(base, 'fake-wt.mjs'), FAKE_WT);
  const log = join(base, 'claude-log.json');
  const wtLog = join(base, 'wt-log.json');
  const run = (args, env = {}) =>
    spawnSync(process.execPath, [RUN, ...args], {
      cwd: work,
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        ...process.env,
        HALTERX_STATE_DIR: state,
        HALTERX_CLAUDE_BIN: join(base, 'fake-claude.mjs'),
        HALTERX_WATCH_MS: '150',
        HARNESS_TEP_HO_SO: join(base, 'no-profile.json'),
        CLAUDE_CONFIG_DIR: claude,
        ELECTRON_RUN_AS_NODE: '1',
        CLAUDECODE: '1',
        FAKE_LOG: log,
        FAKE_WT_LOG: wtLog,
        ...env,
      },
    });
  const events = () => parseEvents(readFileSync(join(work, '.harness/work-items/ABC-101/events.jsonl'), 'utf8')).events;
  const costs = () => readFileSync(join(work, '.harness/costs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const claudeLog = () => JSON.parse(readFileSync(log, 'utf8'));
  return { base, work, state, write, run, events, costs, claudeLog, log, wtLog };
}

test('closing marks, items per role, parallel rule, the agent\'s notice and environment', () => {
  assert.equal(closingMark('All AC pass.\n\n[harness:done]\n'), 'done');
  assert.equal(closingMark('Need your login.\n[harness:needs-human]'), 'needs-human');
  assert.equal(closingMark('[harness:done]\nThen I kept going.'), null);
  assert.equal(closingMark('Old mark [harness:xong]'), null);

  assert.deepEqual(itemFor('dev', 'ABC-101/s2'), { story: 'ABC-101', claimable: true });
  assert.deepEqual(itemFor('dev', 'ABC-101/spike'), { story: 'ABC-101', claimable: true });
  assert.deepEqual(itemFor('pm', 'ABC-101'), { story: 'ABC-101', claimable: false });
  for (const [role, item] of [['dev', 'ABC-101/qa'], ['qa', 'ABC-101/s1'], ['ba', 'ABC-101'], ['pm', 'ABC-101/s1'], ['architect', 'ABC-101/ba']]) {
    assert.ok(itemFor(role, item).problem, `${role} ${item}`);
  }

  const runs = [{ role: 'qa', item: 'ABC-101/qa', root: '/p/work', started: 'x' }];
  assert.equal(parallelProblem({ runs, root: '/p/work', role: 'qa', item: 'ABC-101/qa' }).key, 'sameRoleItem');
  assert.equal(parallelProblem({ runs, root: '/p/work', role: 'dev', item: 'ABC-101/s1' }).key, 'writerHere');
  assert.equal(parallelProblem({ runs, root: '/p/other-clone', role: 'dev', item: 'ABC-101/s1' }), null);
  assert.equal(parallelProblem({ runs, root: '/p/work', role: 'ba', item: 'ABC-101/ba' }), null, 'BA only writes its own documents');

  const notice = agentNotice({ role: 'dev', item: 'ABC-101/s1', story: 'ABC-101', person: 'dev-2', tools: ['Read', 'Bash(node:*)', 'Bash(git:*)'], forbidden: ['Bash(git push:*)'], bashCommands: ['node', 'git'], rules: { text: 'Use pnpm.' } });
  assert.match(notice, /Never chain commands with &&, ;/);
  assert.match(notice, /may start only with: node, git/);
  assert.match(notice, /Agent: dev\n {2}On-behalf-of: dev-2\n {2}Model: anthropic\/<the id/);
  assert.match(notice, /Story: ABC-101/);
  assert.match(notice, /\[harness:done\][\s\S]*\[harness:needs-human\]/);
  assert.match(notice, /RULES OF THE dev ROLE[\s\S]*Use pnpm\./);

  const member = { id: 'dev-2', agentGitEmail: ['dev-2-agent@example.com'] };
  const env = agentEnv({ PATH: 'x', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.x', GIT_CONFIG_VALUE_0: 'y' }, { member, signingKey: '~/.ssh/agent.pub', role: 'dev', item: 'ABC-101/s1', session: 's', codeMode: true, autoClose: 0, autoCloseDone: 20, stateDir: '/st' });
  assert.equal(env.GIT_COMMITTER_EMAIL, 'dev-2-agent@example.com');
  assert.equal(env.GIT_CONFIG_COUNT, '3');
  assert.equal(env.GIT_CONFIG_KEY_1, 'user.signingkey');
  assert.equal(env.GIT_CONFIG_VALUE_2, 'true');
  assert.equal(env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE, '1');
  assert.equal(agentEnv({}, { member, role: 'dev', item: 'i', session: 's', codeMode: false, stateDir: '/st' }).GIT_CONFIG_COUNT, undefined);
});

test('refused before anything runs: wrong role or item, clone not linked, no agent account, an item not held', (t) => {
  const p = project(t, { claims: [['ABC-101/s1', 'dev-3']] });
  assert.equal(p.run(['devops', 'ABC-101/s1', '--here']).status, 2);
  assert.match(p.run(['dev', 'ABC-101', '--here']).stderr, /is not an item dev works on/);
  const held = p.run(['dev', 'ABC-101/s1', '--here']);
  assert.equal(held.status, 1, held.stderr);
  assert.match(held.stderr, /held by dev-3 .* not by you \(dev-2\)/);
  const free = p.run(['dev', 'ABC-101/s2', '--here']);
  assert.equal(free.status, 1);
  assert.match(free.stderr, /not claimed by anyone/);
  assert.ok(!existsSync(p.log), 'claude never started');

  const noAgent = project(t, { claims: [['ABC-101/ba', 'ba-1']], me: 'ba-1' });
  const r = noAgent.run(['ba', 'ABC-101/ba', '--here']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no agent_git_email/);

  const unlinked = project(t, { linked: false });
  assert.match(unlinked.run(['dev', 'ABC-101/s1', '--here']).stderr, /not linked on this machine/);
});

test('A14-9: a run of the same role and item, or a second writing agent in the folder, is refused; a dead run is dropped', (t) => {
  const p = project(t, { claims: [['ABC-101/s1', 'dev-2'], ['ABC-101/qa', 'dev-2']] });
  registerRun(p.state, { session: 'other', pid: process.pid, root: p.work, role: 'qa', item: 'ABC-101/qa', started: '2026-12-07T09:00:00Z' });
  const twin = p.run(['qa', 'ABC-101/qa', '--here']);
  assert.equal(twin.status, 1);
  assert.match(twin.stderr, /qa is already running on ABC-101\/qa/);
  const writer = p.run(['dev', 'ABC-101/s1', '--here']);
  assert.equal(writer.status, 1);
  assert.match(writer.stderr, /qa is already running in this folder/);
  // The tab never opens when the run is refused
  const tab = p.run(['dev', 'ABC-101/s1'], { HALTERX_WT_BIN: join(p.base, 'fake-wt.mjs') });
  assert.equal(tab.status, 1);
  assert.ok(!existsSync(p.wtLog));
  registerRun(p.state, { session: 'other', pid: 2 ** 22 + 12345, root: p.work, role: 'qa', item: 'ABC-101/qa', started: 'x' });
  assert.equal(listRuns(p.state).length, 0, 'a run whose process is gone is dropped');
});

test('A14-9: git\'s index lock stops the run and is never deleted', (t) => {
  const p = project(t);
  const lock = join(p.work, '.git', 'index.lock');
  writeFileSync(lock, '');
  const fresh = p.run(['dev', 'ABC-101/s1', '--here']);
  assert.equal(fresh.status, 1);
  assert.match(fresh.stderr, /a commit may still be running/);
  const old = new Date(Date.now() - 30 * 60_000);
  utimesSync(lock, old, old);
  const left = p.run(['dev', 'ABC-101/s1', '--here']);
  assert.equal(left.status, 1);
  assert.match(left.stderr, /never deletes the lock/);
  assert.ok(existsSync(lock), 'the lock is still there');
  assert.ok(!existsSync(p.log));
});

test('A14-9: a report ending with [harness:done] closes the session by itself; events, cost line, identity, environment', (t) => {
  const p = project(t);
  p.write('.harness/roles/dev/rules.md', `# Dev rules\n${'Keep slices small. '.repeat(Math.ceil(RULES_MAX_CHARS / 19))}\n`);
  const r = p.run(['dev', 'ABC-101/s1', '--here', '--prompt', 'Build the login form.'], { FAKE_REPORT: 'Slice built, gate green.\n[harness:done]', FAKE_STAY_MS: '20000', FAKE_COMMIT: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /rules\.md has \d+ characters, more than 6000/);
  assert.match(r.stderr, /halterx\.agentSigningKey is not set/);

  const { args, env } = p.claudeLog();
  assert.equal(args[args.indexOf('--agent') + 1], 'harness:dev');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.match(args[args.indexOf('--allowedTools') + 1], /REPL/);
  assert.equal(args.at(-1), 'Build the login form.');
  const notice = args[args.indexOf('--append-system-prompt') + 1];
  assert.match(notice, /Never chain commands/);
  assert.match(notice, /Keep slices small\./);
  assert.match(notice, /On-behalf-of: dev-2/);
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(env.CLAUDECODE, undefined);
  assert.equal(env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE, '1');
  assert.equal(env.HALTERX_AGENT, 'dev');
  assert.equal(git(p.work, 'log', '-1', '--format=%ce %ae'), 'dev-2-agent@example.com dev-2-agent@example.com');

  const [started, finished] = p.events();
  assert.deepEqual([started.type, started.by, started.role, started.item, started.code_mode], ['agent-started', 'dev-2', 'dev', 'ABC-101/s1', true]);
  assert.equal(finished.type, 'agent-finished');
  assert.equal(finished.end, 'auto-closed');
  assert.equal(finished.mark, 'done');
  assert.equal(finished.ok, true);
  assert.ok(Number.isInteger(finished.idle_close_ms) && finished.idle_close_ms < 15_000, String(finished.idle_close_ms));
  assert.equal(finished.commits.length, 1);
  assert.match(finished.summary, /Slice built/);
  const [cost] = p.costs();
  assert.equal(cost.role, 'dev');
  assert.equal(cost.turns, 1);
  assert.equal(cost.auto_closed, true);
  assert.equal(cost.session, started.session);
  assert.equal(readdirSync(join(p.state, 'runs')).length, 0, 'the run left the running list');
});

test('A14-9: the person types after the report: the session stays open; [harness:needs-human] is recorded', (t) => {
  // Closing after 3 s, typing after 0.4 s, staying 4.5 s: a wide margin, so a slow machine does not close before the typing
  const p = project(t, { agentRun: { auto_close_done_seconds: 3 } });
  const typed = p.run(['dev', 'ABC-101/s1', '--here'], { FAKE_REPORT: 'Done.\n[harness:done]', FAKE_TYPE_AFTER: '1', FAKE_STAY_MS: '4500' });
  assert.equal(typed.status, 0, typed.stderr);
  let finished = p.events().at(-1);
  assert.equal(finished.end, 'closed', 'closed by the person (here: the fake exits), not by itself');

  const waiting = p.run(['dev', 'ABC-101/s1', '--here'], { FAKE_REPORT: 'I need the test account password.\n[harness:needs-human]', FAKE_STAY_MS: '1500' });
  assert.equal(waiting.status, 0, waiting.stderr);
  finished = p.events().at(-1);
  assert.equal(finished.end, 'closed');
  assert.equal(finished.mark, 'needs-human');
});

test('without --here the run opens a Windows Terminal tab with --here, the session id and the handoff in a file', (t) => {
  const p = project(t);
  const r = p.run(['dev', 'ABC-101/s1', '--prompt', 'Fix the button; then stop.'], { HALTERX_WT_BIN: join(p.base, 'fake-wt.mjs') });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Opened a Windows Terminal tab/);
  assert.ok(!existsSync(p.log), 'claude runs in the tab, not here');
  const wt = JSON.parse(readFileSync(p.wtLog, 'utf8'));
  assert.deepEqual(wt.slice(0, 3), ['-w', '0', 'new-tab']);
  assert.equal(canonicalFolder(wt[wt.indexOf('-d') + 1]), canonicalFolder(p.work), 'the project folder (macOS: /var is a link to /private/var)');
  assert.ok(wt.includes('--here'));
  assert.ok(wt[wt.indexOf('--session') + 1]);
  assert.ok(!wt.some((a) => a.includes(';')), 'wt reads ";" as a command separator');
  assert.equal(readFileSync(wt[wt.indexOf('--prompt-file') + 1], 'utf8'), 'Fix the button; then stop.');
});

test('profile file: one per project folder under the state folder, never inside HalterX; a value set already is kept', () => {
  const a = profileFile('/st', '/work/calc', { win: false });
  assert.equal(dirname(a), join('/st', 'profiles'));
  assert.notEqual(a, profileFile('/st', '/work/shop', { win: false }), 'two projects never share one file');
  assert.equal(profileFile('/st', 'C:\\Work\\Calc\\', { win: true }), profileFile('/st', 'c:\\work\\calc', { win: true }), 'Windows: case and a final slash do not matter');
  assert.equal(withProfileFile({ HALTERX_STATE_DIR: '/st' }, '/work/calc').HARNESS_TEP_HO_SO, profileFile('/st', '/work/calc'));
  assert.equal(withProfileFile({ HARNESS_TEP_HO_SO: '/x.json' }, '/work/calc').HARNESS_TEP_HO_SO, '/x.json');
});

test('a project folder reached through a link is the same folder: one profile file, one writing agent (macOS: /var is a link to /private/var)', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'halterx-link-'));
  t.after(() => cleanTemp(base));
  const real = join(base, 'calc');
  const link = join(base, 'calc-link');
  mkdirSync(real);
  symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(canonicalFolder(link), canonicalFolder(real));
  assert.equal(canonicalFolder(`${real}/`), canonicalFolder(real), 'a final slash does not matter');
  assert.equal(profileFile('/st', link), profileFile('/st', real));
  const runs = [{ role: 'dev', item: 'ABC-101/s1', root: real, started: 'x' }];
  assert.equal(parallelProblem({ runs, root: link, role: 'dev', item: 'ABC-101/s2' })?.key, 'writerHere');
});

test('the Claude profile is the one recorded for this project folder, not another project\'s; an untrusted folder is warned about', (t) => {
  const p = project(t);
  const mine = join(p.base, 'profile-mine');
  const other = join(p.base, 'profile-other');
  mkdirSync(mine);
  mkdirSync(other);
  const record = (root, dir) => {
    const file = profileFile(p.state, root);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ claude_config_dir: dir, ma_phien: 's', nguon: 'startup', luc: new Date().toISOString() }));
  };
  record(join(p.base, 'another-project'), other);
  record(p.work, mine);
  // No HARNESS_TEP_HO_SO and no CLAUDE_CONFIG_DIR: the runner finds the file of this folder by itself
  const env = { HARNESS_TEP_HO_SO: '', CLAUDE_CONFIG_DIR: '' };
  const untrusted = p.run(['dev', 'ABC-101/s1', '--here'], env);
  assert.equal(untrusted.status, 0, untrusted.stderr);
  assert.equal(p.claudeLog().env.CLAUDE_CONFIG_DIR, mine);
  assert.match(untrusted.stderr, /does not trust .* yet: the agent's session will first ask "Do you trust the files in this folder\?"/);

  writeFileSync(join(mine, '.claude.json'), JSON.stringify({ projects: { [p.work.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true } } }));
  const trusted = p.run(['dev', 'ABC-101/s1', '--here'], env);
  assert.equal(trusted.status, 0, trusted.stderr);
  assert.doesNotMatch(trusted.stderr, /does not trust/);

  // Without --here the warning comes before the tab opens, and the tab gets the same profile
  writeFileSync(join(mine, '.claude.json'), '{"projects":{}}');
  const tab = p.run(['dev', 'ABC-101/s1'], { ...env, HALTERX_WT_BIN: join(p.base, 'fake-wt.mjs') });
  assert.equal(tab.status, 0, tab.stderr);
  assert.match(tab.stderr, /does not trust/);
  const wt = JSON.parse(readFileSync(p.wtLog, 'utf8'));
  assert.equal(wt[wt.indexOf('--config-dir') + 1], mine);
});
