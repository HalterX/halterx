#!/usr/bin/env node
// SessionStart hook of the orchestrator session: records the session's Claude profile so the runner starts agents with the same
// profile (see core/runner/ho-so-claude.mjs). Never blocks the session: on any error it only reports to stderr and exits 0.
import { ghiHoSo, thuMucCuaPhien } from '../runner/ho-so-claude.mjs';
import { t } from '../lib/i18n.mjs';

let vao = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (vao += d));
process.stdin.on('end', () => {
  try {
    let su = {};
    try {
      su = JSON.parse(vao || '{}');
    } catch {
      su = {};
    }
    const thuMuc = thuMucCuaPhien({ bienMoiTruong: process.env.CLAUDE_CONFIG_DIR, transcript: su.transcript_path });
    ghiHoSo({ thuMuc, maPhien: su.session_id ?? null, nguon: su.source ?? null });
  } catch (e) {
    process.stderr.write(`[ghi-ho-so-claude] ${t('hooks', 'ghiHoSoClaude.writeFailed', { error: e.message })}\n`);
  }
  process.exit(0);
});
