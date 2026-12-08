// Tests for K14 (duong-dan-may) on cases the break-test folders cannot hold: a project inside Halter's folder,
// paths with spaces, the Git Bash form, a path too short to search for, and Halter's own repo; plus the added lines of
// the context (ctx.dongThem) read from a real git repo with one "git diff -U0".
// This file is not in core/checks/: the gate loads every .mjs there as a check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tram, { cacDang, chuanHoa } from './checks/duong-dan-may.mjs';
import { taoNguCanh } from './lib/ngu-canh.mjs';

const GOC_HALTER = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** A break-test-like context: Halter's path comes from halter.local only, added lines are worked out from whole files. */
function ctxGia({ halter, goc = 'E:/du-an', thayDoi, laBeThu = true }) {
  const dongThem = [];
  for (const { tep, truoc, sau } of thayDoi) {
    if (sau == null) continue;
    const cu = new Set((truoc ?? '').split('\n'));
    sau.split('\n').forEach((noiDung, i) => {
      if (!cu.has(noiDung)) dongThem.push({ tep, so: i + 1, noiDung });
    });
  }
  return {
    laBeThu,
    goc,
    docTep: (rel) => (rel === '.harness/halter.local' ? halter : null),
    dongThem: () => dongThem,
  };
}

const them = (tep, sau, truoc = null) => ({ tep, truoc, sau });

test('chuanHoa: case, backslashes (escaped or not), %20', () => {
  assert.equal(chuanHoa('C:\\\\Halter Thu\\core'), 'c:/halter thu/core');
  assert.equal(chuanHoa('file:///C:/Halter%20Thu/core'), 'file:/c:/halter thu/core');
});

test('cacDang: adds the Git Bash form for a drive path; a path too short gives nothing', () => {
  assert.deepEqual(cacDang('D:\\AI\\Halter\\'), ['d:/ai/halter', '/d/ai/halter']);
  assert.deepEqual(cacDang('/home/an/halter'), ['/home/an/halter']);
  assert.deepEqual(cacDang('C:/'), []);
  assert.deepEqual(cacDang('/opt'), []);
});

test('a path with spaces is found as %20 in a URL and in the Git Bash form', async () => {
  const loi = await tram.kiem(
    ctxGia({
      halter: 'D:/AI/Halter Thu',
      thayDoi: [them('a.mjs', "import x from 'file:///D:/AI/Halter%20Thu/core/x.mjs';\nconst y = '/d/ai/halter thu/core/y';\n")],
    }),
  );
  assert.deepEqual(
    loi.map((l) => l.tep),
    ['a.mjs:1', 'a.mjs:2'],
  );
});

test("a project inside Halter's folder: its own path is not a pointer to Halter, Halter's core still is", async () => {
  const loi = await tram.kiem(
    ctxGia({
      halter: 'D:/AI/Halter',
      goc: 'D:/AI/Halter/examples/ghi-chu',
      thayDoi: [
        them('bang-chung/ac-1.json', '{ "loi": "EBUSY rmdir \'D:\\\\AI\\\\Halter\\\\examples\\\\ghi-chu\\\\.tmp-qa\'" }\n'),
        them('tests/qa.mjs', "import 'file:///D:/AI/Halter/core/evidence/cdp.mjs';\n"),
      ],
    }),
  );
  assert.deepEqual(
    loi.map((l) => l.tep),
    ['tests/qa.mjs:1'],
  );
});

test("the machine's own files hold the path on purpose and are skipped", async () => {
  const hook = '{ "command": "node D:/AI/Halter/core/hooks/chan-lenh.mjs" }\n';
  const loi = await tram.kiem(
    ctxGia({ halter: 'D:/AI/Halter', thayDoi: [them('.claude/settings.local.json', hook), them('.harness/codex.local', 'D:/AI/Halter\n')] }),
  );
  assert.deepEqual(loi, []);
});

test('a deleted file and an unchanged line count for nothing; a too-short halter.local turns the check off', async () => {
  const dong = "import 'file:///D:/AI/Halter/core/x.mjs';";
  assert.deepEqual(
    await tram.kiem(ctxGia({ halter: 'D:/AI/Halter', thayDoi: [them('x.mjs', null, dong), them('y.mjs', `${dong}\nok\n`, `${dong}\n`)] })),
    [],
  );
  assert.deepEqual(await tram.kiem(ctxGia({ halter: 'D:/', thayDoi: [them('x.mjs', `${dong}\n`)] })), []);
});

test("Halter's own repo is skipped: it is the harness, not a project", async () => {
  const ctx = ctxGia({ halter: null, goc: GOC_HALTER, laBeThu: false, thayDoi: [them('x.mjs', `${GOC_HALTER}/core/x.mjs\n`)] });
  assert.deepEqual(await tram.kiem(ctx), []);
});

test('a real git repo: added lines from one git diff (staged and --so-voi), and K14 on them', async (t) => {
  const goc = mkdtempSync(join(tmpdir(), 'halter-k14-'));
  t.after(() => rmSync(goc, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-C', goc, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const ghi = (rel, s) => {
    mkdirSync(dirname(join(goc, rel)), { recursive: true });
    writeFileSync(join(goc, rel), s);
  };
  const cu = "import 'file:///C:/Halter-thu/core/cu.mjs';\n";
  git('init', '-q');
  git('config', 'user.email', 'thu@example.invalid');
  git('config', 'user.name', 'thu');
  git('config', 'commit.gpgsign', 'false');
  ghi('.gitignore', '.harness/halter.local\n');
  ghi('a.mjs', 'const x = 1;\n');
  ghi('cu.md', cu);
  ghi('xoa.js', "require('C:/Halter-thu/core/gate.mjs');\n");
  git('add', '-A');
  git('commit', '-q', '-m', 'goc');

  ghi('.harness/halter.local', 'C:/Halter-thu\n');
  ghi('a.mjs', "const x = 1;\nimport 'file:///C:/Halter-thu/core/x.mjs';\n");
  ghi('cu.md', `${cu}one more line\n`);
  ghi('tài liệu/hướng dẫn.md', '# Guide\n\nRun node C:\\Halter-thu\\core\\gate.mjs --nhanh\n');
  unlinkSync(join(goc, 'xoa.js'));
  git('add', '-A');

  const mongDoi = [
    { tep: 'a.mjs', so: 2, noiDung: "import 'file:///C:/Halter-thu/core/x.mjs';" },
    { tep: 'cu.md', so: 2, noiDung: 'one more line' },
    { tep: 'tài liệu/hướng dẫn.md', so: 1, noiDung: '# Guide' },
    { tep: 'tài liệu/hướng dẫn.md', so: 2, noiDung: '' },
    { tep: 'tài liệu/hướng dẫn.md', so: 3, noiDung: 'Run node C:\\Halter-thu\\core\\gate.mjs --nhanh' },
  ];
  const daStage = taoNguCanh({ goc, cheDo: 'nhanh' });
  assert.deepEqual(daStage.dongThem(), mongDoi);
  assert.deepEqual(
    (await tram.kiem(daStage)).map((l) => l.tep),
    ['a.mjs:2', 'tài liệu/hướng dẫn.md:3'],
  );

  git('commit', '-q', '-m', 'sau');
  assert.deepEqual(taoNguCanh({ goc, cheDo: 'day-du', soVoi: 'HEAD~1' }).dongThem(), mongDoi);
});
