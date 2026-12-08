#!/usr/bin/env node
// Hook the runner attaches to background agents (via --settings): delivers the orchestrator's messages from the session's
// mailbox (see core/runner/hop-thu.mjs).
//  - PostToolUse: after each action, inject the messages into the context (additionalContext).
//  - Stop: when the agent is about to finish while the mailbox still holds messages, keep it going (decision: block) so it
//    reads and follows them. Needed because an action blocked by another hook gets no PostToolUse (test 01/12: the message
//    stayed in the mailbox and the agent finished anyway).
//  - Stop message: continue:false, the agent stops cleanly.
// Never blocks the agent because of the hook's own errors: on any error it exits 0 and prints nothing.
import { layLoiNhan } from '../runner/hop-thu.mjs';
import { t } from '../lib/i18n.mjs';

let vao = '';
process.stdin.on('data', (d) => (vao += d));
process.stdin.on('end', () => {
  try {
    const maPhien = process.env.HARNESS_MA_PHIEN;
    if (!maPhien) process.exit(0);
    let suKien = 'PostToolUse';
    try {
      suKien = JSON.parse(vao || '{}').hook_event_name || suKien;
    } catch {
      /* broken input: treat as PostToolUse */
    }
    const { loiNhan, dung, lyDoDung } = layLoiNhan(maPhien);
    // The prefix must match what the system-prompt notice (LOI_DAN_HOP_THU) tells the agent to expect
    const tienTo = t('runner', 'hopThu.prefix');
    const chu = loiNhan.map((l) => `${tienTo}: ${l}`).join('\n');
    if (dung) {
      const lyDo = lyDoDung ? t('hooks', 'hopThu.stoppedWithReason', { reason: lyDoDung }) : t('hooks', 'hopThu.stopped');
      process.stdout.write(JSON.stringify({ continue: false, stopReason: lyDo }));
    } else if (loiNhan.length && suKien === 'Stop') {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: `${chu}\n${t('hooks', 'hopThu.readBeforeEnd')}` }));
    } else if (loiNhan.length) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: chu } }));
    }
  } catch (e) {
    process.stderr.write(`[hop-thu] ${e.message}\n`);
  }
  process.exit(0);
});
