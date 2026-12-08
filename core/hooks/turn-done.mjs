#!/usr/bin/env node
// Stop hook of a session the HalterX runner opened (core/runner/run.mjs passes it with --settings): each time the agent
// finishes a turn, it writes the turn-done marker the runner watches to close the session by itself (spec 4.5), and
// reminds the person at the screen. Runs only inside a runner session (HALTERX_SESSION). Never blocks: always exit code 0.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { t } from '../lib/i18n.mjs';
import { stateDir, turnDoneFile } from '../runner/runs.mjs';
import { DONE_MARK } from '../runner/session.mjs';

process.stdin.resume();
process.stdin.on('data', () => {});
process.stdin.on('end', () => {
  try {
    const session = process.env.HALTERX_SESSION;
    if (!session) process.exit(0);
    const file = turnDoneFile(stateDir(), session);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${new Date().toISOString()}\n`);
    const parts = [t('runner', 'turnDone')];
    const seconds = Number(process.env.HALTERX_AUTO_CLOSE_SECONDS || 0);
    if (seconds > 0) parts.push(t('runner', 'turnDoneAutoClose', { seconds }));
    const quick = Number(process.env.HALTERX_AUTO_CLOSE_DONE_SECONDS || 0);
    if (quick > 0) parts.push(t('runner', 'turnDoneQuickClose', { mark: DONE_MARK, seconds: quick }));
    process.stdout.write(JSON.stringify({ systemMessage: `[harness] ${parts.join(' ')}` }));
  } catch (e) {
    process.stderr.write(`[harness] turn-done: ${e.message}\n`);
  }
  process.exit(0);
});
