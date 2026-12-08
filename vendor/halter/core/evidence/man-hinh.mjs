// Real screen capture, image comparison, real mouse control, test windows, on Windows through PowerShell (harness spec C4).
// Every coordinate here is a REAL SCREEN PIXEL (the PowerShell process is made DPI aware).
// Electron coordinates are DIPs: convert them with screen.dipToScreenRect before using them here.
// Lesson 28/11: a headless browser does not render narrower than about 504px; for narrow widths, emulate through CDP.
import { spawn, spawnSync } from 'node:child_process';
import { t } from '../lib/i18n.mjs';

const DAU = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class W {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static string TieuDeTruoc() { var s = new StringBuilder(512); GetWindowText(GetForegroundWindow(), s, 512); return s.ToString(); }
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  // Absolute mouse move through input events (like a real mouse), real pixel coordinates across all screens
  public static void Di(int x, int y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    uint nx = (uint)Math.Round((x - vx) * 65535.0 / (vw - 1)), ny = (uint)Math.Round((y - vy) * 65535.0 / (vh - 1));
    mouse_event(0x0001 | 0x8000 | 0x4000, nx, ny, 0, UIntPtr.Zero);
    SetCursorPos(x, y);
  }
}
"@
[void][W]::SetProcessDpiAwarenessContext([IntPtr](-4))
`;

function chayPs(kichBan, env = {}) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', DAU + kichBan], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(t('evidence', 'manHinh.psFailed', { code: r.status, output: (r.stderr || r.stdout).trim().slice(0, 600) }));
  return r.stdout.trim();
}

// Guardrail L-0004 (approved by the PO 28/11/2026): evidence images once captured the user's personal windows.
// chupVung refuses to run until a backdrop is up via moNenPhuKin(). When capturing where there is surely no user window
// (e.g. while investigating in a virtual machine), pass { khongCanPhuNen: 'reason' } to state why.
let soNenDangPhu = 0;

/** Capture a screen region (real pixels) into a PNG file. A backdrop (moNenPhuKin) is required unless a reason is given. */
export function chupVung({ x, y, width, height }, tep, { khongCanPhuNen = '' } = {}) {
  if (soNenDangPhu === 0 && !khongCanPhuNen) {
    throw new Error(t('evidence', 'manHinh.noBackdrop'));
  }
  chayPs(
    `$b = New-Object System.Drawing.Bitmap ([int]$env:W), ([int]$env:H)
$g = [System.Drawing.Graphics]::FromImage($b)
$g.CopyFromScreen([int]$env:X, [int]$env:Y, 0, 0, $b.Size)
$b.Save($env:TEP, [System.Drawing.Imaging.ImageFormat]::Png)`,
    { X: String(x), Y: String(y), W: String(width), H: String(height), TEP: tep },
  );
}

/**
 * Share of pixels that differ between two images of the same size, inside a sub-region (image coordinates).
 * Samples every 2 pixels; two pixels "differ" when the summed R+G+B difference is above 60.
 */
export function tyLeKhac(tepA, tepB, vung) {
  const kq = chayPs(
    `$a = [System.Drawing.Bitmap]::FromFile($env:A); $b = [System.Drawing.Bitmap]::FromFile($env:B)
$x0=[int]$env:X; $y0=[int]$env:Y; $w=[int]$env:W; $h=[int]$env:H; $khac=0; $tong=0
for ($y=$y0; $y -lt $y0+$h; $y+=2) { for ($x=$x0; $x -lt $x0+$w; $x+=2) {
  $p=$a.GetPixel($x,$y); $q=$b.GetPixel($x,$y); $tong++
  if ([Math]::Abs($p.R-$q.R)+[Math]::Abs($p.G-$q.G)+[Math]::Abs($p.B-$q.B) -gt 60) { $khac++ } } }
$a.Dispose(); $b.Dispose(); [Math]::Round($khac/[Math]::Max(1,$tong), 4)`,
    { A: tepA, B: tepB, X: String(vung.x), Y: String(vung.y), W: String(vung.width), H: String(vung.height) },
  );
  return Number(kq);
}

/**
 * A sequence of real mouse actions in ONE PowerShell process (saves start-up time).
 * buoc: [{ loai: 'di', x, y } | { loai: 'nhan' } | { loai: 'tha' } | { loai: 'cho', ms } | { loai: 'bam' }]
 */
export function thaoTacChuot(buoc) {
  const dong = buoc.map((b) => {
    // SetCursorPos alone creates no input event, so Electron's click-through windows never receive the mouse.
    // Move with absolute mouse events like a real mouse (W.Di).
    if (b.loai === 'di') return `[W]::Di(${Math.round(b.x)}, ${Math.round(b.y)})`;
    if (b.loai === 'nhan') return '[W]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero)';
    if (b.loai === 'tha') return '[W]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero)';
    if (b.loai === 'bam') return '[W]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60; [W]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero)';
    if (b.loai === 'bam-phai') return '[W]::mouse_event(0x0008,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60; [W]::mouse_event(0x0010,0,0,0,[UIntPtr]::Zero)';
    if (b.loai === 'cho') return `Start-Sleep -Milliseconds ${Math.round(b.ms)}`;
    throw new Error(t('evidence', 'manHinh.unknownMouseStep', { step: b.loai }));
  });
  chayPs(dong.join('\n'));
}

/** Drag a real mouse from one point to another in many small steps. */
export function keoChuot(tu, den, soBuoc = 20, nghiMs = 15) {
  const buoc = [{ loai: 'di', ...tu }, { loai: 'cho', ms: 120 }, { loai: 'nhan' }, { loai: 'cho', ms: 80 }];
  for (let i = 1; i <= soBuoc; i++) {
    buoc.push({ loai: 'di', x: tu.x + ((den.x - tu.x) * i) / soBuoc, y: tu.y + ((den.y - tu.y) * i) / soBuoc }, { loai: 'cho', ms: nghiMs });
  }
  buoc.push({ loai: 'cho', ms: 80 }, { loai: 'tha' }, { loai: 'cho', ms: 200 });
  thaoTacChuot(buoc);
}

export function tieuDeCuaSoTruoc() {
  return chayPs('[W]::TieuDeTruoc()');
}

const UIA = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]; $TS = [System.Windows.Automation.TreeScope]
function Khung($e) { $r = $e.Current.BoundingRectangle; @{ x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height } }
`;

/**
 * Cover the main screen with a single-color backdrop window BEFORE capturing anything.
 * MANDATORY for apps with transparent areas: without a backdrop every window underneath (the user's messages, personal
 * documents) gets into the evidence image and is then committed to git. Real incident in VIEC-001 round 2 (found by the
 * Reviewer; K1 does not scan images).
 * Open this window first; other test windows opened later sit on top of it.
 */
export async function moNenPhuKin() {
  const cuaSo = await moCuaSoThu({ tieuDe: 'QA nen phu kin', mau: '#3A3F47', toanManHinh: true });
  if (tieuDeCuaSoTruoc() !== 'QA nen phu kin') {
    cuaSo.dong();
    // Cause measured (30/11/2026, PH-102 of the sample app): Windows does not let the backdrop window go on top when the
    // process does not originate from a user action (e.g. launched by an agent session in an IDE), or while the user is using
    // the machine.
    throw new Error(t('evidence', 'manHinh.backdropFailed'));
  }
  soNenDangPhu += 1;
  let daDong = false;
  return {
    dong() {
      if (daDong) return;
      daDong = true;
      soNenDangPhu -= 1;
      cuaSo.dong();
    },
  };
}

/**
 * Find the icon with the given name (tooltip) in the system tray. Returns its box in real pixels, or null.
 * KNOWN LIMITATION (28/11/2026): Windows 11 hides new apps' icons in the "hidden icons" area. Icons there cannot be found:
 * clicking the arrow button and searching the overflow window was tried and found nothing, so that approach was dropped.
 * When this returns null, the script must record "chua-chung-minh" so a person checks by eye.
 */
export function timBieuTuongKhay(ten) {
  const kq = chayPs(
    `${UIA}
function Tim() {
  foreach ($lop in @('Shell_TrayWnd', 'TopLevelWindowForOverflowXamlIsland', 'NotifyIconOverflowWindow')) {
    $khung = $AE::RootElement.FindFirst($TS::Children, (New-Object System.Windows.Automation.PropertyCondition($AE::ClassNameProperty, $lop)))
    if (-not $khung) { continue }
    foreach ($e in $khung.FindAll($TS::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
      if ($e.Current.Name -like ($env:TEN + '*') -and $e.Current.BoundingRectangle.Width -gt 0 -and $e.Current.ClassName -like 'SystemTray*') { return (Khung $e) }
    }
  }
  return $null
}
$ketQua = Tim
if ($ketQua) { $ketQua | ConvertTo-Json -Compress } else { 'null' }`,
    { TEN: ten },
  );
  return JSON.parse(kq);
}

/** Read the items of the open right-click menu (Win32 menu class #32768). Returns [{ ten, khung }]. */
export function docMenuDangMo() {
  const kq = chayPs(
    `${UIA}
$ds = @()
$menu = $AE::RootElement.FindAll($TS::Children, (New-Object System.Windows.Automation.PropertyCondition($AE::ClassNameProperty, '#32768')))
foreach ($m in $menu) {
  $muc = $m.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem)))
  foreach ($e in $muc) { $ds += @{ ten = $e.Current.Name; khung = (Khung $e) } }
}
ConvertTo-Json -InputObject @($ds) -Compress -Depth 4`,
  );
  return JSON.parse(kq || '[]');
}

/**
 * Open a test window with the given title and background color, at the given position or borderless full screen.
 * Returns { dong() }. The window brings itself to the front when shown.
 */
export async function moCuaSoThu({ tieuDe, mau = '#2D6CDF', x = 100, y = 100, width = 800, height = 600, toanManHinh = false }) {
  const kichBan = `${DAU}
$f = New-Object System.Windows.Forms.Form
$f.Text = $env:TIEU_DE; $f.BackColor = [System.Drawing.ColorTranslator]::FromHtml($env:MAU)
$f.StartPosition = 'Manual'
if ($env:TOAN -eq '1') { $f.FormBorderStyle = 'None'; $s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $f.Bounds = $s }
else { $f.Bounds = New-Object System.Drawing.Rectangle ([int]$env:X), ([int]$env:Y), ([int]$env:W), ([int]$env:H) }
$f.Add_Shown({ $f.Activate() })
[System.Windows.Forms.Application]::Run($f)`;
  const tt = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', kichBan], {
    env: { ...process.env, TIEU_DE: tieuDe, MAU: mau, TOAN: toanManHinh ? '1' : '0', X: String(x), Y: String(y), W: String(width), H: String(height) },
    stdio: 'ignore',
  });
  const han = Date.now() + 15000;
  while (Date.now() < han) {
    if (tieuDeCuaSoTruoc() === tieuDe) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  return { dong: () => tt.kill() };
}
