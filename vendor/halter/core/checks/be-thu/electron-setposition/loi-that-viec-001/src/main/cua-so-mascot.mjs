// Mascot window: transparent, frameless, always on top, clicks pass through transparent areas (F1, slices 1a and 1b).
import { BrowserWindow, ipcMain, screen } from 'electron';
import { join } from 'node:path';
import { doiCoGiuDay, kepTrongVung, kichThuoc, viTriMacDinh } from '../shared/hinh-hoc.mjs';

const CHO_HIEN_TOI_DA_MS = 4000; // if the 3D scene has not rendered by then, show the window anyway so AC-01 is not later than 5 seconds

function khungBanDau(caiDat) {
  const kich = kichThuoc(caiDat.co);
  if (caiDat.vi_tri) {
    const khung = { ...caiDat.vi_tri, ...kich };
    // If the saved position is outside every display (a secondary display was unplugged), clamp it to the nearest display
    return kepTrongVung(khung, screen.getDisplayMatching(khung).workArea);
  }
  return { ...viTriMacDinh(screen.getPrimaryDisplay().workArea, kich), ...kich };
}

/** Clamps the window to the display that contains it, using the ACTUAL bounds (after Windows rounds them for DPI). */
function chotTrongManHinh(win) {
  const thuc = win.getBounds();
  const kep = kepTrongVung(thuc, screen.getDisplayMatching(thuc).workArea);
  if (kep.x !== thuc.x || kep.y !== thuc.y) win.setPosition(kep.x, kep.y);
  return win.getBounds();
}

export function taoCuaSoMascot({ gocApp, caiDat, khiDoiViTri }) {
  const khung = khungBanDau(caiDat);
  const win = new BrowserWindow({
    ...khung,
    title: 'Mascot AI',
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(gocApp, 'src', 'preload', 'mascot.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // The "screen-saver" level sits above even apps running full screen as frameless windows (AC-03)
  win.setAlwaysOnTop(true, 'screen-saver');
  // On displays with non-integer scaling (e.g. 150%), Windows shifts the size and position by a few units when creating the window,
  // sometimes pushing the mascot partly off screen (found in AC-08 of VIEC-001). Re-apply the bounds, then clamp to the actual size.
  win.setBounds(khung);
  chotTrongManHinh(win);
  // Ignore the mouse by default so clicks pass through; the renderer reports when the cursor is over the mascot (AC-05)
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadURL(`app://mascot/src/renderer/mascot.html?co=${caiDat.co}`);

  let daHien = false;
  const hien = () => {
    if (daHien || !caiDat.hien) return;
    daHien = true;
    win.showInactive();
  };
  const henHien = setTimeout(hien, CHO_HIEN_TOI_DA_MS);
  win.on('closed', () => clearTimeout(henHien));

  const tuMascot = (su) => su.sender === win.webContents;
  let keo = null;
  ipcMain.on('mascot:da-ve', (su) => tuMascot(su) && hien());
  ipcMain.on('mascot:chuot-tren', (su, tren) => {
    if (tuMascot(su) && !keo) win.setIgnoreMouseEvents(!tren, { forward: true });
  });
  ipcMain.on('mascot:keo-bat-dau', (su, chuot) => {
    if (!tuMascot(su)) return;
    const [x, y] = win.getPosition();
    keo = { x, y, chuotX: chuot.x, chuotY: chuot.y };
  });
  ipcMain.on('mascot:keo-toi', (su, chuot) => {
    if (!tuMascot(su) || !keo) return;
    win.setPosition(Math.round(keo.x + chuot.x - keo.chuotX), Math.round(keo.y + chuot.y - keo.chuotY));
  });
  ipcMain.on('mascot:keo-xong', (su) => {
    if (!tuMascot(su) || !keo) return;
    keo = null;
    const kep = chotTrongManHinh(win);
    khiDoiViTri({ x: kep.x, y: kep.y });
  });

  return {
    win,
    hien() {
      caiDat.hien = true;
      daHien = true;
      win.showInactive();
    },
    an() {
      caiDat.hien = false;
      win.hide();
    },
    doiCo(co) {
      const b = win.getBounds();
      win.setBounds(doiCoGiuDay(b, kichThuoc(co), screen.getDisplayMatching(b).workArea));
      win.webContents.send('mascot:doi-co', co);
      return chotTrongManHinh(win);
    },
  };
}
