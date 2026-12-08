#!/usr/bin/env node
// Sends a message (or a stop command) to an agent running in background mode through the runner (PO request 01/12/2026).
// See core/runner/hop-thu.mjs. The message reaches the agent after its next action (usually a few seconds); if the agent is
// about to finish, the hook holds it back so it reads the message first.
//
//   node core/dieu-phoi/nhan.mjs [--viec VIEC-004] [--agent qa] "Message…"
//   node core/dieu-phoi/nhan.mjs [--viec VIEC-004] [--agent qa] --dung ["reason"]
//   node core/dieu-phoi/nhan.mjs --ds                      list running agents
//
// Sends when exactly one agent matches --viec/--agent; with more, the PO must be specific. Each send records a nguoi-nhan
// event in the work item's status (the metrics board counts how often the PO intervened).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dsDangChay, guiLoiNhan } from '../runner/hop-thu.mjs';
import { ghiSuKien } from './viec.mjs';
import { t } from '../lib/i18n.mjs';

function giaTri(args, co) {
  const i = args.indexOf(co);
  return i >= 0 ? args[i + 1] : undefined;
}

const dongLanChay = (d) => t('dieu-phoi', 'nhan.runLine', { agent: d.agent, code: d.ma_viec, time: d.luc, session: d.ma_phien });

/** Picks exactly one run by work item and role; if ambiguous, throws with the list. */
export function chonLanChay(ds, { maViec, agent }) {
  const khop = ds.filter((d) => (!maViec || d.ma_viec === maViec) && (!agent || d.agent === agent));
  const moTa = (x) => x.map(dongLanChay).join('\n  ');
  if (!khop.length) throw new Error(ds.length ? t('dieu-phoi', 'nhan.noMatch', { list: moTa(ds) }) : t('dieu-phoi', 'nhan.noneRunning'));
  if (khop.length > 1) throw new Error(t('dieu-phoi', 'nhan.manyMatch', { count: khop.length, list: moTa(khop) }));
  return khop[0];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    // Only runs with the mailbox (an interactive session takes messages in its own tab)
    const ds = dsDangChay().filter((d) => d.hop_thu !== false);
    if (args.includes('--ds')) {
      console.log(ds.length ? ds.map((d) => `${dongLanChay(d)} · ${d.goc}`).join('\n') : t('dieu-phoi', 'nhan.noneRunning'));
      process.exit(0);
    }
    const dung = args.includes('--dung');
    const boQua = new Set(['--viec', '--agent']);
    const noiDung = args.filter((a, i) => !a.startsWith('--') && !boQua.has(args[i - 1])).join(' ').trim();
    const lan = chonLanChay(ds, { maViec: giaTri(args, '--viec'), agent: giaTri(args, '--agent') });
    guiLoiNhan({ maPhien: lan.ma_phien, noiDung, dung });
    if (existsSync(join(lan.goc, '.harness', 'viec', lan.ma_viec, 'trang-thai.json'))) {
      ghiSuKien(lan.goc, lan.ma_viec, { loai: 'nguoi-nhan', agent: lan.agent, ma_phien: lan.ma_phien, dung, noi_dung: noiDung.slice(0, 300) });
    }
    console.log(t('dieu-phoi', dung ? 'nhan.sentStop' : 'nhan.sentMessage', { agent: lan.agent, code: lan.ma_viec }));
  } catch (e) {
    console.error(t('dieu-phoi', 'common.error', { message: e.message }));
    process.exit(1);
  }
}
