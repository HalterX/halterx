// Test of the progress-block command (C6-2): reads work item status and the cost log, replaces exactly the generated block,
// never touches the human-written part.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAT_DAU, KET_THUC, agentDangDo, sinhKhoi, thayKhoi } from './tien-do.mjs';
import { capNhatBuoc, ghiSuKien, taoViec } from './viec.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const TIEN_DO_JS = join(dirname(fileURLToPath(import.meta.url)), 'tien-do.mjs');
const VIEC_JS = join(dirname(fileURLToPath(import.meta.url)), 'viec.mjs');

function voiDuAn(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-tien-do-'));
  try {
    taoViec(goc, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix the save button', dieuKien: 'tests green' });
    capNhatBuoc(goc, 'VIEC-001', { ten: 'y-tuong', trangThai: 'xong', ghiChu: 'YC-009' });
    capNhatBuoc(goc, 'VIEC-001', { ten: 'xay', trangThai: 'dang-lam', ghiChu: 'slice 1a | in progress' });
    return fn(goc);
  } finally {
    xoaThuMucTam(goc);
  }
}

function chiPhi(goc, dong) {
  mkdirSync(join(goc, '.harness'), { recursive: true });
  appendFileSync(join(goc, '.harness', 'chi-phi.jsonl'), `${JSON.stringify(dong)}\n`);
}

const LUC = new Date('2026-11-29T02:00:00Z');

test('the block has the steps, the next step, the cost and the latest run of each agent (with commits from agent-xong)', () => {
  voiDuAn((goc) => {
    chiPhi(goc, { thoi_diem: '2026-11-29T01:00:00Z', ma_viec: 'VIEC-001', agent: 'dev', chi_phi_usd: 1.5, ket_thuc: 'success', nhat_ky: 'nk/dev-1.jsonl' });
    chiPhi(goc, { thoi_diem: '2026-11-29T01:30:00Z', ma_viec: 'VIEC-001', agent: 'dev', chi_phi_usd: 2, ket_thuc: 'success', nhat_ky: 'nk/dev-2.jsonl' });
    chiPhi(goc, { thoi_diem: '2026-11-29T01:40:00Z', ma_viec: 'VIEC-999', agent: 'qa', chi_phi_usd: 9, ket_thuc: 'success', nhat_ky: 'nk/khac.jsonl' });
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-xong', agent: 'dev', ok: true, nhat_ky: 'nk/dev-2.jsonl', commit_moi: ['abc1234 Fix the save button'], tom_tat: 'Dev report | done' });
    const khoi = sinhKhoi(goc, { bayGio: LUC });
    assert.ok(khoi.startsWith(BAT_DAU) && khoi.endsWith(KET_THUC));
    assert.match(khoi, /### VIEC-001 · Fix the save button · lane sua-loi/);
    assert.match(khoi, /✓ Idea and scope \(pm\): YC-009/);
    assert.match(khoi, /▶ Build slice by slice \(dev\): slice 1a \| in progress/);
    assert.match(khoi, /\*\*Next:\*\* Build slice by slice, assigned to dev\./);
    // Only the cost of this work item counts
    assert.match(khoi, /\*\*Cost:\*\* 3\.50 USD over 2 agent call\(s\)\./);
    // dev's latest run is the second one, with commit and summary; a | in a table cell is escaped
    const hang = khoi.split('\n').filter((d) => d.startsWith('| dev |'));
    assert.equal(hang.length, 1);
    assert.match(hang[0], /2\.00 USD \| abc1234 \| Dev report \\\| done \|$/);
  });
});

test('an old run without agent-xong still shows from the cost log, marked "(not recorded)"', () => {
  voiDuAn((goc) => {
    chiPhi(goc, { thoi_diem: '2026-11-28T10:00:00Z', ma_viec: 'VIEC-001', agent: 'reviewer', chi_phi_usd: 5.19, ket_thuc: 'success', nhat_ky: 'nk/r.jsonl' });
    assert.match(sinhKhoi(goc, { bayGio: LUC }), /\| reviewer \| .* \| success \| 5\.19 USD \| \(not recorded\) \| \(not recorded\) \|/);
  });
});

test('an unhandled question: the block says STOP, waiting for the PO, with the question text', () => {
  voiDuAn((goc) => {
    ghiSuKien(goc, 'VIEC-001', { loai: 'cau-hoi', noi_dung: 'Keep the draft or ask again?', thu_nghiem_duoc: false });
    const khoi = sinhKhoi(goc, { bayGio: LUC });
    assert.match(khoi, /\*\*Next: STOP, waiting for the PO\*\* \(step xay\)/);
    assert.match(khoi, /\(1\) Needs a product decision.*Keep the draft or ask again\?/);
    assert.match(khoi, /cau-hoi: Keep the draft or ask again\?/);
  });
});

test('agent-bat-dau without agent-xong: reports the agent as running or interrupted; once agent-xong exists, it stops reporting', () => {
  voiDuAn((goc) => {
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-bat-dau', agent: 'qa', nhat_ky: 'nk/qa-1.jsonl' });
    const khoi = sinhKhoi(goc, { bayGio: LUC });
    assert.match(khoi, /Agents running or interrupted midway/);
    assert.match(khoi, /- qa, started .*`nk\/qa-1\.jsonl`/);
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-xong', agent: 'qa', ok: true, nhat_ky: 'nk/qa-1.jsonl' });
    assert.equal(agentDangDo(JSON.parse(readFileSync(join(goc, '.harness', 'viec', 'VIEC-001', 'trang-thai.json'), 'utf8'))).length, 0);
    assert.doesNotMatch(sinhKhoi(goc, { bayGio: LUC }), /Agents running/);
  });
});

test('agentDangDo pairs start and finish per run: an interrupted resumed session (same key) is still reported; tiep warns on stderr', () => {
  voiDuAn((goc) => {
    // Run 1 of session p1 finished; the resumed run of p1 (same log key) was interrupted midway
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-bat-dau', agent: 'qa', nhat_ky: 'phien:p1', ma_phien: 'p1' });
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-xong', agent: 'qa', ok: true, nhat_ky: 'phien:p1', ma_phien: 'p1' });
    ghiSuKien(goc, 'VIEC-001', { loai: 'agent-bat-dau', agent: 'qa', nhat_ky: 'phien:p1', ma_phien: 'p1' });
    const viec = JSON.parse(readFileSync(join(goc, '.harness', 'viec', 'VIEC-001', 'trang-thai.json'), 'utf8'));
    const dangDo = agentDangDo(viec);
    assert.equal(dangDo.length, 1);
    assert.equal(dangDo[0].ma_phien, 'p1');
    // tiep: warning on stderr with how to resume; stdout is still only the next step (JSON) for the PM to read
    const r = spawnSync(process.execPath, [VIEC_JS, 'tiep', '--goc', goc, '--ma', 'VIEC-001'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /NOTE: qa started at .* and has no agent-xong: still running, or interrupted midway.*--noi-tiep p1/);
    assert.equal(JSON.parse(r.stdout).ten, 'xay');
  });
});

test('tiep reminds to declare the test command when the project has unit tests but lenh.test, lenh.test_nhanh are empty (debt 4, ghi-chu PH-07)', () => {
  voiDuAn((goc) => {
    execFileSync('git', ['-C', goc, 'init', '-q']);
    mkdirSync(join(goc, 'tests', 'don-vi'), { recursive: true });
    writeFileSync(join(goc, 'tests', 'don-vi', 'luu-tru.test.mjs'), '');
    const tiep = () => spawnSync(process.execPath, [VIEC_JS, 'tiep', '--goc', goc, '--ma', 'VIEC-001'], { encoding: 'utf8' });
    writeFileSync(join(goc, '.harness', 'config.json'), JSON.stringify({ lenh: { test: '', test_nhanh: '' } }));
    let r = tiep();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /NOTE: the project already has unit tests \(1 test file\(s\), e\.g\. tests\/don-vi\/luu-tru\.test\.mjs\) but has not declared lenh\.test, lenh\.test_nhanh/);
    assert.equal(JSON.parse(r.stdout).ten, 'xay');
    // Once both are declared the reminder stops
    writeFileSync(join(goc, '.harness', 'config.json'), JSON.stringify({ lenh: { test: 'npm test', test_nhanh: 'npm test' } }));
    r = tiep();
    assert.doesNotMatch(r.stderr, /has not declared/);
  });
});

test('thayKhoi: replaces exactly the block, keeps the human-written part byte for byte, running again changes nothing more', () => {
  const nguoiViet = '# Progress\n\nUpdated by hand.\n\n## Open issues\n- PH-46 | do not forget\n';
  const lan1 = thayKhoi(nguoiViet, `${BAT_DAU}\nA\n${KET_THUC}`);
  assert.equal(lan1, `# Progress\n\n${BAT_DAU}\nA\n${KET_THUC}\n\nUpdated by hand.\n\n## Open issues\n- PH-46 | do not forget\n`);
  const lan2 = thayKhoi(lan1, `${BAT_DAU}\nB\n${KET_THUC}`);
  assert.equal(lan2, lan1.replace('\nA\n', '\nB\n'));
  assert.equal(thayKhoi(lan2, `${BAT_DAU}\nB\n${KET_THUC}`), lan2);
  // No level-1 heading: put it at the top of the file
  assert.ok(thayKhoi('plain text\n', `${BAT_DAU}\nC\n${KET_THUC}`).startsWith(BAT_DAU));
  // Unpaired block markers are an error, no guessing
  assert.throws(() => thayKhoi(`# T\n${BAT_DAU}\norphan\n`, `${BAT_DAU}\nD\n${KET_THUC}`), /not paired/);
});

test('command line --ghi: creates the block in the progress file, keeps the human-written part, only counts the chosen work item', () => {
  voiDuAn((goc) => {
    const tep = join(goc, 'tien-do.md');
    writeFileSync(tep, '# Progress\n\n## Pitfalls\n- keep this line as is\n');
    const r = spawnSync(process.execPath, [TIEN_DO_JS, '--goc', goc, '--ma', 'VIEC-001', '--ghi', tep], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const noiDung = readFileSync(tep, 'utf8');
    assert.match(noiDung, /### VIEC-001 · Fix the save button/);
    assert.ok(noiDung.endsWith('## Pitfalls\n- keep this line as is\n'));
    assert.ok(!noiDung.includes('\r'));
    // An unknown work item code is an error, non-zero exit
    const loi = spawnSync(process.execPath, [TIEN_DO_JS, '--goc', goc, '--ma', 'VIEC-404'], { encoding: 'utf8' });
    assert.equal(loi.status, 1);
    assert.match(loi.stderr, /No work item VIEC-404/);
  });
});

test('a work item with every step done takes a single line (verdict, cost, report); passing --ma still prints it in full', () => {
  voiDuAn((goc) => {
    taoViec(goc, { ma: 'VIEC-002', lan: 'chinh-nho', tieuDe: 'Change button color', dieuKien: 'tests green' });
    const viec = JSON.parse(readFileSync(join(goc, '.harness', 'viec', 'VIEC-002', 'trang-thai.json'), 'utf8'));
    // The runner ran each agent of the lane (a step of an agent counts as done only then, C6-4)
    for (const agent of ['dev', 'qa', 'reviewer', 'retro']) ghiSuKien(goc, 'VIEC-002', { loai: 'agent-xong', agent, ok: true, nhat_ky: `nk/${agent}.jsonl` });
    for (const b of viec.cac_buoc) capNhatBuoc(goc, 'VIEC-002', { ten: b.ten, trangThai: 'xong', ghiChu: `long note of step ${b.ten}` });
    chiPhi(goc, { thoi_diem: '2026-11-29T01:00:00Z', ma_viec: 'VIEC-002', agent: 'dev', chi_phi_usd: 0.75, ket_thuc: 'success', nhat_ky: 'nk/d.jsonl' });
    writeFileSync(join(goc, '.harness', 'viec', 'VIEC-002', 'phieu.html'), '<p>report</p>');

    const khoi = sinhKhoi(goc, { bayGio: LUC });
    // The open work item (VIEC-001) is still printed in full
    assert.match(khoi, /### VIEC-001 · Fix the save button/);
    // The finished work item: one line, no steps and no agent table
    assert.doesNotMatch(khoi, /### VIEC-002/);
    assert.doesNotMatch(khoi, /long note of step/);
    const dong = khoi.split('\n').filter((d) => d.includes('VIEC-002'));
    assert.equal(dong.length, 1);
    assert.match(dong[0], /^- ✓ VIEC-002 · Change button color · lane chinh-nho · acceptance not recorded · 0\.75 USD over 1 agent call\(s\) · report `\.harness\/viec\/VIEC-002\/phieu\.html`$/);

    // Passing the code prints even a finished work item in full
    assert.match(sinhKhoi(goc, { ma: 'VIEC-002', bayGio: LUC }), /### VIEC-002 · Change button color[\s\S]*long note of step/);
  });
});

test('a very long step note is cut, so the generated block does not swell', () => {
  voiDuAn((goc) => {
    capNhatBuoc(goc, 'VIEC-001', { ten: 'y-tuong', trangThai: 'xong', ghiChu: 'x'.repeat(2000) });
    const dong = sinhKhoi(goc, { bayGio: LUC }).split('\n').find((d) => d.includes('Idea and scope'));
    assert.ok(dong.length < 360, `line length ${dong.length}`);
    assert.ok(dong.endsWith('…'));
  });
});

test('a project with no work items: the block is still generated and says there are none', () => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-tien-do-rong-'));
  try {
    assert.match(sinhKhoi(goc, { bayGio: LUC }), /_The project has no work items yet\._/);
  } finally {
    xoaThuMucTam(goc);
  }
});
