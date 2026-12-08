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

/**
 * Re-applies the bounds with the DESIRED SIZE at the current position, clamps them to the display that contains the window, and returns the bounds set.
 * On displays with non-integer scaling, Windows shifts the size when creating the window and on every setPosition (AC-08, Reviewer round 1),
 * so always set the bounds with setBounds and the desired size instead of reading back the rounded actual size.
 */
function chotTrongManHinh(win, kich, viTri = null) {
  const [x, y] = viTri ? [viTri.x, viTri.y] : win.getPosition();
  const khung = { x, y, ...kich };
  const kep = kepTrongVung(khung, screen.getDisplayMatching(khung).workArea);
  win.setBounds(kep);
  return kep;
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
  chotTrongManHinh(win, { width: khung.width, height: khung.height }, khung);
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
  let kich = kichThuoc(caiDat.co); // desired size (DIP); always set this size, never read back the rounded size
  let neo = null;
  let henBoNeo = null;
  ipcMain.on('mascot:da-ve', (su) => tuMascot(su) && hien());
  ipcMain.on('mascot:chuot-tren', (su, tren) => {
    if (tuMascot(su) && !keo) win.setIgnoreMouseEvents(!tren, { forward: true });
  });
  ipcMain.on('mascot:keo-bat-dau', (su, chuot) => {
    if (!tuMascot(su)) return;
    const [x, y] = win.getPosition();
    keo = { x, y, chuotX: chuot.x, chuotY: chuot.y };
    neo = null; // once the drag ends, the next resize takes a new anchor point
  });
  ipcMain.on('mascot:keo-toi', (su, chuot) => {
    if (!tuMascot(su) || !keo) return;
    // setBounds with a fixed size, not setPosition: on a display scaled to 150%, setPosition makes Windows
    // round the height up after every call; one drag pushed the window from 211 to 246 (Reviewer round 1).
    win.setBounds({ x: Math.round(keo.x + chuot.x - keo.chuotX), y: Math.round(keo.y + chuot.y - keo.chuotY), ...kich });
  });
  ipcMain.on('mascot:keo-xong', (su) => {
    if (!tuMascot(su) || !keo) return;
    keo = null;
    const kep = chotTrongManHinh(win, kich);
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
      // Every resize during one slider drag is computed from the SAME anchor point (middle of the bottom edge at the start),
      // not from the previous rounded bounds: this keeps the position from drifting (Reviewer round 1).
      if (!neo) {
        const b = win.getBounds();
        neo = { x: b.x, y: b.y, width: kich.width, height: kich.height };
      }
      clearTimeout(henBoNeo);
      henBoNeo = setTimeout(() => (neo = null), 1500);
      kich = kichThuoc(co);
      const khungMoi = doiCoGiuDay(neo, kich, screen.getDisplayMatching(neo).workArea);
      win.setBounds(khungMoi);
      win.webContents.send('mascot:doi-co', co);
      return khungMoi;
    },
  };
}
