// Break tests of HalterX's blocking hook (core/hooks/guard.mjs): its own lists, and Halter's lists run through the wrapper
// (no Halter rule is lost by wrapping it). A14-8: a harness agent called as a subagent is blocked with "/harness:run <role>".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from './guard.mjs';
import { GUARD_RULE_IDS, HALTER_ROOT } from '../lib/halter.mjs';
import { cleanTemp } from '../lib/test-helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = join(HERE, 'guard.mjs');
const HALTER_LISTS = join(HALTER_ROOT, 'core', 'hooks', 'be-thu');
// A project with agent zones: the person-only zone of Halter's hook applies only then.
const CONFIG = { edit_permissions: { dev: ['src/**'] } };

const readList = (path) =>
  readFileSync(path, 'utf8')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('#'))
    .map((l) => l.replace(/⏎/g, '\n'));

/**
 * One list line -> { event, config }. "AGENT <type>": the subagent tool. "FILE <path>": a file edit in a project with agent
 * zones. Halter's lines: "TEP <path>" (a project without agent zones), "TEP-DU-AN <path>" (with agent zones).
 */
function caseOf(line, root) {
  const edit = (path, config) => ({ event: { tool_name: 'Edit', tool_input: { file_path: path.trim() }, cwd: root }, config });
  if (line.startsWith('AGENT ')) return { event: { tool_name: 'Agent', tool_input: { subagent_type: line.slice(6).trim(), prompt: 'x' }, cwd: root }, config: CONFIG };
  if (line.startsWith('FILE ')) return edit(line.slice(5), CONFIG);
  if (line.startsWith('TEP-DU-AN ')) return edit(line.slice(10), CONFIG);
  if (line.startsWith('TEP ')) return edit(line.slice(4), {});
  return { event: { tool_name: 'Bash', tool_input: { command: line }, cwd: root }, config: CONFIG };
}
const decideLine = (line, root) => {
  const { event, config } = caseOf(line, root);
  return decide(event, { root, config });
};

for (const [name, file, mustBlock] of [
  ['HalterX bad.txt', join(HERE, 'break-tests', 'bad.txt'), true],
  ['HalterX good.txt', join(HERE, 'break-tests', 'good.txt'), false],
  ["Halter's xau.txt through the wrapper", join(HALTER_LISTS, 'xau.txt'), true],
  ["Halter's tot.txt through the wrapper", join(HALTER_LISTS, 'tot.txt'), false],
]) {
  test(`${name}: every line is ${mustBlock ? 'blocked' : 'let through'}`, () => {
    const root = mkdtempSync(join(tmpdir(), 'halterx-guard-'));
    try {
      const wrong = readList(file).filter((line) => decideLine(line, root).block !== mustBlock);
      assert.deepEqual(wrong, []);
    } finally {
      cleanTemp(root);
    }
  });
}

const OWN_RULES = ['sign-as-human'];

test('every block has an English rule id and a reason and fix for the team', () => {
  const root = tmpdir();
  for (const line of [...readList(join(HERE, 'break-tests', 'bad.txt')), ...readList(join(HALTER_LISTS, 'xau.txt'))]) {
    const d = decideLine(line, root);
    assert.match(d.rule, /^[a-z]+(-[a-z]+)*$/, line);
    assert.ok(OWN_RULES.includes(d.rule) || Object.values(GUARD_RULE_IDS).includes(d.rule), `${line}: rule ${d.rule} has no English id in GUARD_RULE_IDS`);
    assert.ok(d.reason && d.fix, line);
    assert.doesNotMatch(d.fix, /\.harness\/viec|chay-tuong-tac/, `${line}: a fix pointing at Halter's own layout`);
  }
});

const run = (event) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(event), encoding: 'utf8' });

test('A14-8 through the real hook: harness:dev as a subagent → exit 2 with "/harness:run dev"; Explore runs', () => {
  for (const tool_name of ['Agent', 'Task']) {
    const r = run({ tool_name, tool_input: { subagent_type: 'harness:dev', prompt: 'Do slice 2' } });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /agent-via-runner/);
    assert.match(r.stderr, /\/harness:run dev/);
  }
  assert.equal(run({ tool_name: 'Agent', tool_input: { subagent_type: 'Explore', prompt: 'Look up' } }).status, 0);
  assert.equal(run({ tool_name: 'Agent', tool_input: { prompt: 'no type' } }).status, 0);
  assert.equal(spawnSync(process.execPath, [HOOK], { input: '{ broken', encoding: 'utf8' }).status, 0);
});

test('sign-as-human: "Agent: human" in the message file of git commit -F is blocked too', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'halterx-guard-'));
  t.after(() => cleanTemp(root));
  writeFileSync(join(root, 'MSG'), 'Fix\n\nAgent: human\n');
  writeFileSync(join(root, 'OK'), 'Fix\n\nAgent: dev\nOn-behalf-of: dev-2\nModel: anthropic/claude-sonnet-5-5\n');
  const d = decide({ tool_name: 'Bash', tool_input: { command: 'git commit -F MSG' }, cwd: root }, { root });
  assert.equal(d.rule, 'sign-as-human');
  assert.equal(decide({ tool_name: 'Bash', tool_input: { command: 'git commit -F OK' }, cwd: root }, { root }).block, false);
});

test('every rule id in the pinned Halter hook has an English id (a core update cannot slip a Vietnamese id through)', () => {
  const src = readFileSync(join(HALTER_ROOT, 'core', 'hooks', 'chan-lenh.mjs'), 'utf8');
  const ids = new Set([...src.matchAll(/\b(?:ma|luat):\s*'([a-z0-9-]+)'/g)].map((m) => m[1]));
  assert.ok(ids.size >= 15, `found only ${ids.size} rule ids: the pattern no longer matches the hook's source`);
  for (const id of ids) assert.ok(GUARD_RULE_IDS[id], `Halter rule ${id} has no English id in GUARD_RULE_IDS`);
});
