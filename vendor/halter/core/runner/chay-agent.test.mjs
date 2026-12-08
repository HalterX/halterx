// Tests for the runner (spec C3-3): every call has its cost recorded; with a ceiling it stops when the ceiling is hit.
// Uses the fake claude-gia.mjs, so no real cost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chayAgent, thieuHookChanLenh } from './chay-agent.mjs';
import { docViec, taoViec } from '../dieu-phoi/viec.mjs';
import { kiemTuDung } from '../dieu-phoi/tu-dung.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const CLAUDE_GIA = join(dirname(fileURLToPath(import.meta.url)), 'test-stubs', 'claude-gia.mjs');

function voiThuMucTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-runner-'));
  try {
    return fn(goc);
  } finally {
    xoaThuMucTam(goc); // Windows: files may still be held open
  }
}

function docChiPhi(goc) {
  return readFileSync(join(goc, '.harness', 'chi-phi.jsonl'), 'utf8').trim().split('\n').map((d) => JSON.parse(d));
}

function chay(goc, cheDo, them = {}) {
  process.env.HARNESS_GIA_CHE_DO = cheDo;
  try {
    return chayAgent({ goc, maViec: 'MVP-001', agent: 'dev', prompt: 'write an add function', claudeBin: CLAUDE_GIA, ...them });
  } finally {
    delete process.env.HARNESS_GIA_CHE_DO;
  }
}

test('a successful call has its cost recorded with the work item id and agent name', () => {
  voiThuMucTam((goc) => {
    const { ok, ketQua } = chay(goc, 'thanh-cong');
    assert.equal(ok, true);
    assert.match(ketQua.result, /agent=dev/);
    const [dong] = docChiPhi(goc);
    assert.equal(dong.ma_viec, 'MVP-001');
    assert.equal(dong.agent, 'dev');
    assert.equal(dong.chi_phi_usd, 0.0123);
    assert.equal(dong.ket_thuc, 'success');
    assert.equal(dong.tran_usd, null);
  });
});

test('loads the right plugin agent definition, no-prompt permission mode, git push forbidden', () => {
  voiThuMucTam((goc) => {
    const { ketQua } = chay(goc, 'thanh-cong');
    assert.match(ketQua.result, /--plugin-dir \S+plugin --agent harness:dev/);
    assert.match(ketQua.result, /--permission-mode dontAsk/);
    assert.match(ketQua.result, /--disallowedTools Bash\(git push:\*\)/);
    // The hook recording opened images is always attached (L-0018 hard rule), even with the mailbox off
    const caiDat = (kq) => JSON.parse(/--settings (\{.*?\}) --allowedTools/.exec(kq.result)[1]);
    const post = caiDat(ketQua).hooks.PostToolUse;
    assert.match(JSON.stringify(post), /hop-thu\.mjs/);
    assert.ok(post.some((h) => h.matcher === 'Read' && /ghi-anh-da-xem\.mjs/.test(h.hooks[0].command)));
    const { ketQua: khongHopThu } = chay(goc, 'thanh-cong', { hopThu: false });
    const post2 = caiDat(khongHopThu).hooks.PostToolUse;
    assert.equal(post2.length, 1);
    assert.equal(post2[0].matcher, 'Read');
    // The agent is told its tool limits up front so it does not give up when one command is refused
    assert.match(ketQua.result, /--append-system-prompt TOOL LIMITS[\s\S]*STARTS with one of: node, npm, npx, git/);
    assert.equal(docChiPhi(goc)[0].nap_dinh_nghia, true);
    // An agent without a definition is not falsely loaded
    const { ketQua: kq2 } = chay(goc, 'thanh-cong', { agent: 'khong-co' });
    assert.doesNotMatch(kq2.result, /--agent/);
  });
});

test('D13-style project not linked on this machine (no command-blocking hook): the runner refuses to run the agent and does not call claude', () => {
  voiThuMucTam((goc) => {
    mkdirSync(join(goc, '.harness'), { recursive: true });
    writeFileSync(join(goc, '.harness', 'chay.mjs'), '');
    assert.throws(() => chay(goc, 'thanh-cong'), /not linked to the Halter harness on this machine[\s\S]*tao-du-an\.mjs/);
    assert.equal(existsSync(join(goc, '.harness', 'chi-phi.jsonl')), false);
    // Once linked (command-blocking hook in settings.local.json) it runs normally
    mkdirSync(join(goc, '.claude'));
    writeFileSync(join(goc, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'node "D:/x/codeX/core/hooks/chan-lenh.mjs"' }] }] } }));
    assert.equal(thieuHookChanLenh(goc), null);
    chay(goc, 'thanh-cong');
    assert.equal(docChiPhi(goc).length, 1);
  });
  // Not a D13-style project (old project, the test's temp directory): not required
  voiThuMucTam((goc) => assert.equal(thieuHookChanLenh(goc), null));
});

test('a crashed call is still recorded, nothing is lost', () => {
  voiThuMucTam((goc) => {
    const { ok } = chay(goc, 'sap');
    assert.equal(ok, false);
    const [dong] = docChiPhi(goc);
    assert.equal(dong.ket_thuc, 'khong-doc-duoc-ket-qua');
    assert.equal(dong.exit, 1);
    assert.equal(dong.chi_phi_usd, null);
  });
});

test('no ceiling by default (D10): an expensive run still counts as done', () => {
  voiThuMucTam((goc) => {
    const { ok } = chay(goc, 'ton-nhieu');
    assert.equal(ok, true);
    assert.equal(docChiPhi(goc)[0].ly_do_dung, null);
  });
});

test('with a ceiling set, hitting it is marked as stopped', () => {
  voiThuMucTam((goc) => {
    const { ok } = chay(goc, 'ton-nhieu', { tranUsd: 5 });
    assert.equal(ok, false);
    assert.equal(docChiPhi(goc)[0].ly_do_dung, 'cham-tran');
  });
});

function docNhatKy(goc, rel) {
  return readFileSync(join(goc, rel), 'utf8').trim().split('\n').map((d) => JSON.parse(d));
}

test('live log: one file per run, with a first line, the agent events and an end line; cannot be committed', () => {
  voiThuMucTam((goc) => {
    const { banGhi } = chay(goc, 'thanh-cong');
    assert.match(banGhi.nhat_ky, /^\.harness\/nhat-ky-agent\/\d{8}-\d{6}-MVP-001-dev\.jsonl$/);
    const dong = docNhatKy(goc, banGhi.nhat_ky);
    assert.equal(dong[0].type, 'harness_bat_dau');
    assert.equal(dong[0].agent, 'dev');
    assert.equal(dong[0].ma_viec, 'MVP-001');
    assert.equal(dong[0].pid_runner, process.pid);
    assert.deepEqual(dong.slice(1, -1).map((d) => d.type), ['system', 'assistant', 'user', 'result']);
    assert.equal(dong.at(-1).type, 'harness_ket_thuc');
    assert.equal(dong.at(-1).exit, 0);
    assert.match(readFileSync(join(goc, '.harness', 'nhat-ky-agent', '.gitignore'), 'utf8'), /^\*$/m);
    // stream-json requires --verbose (claude -p insists)
    assert.match(dong.at(-2).result, /--output-format stream-json --verbose/);
  });
});

test('agent crashes midway: the log keeps the events so far and the last error, the cost is still recorded', () => {
  voiThuMucTam((goc) => {
    const { banGhi } = chay(goc, 'sap');
    const dong = docNhatKy(goc, banGhi.nhat_ky);
    assert.ok(dong.some((d) => d.type === 'assistant'));
    assert.ok(!dong.some((d) => d.type === 'result'));
    assert.equal(dong.at(-1).exit, 1);
    assert.match(dong.at(-1).stderr_cuoi, /loi gia lap/);
  });
});

test('several calls in a row go into the same cost log', () => {
  voiThuMucTam((goc) => {
    chay(goc, 'thanh-cong');
    chay(goc, 'sap');
    const [a, b] = docChiPhi(goc);
    assert.equal(docChiPhi(goc).length, 2);
    // Two back-to-back runs (possibly within the same second) get two separate log files
    assert.notEqual(a.nhat_ky, b.nhat_ky);
    assert.ok(docNhatKy(goc, a.nhat_ky).some((d) => d.type === 'result'));
  });
});

// C6-2: the runner itself records agent-bat-dau and agent-xong in the work item status, so the trail survives losing the orchestrator session
function taoViecTam(goc, ma = 'MVP-001') {
  taoViec(goc, { ma, lan: 'sua-loi', tieuDe: 'runner test', dieuKien: 'tests green' });
}

function suKienAgent(goc, ma = 'MVP-001') {
  return docViec(goc, ma).su_kien.filter((s) => s.loai.startsWith('agent-'));
}

test('with a work item status: records agent-bat-dau then agent-xong (cost, summary, log), also in nhat-ky.md', () => {
  voiThuMucTam((goc) => {
    taoViecTam(goc);
    const { banGhi } = chay(goc, 'thanh-cong');
    const [dau, xong, ...thua] = suKienAgent(goc);
    assert.equal(thua.length, 0);
    assert.equal(dau.loai, 'agent-bat-dau');
    assert.equal(dau.agent, 'dev');
    assert.equal(dau.nhat_ky, banGhi.nhat_ky);
    assert.equal(xong.loai, 'agent-xong');
    assert.equal(xong.ok, true);
    assert.equal(xong.ket_thuc, 'success');
    assert.equal(xong.chi_phi_usd, 0.0123);
    assert.equal(xong.nhat_ky, banGhi.nhat_ky);
    assert.match(xong.tom_tat, /^da nhan \d+ ky tu; agent=dev/);
    assert.ok(xong.tom_tat.length <= 400);
    assert.deepEqual(xong.commit_moi, []); // not a git repo
    const nhatKy = readFileSync(join(goc, '.harness', 'viec', 'MVP-001', 'nhat-ky.md'), 'utf8');
    assert.match(nhatKy, /Event agent-bat-dau/);
    assert.match(nhatKy, /Event agent-xong/);
    // These two event types only leave a trail, they do not trigger an auto-stop
    assert.deepEqual(kiemTuDung(docViec(goc, 'MVP-001')), []);
  });
});

test('agent creates a commit: agent-xong records the commit before, after and the list of new commits', () => {
  voiThuMucTam((goc) => {
    const git = (...a) => execFileSync('git', ['-C', goc, ...a], { encoding: 'utf8' }).trim();
    git('init', '-q');
    git('-c', 'user.name=gia', '-c', 'user.email=gia@vi-du.test', 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'root');
    taoViecTam(goc);
    const truoc = git('rev-parse', '--short', 'HEAD');
    chay(goc, 'commit');
    const xong = suKienAgent(goc).find((s) => s.loai === 'agent-xong');
    assert.equal(xong.commit_truoc, truoc);
    assert.equal(xong.commit_sau, git('rev-parse', '--short', 'HEAD'));
    assert.notEqual(xong.commit_sau, truoc);
    assert.equal(xong.commit_moi.length, 1);
    assert.match(xong.commit_moi[0], /^[0-9a-f]+ Add an add function$/);
  });
});

test('agent crashes: agent-xong is still recorded with ok false and the last error as the summary', () => {
  voiThuMucTam((goc) => {
    taoViecTam(goc);
    chay(goc, 'sap');
    const xong = suKienAgent(goc).find((s) => s.loai === 'agent-xong');
    assert.equal(xong.ok, false);
    assert.equal(xong.ket_thuc, 'khong-doc-duoc-ket-qua');
    assert.equal(xong.chi_phi_usd, null);
    assert.match(xong.tom_tat, /loi gia lap/);
  });
});

test('no work item status: the runner does not create a work item directory, and still records the cost', () => {
  voiThuMucTam((goc) => {
    const { ok } = chay(goc, 'thanh-cong');
    assert.equal(ok, true);
    assert.equal(existsSync(join(goc, '.harness', 'viec')), false);
    assert.equal(docChiPhi(goc).length, 1);
  });
});

test('broken work item status: the runner only warns, the run and the cost line are not lost', () => {
  voiThuMucTam((goc) => {
    taoViecTam(goc);
    writeFileSync(join(goc, '.harness', 'viec', 'MVP-001', 'trang-thai.json'), '{ broken');
    const { ok } = chay(goc, 'thanh-cong');
    assert.equal(ok, true);
    assert.equal(docChiPhi(goc).length, 1);
  });
});

// 29/11: the agent inherited the orchestrator session's variables (CLAUDE_CODE_CHILD_SESSION, …AGENT_TEAMS, …MESSAGING_TOKEN)
test('the agent environment is cleaned: it does not inherit the orchestrator session CLAUDE_CODE_* variables', () => {
  voiThuMucTam((goc) => {
    const cu = { child: process.env.CLAUDE_CODE_CHILD_SESSION, cc: process.env.CLAUDECODE };
    process.env.CLAUDE_CODE_CHILD_SESSION = '1';
    process.env.CLAUDECODE = '1';
    try {
      const { ketQua } = chay(goc, 'thanh-cong');
      assert.match(ketQua.result, /child=-; claudecode=-;/);
      assert.match(ketQua.result, /code_mode=0;/);
    } finally {
      if (cu.child === undefined) delete process.env.CLAUDE_CODE_CHILD_SESSION; else process.env.CLAUDE_CODE_CHILD_SESSION = cu.child;
      if (cu.cc === undefined) delete process.env.CLAUDECODE; else process.env.CLAUDECODE = cu.cc;
    }
  });
});

test('--code-mode: turns on the Code Mode variable, allows the REPL tool, records code_mode in the cost log', () => {
  voiThuMucTam((goc) => {
    const { ketQua, banGhi } = chay(goc, 'thanh-cong', { codeMode: true });
    assert.match(ketQua.result, /code_mode=1;/);
    assert.match(ketQua.result, /--allowedTools \S*,REPL\b/);
    assert.equal(banGhi.code_mode, true);
    assert.equal(docChiPhi(goc)[0].code_mode, true);
    // Off by default, and no REPL
    const { ketQua: kq2 } = chay(goc, 'thanh-cong');
    assert.doesNotMatch(kq2.result, /REPL/);
  });
});
