// Tests of the mid-work Retro (retro-giua.mjs, 07/12/2026): due after an accepted wave or after enough learning signals since
// the latest Retro run; never in the fast lane, at the Retro step itself, or when turned off; tiep says it and adds retro_giua.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { laTinHieuHoc, retroDenHan } from './retro-giua.mjs';
import { xoaThuMucTam } from '../lib/xoa-thu-muc-tam.mjs';

const VIEC_JS = join(dirname(fileURLToPath(import.meta.url)), 'viec.mjs');
const BUOC_XAY = { ten: 'xay', agent: 'dev' };
const luc = (phut) => new Date(Date.UTC(2026, 11, 7, 8, phut)).toISOString();
const traLoi = (n, tuPhut) => Array.from({ length: n }, (_, i) => ({ loai: 'nguoi-xu-ly', truong_hop: 1, luc: luc(tuPhut + i) }));

test('learning signals: the PO handled something, a flipped decision, a red fix round, a failed review afterwards; nothing else', () => {
  const co = [
    { loai: 'nguoi-xu-ly', truong_hop: 1 },
    { loai: 'duyet-tam', ket_qua: 'lat' },
    { loai: 'vong-sua', ket_qua: 'do' },
    { loai: 'soat-sau', ket_qua: 'truot' },
  ];
  const khong = [
    { loai: 'duyet-tam', ket_qua: 'giu' },
    { loai: 'vong-sua', ket_qua: 'xanh' },
    { loai: 'soat-sau', ket_qua: 'dat' },
    { loai: 'agent-xong', agent: 'qa' },
    { loai: 'cau-hoi' },
  ];
  assert.deepEqual(co.map(laTinHieuHoc), [true, true, true, true]);
  assert.deepEqual(khong.map(laTinHieuHoc), [false, false, false, false, false]);
});

test('due once the signals since the latest Retro reach the ceiling; a Retro run starts the count again', () => {
  const viec = { lan: 'mvp', su_kien: traLoi(9, 0) };
  assert.equal(retroDenHan(viec, { nguong: 10, buoc: BUOC_XAY }), null);
  viec.su_kien.push(...traLoi(1, 9));
  assert.deepEqual(retroDenHan(viec, { nguong: 10, buoc: BUOC_XAY }), { tu: null, dot: [], so: 10, nguong: 10 });
  viec.su_kien.push({ loai: 'agent-xong', agent: 'retro', luc: luc(20) });
  assert.equal(retroDenHan(viec, { nguong: 10, buoc: BUOC_XAY }), null);
  viec.su_kien.push(...traLoi(10, 21));
  assert.deepEqual(retroDenHan(viec, { nguong: 10, buoc: BUOC_XAY })?.tu, luc(20));
});

test('due after a wave accepted since the latest Retro, whatever the count', () => {
  const viec = { lan: 'mvp', su_kien: [{ loai: 'agent-xong', agent: 'retro', luc: luc(5) }], nghiem_thu_dot: { 1: { ket_luan: 'chap-nhan', luc: luc(3) } } };
  assert.equal(retroDenHan(viec, { nguong: 10, buoc: BUOC_XAY }), null, 'wave 1 was before the Retro');
  viec.nghiem_thu_dot[2] = { ket_luan: 'chap-nhan', luc: luc(9) };
  assert.deepEqual(retroDenHan(viec, { nguong: 10, buoc: BUOC_XAY })?.dot, ['2']);
});

test('never in the fast lane, at the Retro step, after the end, or with the ceiling at 0', () => {
  const su_kien = traLoi(12, 0);
  assert.equal(retroDenHan({ chuoi: 'lan-nhanh', su_kien }, { nguong: 10, buoc: BUOC_XAY }), null);
  assert.equal(retroDenHan({ lan: 'mvp', su_kien }, { nguong: 10, buoc: { ten: 'hoc', agent: 'retro' } }), null);
  assert.equal(retroDenHan({ lan: 'mvp', su_kien }, { nguong: 10, buoc: null }), null);
  assert.equal(retroDenHan({ lan: 'mvp', su_kien }, { nguong: 0, buoc: BUOC_XAY }), null);
});

test('tiep says a Retro is due and adds retro_giua to its line; tu_chu.retro_giua_viec sets the ceiling', () => {
  const goc = mkdtempSync(join(tmpdir(), 'harness-retro-giua-'));
  try {
    const viec = (...a) => spawnSync(process.execPath, [VIEC_JS, ...a, '--goc', goc], { encoding: 'utf8' });
    assert.equal(viec('tao', '--ma', 'VIEC-001', '--lan', 'mvp', '--dieu-kien', 'AC-01 Pass').status, 0);
    for (let i = 0; i < 3; i++) assert.equal(viec('su-kien', '--ma', 'VIEC-001', '--loai', 'nguoi-xu-ly', '--truong-hop', '1').status, 0);
    mkdirSync(join(goc, '.harness'), { recursive: true });
    writeFileSync(join(goc, '.harness', 'config.json'), JSON.stringify({ tu_chu: { retro_giua_viec: 3 } }));
    const r = viec('tiep', '--ma', 'VIEC-001');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /VIEC-001/);
    assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()).retro_giua, { tu: null, dot: [], so: 3, nguong: 3 });
    writeFileSync(join(goc, '.harness', 'config.json'), JSON.stringify({ tu_chu: { retro_giua_viec: 0 } }));
    assert.equal(JSON.parse(viec('tiep', '--ma', 'VIEC-001').stdout.trim().split('\n').pop()).retro_giua, undefined);
  } finally {
    xoaThuMucTam(goc);
  }
});
