// Minimal connection to the browser control protocol (CDP) and the Node debugger, through Node 22's built-in WebSocket.
// No external library needed. Harness spec C4.
import { t } from '../lib/i18n.mjs';

export async function layDanhSachDich(cong) {
  const r = await fetch(`http://127.0.0.1:${cong}/json/list`);
  return r.json();
}

export async function choToi(kiemTra, choMs = 15000, nghiMs = 200) {
  const han = Date.now() + choMs;
  let loiCuoi;
  while (Date.now() < han) {
    try {
      const kq = await kiemTra();
      if (kq) return kq;
    } catch (e) {
      loiCuoi = e;
    }
    await new Promise((r) => setTimeout(r, nghiMs));
  }
  throw new Error(t('evidence', 'cdp.timeout', { ms: choMs, lastError: loiCuoi ? t('evidence', 'cdp.lastError', { message: loiCuoi.message }) : '' }));
}

export async function ketNoiCdp(diaChiWs) {
  const ws = new WebSocket(diaChiWs);
  await new Promise((xong, loi) => {
    ws.onopen = xong;
    ws.onerror = () => loi(new Error(t('evidence', 'cdp.connectFailed', { url: diaChiWs })));
  });
  let soThuTu = 0;
  const dangCho = new Map();
  const nguoiNghe = [];
  ws.onmessage = (tin) => {
    const d = JSON.parse(tin.data);
    if (d.id && dangCho.has(d.id)) {
      const { xong, loi } = dangCho.get(d.id);
      dangCho.delete(d.id);
      if (d.error) loi(new Error(`${d.error.message} (${d.error.code})`));
      else xong(d.result);
    } else if (d.method) {
      for (const f of nguoiNghe) f(d);
    }
  };
  return {
    gui(phuongThuc, thamSo = {}) {
      const id = ++soThuTu;
      ws.send(JSON.stringify({ id, method: phuongThuc, params: thamSo }));
      return new Promise((xong, loi) => dangCho.set(id, { xong, loi }));
    },
    khiCo(f) {
      nguoiNghe.push(f);
    },
    dong() {
      ws.close();
    },
  };
}

/** Run a JS expression through CDP and return its value (converted to JSON). Throws if the expression throws. */
export async function danhGia(ketNoi, bieuThuc) {
  const r = await ketNoi.gui('Runtime.evaluate', {
    expression: bieuThuc,
    includeCommandLineAPI: true,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) {
    throw new Error(t('evidence', 'cdp.evalError', { detail: r.exceptionDetails.exception?.description ?? r.exceptionDetails.text }));
  }
  return r.result.value;
}
