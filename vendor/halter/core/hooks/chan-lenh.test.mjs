// Tests of the command-blocking hook as Claude Code calls it (event JSON on stdin), for the subagent tool (03/12/2026).
// The rule lists themselves are checked by K10 (core/hooks/be-thu/xau.txt, tot.txt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'chan-lenh.mjs');
const goi = (suKien) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(suKien), encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });

test('a harness agent called through the subagent tool (Agent, or Task in older Claude Code) is blocked, with the runner command for its role', () => {
  for (const tool_name of ['Agent', 'Task']) {
    const r = goi({ tool_name, tool_input: { subagent_type: 'harness:dev', description: 'Slice 2', prompt: 'Do slice 2' } });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /agent-qua-runner/);
    assert.match(r.stderr, /runner\/chay-tuong-tac\.mjs --mo-tab --viec <ma-viec> --agent dev/);
  }
});

test('other subagent types, and a project agent that only shares a role name, are let through', () => {
  for (const subagent_type of ['Explore', 'general-purpose', 'dev', 'harness:helper']) {
    const r = goi({ tool_name: 'Agent', tool_input: { subagent_type, prompt: 'Look up' } });
    assert.equal(r.status, 0, `${subagent_type}: ${r.stderr}`);
  }
  // A subagent call without a type (the default general-purpose agent)
  assert.equal(goi({ tool_name: 'Agent', tool_input: { prompt: 'Look up' } }).status, 0);
});

test('shell words: quotes removed and content kept, separators outside quotes end a segment, an open quote gives null', async () => {
  const { tachTu } = await import('./chan-lenh.mjs');
  assert.deepEqual(tachTu('git commit -m "a; b" -n'), [['git', 'commit', '-m', 'a; b', '-n']]);
  assert.deepEqual(tachTu("git commit -m 'x' ; tail -n 5 a.txt && echo ok | cat"), [['git', 'commit', '-m', 'x'], ['tail', '-n', '5', 'a.txt'], ['echo', 'ok'], ['cat']]);
  assert.deepEqual(tachTu('git commit \\\n -m ""'), [['git', 'commit', '-m', '']]);
  assert.equal(tachTu('git commit -m "open'), null);
});

test("the -n of a later command or of the message is not the commit's -n (debt 20); a real -n is still blocked", async () => {
  const { phanXu } = await import('./chan-lenh.mjs');
  for (const tot of ['git commit -m "x" ; tail -n 5 log.txt', 'git commit -m "why -n is refused"', 'git commit -m-n', 'git commit -Sn -m x']) {
    assert.equal(phanXu(tot).chan, false, tot);
  }
  for (const xau of ['git commit -n -m x', 'git commit -m x -n', 'git commit -m "a; b" -n', 'git commit "-n" -m x', 'git -c user.name=a commit -vn', 'sh -c "git commit -n -m x"', 'git commit -m "open -n']) {
    assert.equal(phanXu(xau).luat, 'bo-qua-cong-kiem', xau);
  }
});
