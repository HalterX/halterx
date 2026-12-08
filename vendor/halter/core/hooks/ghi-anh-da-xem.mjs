#!/usr/bin/env node
// PostToolUse hook (Read tool) the runner attaches to the agent via --settings: records every time the agent opens an image
// file, so the harness itself measures how many evidence images QA actually opened (L-0018 hard rule, see
// core/runner/anh-da-xem.mjs).
// Never blocks the agent or prints anything: on any error it exits 0.
import { ghiAnhDaXem, laAnh } from '../runner/anh-da-xem.mjs';

let vao = '';
process.stdin.on('data', (d) => (vao += d));
process.stdin.on('end', () => {
  try {
    const o = JSON.parse(vao || '{}');
    const duongDan = o.tool_input?.file_path;
    const maPhien = process.env.HARNESS_MA_PHIEN || o.session_id;
    if (o.tool_name === 'Read' && maPhien && laAnh(duongDan)) ghiAnhDaXem(maPhien, duongDan);
  } catch {
    /* ignore */
  }
  process.exit(0);
});
