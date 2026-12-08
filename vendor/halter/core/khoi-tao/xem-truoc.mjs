// Look at a project before installing the harness into it, writing nothing (03/12/2026; spec C1-9):
//
//   node <Halter>/core/khoi-tao/tao-du-an.mjs <project folder> --xem-truoc
//
// Reports what the scaffolder would find and do: git hooks already there (stop or chain), the test / lint / typecheck
// commands it can guess, rule files written for other AI tools, the project's own Claude Code agents, commands and skills,
// CI, the proposed code zones, the length of CLAUDE.md after merging, and what checks K1 (secrets) and K3 (broken links)
// say about the existing repo (the install commit would be refused if they are red).
// The detection helpers are also used by the real install (test command, rule files: C1-10).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { t } from '../lib/i18n.mjs';
import { taoNguCanh } from '../lib/ngu-canh.mjs';

const k = (key, params) => t('khoi-tao', `xemTruoc.${key}`, params);
const coTep = (goc, rel) => existsSync(join(goc, rel));
const docNeuCo = (goc, rel) => (coTep(goc, rel) && statSync(join(goc, rel)).isFile() ? readFileSync(join(goc, rel), 'utf8') : '');
const lietKe = (goc, rel) => (coTep(goc, rel) && statSync(join(goc, rel)).isDirectory() ? readdirSync(join(goc, rel)).filter((f) => !f.startsWith('.')).sort() : []);

/** Rule files written for other AI tools (Codex/agents, Cursor, Copilot, Gemini, Windsurf, Cline, Roo, Aider). */
export const TEP_LUAT_KHAC = ['AGENTS.md', '.cursorrules', '.cursor/rules', '.github/copilot-instructions.md', 'GEMINI.md', '.windsurfrules', '.clinerules', '.roo/rules', 'CONVENTIONS.md'];
export const timLuatKhac = (goc) => TEP_LUAT_KHAC.filter((rel) => coTep(goc, rel));

/** The 7 harness roles: a project agent with one of these names overlaps a harness agent. */
const VAI_HARNESS = ['pm', 'ba', 'architect', 'dev', 'qa', 'reviewer', 'retro'];

/** The project's own Claude Code agents, commands and skills (.claude/). */
export function timTaiNguyenClaude(goc) {
  const agents = lietKe(goc, '.claude/agents').filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  return {
    agents,
    trungVai: agents.filter((a) => VAI_HARNESS.includes(a.toLowerCase())),
    commands: lietKe(goc, '.claude/commands'),
    skills: lietKe(goc, '.claude/skills'),
  };
}

/** Git hook managers whose configuration is in the repo. */
export const timKhungHook = (goc) => ['.husky', '.pre-commit-config.yaml', 'lefthook.yml', '.lefthook.yml', 'lefthook.yaml', '.simple-git-hooks.json'].filter((rel) => coTep(goc, rel));

/** CI configuration (the gate does not run there by itself). */
export function timCi(goc) {
  return [
    ...lietKe(goc, '.github/workflows').map((f) => `.github/workflows/${f}`),
    ...['.gitlab-ci.yml', 'azure-pipelines.yml', 'Jenkinsfile', '.circleci/config.yml', 'bitbucket-pipelines.yml'].filter((rel) => coTep(goc, rel)),
  ];
}

/**
 * Guess the project's test, lint and typecheck commands: { test, lint, typecheck, test_tep }, each { lenh, nguon } or null.
 * Looks at package.json scripts (with the package manager its lock file names), Python, Go, Rust, then Makefile targets.
 * test_tep (05/12/2026) is the start of the command that runs given test files, for the runners that take file names
 * (node --test, vitest, jest, mocha, pytest): with it a commit runs only the tests related to what it changes (K5).
 */
export function doanLenh(goc) {
  const ra = { test: null, lint: null, typecheck: null, test_tep: null };
  const dat = (loai, lenh, nguon) => {
    if (!ra[loai]) ra[loai] = { lenh, nguon };
  };
  let pkg = null;
  try {
    pkg = JSON.parse(docNeuCo(goc, 'package.json') || 'null');
  } catch {
    /* not valid JSON: skip */
  }
  if (pkg) {
    const s = pkg.scripts ?? {};
    const pm = coTep(goc, 'pnpm-lock.yaml') ? 'pnpm' : coTep(goc, 'yarn.lock') ? 'yarn' : coTep(goc, 'bun.lockb') || coTep(goc, 'bun.lock') ? 'bun' : 'npm';
    const chay = (ten) => (ten === 'test' ? `${pm} test` : pm === 'yarn' ? `yarn ${ten}` : `${pm} run ${ten}`);
    if (s.test && !/no test specified/i.test(s.test)) {
      dat('test', chay('test'), 'package.json');
      // The runner behind the script, in the form that takes file names. node --test keeps the options written before it
      const quaGoi = { pnpm: 'pnpm exec', yarn: 'yarn', bun: 'bunx', npm: 'npx' }[pm];
      const node = s.test.match(/^\s*(node\b[^&|;]*?\s--test)(?=\s|$)/);
      if (node) dat('test_tep', node[1].replace(/\s+/g, ' '), 'package.json');
      else if (/\bvitest\b/.test(s.test)) dat('test_tep', `${quaGoi} vitest run`, 'package.json');
      else if (/\bjest\b/.test(s.test)) dat('test_tep', `${quaGoi} jest`, 'package.json');
      else if (/\bmocha\b/.test(s.test)) dat('test_tep', `${quaGoi} mocha`, 'package.json');
    }
    if (s.lint) dat('lint', chay('lint'), 'package.json');
    const kieu = ['typecheck', 'type-check', 'tsc', 'check-types'].find((x) => s[x]);
    if (kieu) dat('typecheck', chay(kieu), 'package.json');
    else if (coTep(goc, 'tsconfig.json')) dat('typecheck', 'npx tsc --noEmit', 'tsconfig.json');
  }
  const py = docNeuCo(goc, 'pyproject.toml');
  if (py || coTep(goc, 'pytest.ini') || coTep(goc, 'setup.py')) {
    if (/pytest/.test(py) || coTep(goc, 'pytest.ini') || coTep(goc, 'conftest.py')) {
      const nguon = coTep(goc, 'pytest.ini') ? 'pytest.ini' : 'pyproject.toml';
      dat('test', 'pytest', nguon);
      if (ra.test.lenh === 'pytest') dat('test_tep', 'pytest', nguon);
    }
    if (/\[tool\.ruff/.test(py) || coTep(goc, 'ruff.toml') || coTep(goc, '.ruff.toml')) dat('lint', 'ruff check .', 'ruff');
    else if (coTep(goc, '.flake8')) dat('lint', 'flake8', '.flake8');
    if (/\[tool\.mypy/.test(py) || coTep(goc, 'mypy.ini')) dat('typecheck', 'mypy .', 'mypy');
  }
  if (coTep(goc, 'go.mod')) {
    dat('test', 'go test ./...', 'go.mod');
    dat('lint', 'go vet ./...', 'go.mod');
  }
  if (coTep(goc, 'Cargo.toml')) {
    dat('test', 'cargo test', 'Cargo.toml');
    dat('lint', 'cargo clippy', 'Cargo.toml');
  }
  const make = docNeuCo(goc, 'Makefile');
  for (const loai of ['test', 'lint', 'typecheck']) if (new RegExp(`^${loai}\\s*:`, 'm').test(make)) dat(loai, `make ${loai}`, 'Makefile');
  return ra;
}

/** What checks K1 (secrets) and K3 (broken links) say about the existing repo, read only: [{ ma, tep, ly_do }]. */
export async function kiemRepoCu(goc) {
  const ra = [];
  const ctx = taoNguCanh({ goc, cheDo: 'nhanh' });
  for (const ten of ['quet-bi-mat', 'con-tro-tai-lieu']) {
    const tram = (await import(pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'checks', `${ten}.mjs`)).href)).default;
    for (const loi of await tram.kiem(ctx)) ra.push({ ma: tram.ma, tep: loi.tep, ly_do: loi.ly_do });
  }
  return ra;
}

/** Print a report built by tao-du-an.mjs (xemTruocCaiDat). */
export function inBaoCao(bc) {
  const ds = (x) => (x.length ? x.join(', ') : k('none'));
  const dong = [k('title', { dir: bc.goc })];
  if (bc.trangThai === 'da-cai') return [...dong, k('installed')];
  if (bc.trangThai === 'moi') return [...dong, k('newProject', { files: bc.tepTao.length })];
  dong.push(k('existing'));
  // Git hooks
  if (bc.hook.hooksPath && bc.hook.hooksPath !== '.githooks') dong.push(k('hooksStop', { hooksPath: bc.hook.hooksPath }));
  else if (bc.hook.hookCu.length) dong.push(k('hooksChain', { hooks: bc.hook.hookCu.join(', ') }));
  else dong.push(k('hooksNone'));
  if (bc.hook.khung.length) dong.push(k('hookManagers', { files: bc.hook.khung.join(', ') }));
  // Commands
  for (const loai of ['test', 'lint', 'typecheck']) {
    const l = bc.lenh[loai];
    dong.push(l ? k(`cmd.${loai}`, { cmd: l.lenh, source: l.nguon }) : k(`cmd.${loai}None`));
    if (loai === 'test' && bc.lenh.test_tep) dong.push(k('cmd.test_tep', { cmd: bc.lenh.test_tep.lenh, source: bc.lenh.test_tep.nguon }));
  }
  // Rules and tools of other AI assistants
  dong.push(k('ruleFiles', { files: ds(bc.luatKhac) }));
  const c = bc.claude;
  dong.push(k('claudeAssets', { agents: ds(c.agents), commands: ds(c.commands), skills: ds(c.skills) }));
  if (c.trungVai.length) dong.push(k('roleOverlap', { agents: c.trungVai.join(', ') }));
  if (bc.luatKhac.length || c.agents.length || c.commands.length || c.skills.length) dong.push(k('reconcile'));
  dong.push(k('ci', { files: ds(bc.ci) }));
  // Frame
  dong.push(k('codeZones', { zones: ds(bc.vungCode) }));
  dong.push(k('files', { created: bc.tepTao.length, merged: ds(bc.tepGop) }));
  dong.push(bc.claudeMd.vuot ? k('claudeMdTooLong', bc.claudeMd) : k('claudeMdOk', bc.claudeMd));
  // The existing repo against K1, K3
  if (!bc.loiRepo.length) dong.push(k('repoGreen'));
  else {
    dong.push(k('repoRed', { count: bc.loiRepo.length }));
    for (const l of bc.loiRepo.slice(0, 10)) dong.push(`      ${l.ma} ${l.tep}: ${l.ly_do}`);
    if (bc.loiRepo.length > 10) dong.push(k('more', { count: bc.loiRepo.length - 10 }));
  }
  dong.push(k('nothingWritten'));
  return dong;
}
