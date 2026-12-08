// Tests of parallel agent runs in one project (spec 7.3 aspect song_song, C3; batch 7a): the four rules of xetSongSong,
// both runners keeping the running list, and the background runner refusing before it calls claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VAI_GHI_DU_AN, xetSongSong } from './song-song.mjs';
import { chayAgent } from './chay-agent.mjs';
import { dsDangChay, ghiDangChay, xoaDangChay } from './hop-thu.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

process.env.HALTER_LANG = 'en';
const CLAUDE_GIA = join(dirname(fileURLToPath(import.meta.url)), 'test-stubs', 'claude-gia.mjs');
const GOC = join(tmpdir(), 'du-an-song-song');
const lan = (agent, ma = 'VIEC-001', goc = GOC) => ({ ma_phien: `${agent}-${ma}`, goc, agent, ma_viec: ma, pid: process.pid });

test('nothing running: any role may start, whatever the switch', () => {
  for (const agent of ['dev', 'qa', 'reviewer']) assert.equal(xetSongSong({ goc: GOC, agent, maViec: 'VIEC-001', dangChay: [] }).duoc, true);
  // Runs of another project do not count
  assert.equal(xetSongSong({ goc: GOC, agent: 'dev', maViec: 'VIEC-001', dangChay: [lan('dev', 'VIEC-001', join(tmpdir(), 'du-an-khac'))] }).duoc, true);
});

test('rule 1 and 2: never the same role twice on one work item; never two roles that write in the project, even when the switch is tu-dong', () => {
  const tuDong = { chay_agent: { song_song: 'tu-dong', song_song_toi_da: 5 } };
  const trung = xetSongSong({ goc: GOC, agent: 'reviewer', maViec: 'VIEC-001', cauHinh: tuDong, dangChay: [lan('reviewer')] });
  assert.equal(trung.vi, 'trung');
  assert.match(trung.ly_do, /reviewer is already running for VIEC-001/);
  assert.deepEqual(VAI_GHI_DU_AN, ['dev', 'qa', 'architect']);
  for (const [dangChay, agent] of [['dev', 'qa'], ['qa', 'dev'], ['architect', 'dev'], ['dev', 'dev']]) {
    const kq = xetSongSong({ goc: GOC, agent, maViec: 'VIEC-002', cauHinh: tuDong, dangChay: [lan(dangChay)], choPhep: true });
    assert.equal(kq.vi, 'cung-ghi', `${agent} next to ${dangChay}`);
    assert.match(kq.ly_do, /two such roles never run at once in one working folder/);
  }
});

test('rule 3: at nguoi-duyet (level 1, the template) a second run needs the PO, given as --song-song', () => {
  const canPo = xetSongSong({ goc: GOC, agent: 'reviewer', maViec: 'VIEC-001', cauHinh: { chay_agent: { song_song: 'nguoi-duyet' } }, dangChay: [lan('dev')] });
  assert.equal(canPo.vi, 'can-po');
  assert.match(canPo.ly_do, /Already running in this project: dev \(VIEC-001\)\. song_song is nguoi-duyet: .*add --song-song/);
  assert.equal(xetSongSong({ goc: GOC, agent: 'reviewer', maViec: 'VIEC-001', dangChay: [lan('dev')] }).vi, 'can-po', 'no config: level 1');
  assert.equal(xetSongSong({ goc: GOC, agent: 'reviewer', maViec: 'VIEC-001', dangChay: [lan('dev')], choPhep: true }).duoc, true);
  // tu-dong (its key or level 2): no need to ask; a reader joins a writer, two readers join each other
  assert.equal(xetSongSong({ goc: GOC, agent: 'reviewer', maViec: 'VIEC-001', cauHinh: { muc_tu_chu: 2 }, dangChay: [lan('dev')] }).duoc, true);
  assert.equal(xetSongSong({ goc: GOC, agent: 'dev', maViec: 'VIEC-001', cauHinh: { muc_tu_chu: 2 }, dangChay: [lan('reviewer')] }).duoc, true);
  assert.equal(xetSongSong({ goc: GOC, agent: 'ba', maViec: 'VIEC-001', cauHinh: { muc_tu_chu: 2 }, dangChay: [lan('reviewer')] }).duoc, true);
  // An error in the settings holds the switch at nguoi-duyet
  assert.equal(xetSongSong({ goc: GOC, agent: 'reviewer', maViec: 'VIEC-001', cauHinh: { muc_tu_chu: 2, tu_chu: { x: 1 } }, dangChay: [lan('dev')] }).vi, 'can-po');
});

test('rule 4: never more than chay_agent.song_song_toi_da at once (default 2), also with the PO agreeing', () => {
  const hai = [lan('dev'), lan('reviewer')];
  const tran = xetSongSong({ goc: GOC, agent: 'ba', maViec: 'VIEC-001', cauHinh: { muc_tu_chu: 2 }, dangChay: hai });
  assert.equal(tran.vi, 'tran');
  assert.equal(tran.toi_da, 2);
  assert.match(tran.ly_do, /the ceiling is 2 at once \(chay_agent\.song_song_toi_da\)/);
  assert.equal(xetSongSong({ goc: GOC, agent: 'ba', maViec: 'VIEC-001', dangChay: hai, choPhep: true }).vi, 'tran');
  assert.equal(xetSongSong({ goc: GOC, agent: 'ba', maViec: 'VIEC-001', cauHinh: { muc_tu_chu: 2, chay_agent: { song_song_toi_da: 3 } }, dangChay: hai }).duoc, true);
  assert.equal(xetSongSong({ goc: GOC, agent: 'reviewer', maViec: 'VIEC-002', cauHinh: { muc_tu_chu: 2, chay_agent: { song_song_toi_da: 1 } }, dangChay: [lan('ba')] }).vi, 'tran');
});

test('the background runner keeps the running list and refuses before calling claude; a dead runner\'s record does not count', () => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-song-song-'));
  const phien = mkdtempSync(join(tmpdir(), 'harness-phien-'));
  const cu = process.env.HARNESS_THU_MUC_PHIEN;
  process.env.HARNESS_THU_MUC_PHIEN = phien;
  process.env.HARNESS_GIA_CHE_DO = 'thanh-cong';
  const chay = (agent, them = {}) => chayAgent({ goc, maViec: 'VIEC-001', agent, prompt: 'p', claudeBin: CLAUDE_GIA, ...them });
  try {
    ghiDangChay({ maPhien: 'dev-dang-chay', goc, maViec: 'VIEC-001', agent: 'dev' });
    assert.throws(() => chay('qa'), /two such roles never run at once/);
    assert.throws(() => chay('reviewer'), /song_song is nguoi-duyet/);
    // The interactive runner checks before it opens a tab, and gives the PM the refusal with exit code 2
    const tt = spawnSync(process.execPath, [join(dirname(CLAUDE_GIA), '..', 'chay-tuong-tac.mjs'), '--mo-tab', '--goc', goc, '--viec', 'VIEC-001', '--agent', 'qa', '--prompt-tep', 'p.md'], { encoding: 'utf8', env: process.env });
    assert.equal(tt.status, 2);
    assert.match(tt.stderr, /qa writes in the project, and so does what is running now \(dev \(VIEC-001\)\)/);
    // With the PO's agreement the Reviewer runs next to the Dev; its own record is gone once it ends
    const { ok } = chay('reviewer', { songSong: true });
    assert.equal(ok, true);
    assert.deepEqual(dsDangChay().map((d) => d.ma_phien), ['dev-dang-chay']);
    assert.equal(readFileSync(join(goc, '.harness', 'chi-phi.jsonl'), 'utf8').trim().split('\n').length, 1, 'refused runs never called claude');
    // A record whose runner died is dropped: the Dev may start again
    xoaDangChay('dev-dang-chay');
    ghiDangChay({ maPhien: 'chet', goc, maViec: 'VIEC-001', agent: 'dev', pid: 999999 });
    assert.equal(chay('dev').ok, true);
    assert.deepEqual(dsDangChay(), []);
  } finally {
    delete process.env.HARNESS_GIA_CHE_DO;
    if (cu === undefined) delete process.env.HARNESS_THU_MUC_PHIEN;
    else process.env.HARNESS_THU_MUC_PHIEN = cu;
    xoaThuMucTam(goc);
    xoaThuMucTam(phien);
  }
});
