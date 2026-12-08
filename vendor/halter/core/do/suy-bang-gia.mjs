#!/usr/bin/env node
// Derive the price table (USD / million tokens) from real `claude -p` runs, to price interactive sessions (which only report
// tokens). Requested by the PO 01/12/2026 (finishing the terminal run mode). Prices are not copied from memory: the "result"
// line of claude -p has
// modelUsage[model] = { costUSD, inputTokens, outputTokens, cacheReadInputTokens, cacheCreationEphemeral5m/1hInputTokens }.
//
// Assumptions: cache read = 0.1 × input; 5-minute cache write = 0.625 × the 1-hour write price (no 5-minute sample to check yet).
// Each model then has 3 unknowns (input, 1-hour cache write, output), solved by least squares over all runs. The largest error
// is printed: a small error (under 1%) means the assumptions hold; if it is large, do not use that price table.
// Measured 01/12/2026 on 51 runs: exact fit for all three models. The 1-hour cache write of opus-5-5 and sonnet-5-5 is
// 4 × input, of haiku-5-5 2 × input (the first solve assumed 2 × for every model and sonnet was off by up to 38%).
//
//   node core/do/suy-bang-gia.mjs --thu-muc <log folder> [--thu-muc …] [--ghi core/runner/bang-gia.json]
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { t } from '../lib/i18n.mjs';

export const HE_SO = { doc_cache_so_voi_input: 0.1, ghi_5m_so_voi_ghi_1h: 0.625 };

/** Take the samples { model, cost, x: [equivalent input, equivalent 1h cache write, output] } from a stream-json log. */
export function layMau(noiDung) {
  const mau = [];
  for (const dong of String(noiDung).split('\n')) {
    if (!dong.includes('"modelUsage"')) continue;
    let o;
    try {
      o = JSON.parse(dong);
    } catch {
      continue;
    }
    if (o.type !== 'result' || !o.modelUsage) continue;
    for (const [model, u] of Object.entries(o.modelUsage)) {
      if (typeof u.costUSD !== 'number' || u.costUSD <= 0) continue;
      const ghi5 = u.cacheCreationEphemeral5mInputTokens ?? 0;
      const ghi1 = u.cacheCreationEphemeral1hInputTokens ?? Math.max(0, (u.cacheCreationInputTokens ?? 0) - ghi5);
      const x = [(u.inputTokens ?? 0) + HE_SO.doc_cache_so_voi_input * (u.cacheReadInputTokens ?? 0), ghi1 + HE_SO.ghi_5m_so_voi_ghi_1h * ghi5, u.outputTokens ?? 0];
      mau.push({ model, cost: u.costUSD, x });
    }
  }
  return mau;
}

/** Solve the n×n normal equations (Gaussian elimination). null when singular. */
function giaiHe(A, b) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let max = i;
    for (let j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[max][i])) max = j;
    [M[i], M[max]] = [M[max], M[i]];
    if (Math.abs(M[i][i]) < 1e-12) return null;
    for (let j = i + 1; j < n; j++) {
      const f = M[j][i] / M[i][i];
      for (let k = i; k <= n; k++) M[j][k] -= f * M[i][k];
    }
  }
  const s = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let t = M[i][n];
    for (let k = i + 1; k < n; k++) t -= M[i][k] * s[k];
    s[i] = t / M[i][i];
  }
  return s;
}

/** Least squares cost = a·input + w·write1h + q·output. Returns prices per million tokens and the largest relative error. */
export function giai(mau) {
  if (mau.length < 3) return null;
  const A = [0, 1, 2].map(() => [0, 0, 0]);
  const b = [0, 0, 0];
  for (const m of mau) for (let i = 0; i < 3; i++) {
    b[i] += m.x[i] * m.cost;
    for (let j = 0; j < 3; j++) A[i][j] += m.x[i] * m.x[j];
  }
  const s = giaiHe(A, b);
  if (!s) return null;
  const saiSo = Math.max(...mau.map((m) => Math.abs(m.x.reduce((t, v, i) => t + v * s[i], 0) - m.cost) / m.cost));
  const lam = (x) => Math.round(x * 1e6 * 1000) / 1000;
  const input = lam(s[0]);
  const ghi1h = lam(s[1]);
  return {
    input,
    output: lam(s[2]),
    doc_cache: Math.round(input * HE_SO.doc_cache_so_voi_input * 1000) / 1000,
    ghi_cache_1h: ghi1h,
    ghi_cache_5m: Math.round(ghi1h * HE_SO.ghi_5m_so_voi_ghi_1h * 1000) / 1000,
    so_mau: mau.length,
    sai_so_lon_nhat: Math.round(saiSo * 10000) / 10000,
  };
}

/** Cost (USD) of one usage block per one model's price table; null when there is no price. */
export function tinhTien(gia, { vao = 0, ra = 0, doc_cache = 0, ghi_cache_5m = 0, ghi_cache_1h = 0 }) {
  if (!gia) return null;
  return (vao * gia.input + ra * gia.output + doc_cache * gia.doc_cache + ghi_cache_5m * gia.ghi_cache_5m + ghi_cache_1h * gia.ghi_cache_1h) / 1e6;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const thuMuc = args.flatMap((a, i) => (args[i - 1] === '--thu-muc' ? [a] : []));
  const tepGhi = args[args.indexOf('--ghi') + 1];
  const mau = [];
  for (const tm of thuMuc) {
    if (!existsSync(tm)) continue;
    for (const f of readdirSync(tm).filter((x) => x.endsWith('.jsonl'))) mau.push(...layMau(readFileSync(join(tm, f), 'utf8')));
  }
  const theoModel = {};
  for (const m of mau) (theoModel[m.model] ??= []).push(m);
  const bang = {};
  for (const [model, ds] of Object.entries(theoModel)) {
    const g = giai(ds);
    if (g) bang[model] = g;
  }
  // Keys stay (the runner reads bang-gia.json); the two free-text values are for humans
  const ra = { don_vi: t('do', 'suyBangGia.unit'), nguon: t('do', 'suyBangGia.source', { runs: mau.length }), luc: new Date().toISOString(), he_so: HE_SO, model: bang };
  console.log(JSON.stringify(ra, null, 2));
  if (args.includes('--ghi') && tepGhi) writeFileSync(tepGhi, `${JSON.stringify(ra, null, 2)}\n`);
}
