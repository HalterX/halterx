// Tests of drawing up the acceptance report (C5): pick the latest manifest entry of each criterion (PH-104, VIEC-002) and judge
// stale evidence by the measuring commit, without counting QA's write zone as a code change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bangChungDaCu, ketLuanPhieu, lapPhieu, mucQaMoiNhat, phanThemMarkdown, phieuDaNghiemThu, quyetDinhTamChoPhieu, veMarkdown, vungKhongPhaiCode } from './lap-phieu.mjs';
import { capNhatAc, taoViec } from '../dieu-phoi/viec.mjs';
import { clearI18nCache } from '../lib/i18n.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

test('an accepted report (also with known limitations) is recognized; a report awaiting acceptance or failing is not (met 01/12)', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'phieu-'));
  t.after(() => xoaThuMucTam(d));
  const tep = join(d, 'phieu.md');
  // Older reports without the marker: found by the conclusion row in the active language
  const ghi = (kl) => writeFileSync(tep, `# Report\n\n| Item | Value |\n|---|---|\n| Conclusion | **${kl}** |\n`);
  assert.equal(phieuDaNghiemThu(tep), false); // no report yet
  ghi('PASS, awaiting the PO\'s acceptance (Checkpoint 3)');
  assert.equal(phieuDaNghiemThu(tep), false);
  ghi('FAIL');
  assert.equal(phieuDaNghiemThu(tep), false);
  ghi('ACCEPTED');
  assert.equal(phieuDaNghiemThu(tep), true);
  ghi('ACCEPTED WITH KNOWN LIMITATIONS');
  assert.equal(phieuDaNghiemThu(tep), true);
  // Reports since 02/12/2026: the marker decides, whatever the language of the text
  const ghiDau = (ma, kl) => writeFileSync(tep, `# Report\n<!-- ket_luan: ${ma} -->\n\n| Item | Value |\n|---|---|\n| Conclusion | **${kl}** |\n`);
  ghiDau('DA-NGHIEM-THU', 'ĐÃ NGHIỆM THU');
  assert.equal(phieuDaNghiemThu(tep), true);
  ghiDau('DA-NGHIEM-THU-KEM-GIOI-HAN', 'anything');
  assert.equal(phieuDaNghiemThu(tep), true);
  ghiDau('DAT-CHO-NGHIEM-THU', 'ACCEPTED');
  assert.equal(phieuDaNghiemThu(tep), false);
  ghiDau('CHUA-DAT', 'ACCEPTED');
  assert.equal(phieuDaNghiemThu(tep), false);
});

test('older reports written in the language of a language pack are still recognized under that pack (D16)', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'phieu-goi-'));
  const cu = { HALTER_LANG: process.env.HALTER_LANG, HALTER_LANG_PACK: process.env.HALTER_LANG_PACK };
  t.after(() => {
    for (const [k, v] of Object.entries(cu)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    clearI18nCache();
    xoaThuMucTam(d);
  });
  mkdirSync(join(d, 'goi', 'vi'), { recursive: true });
  writeFileSync(join(d, 'goi', 'vi', 'review.json'), JSON.stringify({ 'md.conclusion': 'Kết luận', 'conclusion.accepted': 'ĐÃ NGHIỆM THU', 'conclusion.acceptedWithLimits': 'ĐÃ NGHIỆM THU KÈM GIỚI HẠN ĐÃ BIẾT' }));
  process.env.HALTER_LANG = 'vi';
  process.env.HALTER_LANG_PACK = join(d, 'goi');
  clearI18nCache();
  const tep = join(d, 'phieu.md');
  const ghi = (kl) => writeFileSync(tep, `# Phiếu\n\n| Mục | Giá trị |\n|---|---|\n| Kết luận | **${kl}** |\n`);
  ghi('ĐẠT, chờ người nghiệm thu (Điểm dừng 3)');
  assert.equal(phieuDaNghiemThu(tep), false);
  ghi('ĐÃ NGHIỆM THU');
  assert.equal(phieuDaNghiemThu(tep), true);
  ghi('ĐÃ NGHIỆM THU KÈM GIỚI HẠN ĐÃ BIẾT');
  assert.equal(phieuDaNghiemThu(tep), true);
});

test('drawing up the report is refused when the criteria list is empty, or the Reviewer graded a code not in the list (ghi-chu PH-03, PH-02; debt 3)', () => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-lap-phieu-ac-'));
  try {
    taoViec(goc, { ma: 'VIEC-001', lan: 'mvp', tieuDe: 'MVP', dieuKien: 'report passes' });
    assert.throws(() => lapPhieu({ goc, ma: 'VIEC-001' }), /has no list of criteria yet \(ac is empty\).*viec\.mjs ac --ma VIEC-001 --tu-dac-ta/);
    capNhatAc(goc, 'VIEC-001', { them: ['AC-01', 'AC-02'] });
    writeFileSync(
      join(goc, '.harness', 'viec', 'VIEC-001', 'danh-gia.json'),
      JSON.stringify({ tieu_chi: [{ ma: 'AC-01', ket_qua: 'dat' }, { ma: 'AC-02', ket_qua: 'dat' }, { ma: 'PH-02', ket_qua: 'dat' }] }),
    );
    assert.throws(() => lapPhieu({ goc, ma: 'VIEC-001' }), /Reviewer graded PH-02 but .* --them "PH-02"/);
    assert.equal(existsSync(join(goc, '.harness', 'viec', 'VIEC-001', 'phieu.md')), false);
  } finally {
    xoaThuMucTam(goc);
  }
});

test('non-code zones: the zones of pm, ba, qa, reviewer, retro; minus what overlaps the dev/architect zones', () => {
  const v = vungKhongPhaiCode({
    quyen_sua: {
      pm: ['.harness/viec/*/trang-thai.json'],
      ba: ['docs/dac-ta/**'],
      dev: ['src/**', 'tests/don-vi/**'],
      architect: ['docs/kien-truc.md', 'src/**'],
      qa: ['tests/nghiem-thu/**'],
      reviewer: ['.harness/viec/*/danh-gia.json'],
      retro: ['docs/quyet-dinh/**', 'src/**'], // overlaps the code zone: still counts as code
    },
  });
  assert.ok(v.includes('docs/quyet-dinh/**'));
  assert.ok(v.includes('tests/nghiem-thu/**'));
  assert.ok(v.includes('docs/dac-ta/**'));
  assert.ok(!v.includes('src/**'));
  assert.ok(!v.includes('docs/kien-truc.md'));
  assert.deepEqual(vungKhongPhaiCode(null), []);
});

test('report conclusion: with known limitations only when the PO accepts and every failing criterion has a limitation', () => {
  const d = (kq, gioi_han = null) => ({ ket_qua: kq, gioi_han });
  const gh = { can_cu: 'QĐ-0014' };
  const chapNhan = { ket_luan: 'chap-nhan' };
  assert.equal(ketLuanPhieu({ dong: [d('dat'), d('dat')], xanh: true }), 'DAT-CHO-NGHIEM-THU');
  assert.equal(ketLuanPhieu({ dong: [d('dat')], xanh: true, nghiemThu: chapNhan }), 'DA-NGHIEM-THU');
  assert.equal(ketLuanPhieu({ dong: [d('dat'), d('chua-dat', gh), d('chua-chung-minh', gh)], xanh: true, nghiemThu: chapNhan }), 'DA-NGHIEM-THU-KEM-GIOI-HAN');
  // one failing criterion without a limitation remains: fail
  assert.equal(ketLuanPhieu({ dong: [d('chua-dat', gh), d('chua-chung-minh')], xanh: true, nghiemThu: chapNhan }), 'CHUA-DAT');
  // the PO has not accepted yet: limitations have no effect
  assert.equal(ketLuanPhieu({ dong: [d('dat'), d('chua-dat', gh)], xanh: true }), 'CHUA-DAT');
  // a red gate never passes
  assert.equal(ketLuanPhieu({ dong: [d('dat'), d('chua-dat', gh)], xanh: false, nghiemThu: chapNhan }), 'CHUA-DAT');
  assert.equal(ketLuanPhieu({ dong: [d('dat')], xanh: false, nghiemThu: chapNhan }), 'CHUA-DAT');
  assert.equal(ketLuanPhieu({ dong: [d('dat')], xanh: true, nghiemThu: { ket_luan: 'tu-choi' } }), 'NGUOI-TU-CHOI');
});

test('the report shows known limitations, findings, questions, manual-test suggestions when the Reviewer wrote them; text entries become bullets', () => {
  const d = phanThemMarkdown({
    gioi_han_da_biet: [{ ma: 'GH-01', mo_ta: 'Leaks | guardrail', muc: 'high', can_cu: 'QĐ-0014', con_mo_o: 'VIEC-004', ac: 'AC-35' }],
    phat_hien: ['PH-9 written as text'],
    cau_hoi_nguoi: [{ cau: 'Accept?', de_xuat: 'Yes' }],
    goi_y_thu_tay: ['Try A', 'Try B'],
  }).join('\n');
  assert.match(d, /## Known limitations/);
  assert.match(d, /\| GH-01 \| Leaks \/ guardrail \| high \| QĐ-0014 \| VIEC-004 \| AC-35 \|/);
  assert.match(d, /## New findings\n\n- PH-9 written as text/);
  assert.match(d, /\| Accept\? \| Yes \|/);
  assert.match(d, /- Try A\n- Try B/);
  assert.deepEqual(phanThemMarkdown({}), []);
});

test('the report lists the provisional decisions with what the PO did with each; a work item without any has the report it had before (C5)', () => {
  const tam = (id) => ({ loai: 'cau-hoi', id, noi_dung: `${id} | which?`, de_xuat: `option ${id}`, agent: 'dev', ac: 'AC-01', tam: true });
  const viec = {
    su_kien: [
      tam('Q-1'), tam('Q-2'), tam('Q-3'), tam('Q-4'),
      { loai: 'cau-hoi', id: 'Q-5', noi_dung: 'hard?' },
      { loai: 'nguoi-xu-ly', truong_hop: 1, id: 'Q-5', ghi_chu: 'answer' },
      { loai: 'duyet-tam', id: 'Q-2', ket_qua: 'giu' },
      { loai: 'duyet-tam', id: 'Q-3', ket_qua: 'lat', ly_do: 'use B' },
      { loai: 'duyet-tam', id: 'Q-4', ket_qua: 'lat', ly_do: 'use C' },
      { loai: 'vong-sua', lat: 'Q-4', ket_qua: 'xanh' },
    ],
  };
  const ds = quyetDinhTamChoPhieu(viec);
  assert.deepEqual(ds.map((q) => [q.ma, q.trang_thai_ma]), [['Q-1', 'tam'], ['Q-2', 'giu'], ['Q-3', 'lat-chua-sua'], ['Q-4', 'lat-da-sua']]);
  const d = phanThemMarkdown({ quyet_dinh_tam: ds }).join('\n');
  assert.match(d, /^## Provisional decisions \(an agent followed its own proposal; the PO keeps or flips each\)\n\n\| Code \| Question \| Option taken \| Agent \| AC \| PO's review \|\n/);
  assert.match(d, /\| Q-1 \| Q-1 \/ which\? \| option Q-1 \| dev \| AC-01 \| not reviewed by the PO yet \|/);
  assert.match(d, /\| Q-2 \| .* \| kept by the PO \|/);
  assert.match(d, /\| Q-3 \| .* \| flipped by the PO: use B \(the fix is not done yet\) \|/);
  assert.match(d, /\| Q-4 \| .* \| flipped by the PO: use C \(fixed\) \|/);
  // A question the PO answered is not a provisional decision; a work item without events has none
  assert.deepEqual(quyetDinhTamChoPhieu({ su_kien: viec.su_kien.slice(4, 6) }), []);
  assert.deepEqual(quyetDinhTamChoPhieu({}), []);

  // The summary row and the part appear only when there is such a decision
  const phieu = { viec: 'VIEC-001', tieu_de: 'T', commit: 'abc1234', ket_luan: 'DAT-CHO-NGHIEM-THU', nghiem_thu: null, cong_kiem: { xanh: true, dau_ra: '' }, bang_chung_cu: false, nguoi_cham: 'reviewer', muc_rui_ro: 'low', ly_do_rui_ro: '', soat_diff: [], chi_phi_usd: 0, so_lan_goi_agent: 0, tieu_chi: [] };
  const khong = veMarkdown({ ...phieu, quyet_dinh_tam: [] });
  assert.doesNotMatch(khong, /Provisional/);
  assert.equal(veMarkdown(phieu), khong, 'a report object from before the field existed gives the same text');
  const co = veMarkdown({ ...phieu, quyet_dinh_tam: ds });
  assert.match(co, /\| Agent call cost \| .* \|\n\| Provisional decisions \| 4 in all; 1 not reviewed by the PO, 1 flipped and not fixed yet \|\n/);
  assert.match(co, /\n## Provisional decisions \(an agent followed/);
});

const muc = (ma, kq) => ({ ma, ket_qua_tu_dong: kq });

test('latest QA entry: the entry written last among <code>, -tongN, -vN (the manifest is append-only); other suffixes are skipped', () => {
  const manifest = {
    tieu_chi: [
      muc('AC-15', 'dat'),
      muc('AC-15-tong', 'chua-chung-minh'),
      muc('AC-15-tong2', 'chua-chung-minh'),
      muc('AC-150-tong3', 'dat'), // a different code, must not be mixed in
      muc('AC-31', 'dat'),
      muc('AC-31-tong2', 'dat'),
      muc('AC-31-tong2-lan-dau', 'chua-dat'), // a side record written later is still not chosen
      muc('AC-33', 'dat'),
      muc('AC-33-v4', 'chua-dat'),
      muc('AC-33-tong', 'chua-chung-minh'), // VIEC-002: -tong written after -v4
      muc('AC-35', 'chua-dat'),
      muc('AC-35-v2', 'chua-dat'),
      muc('AC-35-v3', 'chua-dat'), // VIEC-004: round 3 is the latest
      muc('AC-35-QA-moi-v3', 'dat'),
      muc('AC-09', 'dat'),
      muc('AC-09-60s', 'chua-dat'),
    ],
  };
  assert.equal(mucQaMoiNhat(manifest, 'AC-15').ma, 'AC-15-tong2');
  assert.equal(mucQaMoiNhat(manifest, 'AC-31').ma, 'AC-31-tong2');
  assert.equal(mucQaMoiNhat(manifest, 'AC-33').ma, 'AC-33-tong');
  assert.equal(mucQaMoiNhat(manifest, 'AC-35').ma, 'AC-35-v3');
  assert.equal(mucQaMoiNhat(manifest, 'AC-09').ma, 'AC-09');
  assert.equal(mucQaMoiNhat(manifest, 'AC-99'), null);
  assert.equal(mucQaMoiNhat(null, 'AC-09'), null);
});

test('stale evidence: editing src after measuring is stale; editing only .harness or QA\'s write zone is not', (t) => {
  const goc = mkdtempSync(join(tmpdir(), 'lap-phieu-'));
  t.after(() => xoaThuMucTam(goc));
  const g = (...a) => execFileSync('git', ['-C', goc, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  g('init', '-q');
  g('config', 'user.email', 'thu@vi.du');
  g('config', 'user.name', 'thu');
  mkdirSync(join(goc, 'src'));
  mkdirSync(join(goc, 'tests', 'nghiem-thu'), { recursive: true });
  mkdirSync(join(goc, '.harness'));
  writeFileSync(join(goc, 'src', 'a.js'), '1\n');
  g('add', '.');
  g('commit', '-q', '-m', 'measure');
  const commitDo = g('rev-parse', 'HEAD');

  writeFileSync(join(goc, 'tests', 'nghiem-thu', 'kich-ban.mjs'), 'x\n');
  writeFileSync(join(goc, '.harness', 'manifest.json'), '{}\n');
  g('add', '.');
  g('commit', '-q', '-m', 'qa');
  const vungQa = ['tests/nghiem-thu/**', '.harness/viec/*/manifest.json'];
  assert.equal(bangChungDaCu(goc, commitDo, vungQa), false);
  // no QA zone given: old behavior kept (the acceptance script counts as a change)
  assert.equal(bangChungDaCu(goc, commitDo), true);

  writeFileSync(join(goc, 'src', 'a.js'), '2\n');
  g('add', '.');
  g('commit', '-q', '-m', 'edit src');
  assert.equal(bangChungDaCu(goc, commitDo, vungQa), true);

  assert.equal(bangChungDaCu(goc, null, vungQa), true);
  assert.equal(bangChungDaCu(goc, 'chua-commit', vungQa), true);
});
