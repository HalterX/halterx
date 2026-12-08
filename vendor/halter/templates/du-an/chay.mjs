#!/usr/bin/env node
// Calls the Halter harness from a project without writing an absolute path to Halter into the repo (D14, packaging 02/12/2026).
// The scaffolder copies this file to the project's .harness/chay.mjs; it is committed and identical on every machine.
//
//   node .harness/chay.mjs gate --nhanh                       the gate (git hooks call it this way too)
//   node .harness/chay.mjs dieu-phoi/viec.mjs tiep --ma VIEC-001
//                                                            any file in Halter's core/, with arguments
//   node .harness/chay.mjs kiem-noi [--hook]                  is the project linked on this machine? (needs no Halter)
//   node .harness/chay.mjs nang-cap [--xem-truoc] [--day]     upgrade the project's harness to this machine's Halter
//                                                            (core/khoi-tao/nang-cap.mjs; only the PO runs it)
//
// The path to Halter on this machine: the HALTER_HOME variable, otherwise .harness/halter.local (not committed; written by
// the scaffolder). The old names from before the rename (codeX, D15) are still read: the HARNESS_CODEX variable and the
// .harness/codex.local file. If Halter is not found, exit with code 2 and say how to fix it: the git hook blocks the commit
// instead of silently skipping the gate.
//
// kiem-noi (debt 18, 02/12/2026): on a fresh clone nothing is linked yet. git does not copy core.hooksPath, so the gate does
// not run on commits, and the command-blocking hook (in the uncommitted .claude/settings.local.json) is missing. The committed
// .claude/settings.json runs "kiem-noi --hook" at every Claude session start: when something is missing it prints a warning
// for the person (systemMessage) and for Claude (additionalContext), with the command to run. Without --hook it prints the same
// warning as text and exits with 1. It checks only files of the project and git, so it works before Halter is found.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const goc =resolve(dirname(fileURLToPath(import.meta.url)), '..');
const gocHienThi = goc.replace(/\\/g, '/');
const docTep = (ten) => {
  const tep = join(goc, '.harness', ten);
  return existsSync(tep) ? readFileSync(tep, 'utf8') : '';
};
const halter = (process.env.HALTER_HOME || process.env.HARNESS_CODEX || docTep('halter.local') || docTep('codex.local')).trim();
const timThayHalter = Boolean(halter) && existsSync(join(halter, 'core', 'gate.mjs'));
const [lenh, ...thamSo] = process.argv.slice(2);

if (lenh === 'kiem-noi') {
  const thieu = [];
  if (!timThayHalter) thieu.push(halter ? `Halter is not found at "${halter}" (no core/gate.mjs there)` : 'this machine has no path to Halter (.harness/halter.local is missing)');
  // Git hooks are active when the repo's own config sets core.hooksPath (.githooks, or the project's own hooks with --giu-hook)
  // or when a classic .git/hooks/pre-commit exists AND calls the gate (03/12/2026: before, any old pre-commit there, such as
  // the pre-commit framework's, counted as linked although the gate never ran); a fresh clone has neither. --local: a
  // machine-wide core.hooksPath would replace .githooks, so it does not count
  const git = (...a) => spawnSync('git', ['-C', goc, ...a], { encoding: 'utf8' });
  if (git('rev-parse', '--git-dir').status === 0) {
    const hooksPath = (git('config', '--local', '--get', 'core.hooksPath').stdout ?? '').trim();
    const preCommit = (git('rev-parse', '--git-path', 'hooks/pre-commit').stdout ?? '').trim();
    const goiCong = Boolean(preCommit) && existsSync(resolve(goc, preCommit)) && readFileSync(resolve(goc, preCommit), 'utf8').includes('.harness/chay.mjs gate');
    if (!hooksPath && !goiCong) thieu.push('git hooks are not active (core.hooksPath is not set), so the gate does not run on commits');
  }
  const coChanLenh = ['settings.json', 'settings.local.json'].some((t) => {
    const tep = join(goc, '.claude', t);
    return existsSync(tep) && /core[\\/]+hooks[\\/]+chan-lenh\.mjs/.test(readFileSync(tep, 'utf8'));
  });
  if (!coChanLenh) thieu.push('the command-blocking hook is missing from .claude/settings.local.json, so Claude sessions here run without guardrails');
  if (!thieu.length) process.exit(0);
  const lenhNoi = `node "${timThayHalter ? halter.replace(/\\/g, '/') : '<Halter folder>'}/core/khoi-tao/tao-du-an.mjs" "${gocHienThi}"`;
  const baoNguoi =
    `[harness] This project is not linked to the Halter harness on this machine: ${thieu.join('; ')}.\n` +
    `Fix: run ${lenhNoi} (links again, overwrites no project file, creates no commit), then open a new Claude session.`;
  if (!thamSo.includes('--hook')) {
    console.log(baoNguoi);
    process.exit(1);
  }
  const baoClaude =
    `${baoNguoi}\nBefore anything else, tell the person about this warning and the command above. Until the project is linked, ` +
    'do not commit, do not run harness agents and do not run harness commands in this project.';
  console.log(JSON.stringify({ systemMessage: baoNguoi, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: baoClaude } }));
  process.exit(0);
}

if (!timThayHalter) {
  console.error(
    `[harness] This project is not linked to the Halter harness on this machine${halter ? ` (no core/gate.mjs in "${halter}")` : ''}.\n` +
      `Fix: run "node <Halter folder>/core/khoi-tao/tao-du-an.mjs ${gocHienThi}" (links again, overwrites no project file), ` +
      'or set the HALTER_HOME environment variable to the Halter folder.',
  );
  process.exit(2);
}
if (!lenh) {
  console.error('Usage: node .harness/chay.mjs gate [--nhanh|--day-du|…] | kiem-noi [--hook] | nang-cap [--xem-truoc] [--day] | <file in Halter\'s core/> [arguments]');
  process.exit(2);
}
const tatCa = { gate: 'gate.mjs', 'nang-cap': 'khoi-tao/nang-cap.mjs' };
const tep = join(halter, 'core', tatCa[lenh] ?? lenh);
if (!existsSync(tep)) {
  console.error(`[harness] ${tep} does not exist.`);
  process.exit(2);
}
if (lenh === 'gate') {
  // The git hooks call the gate at every commit: it runs in this process instead of a second node (07/12/2026, batch 2b).
  // gate.mjs reads its arguments from process.argv and ends with process.exit, as when it is started on its own.
  process.argv = [process.execPath, tep, ...thamSo];
  await import(pathToFileURL(tep).href);
} else {
  const r = spawnSync(process.execPath, [tep, ...(lenh === 'nang-cap' ? ['--goc', goc] : []), ...thamSo], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
