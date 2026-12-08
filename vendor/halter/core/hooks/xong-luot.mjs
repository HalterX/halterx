#!/usr/bin/env node
// Stop hook for the harness's interactive session (core/runner/chay-tuong-tac.mjs attaches it via --settings): every time the
// agent finishes answering a turn, remind the person at the screen (systemMessage) and write a "turn finished" marker so the
// runner knows (and closes the session by itself if that is turned on).
// Requested by the PO on 01/12/2026. Never blocks the agent: on any error it exits 0.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { thuMucPhien } from '../runner/hop-thu.mjs';
import { t } from '../lib/i18n.mjs';

let vao = '';
process.stdin.on('data', (d) => (vao += d));
process.stdin.on('end', () => {
  try {
    const maPhien = process.env.HARNESS_MA_PHIEN;
    if (!maPhien) process.exit(0);
    const tep = join(thuMucPhien(), 'xong-luot', maPhien);
    mkdirSync(dirname(tep), { recursive: true });
    writeFileSync(tep, `${new Date().toISOString()}\n`);
    const giay = Number(process.env.HARNESS_TU_DONG_GIAY || 0);
    const them = giay > 0 ? ` ${t('hooks', 'xongLuot.autoClose', { seconds: giay })}` : '';
    const giayXong = Number(process.env.HARNESS_TU_DONG_XONG_GIAY || 0);
    const themXong = giayXong > 0 ? ` ${t('hooks', 'xongLuot.autoCloseDone', { mark: '[harness:xong]', seconds: giayXong })}` : '';
    process.stdout.write(JSON.stringify({ systemMessage: `[harness] ${t('hooks', 'xongLuot.turnDone')}${them}${themXong}` }));
  } catch (e) {
    process.stderr.write(`[xong-luot] ${e.message}\n`);
  }
  process.exit(0);
});
