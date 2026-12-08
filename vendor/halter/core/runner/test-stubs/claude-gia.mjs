// Fake `claude -p --output-format stream-json --verbose`, for tests only.
// Prints one JSON event per line like the real one: system/init, assistant (message and tool call), user (tool result), result.
// Behavior is controlled by an environment variable:
//   HARNESS_GIA_CHE_DO = thanh-cong (success, default) | sap (crash) | ton-nhieu (expensive) | commit (create a commit in the
//   working directory, then finish)
let prompt = '';
for await (const manh of process.stdin) prompt += manh;
const cheDo = process.env.HARNESS_GIA_CHE_DO ?? 'thanh-cong';
const in1 = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

in1({ type: 'system', subtype: 'init', model: 'claude-gia', session_id: 'phien-gia', tools: ['Read', 'Bash'] });
in1({
  type: 'assistant',
  message: {
    content: [
      { type: 'text', text: 'Reading the request first.' },
      { type: 'tool_use', id: 'cc1', name: 'Read', input: { file_path: `${process.cwd()}/docs/yeu-cau.md` } },
    ],
    usage: { input_tokens: 100, output_tokens: 20 },
  },
});
in1({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'cc1', content: 'content' }] } });

if (cheDo === 'commit') {
  // Simulate the agent creating a commit in the working directory (the runner test records commit_moi in the work item status)
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync } = await import('node:fs');
  writeFileSync('ham-cong.mjs', 'export const cong = (a, b) => a + b;\n');
  execFileSync('git', ['add', 'ham-cong.mjs']);
  execFileSync('git', ['-c', 'user.name=gia', '-c', 'user.email=gia@vi-du.test', 'commit', '-q', '--no-verify', '-m', 'Add an add function']);
}
if (cheDo === 'sap') {
  process.stderr.write('loi gia lap\n');
  process.exit(1);
}
const chiPhi = cheDo === 'ton-nhieu' ? 6.5 : 0.0123;
in1({
  type: 'result',
  subtype: 'success',
  is_error: false,
  total_cost_usd: chiPhi,
  num_turns: 3,
  duration_ms: 1500,
  // Echo a few environment variables so the tests can check that the runner cleans the environment and turns Code Mode on/off correctly
  result: `da nhan ${prompt.length} ky tu; agent=${process.env.HARNESS_AGENT}; code_mode=${process.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE}; child=${process.env.CLAUDE_CODE_CHILD_SESSION ?? '-'}; claudecode=${process.env.CLAUDECODE ?? '-'}; tham_so=${process.argv.slice(2).join(' ')}`,
});
