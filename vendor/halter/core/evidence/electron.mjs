// Launch an Electron app to verify it the way a user would (harness spec C4).
//  - Main process: open the Node debugger (--inspect) to READ state (window position, size…).
//  - Pages: open CDP (--remote-debugging-port) to capture the page and send real mouse and keyboard input.
// Principle (pstack create-verification-skill): follow the user's path; read internal state only to measure, never to set it.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { t } from '../lib/i18n.mjs';
import { choToi, danhGia, ketNoiCdp, layDanhSachDich } from './cdp.mjs';

/**
 * Environment for the app under test: the caller's environment without ELECTRON_RUN_AS_NODE, plus the variables the test asks
 * for. A test started from an Electron host (an editor, an agent session) inherits ELECTRON_RUN_AS_NODE; with it the app runs
 * as plain Node and exits at once (seen for real 04/12, mascot VIEC-006: exit 13). A test that wants it passes it in `them`.
 */
export function moiTruongApp(goc = process.env, them = {}) {
  const ra = {};
  for (const [k, v] of Object.entries(goc)) if (!/^ELECTRON_RUN_AS_NODE$/i.test(k)) ra[k] = v;
  return { ...ra, ...them };
}

export async function khoiChayElectron({ thuMucApp, thamSo = [], env = {}, congTrang = 9333, congChinh = 9334, choMs = 20000 }) {
  const requireApp = createRequire(join(thuMucApp, 'package.json'));
  const chuongTrinh = requireApp('electron'); // the "electron" package returns the path to the executable
  const batDau = Date.now();
  const tienTrinh = spawn(chuongTrinh, ['.', `--remote-debugging-port=${congTrang}`, `--inspect=${congChinh}`, ...thamSo], {
    cwd: thuMucApp,
    env: moiTruongApp(process.env, env),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let nhatKy = '';
  tienTrinh.stdout.on('data', (d) => (nhatKy += d));
  tienTrinh.stderr.on('data', (d) => (nhatKy += d));
  const daThoat = new Promise((xong) => tienTrinh.on('exit', xong));

  const diaChiChinh = await choToi(async () => (await layDanhSachDich(congChinh))[0]?.webSocketDebuggerUrl, choMs);
  const chinh = await ketNoiCdp(diaChiChinh);

  return {
    tienTrinh,
    batDau,
    nhatKy: () => nhatKy,
    /** Evaluate an expression in the main process; the variable electron (= require('electron')) is available. */
    async chinh(bieuThuc) {
      return danhGia(chinh, `(async () => { const electron = process.mainModule ? process.mainModule.require('electron') : require('electron'); return (${bieuThuc}); })()`);
    },
    /** Connect to the page whose URL contains locUrl. */
    async trang(locUrl, choTrangMs = choMs) {
      const dich = await choToi(
        async () => (await layDanhSachDich(congTrang)).find((d) => d.type === 'page' && d.url.includes(locUrl)),
        choTrangMs,
      );
      const k = await ketNoiCdp(dich.webSocketDebuggerUrl);
      await k.gui('Runtime.enable');
      const loiConsole = [];
      k.khiCo((s) => {
        if (s.method === 'Runtime.exceptionThrown') loiConsole.push(s.params.exceptionDetails?.exception?.description ?? t('evidence', 'electron.unknownError'));
        if (s.method === 'Runtime.consoleAPICalled' && s.params.type === 'error') {
          loiConsole.push(s.params.args.map((a) => a.value ?? a.description).join(' '));
        }
      });
      return {
        cdp: k,
        loiConsole,
        danhGia: (bieuThuc) => danhGia(k, bieuThuc),
        async chup(tep) {
          const { data } = await k.gui('Page.captureScreenshot', { format: 'png' });
          writeFileSync(tep, Buffer.from(data, 'base64'));
        },
        /** Drag with a real mouse inside the page (page CSS coordinates), through Input.dispatchMouseEvent. */
        async keo(tu, den, soBuoc = 12, khiDiQua = null) {
          await k.gui('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tu.x, y: tu.y });
          await k.gui('Input.dispatchMouseEvent', { type: 'mousePressed', x: tu.x, y: tu.y, button: 'left', clickCount: 1 });
          for (let i = 1; i <= soBuoc; i++) {
            const x = tu.x + ((den.x - tu.x) * i) / soBuoc;
            const y = tu.y + ((den.y - tu.y) * i) / soBuoc;
            await k.gui('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
            if (khiDiQua) await khiDiQua(i, soBuoc);
          }
          await k.gui('Input.dispatchMouseEvent', { type: 'mouseReleased', x: den.x, y: den.y, button: 'left', clickCount: 1 });
        },
        dong: () => k.dong(),
      };
    },
    /** Quit the app as a user clicking Quit would; force-kill it after the timeout. */
    async dong(choThoatMs = 5000) {
      try {
        await danhGia(chinh, "(process.mainModule ? process.mainModule.require('electron') : require('electron')).app.quit()");
      } catch {
        /* the app may already have exited */
      }
      chinh.dong();
      const xong = await Promise.race([daThoat.then(() => true), new Promise((r) => setTimeout(() => r(false), choThoatMs))]);
      if (!xong) tienTrinh.kill();
      return xong;
    },
  };
}
