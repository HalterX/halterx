// Tests of the first progress file of a repo that already had work (spec C1-11, 03/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { taoDuAn } from './tao-du-an.mjs';
import { duAnMoi } from './tro-giup-test.mjs';
import { chupRepo } from './anh-chup-repo.mjs';
import { lapKeHoach } from './nang-cap.mjs';
import { taoViec } from '../dieu-phoi/viec.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

function voiTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-anh-chup-'));
  try {
    fn(goc);
  } finally {
    xoaThuMucTam(goc);
  }
}

function viet(dich, tep) {
  for (const [rel, noiDung] of Object.entries(tep)) {
    mkdirSync(join(dich, rel, '..'), { recursive: true });
    writeFileSync(join(dich, rel), noiDung);
  }
}

const gitTai = (dich) => (...a) => execFileSync('git', ['-C', dich, '-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', ...a], { encoding: 'utf8' }).trim();
const doc = (dich, rel) => readFileSync(join(dich, rel), 'utf8');

test('C1-11: adopting into a repo with a history writes a snapshot of it into the first progress file, and the archive points to the history in git', () => {
  voiTam((tam) => {
    const dich = join(tam, 'du-an');
    const git = gitTai(dich);
    viet(dich, { 'src/app.js': '1;\n', 'TODO.md': '- ship it\n', '.brain/session.json': '{}\n' });
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'First commit');
    // A subject with Markdown link and code syntax: written harmlessly (check K3 would follow a link)
    viet(dich, { 'src/b.js': '2;\n' });
    git('add', '-A');
    git('commit', '-q', '-m', 'Fix [the bug](missing.md) in `b.js`');
    git('checkout', '-q', '-b', 'tinh-nang-x');
    viet(dich, { 'src/x.js': '3;\n' });
    git('add', '-A');
    git('commit', '-q', '-m', 'Feature x, not merged');
    git('checkout', '-q', 'main');
    const head = git('rev-parse', '--short', 'HEAD');
    // Work in progress of the PO: counted, not committed by the install
    viet(dich, { 'src/dang-lam.js': '4;\n' });

    const kq = taoDuAn({ dich });
    assert.equal(kq.loiCommit, null, kq.loiCommit);
    const tienDo = doc(dich, 'docs/tien-do.md');
    assert.doesNotMatch(tienDo, /Just scaffolded/);
    for (const y of [
      /in a repo that already had work/,
      new RegExp(`2 commit\\(s\\) from \\d\\d/\\d\\d/\\d{4} to \\d\\d/\\d\\d/\\d{4}; branch \`main\` at \`${head}\``),
      new RegExp(`- \`${head}\` \\d\\d/\\d\\d/\\d{4} Fix \\[the bug\\] \\(missing\\.md\\) in 'b\\.js'`),
      /- `[0-9a-f]+` \d\d\/\d\d\/\d{4} First commit/,
      /Other branches with commits not in `main`: `tinh-nang-x` \(1 commit\(s\)\)/,
      /Uncommitted changes at that moment: 1 file\(s\)\./,
      /Progress notes the repo already had .*: `\.brain\/`, `TODO\.md`\./,
      /PM: read the repo snapshot/,
    ]) assert.match(tienDo, y);
    // No work item yet: no generated block
    assert.doesNotMatch(tienDo, /tien-do:may-sinh/);
    const luu = doc(dich, 'docs/tien-do-luu.md');
    assert.match(luu, new RegExp(`history before this file\\n- The repo already had 2 commit\\(s\\), from .* up to \`${head}\`\\. Read them with \`git log ${head}\``));
    // The install commit holds the progress files but not the PO's work in progress
    const trongCommit = git('show', '--name-only', '--format=', 'HEAD');
    assert.match(trongCommit, /docs\/tien-do\.md/);
    assert.doesNotMatch(trongCommit, /dang-lam\.js/);
  });
});

test('C1-11: an upgrade that creates a missing progress file fills it from the repo and the harness work items; a new project keeps the template', () => {
  voiTam((tam) => {
    const dich = join(tam, 'du-an');
    duAnMoi(dich);
    assert.match(doc(dich, 'docs/tien-do.md'), /Just scaffolded/);
    // Like mascot-ai: work items, but the progress files were never written (the gate would refuse to commit their removal)
    taoViec(dich, { ma: 'VIEC-001', lan: 'sua-loi', tieuDe: 'Fix the button', dieuKien: 'AC-01 Pass' });
    rmSync(join(dich, 'docs', 'tien-do.md'));
    rmSync(join(dich, 'docs', 'tien-do-luu.md'));
    const ke = lapKeHoach(dich);
    const tienDo = ke.find((m) => m.rel === 'docs/tien-do.md');
    assert.equal(tienDo.viec, 'tao');
    assert.match(tienDo.moi, /<!-- tien-do:may-sinh:bat-dau[\s\S]*VIEC-001 · Fix the button[\s\S]*tien-do:may-sinh:ket-thuc -->/);
    assert.match(tienDo.moi, /in a repo that already had work[\s\S]*1 commit\(s\)[\s\S]*Uncommitted changes at that moment: \d+ file\(s\)/);
    assert.match(ke.find((m) => m.rel === 'docs/tien-do-luu.md').moi, /history before this file/);
  });
});

test('C1-11: the command prints the summary of a repo whose progress file already exists, and writes nothing', () => {
  voiTam((tam) => {
    const dich = join(tam, 'du-an');
    duAnMoi(dich);
    const git = gitTai(dich);
    viet(dich, { 'src/a.js': '1;\n' });
    git('add', '-A');
    git('commit', '-q', '-m', 'Add a.js', '-m', 'Agent: nguoi');
    const head = git('rev-parse', '--short', 'HEAD');
    const truoc = git('status', '--porcelain');
    const TEP = join(import.meta.dirname, 'anh-chup-repo.mjs');
    const ra = execFileSync(process.execPath, [TEP, '--goc', dich], { encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } });
    assert.match(ra, /^Summary of the repo state of .*du-an on \d\d\/\d\d\/\d{4}/);
    assert.match(ra, new RegExp(`2 commit\\(s\\) from .*; branch \`[\\w-]+\` at \`${head}\``));
    assert.match(ra, new RegExp(`- \`${head}\` \\d\\d/\\d\\d/\\d{4} Add a\\.js`));
    assert.match(ra, /PM: use it to rewrite the "Where we are" section/);
    // Default folder: the current one
    assert.equal(execFileSync(process.execPath, [TEP], { cwd: dich, encoding: 'utf8', env: { ...process.env, HALTER_LANG: 'en' } }), ra);
    assert.equal(git('status', '--porcelain'), truoc);
    // A folder that does not exist: exit code 2
    assert.throws(() => execFileSync(process.execPath, [TEP, '--goc', join(tam, 'khong-co')], { stdio: 'pipe' }), (e) => e.status === 2);
  });
});

test('C1-11: a folder without a .git of its own inside another repo does not report that repo\'s history', () => {
  voiTam((tam) => {
    const cha = join(tam, 'cha');
    viet(cha, { 'a.txt': 'a\n', 'con/app.js': '1;\n', 'con/CHANGELOG.md': '# Changes\n' });
    const git = gitTai(cha);
    git('init', '-q');
    git('add', '-A');
    git('commit', '-q', '-m', 'Parent');
    const anh = chupRepo(join(cha, 'con'));
    assert.equal(anh.coCommit, false);
    assert.equal(anh.chuaCommit, 0);
    assert.deepEqual(anh.tepTienDo, ['CHANGELOG.md']);
  });
});
