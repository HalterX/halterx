// Helpers shared by the tests of the scaffolder (tao-du-an*.test.mjs) and of the upgrade (nang-cap*.test.mjs). Not a test file.
// Those tests are spread over several files because node --test runs files side by side but the tests of one file one after
// another: until 05/12/2026 two long files set the length of the whole suite, close to the 10 minutes K5 allows.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODEX, taoDuAn, tepSinh } from './tao-du-an.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

export const GATE = join(CODEX, 'core', 'gate.mjs');
export const bam = (tep) => createHash('sha256').update(readFileSync(tep)).digest('hex');

/** Scaffolder tests: run fn(project folder) in a fresh temp folder, removed afterwards. */
export function voiTam(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-khoi-tao-'));
  try {
    return fn(join(goc, 'du-an-moi'));
  } finally {
    xoaThuMucTam(goc);
  }
}

/**
 * A new project as the current templates scaffold it, for tests where the scaffold is the starting point and not the thing
 * tested: built for real once per test file and per name, then copied (07/12/2026, batch 2b: scaffolding takes about 3
 * seconds, copying the folder 0.2). The copy is the same project, commit included; dich must not exist yet.
 */
const mauDaDung = new Map();
let thuMucMau = null;
export function duAnMoi(dich, ten = 'A') {
  if (!mauDaDung.has(ten)) {
    if (!thuMucMau) {
      thuMucMau = mkdtempSync(join(tmpdir(), 'harness-du-an-mau-'));
      process.on('exit', () => xoaThuMucTam(thuMucMau));
    }
    const mau = join(thuMucMau, `mau-${mauDaDung.size}`);
    taoDuAn({ dich: mau, ten });
    mauDaDung.set(ten, mau);
  }
  cpSync(mauDaDung.get(ten), dich, { recursive: true });
}

/** Upgrade tests: run fn(project folder, temp root) in a fresh temp folder, removed afterwards. */
export function voiTamNangCap(fn) {
  const goc = mkdtempSync(join(tmpdir(), 'harness-nang-cap-'));
  try {
    return fn(join(goc, 'du-an'), goc);
  } finally {
    xoaThuMucTam(goc);
  }
}

/** An existing repo "in use": has a commit, CLAUDE.md, .gitignore, code in lib/ and app.js, unit tests, a test script. */
export function duAnCoSan(dich, { claudeMd = '# Old app\n\nNotes of the team.\n' } = {}) {
  const git = (...a) => execFileSync('git', ['-C', dich, ...a], { encoding: 'utf8' }).trim();
  mkdirSync(join(dich, 'lib'), { recursive: true });
  mkdirSync(join(dich, 'tests', 'unit'), { recursive: true });
  writeFileSync(join(dich, 'CLAUDE.md'), claudeMd);
  writeFileSync(join(dich, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(dich, 'app.js'), 'console.log(1);\n');
  writeFileSync(join(dich, 'lib', 'tinh.js'), 'export const cong = (a, b) => a + b;\n');
  writeFileSync(join(dich, 'tests', 'unit', 'tinh.test.js'), '');
  writeFileSync(join(dich, 'package.json'), JSON.stringify({ name: 'cu', scripts: { test: 'node --test' } }));
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-m', 'Existing source code');
  return git;
}

// The PO's own terminal: not inside a Claude session, not an agent run
export const ENV = { ...process.env, CLAUDECODE: '', HARNESS_AGENT: '' };
/** What the current templates write for a new project: { path: content }. */
export const MAU = tepSinh({ ten: 'x', moTa: 'y' });

export const gitCua = (dich) => (...a) => execFileSync('git', ['-C', dich, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const doc = (dich, rel) => readFileSync(join(dich, rel), 'utf8');
export const ghi = (dich, rel, noiDung) => writeFileSync(join(dich, rel), noiDung);
export const suaJson = (dich, rel, fn) => {
  const o = JSON.parse(doc(dich, rel));
  fn(o);
  ghi(dich, rel, `${JSON.stringify(o, null, 2)}\n`);
};
/** Commit everything as the PO does by hand (the git hooks run the gate). */
export const commitNguoi = (dich, thongDiep) => gitCua(dich)('-c', 'user.name=t', '-c', 'user.email=t@vi-du.test', 'commit', '-q', '-a', '-m', thongDiep, '-m', 'Agent: nguoi');
/** The current template's harness block (map, rules, subagents) minus its last section: what an older Halter wrote. */
export const khoiCu = (khoi) => khoi.replace(/\n## [^\n]*\n[\s\S]*(?=\n<!-- harness-halter:ket-thuc -->)/, (m) => m.slice(0, m.lastIndexOf('\n## ')));
