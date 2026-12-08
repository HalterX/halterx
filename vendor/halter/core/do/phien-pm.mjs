// Cost and time of the PM's sessions (the orchestrator session the PO talks to; batch 8, added 06/12/2026). The runners
// record every agent session in .harness/chi-phi.jsonl, but the PM's own session was counted nowhere, although it runs for
// the whole work item. This file reads the Claude Code transcripts of the project folder that belong to no runner session,
// and prices them with the price table (core/runner/bang-gia.json). It only reads.
//
// Where: <Claude profile>/projects/<project folder with every character other than a letter or digit turned into "->/
// <session>.jsonl. The profile is the orchestrator session's (ho-so-claude.mjs), as for the runners.
// Any session opened in the project folder that is not a runner's counts: a person who also opens other sessions there
// sees them here too.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { docBangGia, docTranscript, tienCuaPhien } from '../runner/chay-tuong-tac.mjs';
import { chonHoSo } from '../runner/ho-so-claude.mjs';

/** The name Claude Code gives a project folder under projects/. */
export const tenThuMucDuAn = (goc) => resolve(goc).replace(/[^a-zA-Z0-9]/g, '-');

/** Session ids the runners started in this project (field ma_phien of the cost log). */
function phienRunner(goc) {
  const tep = join(goc, '.harness', 'chi-phi.jsonl');
  const ra = new Set();
  if (!existsSync(tep)) return ra;
  for (const d of readFileSync(tep, 'utf8').split('\n')) {
    try {
      const o = JSON.parse(d);
      if (o.ma_phien) ra.add(String(o.ma_phien));
    } catch {
      /* blank or broken line */
    }
  }
  return ra;
}

/** First and last timestamp of a transcript (ms), from any line that has one. */
function khoangThoiGian(noiDung) {
  let dau = null;
  let cuoi = null;
  for (const dong of noiDung.split('\n')) {
    const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(dong);
    const luc = m ? Date.parse(m[1]) : NaN;
    if (Number.isNaN(luc)) continue;
    if (dau === null || luc < dau) dau = luc;
    if (cuoi === null || luc > cuoi) cuoi = luc;
  }
  return { dau, cuoi };
}

/**
 * The PM sessions of a project: { phien: [{ ma_phien, usd, phut, luot, tu, den }], tong_usd, tong_phut, thieu_gia: [model],
 * thu_muc } (thu_muc null when the profile has no folder for this project). usd is null for a session with a model the
 * price table lacks; tong_usd adds the others. phut: from the first to the last line of the transcript (wall-clock time the
 * session was in use, idle pauses included).
 */
export function phienPm(goc, { cauHinhClaude = chonHoSo().thuMuc ?? join(homedir(), '.claude'), bangGia = docBangGia() } = {}) {
  const thuMucDuAn = join(cauHinhClaude, 'projects');
  const ten = tenThuMucDuAn(goc);
  const trung = existsSync(thuMucDuAn) ? readdirSync(thuMucDuAn).find((d) => (process.platform === 'win32' ? d.toLowerCase() === ten.toLowerCase() : d === ten)) : null;
  const ra = { phien: [], tong_usd: 0, tong_phut: 0, thieu_gia: [], thu_muc: trung ? join(thuMucDuAn, trung) : null };
  if (!trung) return ra;
  const cuaRunner = phienRunner(goc);
  const thieu = new Set();
  for (const tep of readdirSync(ra.thu_muc).filter((x) => x.endsWith('.jsonl'))) {
    const maPhien = tep.slice(0, -'.jsonl'.length);
    if (cuaRunner.has(maPhien)) continue;
    let noiDung;
    try {
      noiDung = readFileSync(join(ra.thu_muc, tep), 'utf8');
    } catch {
      continue;
    }
    const tt = docTranscript(noiDung);
    if (!tt.luot) continue;
    const tien = tienCuaPhien(tt.theo_model, bangGia);
    for (const m of tien.thieuGia) thieu.add(m);
    const { dau, cuoi } = khoangThoiGian(noiDung);
    const phut = dau !== null ? Math.round((cuoi - dau) / 6000) / 10 : 0;
    ra.phien.push({ ma_phien: maPhien, usd: tien.usd, phut, luot: tt.luot, tu: dau !== null ? new Date(dau).toISOString() : null, den: cuoi !== null ? new Date(cuoi).toISOString() : null });
    if (tien.usd != null) ra.tong_usd += tien.usd;
    ra.tong_phut += phut;
  }
  ra.phien.sort((a, b) => String(a.tu).localeCompare(String(b.tu)));
  ra.tong_usd = Math.round(ra.tong_usd * 1e4) / 1e4;
  ra.tong_phut = Math.round(ra.tong_phut * 10) / 10;
  ra.thieu_gia = [...thieu];
  return ra;
}
