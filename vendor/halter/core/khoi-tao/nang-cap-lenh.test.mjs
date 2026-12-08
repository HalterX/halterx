// Tests of the upgrade command around the project itself (spec C1-8): --day pushes, keeping Halter up to date (on a fake
// Halter with a fake remote: the real Halter repo is never fetched or moved), the launcher alias (run with --khong-keo).
// Moved unchanged from nang-cap.test.mjs on 05/12/2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keoHalter, lapKeHoach, nangCap } from './nang-cap.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';
import { commitNguoi, duAnMoi, ENV, gitCua, suaJson, voiTamNangCap as voiTam } from './tro-giup-test.mjs';

test('upgrade --day: pushes the upgrade commit to the project\'s remote; without a remote it says so; never forced', () => {
  voiTam((dich, tam) => {
    duAnMoi(dich);
    const git = gitCua(dich);
    const tu = join(tam, 'remote.git');
    execFileSync('git', ['init', '-q', '--bare', tu]);
    // No remote yet: nothing pushed, the reason is given
    suaJson(dich, '.claude/settings.json', (s) => delete s.hooks);
    commitNguoi(dich, 'Settings without hooks');
    const khong = nangCap({ goc: dich, day: true, env: ENV });
    assert.ok(khong.commit);
    assert.deepEqual(khong.day, { ok: false, lyDo: 'the project has no upstream branch and no remote named origin' });
    // With origin: the upgrade commit is pushed and the branch tracks it
    git('remote', 'add', 'origin', tu);
    suaJson(dich, '.claude/settings.json', (s) => delete s.hooks);
    commitNguoi(dich, 'Settings without hooks again');
    const co = nangCap({ goc: dich, day: true, env: ENV });
    assert.ok(co.commit && co.day.ok, JSON.stringify(co.day));
    assert.equal(execFileSync('git', ['-C', tu, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), git('rev-parse', 'HEAD'));
  });
});

test('keeping Halter itself up to date (on a fake Halter): fetch and report, fast-forward only when clean and only behind', (t) => {
  const tam = mkdtempSync(join(tmpdir(), 'harness-keo-'));
  t.after(() => xoaThuMucTam(tam));
  const goc = join(tam, 'goc.git');
  execFileSync('git', ['init', '-q', '--bare', goc]);
  const nhanBan = (ten) => {
    const d = join(tam, ten);
    execFileSync('git', ['clone', '-q', goc, d], { stdio: 'ignore' });
    return gitCua(d);
  };
  const ky = ['-c', 'user.name=t', '-c', 'user.email=t@vi-du.test'];
  const khac = nhanBan('khac');
  writeFileSync(join(tam, 'khac', 'a.txt'), '1\n');
  khac('add', '-A');
  khac(...ky, 'commit', '-q', '-m', 'one');
  khac('push', '-q', 'origin', 'HEAD');
  const halter = join(tam, 'halter');
  nhanBan('halter');
  assert.equal(keoHalter(halter).trangThai, 'moi-nhat');
  // The remote moves on
  writeFileSync(join(tam, 'khac', 'a.txt'), '2\n');
  khac(...ky, 'commit', '-q', '-a', '-m', 'two');
  khac('push', '-q', 'origin', 'HEAD');
  const xem = keoHalter(halter, { chiXem: true });
  assert.deepEqual([xem.trangThai, xem.sau], ['cu', 1]);
  const docA = () => readFileSync(join(halter, 'a.txt'), 'utf8').replace(/\r\n/g, '\n'); // core.autocrlf may be on
  assert.equal(docA(), '1\n');
  // Uncommitted change in Halter: not moved
  writeFileSync(join(halter, 'a.txt'), 'local edit\n');
  assert.match(keoHalter(halter).lyDo, /uncommitted changes/);
  gitCua(halter)('checkout', '--', 'a.txt');
  const keo = keoHalter(halter);
  assert.equal(keo.trangThai, 'da-keo');
  assert.equal(docA(), '2\n');
  // A local commit not on the remote while behind: not merged by itself
  writeFileSync(join(tam, 'khac', 'a.txt'), '3\n');
  khac(...ky, 'commit', '-q', '-a', '-m', 'three');
  khac('push', '-q', 'origin', 'HEAD');
  writeFileSync(join(halter, 'b.txt'), 'mine\n');
  gitCua(halter)('add', '-A');
  gitCua(halter)(...ky, 'commit', '-q', '-m', 'local');
  assert.match(keoHalter(halter).lyDo, /1 local commit\(s\) not on its remote and is 1 behind/);
  // No upstream: nothing to fetch
  const le = join(tam, 'le');
  execFileSync('git', ['init', '-q', le]);
  assert.equal(keoHalter(le).trangThai, 'bo-qua');
});

test('launcher alias: node .harness/chay.mjs nang-cap --xem-truoc prints the plan from inside the project; without it, inside a Claude session, it refuses', () => {
  voiTam((dich) => {
    duAnMoi(dich);
    suaJson(dich, '.claude/settings.json', (s) => delete s.hooks);
    commitNguoi(dich, 'Settings without hooks');
    const chay = (...a) => spawnSync(process.execPath, ['.harness/chay.mjs', 'nang-cap', '--khong-keo', '--khong-plugin', ...a], { cwd: dich, encoding: 'utf8', env: { ...process.env, CLAUDECODE: '1' } });
    let r = chay('--xem-truoc');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Upgrade of the harness in [\s\S]*merge\s+\.claude\/settings\.json[\s\S]*Preview only/);
    r = chay();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Only the PO runs the upgrade/);
    assert.deepEqual(lapKeHoach(dich).filter((m) => m.viec === 'gop').map((m) => m.rel), ['.claude/settings.json']);
  });
});
