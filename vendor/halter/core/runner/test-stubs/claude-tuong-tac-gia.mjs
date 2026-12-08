// Fake interactive `claude`, for the chay-tuong-tac.mjs tests only.
// Opens no UI: writes a short transcript (handoff, one answer with a report) to
// CLAUDE_CONFIG_DIR/projects/gia/<HARNESS_MA_PHIEN>.jsonl like the real one, then exits with code 0.
// HARNESS_GIA_CHE_DO = commit: create a commit in the working directory before exiting (the test records commit_moi).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

if (process.env.HARNESS_GIA_CHE_DO === 'commit') {
  writeFileSync('ham-cong.mjs', 'export const cong = (a, b) => a + b;\n');
  execFileSync('git', ['add', 'ham-cong.mjs']);
  execFileSync('git', ['-c', 'user.name=gia', '-c', 'user.email=gia@vi-du.test', 'commit', '-q', '--no-verify', '-m', 'Add an add function']);
}
if (process.env.HARNESS_GIA_CHE_DO === 'anh') {
  // QA writes two evidence images and opens one (standing in for the PostToolUse hook the fake does not have)
  const { ghiAnhDaXem } = await import('../anh-da-xem.mjs');
  const bc = join('.harness', 'viec', process.env.HARNESS_VIEC, 'bang-chung');
  mkdirSync(bc, { recursive: true });
  writeFileSync(join(bc, 'AC-01.png'), 'x');
  writeFileSync(join(bc, 'AC-02.png'), 'x');
  ghiAnhDaXem(process.env.HARNESS_MA_PHIEN, join(process.cwd(), bc, 'AC-01.png'));
}
const thuMuc = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'gia');
mkdirSync(thuMuc, { recursive: true });
const luc = new Date().toISOString();
const dong = [
  { type: 'user', timestamp: luc, message: { role: 'user', content: '# Handoff' } },
  {
    type: 'assistant',
    timestamp: luc,
    message: { id: 'm1', model: 'claude-gia', content: [{ type: 'text', text: '## Final report\nAdded the add function.' }], usage: { input_tokens: 10, output_tokens: 5 } },
  },
];
writeFileSync(join(thuMuc, `${process.env.HARNESS_MA_PHIEN}.jsonl`), `${dong.map((d) => JSON.stringify(d)).join('\n')}\n`);
