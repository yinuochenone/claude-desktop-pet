'use strict';
// The few Win32 calls the pet needs, through koffi (a prebuilt FFI, nothing to compile). Loaded only on
// Windows; everywhere else `available` is false and the window list is empty, so the app still runs
// (the pet just walks along the bottom of the screen).
//
// Window rectangles come from DWM's extended frame bounds (what you see, without the invisible resize
// borders), in physical pixels, and are turned into DIPs with Electron's screen.screenToDipRect.

const api = { available: false };
module.exports = api;

if (process.platform === 'win32') {
  try {
    load();
    api.available = true;
  } catch (err) {
    api.loadError = String((err && err.message) || err);
  }
}

function load() {
  const koffi = require('koffi');
  const { screen } = require('electron');

  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const dwmapi = koffi.load('dwmapi.dll');

  // HWNDs fit in 32 bits (sign-extended on 64-bit Windows), so plain numbers are fine as ids.
  koffi.alias('HWND', 'intptr');
  // Win32's BOOL is a 4-byte int, not C++'s 1-byte bool.
  koffi.alias('BOOL', 'int');
  const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
  const LASTINPUTINFO = koffi.struct('LASTINPUTINFO', { cbSize: 'uint32', dwTime: 'uint32' });
  const EnumWindowsProc = koffi.proto('BOOL __stdcall EnumWindowsProc(HWND hwnd, intptr lParam)');

  const EnumWindows = user32.func('__stdcall', 'EnumWindows', 'BOOL', [koffi.pointer(EnumWindowsProc), 'intptr']);
  const IsWindowVisible = user32.func('BOOL __stdcall IsWindowVisible(HWND hwnd)');
  const IsIconic = user32.func('BOOL __stdcall IsIconic(HWND hwnd)');
  const GetWindowLongPtrW = user32.func('intptr __stdcall GetWindowLongPtrW(HWND hwnd, int index)');
  const SetWindowLongPtrW = user32.func('intptr __stdcall SetWindowLongPtrW(HWND hwnd, int index, intptr value)');
  const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(HWND hwnd, _Out_ uint32 *pid)');
  const GetClassNameW = user32.func('int __stdcall GetClassNameW(HWND hwnd, void *name, int max)');
  const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(HWND hwnd, void *text, int max)');
  const GetLayeredWindowAttributes = user32.func('BOOL __stdcall GetLayeredWindowAttributes(HWND hwnd, _Out_ uint32 *key, _Out_ uint8 *alpha, _Out_ uint32 *flags)');
  const GetAsyncKeyState = user32.func('int16 __stdcall GetAsyncKeyState(int key)');
  const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int index)');
  const GetLastInputInfo = user32.func('BOOL __stdcall GetLastInputInfo(_Inout_ LASTINPUTINFO *info)');
  const SetWindowPos = user32.func('BOOL __stdcall SetWindowPos(HWND hwnd, HWND after, int x, int y, int cx, int cy, uint32 flags)');
  const PostMessageW = user32.func('BOOL __stdcall PostMessageW(HWND hwnd, uint32 msg, uintptr wParam, intptr lParam)');
  const GetTickCount = kernel32.func('uint32 __stdcall GetTickCount()');
  const DwmGetWindowAttributeRect = dwmapi.func('__stdcall', 'DwmGetWindowAttribute', 'int32',
    ['HWND', 'uint32', koffi.out(koffi.pointer(RECT)), 'uint32']);
  const DwmGetWindowAttributeU32 = dwmapi.func('__stdcall', 'DwmGetWindowAttribute', 'int32',
    ['HWND', 'uint32', koffi.out(koffi.pointer('uint32')), 'uint32']);

  const GWL_EXSTYLE = -20;
  const WS_EX_TOPMOST = 0x8, WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, WS_EX_APPWINDOW = 0x40000;
  const WS_EX_LAYERED = 0x80000, WS_EX_NOACTIVATE = 0x08000000;
  const LWA_ALPHA = 0x2;
  const DWMWA_EXTENDED_FRAME_BOUNDS = 9, DWMWA_CLOAKED = 14;
  const VK_LBUTTON = 0x01, VK_RBUTTON = 0x02, SM_SWAPBUTTON = 23;
  const HWND_TOP = 0, HWND_BOTTOM = 1, HWND_TOPMOST = -1;
  const SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_NOOWNERZORDER = 0x200;
  const WM_CLOSE = 0x10;

  // The desktop, the taskbar and other bits of the shell are never somewhere to stand.
  const SHELL = new Set([
    'Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'NotifyIconOverflowWindow',
    'Windows.UI.Core.CoreWindow', 'XamlExplorerHostIslandWindow', 'TopLevelWindowForOverflowXamlIsland',
    'Shell_InputSwitchTopLevelWindow', 'ForegroundStaging', 'MultitaskingViewFrame', 'TaskListThumbnailWnd',
    'Windows.Internal.Shell.TabProxyWindow', 'ThumbnailDeviceHelperWnd', 'EdgeUiInputTopWndClass',
  ]);

  const textBuf = Buffer.alloc(512);
  const readText = (fn, hwnd) => {
    const n = fn(hwnd, textBuf, 256);
    return n > 0 ? textBuf.toString('utf16le', 0, n * 2) : '';
  };
  const exStyle = (hwnd) => Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE)) >>> 0;

  /** On-screen top-level windows, front to back: { id, rect (DIPs, top-left origin), topmost, alpha, pid, cls, title }. */
  api.listWindows = () => {
    const handles = [];
    EnumWindows((hwnd) => { handles.push(hwnd); return 1; }, 0);
    const out = [];
    for (const hwnd of handles) {
      if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) continue;
      const ex = exStyle(hwnd);
      if ((ex & WS_EX_TOOLWINDOW) && !(ex & WS_EX_APPWINDOW)) continue;
      if (ex & WS_EX_NOACTIVATE) continue;
      if ((ex & WS_EX_LAYERED) && (ex & WS_EX_TRANSPARENT)) continue;  // click-through overlays
      const cloaked = [0];
      if (DwmGetWindowAttributeU32(hwnd, DWMWA_CLOAKED, cloaked, 4) === 0 && cloaked[0]) continue;  // other desktops, suspended apps
      const cls = readText(GetClassNameW, hwnd);
      if (SHELL.has(cls)) continue;
      const r = {};
      if (DwmGetWindowAttributeRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, r, 16) !== 0) continue;
      const w = r.right - r.left, h = r.bottom - r.top;
      if (w <= 1 || h <= 1) continue;
      let alpha = 1;
      if (ex & WS_EX_LAYERED) {
        const key = [0], a = [255], flags = [0];
        if (GetLayeredWindowAttributes(hwnd, key, a, flags) && (flags[0] & LWA_ALPHA)) alpha = a[0] / 255;
      }
      const pid = [0];
      GetWindowThreadProcessId(hwnd, pid);
      const rect = screen.screenToDipRect(null, { x: r.left, y: r.top, width: w, height: h });
      out.push({
        id: Number(hwnd), rect, topmost: !!(ex & WS_EX_TOPMOST), alpha, pid: pid[0], cls,
        title: cls === 'CabinetWClass' ? readText(GetWindowTextW, hwnd) : '',
      });
    }
    return out;
  };

  /** Whether the (logical) left mouse button is down right now, wherever the pointer is. */
  api.leftButtonDown = () => {
    const key = GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON;
    return (GetAsyncKeyState(key) & 0x8000) !== 0;
  };

  /** Seconds since the last mouse move, click or key press, in any app. */
  api.idleSeconds = () => {
    const info = { cbSize: 8, dwTime: 0 };
    if (!GetLastInputInfo(info)) return 0;
    return Math.max(0, ((GetTickCount() - info.dwTime) >>> 0) / 1000);
  };

  const hwndOf = (win) => {
    const b = win.getNativeWindowHandle();
    // Signed, to match the sign-extended HWNDs that EnumWindows hands back as intptr.
    return b.length >= 8 ? Number(b.readBigInt64LE(0)) : b.readInt32LE(0);
  };
  api.hwndOf = hwndOf;

  /** Keeps a window out of Alt+Tab (a tool window), as the Mac's panels are. */
  api.makeToolWindow = (win) => {
    const hwnd = hwndOf(win);
    const ex = exStyle(hwnd);
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW);
  };

  /** To the very top of the always-on-top band, above the taskbar. */
  api.raise = (win) => {
    SetWindowPos(hwndOf(win), HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
  };

  /** Under every other window: the pet living on the desktop, like a widget. */
  api.sendToBottom = (win) => {
    SetWindowPos(hwndOf(win), HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
  };

  // For the demo's test window (another app's window, e.g. Notepad).
  api.moveWindow = (id, dipRect) => {
    const r = screen.dipToScreenRect(null, dipRect);
    return SetWindowPos(id, HWND_TOP, r.x, r.y, r.width, r.height, SWP_NOACTIVATE | SWP_NOZORDER);
  };
  api.closeWindow = (id) => PostMessageW(id, WM_CLOSE, 0, 0);
}
