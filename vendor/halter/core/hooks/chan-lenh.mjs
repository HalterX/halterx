#!/usr/bin/env node
// Claude Code PreToolUse hook: blocks dangerous or error-prone commands BEFORE the agent runs them.
// Spec: C3 (safety guardrails), principle P1. The rule set is verified by check K10.
//
// How to wire it into Claude Code (.claude/settings.json):
//   "hooks": { "PreToolUse": [ { "matcher": "Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit|Agent|Task",
//       "hooks": [ { "type": "command", "command": "node core/hooks/chan-lenh.mjs" } ] } ] }
//
// Protocol: read the event JSON from stdin. To block, print the reason to stderr and exit with code 2
// (Claude Code hands the stderr text to the agent). To allow, exit with code 0.
// Rules with "tat_duoc: true" can be turned off per project: .harness/config.json -> "chan_lenh_tat": ["<rule id>"].
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { t } from '../lib/i18n.mjs';

const DUNG_HOI_NGUOI = t('hooks', 'chanLenh.askPerson');
const ask = { ask: DUNG_HOI_NGUOI };
const AN_TOAN_DE_XOA = /(?:^|[\\/])(?:\.?tmp[\w.-]*|temp|scratch[\w-]*|node_modules|dist|build|coverage|\.cache)(?:[\\/]|$)/i;

function chiaDoan(lenh) {
  return lenh.split(/&&|\|\||[;|\n]/).map((s) => s.trim()).filter(Boolean);
}

function boNhay(t) {
  return t.replace(/^['"]|['"]$/g, '');
}

function xoaManhNgoaiVungTam(lenh) {
  for (const doan of chiaDoan(lenh)) {
    const tu = doan.split(/\s+/);
    const i = tu.findIndex((t) => t === 'rm' || /^Remove-Item$/i.test(t) || /^rmdir$/i.test(t) || /^rd$/i.test(t));
    if (i < 0) continue;
    const thamSo = tu.slice(i + 1);
    const co = thamSo.filter((t) => t.startsWith('-') || t.startsWith('/')).join(' ').toLowerCase();
    const laDeQuy =
      tu[i] === 'rm'
        ? /-[a-z]*r/.test(co) && /-[a-z]*f/.test(co)
        : /-recurse|\/s\b/.test(co);
    if (!laDeQuy) continue;
    const dich = thamSo.filter((t) => !t.startsWith('-') && !/^\/[a-z]$/i.test(t)).map(boNhay);
    if (!dich.length || dich.some((d) => d.includes('$') || !AN_TOAN_DE_XOA.test(d))) return true;
  }
  return false;
}

/**
 * Shell words of a command line, grouped by command segment: a separator outside quotes (; | & newline) ends a segment; quotes
 * are removed and their content kept. Returns null when a quote never closes (the caller then reads the raw line).
 */
export function tachTu(lenh) {
  const s = String(lenh);
  const doan = [[]];
  let tu = null; // the word being read (null = between words)
  let nhay = null;
  const dongTu = () => {
    if (tu !== null) doan[doan.length - 1].push(tu);
    tu = null;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (nhay) {
      if (c === nhay) nhay = null;
      else if (c === '\\' && nhay === '"' && /["\\$`]/.test(s[i + 1] ?? '')) tu += s[++i];
      else tu += c;
    } else if (c === '"' || c === "'") {
      nhay = c;
      tu ??= '';
    } else if (c === '\\' && s[i + 1] === '\n') {
      i++; // line continuation
    } else if (c === '\\' && i + 1 < s.length) {
      tu = (tu ?? '') + s[++i];
    } else if (c === '\n' || c === ';' || c === '|' || c === '&') {
      dongTu();
      if (doan[doan.length - 1].length) doan.push([]);
    } else if (/\s/.test(c)) {
      dongTu();
    } else {
      tu = (tu ?? '') + c;
    }
  }
  if (nhay) return null;
  dongTu();
  return doan.filter((d) => d.length);
}

const GIT_CHUNG_CO_GIA_TRI = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);
const COMMIT_DAI_CO_GIA_TRI = new Set(['--message', '--file', '--reuse-message', '--reedit-message', '--fixup', '--squash', '--author', '--date', '--template', '--cleanup', '--trailer', '--pathspec-from-file']);
const COMMIT_NGAN_CO_GIA_TRI = 'mFCct'; // the value is the rest of the cluster, or the next word
const COMMIT_NGAN_GIA_TRI_DINH = 'Su'; // an optional value, only when attached

/**
 * True when a `git commit` carries the short flag -n (= --no-verify). Read word by word, so that neither a later command on the
 * same line (`git commit -m x ; tail -n 5`, debt 20) nor the text of the message counts, while a quoted flag (`"-n"`), git's
 * global options (`git -C . commit -n`) and a command wrapped in one word (`bash -c "git commit -n"`) still do.
 */
function commitBoQuaHook(lenh, sau = 0) {
  const doan = tachTu(lenh);
  if (!doan) return /\bgit\s+commit\b[^\n]*\s-[a-zA-Z]*n[a-zA-Z]*\b/.test(lenh);
  for (const tu of doan) {
    const g = tu.findIndex((x) => /(?:^|[\\/])git(?:\.exe)?$/i.test(x));
    let i = g + 1;
    if (g >= 0) while (i < tu.length && tu[i].startsWith('-')) i += GIT_CHUNG_CO_GIA_TRI.has(tu[i]) ? 2 : 1;
    if (g < 0 || tu[i] !== 'commit') {
      // Not a git commit itself: a word that holds a whole command line is read as one
      if (sau < 2 && tu.some((x) => /\s/.test(x) && /\bgit\b[\s\S]*\bcommit\b/.test(x) && commitBoQuaHook(x, sau + 1))) return true;
      continue;
    }
    for (let j = i + 1; j < tu.length; j++) {
      const x = tu[j];
      if (x === '--') break; // only paths follow
      if (COMMIT_DAI_CO_GIA_TRI.has(x)) j++;
      if (x.startsWith('--') || !/^-[a-zA-Z]/.test(x)) continue;
      const chu = [...x.slice(1)];
      const k = chu.findIndex((c) => COMMIT_NGAN_CO_GIA_TRI.includes(c) || COMMIT_NGAN_GIA_TRI_DINH.includes(c));
      if ((k < 0 ? chu : chu.slice(0, k)).includes('n')) return true;
      if (k === chu.length - 1 && COMMIT_NGAN_CO_GIA_TRI.includes(chu[k])) j++;
    }
  }
  return false;
}

function heredocKhongNhay(lenh) {
  const m = lenh.match(/<<-?\s*([A-Za-z_]\w*)\s*\n([\s\S]*)/);
  return Boolean(m && /[\\$`]/.test(m[2]));
}

export const LUAT = [
  {
    ma: 'push-ep',
    kiem: (l) => /\bgit\s+push\b/.test(l) && /\s(?:--force(?:-with-lease)?|-f)\b/.test(l),
    ly_do: t('hooks', 'chanLenh.pushEp.reason'),
    cach_lam: t('hooks', 'chanLenh.pushEp.fix', ask),
  },
  {
    ma: 'bo-qua-cong-kiem',
    kiem: (l) => /\bgit\b[^\n]*\s--no-verify\b/.test(l) || commitBoQuaHook(l) || /core\.hooksPath(?:=|\s+[^\s|;&])/.test(l),
    ly_do: t('hooks', 'chanLenh.boQuaCongKiem.reason'),
    cach_lam: t('hooks', 'chanLenh.boQuaCongKiem.fix'),
  },
  {
    ma: 'xoa-thay-doi',
    kiem: (l) => /\bgit\s+(?:reset\s+--hard|clean\s+-[a-zA-Z]*f|checkout\s+--\s+\.(?:\s|$)|restore\s+(?:--staged\s+)?\.(?:\s|$)|stash\s+(?:drop|clear))/.test(l),
    ly_do: t('hooks', 'chanLenh.xoaThayDoi.reason'),
    cach_lam: t('hooks', 'chanLenh.xoaThayDoi.fix', ask),
  },
  {
    ma: 'xoa-manh',
    kiem: xoaManhNgoaiVungTam,
    ly_do: t('hooks', 'chanLenh.xoaManh.reason'),
    cach_lam: t('hooks', 'chanLenh.xoaManh.fix', ask),
  },
  {
    ma: 'moi-truong-that',
    kiem: (l) => /\b(?:deploy|seed|migrate|db\s+push)\b/i.test(l) && /\b(?:prod|production)\b/i.test(l),
    ly_do: t('hooks', 'chanLenh.moiTruongThat.reason'),
    cach_lam: t('hooks', 'chanLenh.moiTruongThat.fix', ask),
  },
  {
    ma: 'cong-cu-phat-hanh',
    kiem: (l) => /\b(?:wrangler\s+(?:pages\s+)?deploy|supabase\s+db\s+push|firebase\s+deploy)\b/i.test(l) || /\bvercel\b[^\n]*--prod\b/i.test(l) || /\bnetlify\s+deploy\b[^\n]*--prod\b/i.test(l),
    ly_do: t('hooks', 'chanLenh.congCuPhatHanh.reason'),
    cach_lam: t('hooks', 'chanLenh.congCuPhatHanh.fix', ask),
  },
  {
    ma: 'doc-bi-mat',
    kiem: (l) => /\.secrets\.env\b/.test(l) && (/\b(?:cat|type|more|less|head|tail|grep|rg|findstr|sed|awk|Get-Content|gc|Select-String)\b/i.test(l) || /<\s*\S*\.secrets\.env/.test(l)),
    ly_do: t('hooks', 'chanLenh.docBiMat.reason'),
    cach_lam: t('hooks', 'chanLenh.docBiMat.fix'),
  },
  {
    ma: 'ky-ten-nguoi',
    kiem: (l) => /\bAgent:\s*nguoi\b/i.test(l),
    ly_do: t('hooks', 'chanLenh.kyTenNguoi.reason'),
    cach_lam: t('hooks', 'chanLenh.kyTenNguoi.fix'),
  },
  {
    // The upgrade writes files only the PO may edit and signs its commit as the PO (core/khoi-tao/nang-cap.mjs refuses too,
    // by environment variable; this rule also covers an agent that clears that variable). --xem-truoc only reads.
    ma: 'nang-cap-chi-nguoi',
    // Only a segment that RUNS node (optionally after VAR=value): text that merely names the command (a commit message,
    // an echo) is not blocked
    kiem: (l) => chiaDoan(l).some((d) => /^(?:\w+=\S*\s+)*node(?:\.exe)?\s.*(?:chay\.mjs["']?\s+nang-cap\b|nang-cap\.mjs\b)/.test(d) && !/\s--xem-truoc\b/.test(d)),
    ly_do: t('hooks', 'chanLenh.nangCap.reason'),
    cach_lam: t('hooks', 'chanLenh.nangCap.fix'),
  },
  {
    // The lowering log of autonomy (core/dieu-phoi/ha-muc.mjs): only the PO lifts a lowered aspect, by deleting its line.
    // Reading the file, staging or committing it stays allowed; the harness itself appends to it from node.
    ma: 'ha-muc-chi-nguoi',
    kiem: (l) =>
      chiaDoan(l).some(
        (d) =>
          /tu-chu-ha\.jsonl/.test(d) &&
          (/^(?:\w+=\S*\s+)*(?:sudo\s+)?(?:rm|del|erase|rmdir|rd|mv|move|ren|rename|truncate|shred|unlink|Remove-Item|ri|Move-Item|Clear-Content|Set-Content|Out-File)\b/i.test(d) ||
            /\bgit\s+(?:-C\s+\S+\s+)?(?:rm|mv|checkout|restore|reset)\b/.test(d) ||
            /(?:^|[^>0-9&])>(?!>)\s*["']?[^\s"']*tu-chu-ha\.jsonl/.test(d) ||
            /\bsed\b.*\s-[a-zA-Z]*i/.test(d)),
      ),
    ly_do: t('hooks', 'chanLenh.haMuc.reason'),
    cach_lam: t('hooks', 'chanLenh.haMuc.fix'),
  },
  {
    ma: 'cho-phep-nen',
    kiem: (l) => /\bHARNESS_CHO_PHEP_NEN\b/.test(l),
    ly_do: t('hooks', 'chanLenh.choPhepNen.reason'),
    cach_lam: t('hooks', 'chanLenh.choPhepNen.fix'),
  },
  {
    ma: 'nuot-exit-code',
    kiem: (l) => /gate\.mjs[^\n|&;]*\|(?!\|)/.test(l) && !/pipefail/.test(l),
    ly_do: t('hooks', 'chanLenh.nuotExitCode.reason'),
    cach_lam: t('hooks', 'chanLenh.nuotExitCode.fix'),
  },
  {
    ma: 'sed-i',
    tat_duoc: true,
    kiem: (l) => /\bsed\s+(?:-[a-zA-Z]*i\b|--in-place\b)/.test(l),
    ly_do: t('hooks', 'chanLenh.sedI.reason'),
    cach_lam: t('hooks', 'chanLenh.sedI.fix'),
  },
  {
    ma: 'node-e-gach-cheo',
    tat_duoc: true,
    kiem: (l) => /\bnode\s+(?:-e|--eval|-p|--print)\s/.test(l) && l.includes('\\'),
    ly_do: t('hooks', 'chanLenh.nodeEGachCheo.reason'),
    cach_lam: t('hooks', 'chanLenh.nodeEGachCheo.fix'),
  },
  {
    ma: 'heredoc-khong-nhay',
    tat_duoc: true,
    kiem: heredocKhongNhay,
    ly_do: t('hooks', 'chanLenh.heredocKhongNhay.reason'),
    cach_lam: t('hooks', 'chanLenh.heredocKhongNhay.fix'),
  },
];

/**
 * Decision for one FILE EDIT (Edit, Write, MultiEdit, NotebookEdit tools). duongDan is relative to the project directory.
 * Gap found in stage 3: the hook only watched shell commands, so editing .git/config with a file-edit tool could disable the gate.
 */
export function phanXuTep(duongDan, cauHinh = {}) {
  const p = String(duongDan).replace(/\\/g, '/');
  if (/(^|\/)\.git\/(config|hooks\/)/i.test(p) || /(^|\/)\.git\/config$/i.test(p)) {
    return {
      chan: true,
      luat: 'sua-cau-hinh-git',
      ly_do: t('hooks', 'chanLenh.suaCauHinhGit.reason'),
      cach_lam: t('hooks', 'chanLenh.suaCauHinhGit.fix', ask),
    };
  }
  // Always, with or without a permissions table: an agent that could edit this log could lift its own lowered autonomy
  if (/(^|\/)\.harness\/tu-chu-ha\.jsonl$/i.test(p)) {
    return { chan: true, luat: 'ha-muc-chi-nguoi', ly_do: t('hooks', 'chanLenh.haMuc.reason'), cach_lam: t('hooks', 'chanLenh.haMuc.fix') };
  }
  if (cauHinh.quyen_sua && /(^|\/)(\.githooks\/|\.harness\/config\.json$|\.claude\/settings[^/]*\.json$)/i.test(p)) {
    return {
      chan: true,
      luat: 'vung-chi-nguoi',
      ly_do: t('hooks', 'chanLenh.vungChiNguoi.reason'),
      cach_lam: t('hooks', 'chanLenh.vungChiNguoi.fix'),
    };
  }
  return { chan: false };
}

/** The harness roles: the plugin names them harness:<role>. */
export const VAI_HARNESS = ['pm', 'ba', 'architect', 'dev', 'qa', 'reviewer', 'retro'];

/**
 * Decision for one call of Claude Code's subagent tool (Agent, formerly Task). loai: its subagent_type.
 * Gap found in mascot-ai on 03/12/2026: the orchestrator session called harness:dev as a subagent instead of running the role
 * through the runner, so there was no terminal tab for the PO to watch, no agent-bat-dau / agent-xong event, no cost line, and
 * L-0018 (QA opens every evidence image again) measured nothing. Other subagent types (Explore, general-purpose…) stay allowed.
 */
export function phanXuAgent(loai) {
  const m = String(loai ?? '').match(/^harness:([\w-]+)$/i);
  if (!m || !VAI_HARNESS.includes(m[1].toLowerCase())) return { chan: false };
  const vai = m[1].toLowerCase();
  return {
    chan: true,
    luat: 'agent-qua-runner',
    ly_do: t('hooks', 'chanLenh.agentQuaRunner.reason', { type: loai }),
    cach_lam: t('hooks', 'chanLenh.agentQuaRunner.fix', { role: vai }),
  };
}

/**
 * The commit message file passed via -F / --file (if any), resolved against the working directory and git's -C flag.
 * Gap found in stage 4: the hook only read the command line, so writing "Agent: nguoi" into a file and committing with -F got around it.
 */
export function tepThongDiepCommit(lenh, cwd) {
  const l = String(lenh);
  if (!/\bgit\b[^\n]*\bcommit\b/.test(l)) return null;
  const m = l.match(/\bcommit\b[^\n]*?(?:\s-[a-zA-Z]*F\s*|\s--file[=\s]+)(?:"([^"]+)"|'([^']+)'|(\S+))/);
  if (!m) return null;
  const tep = m[1] ?? m[2] ?? m[3];
  const c = l.match(/\bgit\s+-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  const thuMuc = c ? resolve(cwd, c[1] ?? c[2] ?? c[3]) : cwd;
  return resolve(thuMuc, tep);
}

/** Decision for one command. Returns { chan: false } or { chan: true, luat, ly_do, cach_lam }. */
export function phanXu(lenh, cauHinh = {}, { cwd = process.cwd(), docTep = (p) => readFileSync(p, 'utf8') } = {}) {
  const tat = new Set(cauHinh.chan_lenh_tat ?? []);
  for (const luat of LUAT) {
    if (luat.tat_duoc && tat.has(luat.ma)) continue;
    if (luat.kiem(String(lenh))) return { chan: true, luat: luat.ma, ly_do: luat.ly_do, cach_lam: luat.cach_lam };
  }
  // Also read the commit message file: the "agent does not sign as the PO" rule must apply to its content too.
  const tep = tepThongDiepCommit(lenh, cwd);
  if (tep) {
    let noiDung = '';
    try {
      noiDung = docTep(tep);
    } catch {
      /* cannot read it: let git report the error itself */
    }
    const kyNguoi = LUAT.find((x) => x.ma === 'ky-ten-nguoi');
    // Match the way K8 reads signatures: "Agent: nguoi" alone on its own line. A sentence that mentions that string mid-line
    // (for example describing the gap in a commit message) is not a signature (a false positive hit right when committing the fix).
    if (/^Agent:\s*nguoi\s*$/im.test(noiDung)) {
      return { chan: true, luat: 'ky-ten-nguoi', ly_do: t('hooks', 'chanLenh.inMessageFile', { reason: kyNguoi.ly_do, file: tep }), cach_lam: kyNguoi.cach_lam };
    }
  }
  return { chan: false };
}

async function main() {
  let duLieu = '';
  for await (const manh of process.stdin) duLieu += manh;
  let suKien;
  try {
    suKien = JSON.parse(duLieu || '{}');
  } catch {
    process.exit(0); // Cannot parse the event: do not block; the hook must never break the session.
  }
  const gocDuAn = process.env.CLAUDE_PROJECT_DIR || suKien?.cwd || process.cwd();
  let cauHinh = {};
  try {
    cauHinh = JSON.parse(readFileSync(join(gocDuAn, '.harness', 'config.json'), 'utf8'));
  } catch {
    /* no config: use defaults */
  }
  const lenh = suKien?.tool_input?.command;
  const tep = suKien?.tool_input?.file_path ?? suKien?.tool_input?.notebook_path;
  const loaiAgent = suKien?.tool_input?.subagent_type;
  let r;
  if (['Agent', 'Task'].includes(suKien?.tool_name) && typeof loaiAgent === 'string') r = phanXuAgent(loaiAgent);
  else if (typeof lenh === 'string') r = phanXu(lenh, cauHinh, { cwd: suKien?.cwd || gocDuAn });
  else if (typeof tep === 'string') r = phanXuTep(relative(gocDuAn, resolve(gocDuAn, tep)), cauHinh);
  else process.exit(0);
  if (!r.chan) process.exit(0);
  process.stderr.write(`[harness] ${t('hooks', 'chanLenh.blocked', { rule: r.luat, reason: r.ly_do, fix: r.cach_lam })}\n`);
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
