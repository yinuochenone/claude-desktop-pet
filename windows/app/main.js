'use strict';
// Claudia for Windows: the app shell, a port of AppDelegate in src/main.swift. It owns the pie menu
// window (src/overlay.html), the tray icon (the Mac's ✦ menu-bar item), the settings, and the usage
// numbers; the pet itself is in pet.js.
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, globalShortcut, nativeImage, session, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');

// A separate profile (settings and logs), for testing without touching a real install.
if (process.env.CLAUDIA_PROFILE_DIR) {
  const dir = path.resolve(process.env.CLAUDIA_PROFILE_DIR);
  app.setPath('userData', dir);
  app.setAppLogsPath(path.join(dir, 'logs'));
}
// The pet's pages must keep drawing while the app is in the background (it always is).
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
if (process.platform === 'win32') app.setAppUserModelId('com.yinuo.claudia');

const DEMO = !!process.env.CLAUDIA_DEMO && process.env.CLAUDIA_DEMO !== '0';
const ROOT = path.join(__dirname, '..');
const PAGES = path.join(ROOT, 'gen', 'pages');
const ICONS = path.join(ROOT, 'gen', 'icons');
const THEMES = ['bubblegum', 'aqua', 'cyber'];
const OPACITIES = [100, 85, 70, 50];
const MENU_SIZE = { width: 320, height: 132 };

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (shell) shell.callPet(); });
  app.on('window-all-closed', () => { /* lives in the tray */ });
  app.whenReady().then(() => { shell = new Shell(); });
  app.on('will-quit', () => { if (shell) shell.shutdown(); });
}

let shell = null;

/** A transparent, frameless, always-on-top window that stays out of the taskbar and never takes focus. */
function makeWindow({ name, width, height, file, search }) {
  const mac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width, height, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, focusable: false, alwaysOnTop: true, thickFrame: false, roundedCorners: false,
    acceptFirstMouse: true, title: 'Claudia',
    ...(mac ? { type: 'panel' } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false, spellcheck: false, devTools: !app.isPackaged,
    },
  });
  win.claudiaName = name;
  win.setAlwaysOnTop(true, 'floating');
  if (mac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(PAGES, file), search ? { search } : undefined);
  if (process.platform === 'win32') {
    const win32 = require('./win32');
    if (win32.available) { try { win32.makeToolWindow(win); } catch (_) { /* still works, just shows in Alt+Tab */ } }
  }
  return win;
}

class Shell {
  constructor() {
    const { Prefs } = require('./prefs');
    const { LimitsFetcher } = require('./limits');
    const { UsageStore } = require('./usage');
    const { Pet } = require('./pet');
    this.win32 = require('./win32');
    this.prefs = new Prefs(app.getPath('userData'));
    this.logsDir = app.getPath('logs');
    this.fetcher = new LimitsFetcher(this.logsDir);
    this.store = new UsageStore();
    this.pageReady = false;
    this.scanning = false;
    this.fetching = false;
    this.latest = null;
    this.latestLimits = null;
    this.statsTimer = null;
    this.pointerTimer = null;
    this.raiseTimer = null;
    this.lastPointer = null;
    this.lastDragging = false;
    this.menuGen = 0;
    this.leftPct = null;

    if (process.platform === 'darwin' && app.dock) app.dock.hide();
    this.lockDownNetwork();

    this.makePanel();
    this.pet = new Pet({ makeWindow, petPage: 'pet.html', prefs: this.prefs, win32: this.win32, powerMonitor });
    this.pet.onLongPress = () => this.showPie(true);
    this.pet.onPieRelease = (m) => this.pieReleased(m);
    this.pet.onModeChange = (m) => {
      if (this.pageReady) this.overlayJS(`modeState('${m}', ${JSON.stringify(this.pet.modeStatus)})`);
      this.makeMenu();
    };

    ipcMain.on('webkit', (e, name, body) => this.message(e.sender, name, body));
    ipcMain.on('press', (_e, type) => this.pet.onPagePress(type));

    const cached = this.prefs.get('lastLimits', null);
    if (cached) this.deliverLimits(cached, true);
    this.makeTray();
    this.registerHotKeys();
    this.applyPrefs();
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
      screen.on(ev, () => setTimeout(() => this.pet.goHomeNow(), 300));
    }
    this.refreshTimer = setInterval(() => this.refresh(), 2000);
    this.refresh();
    // CLAUDIA_STATE_LOG=<file>: a line of state every 2 s, for checking a real run (no tokens in it, ever).
    if (process.env.CLAUDIA_STATE_LOG) {
      const file = path.resolve(process.env.CLAUDIA_STATE_LOG);
      const write = () => {
        let limits = null, usage = null;
        try { limits = JSON.parse(this.latestLimits); } catch (_) { /* none yet */ }
        try { usage = JSON.parse(this.latest); } catch (_) { /* none yet */ }
        const line = {
          t: new Date().toISOString(), win32: this.win32.available, win32Error: this.win32.loadError || null,
          pet: this.pet.dump(), menu: this.panel.isVisible(), pageReady: this.pageReady, limits, usage,
          windows: (this.pet.world || []).map((w) => ({ id: w.id, cls: w.cls, layer: w.layer, rect: String(w.rect) })),
        };
        try { fs.appendFileSync(file, JSON.stringify(line) + '\n'); } catch (_) { /* best effort */ }
      };
      this.stateTimer = setInterval(write, 2000);
    }
    if (DEMO) {
      require('./demo').run(this);
    } else {
      this.limitsTimer = setInterval(() => this.refreshLimits(), 60e3);
      this.refreshLimits();
    }
  }

  /** The pages only need their own files and the pixel font; the login only ever goes to api.anthropic.com. */
  lockDownNetwork() {
    const allowed = ['https://fonts.googleapis.com/', 'https://fonts.gstatic.com/', 'https://api.anthropic.com/'];
    session.defaultSession.webRequest.onBeforeRequest((details, done) => {
      const u = details.url;
      const ok = /^(file|data|blob|devtools|chrome-extension):/i.test(u) || allowed.some((a) => u.startsWith(a));
      done({ cancel: !ok });
    });
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  }

  // MARK: Settings

  get theme() { const t = this.prefs.get('theme', ''); return THEMES.includes(t) ? t : THEMES[0]; }
  /** 70% unless you pick another, as on the Mac. */
  get opacity() { const o = Number(this.prefs.get('opacity', 70)); return OPACITIES.includes(o) ? o / 100 : 0.7; }

  applyPrefs() {
    const onTop = this.prefs.get('onTop', true);
    const ghost = !!this.prefs.get('ghost', false);
    const petShown = this.prefs.get('petShown', true);
    const roams = this.prefs.get('petRoams', true);
    this.panel.setIgnoreMouseEvents(ghost);
    this.pet.apply({ theme: this.theme, onTop, opacity: this.opacity, ghost, roams, shown: petShown });
    if (!petShown) this.hideStats();
    this.pet.demoTiming = DEMO || !!this.prefs.get('demoTiming', false);
    this.makeMenu();
    if (this.pageReady) this.overlayJS(`setTheme('${this.theme}')`);
  }

  toggle(key, fallback) { this.prefs.set(key, !this.prefs.get(key, fallback)); this.applyPrefs(); }

  // MARK: Tray (the Mac's ✦ menu)

  makeTray() {
    // On Windows the .ico holds 16 to 256 px, so the tray picks the right one for the display's scaling.
    const file = process.platform === 'win32' ? 'icon.ico' : 'tray.png';
    this.tray = new Tray(nativeImage.createFromPath(path.join(ICONS, file)));
    this.tray.setToolTip('Claudia');
    // A left click opens the same menu (Windows shows it only on right-click by default).
    this.tray.on('click', () => this.tray.popUpContextMenu());
    this.makeMenu();
  }

  makeMenu() {
    if (!this.tray) return;
    const p = this.prefs, pet = this.pet;
    const shown = p.get('petShown', true);
    const win = process.platform === 'win32';
    const keys = win; // global shortcuts are only registered on Windows (on a Mac the real app owns them)
    const mode = pet.petMode || '';
    const modeItem = (label, name) => ({
      label, type: 'checkbox', checked: mode === name,
      click: () => { if (!pet.isShown) this.toggleHidden(); if (mode === name) pet.stopMode(); else pet.startMode(name); },
    });
    const template = [
      { label: 'Focus with Pet · 25 min', accelerator: keys ? 'Ctrl+Alt+F' : undefined, registerAccelerator: false, click: () => this.startFocus(25) },
      { label: 'Focus with Pet · 45 min', click: () => this.startFocus(45) },
      { label: 'End Focus Session', click: () => pet.endFocus() },
      { label: 'Modes', submenu: [
        modeItem('Focus · 60 min, then stretch', 'focus'),
        modeItem('Play · catch me', 'play'),
        modeItem('Co-work · body double', 'cowork'),
        { type: 'separator' },
        { label: 'Stop', enabled: !!mode, click: () => pet.stopMode() },
      ] },
      { label: 'Demo Timing (seconds, not minutes)', type: 'checkbox', checked: !!p.get('demoTiming', false), click: () => this.toggle('demoTiming', false) },
      { type: 'separator' },
      { label: 'Call Pet', accelerator: keys ? 'Ctrl+Alt+P' : undefined, registerAccelerator: false, click: () => this.callPet() },
      { label: shown ? 'Hide Pet' : 'Show Pet', accelerator: keys ? 'Ctrl+Alt+H' : undefined, registerAccelerator: false, click: () => this.toggleHidden() },
      { label: 'Show Usage', click: () => this.showPie(false) },
      { label: 'Pet Roams', type: 'checkbox', checked: !!p.get('petRoams', true), click: () => this.toggle('petRoams', true) },
      { type: 'separator' },
      { label: 'Theme', submenu: THEMES.map((t) => ({
        label: t[0].toUpperCase() + t.slice(1), type: 'radio', checked: this.theme === t,
        click: () => { p.set('theme', t); this.applyPrefs(); },
      })) },
      { label: 'Opacity', submenu: OPACITIES.map((o) => ({
        label: `${o}%`, type: 'radio', checked: Math.round(this.opacity * 100) === o,
        click: () => { p.set('opacity', o); this.applyPrefs(); },
      })) },
      { label: 'Always on Top', type: 'checkbox', checked: !!p.get('onTop', true), click: () => this.toggle('onTop', true) },
      { label: 'Ghost Mode (click-through)', type: 'checkbox', checked: !!p.get('ghost', false), click: () => this.toggle('ghost', false) },
      { label: 'Open at Login', type: 'checkbox', enabled: win, checked: win && app.getLoginItemSettings().openAtLogin,
        click: (item) => { app.setLoginItemSettings({ openAtLogin: item.checked }); this.makeMenu(); } },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ];
    this.menu = Menu.buildFromTemplate(template);
    this.tray.setContextMenu(this.menu);
    const left = this.leftPct;
    this.tray.setToolTip(left == null ? 'Claudia' : `Claudia · ${left}% left`);
  }

  /** Ctrl+Alt+P calls the pet, Ctrl+Alt+H hides it, Ctrl+Alt+F starts a quick focus session (⌃⌥ on the Mac). */
  registerHotKeys() {
    if (process.platform !== 'win32') return;
    const keys = { 'Control+Alt+P': () => this.callPet(), 'Control+Alt+H': () => this.toggleHidden(), 'Control+Alt+F': () => this.focusKey() };
    for (const [k, fn] of Object.entries(keys)) { try { globalShortcut.register(k, fn); } catch (_) { /* taken: the tray still has it */ } }
  }

  callPet() { if (!this.pet.isShown) this.toggleHidden(); this.pet.call(); }
  focusKey() { if (!this.pet.isShown) this.toggleHidden(); this.pet.focusKey(); }
  startFocus(min) { if (!this.pet.isShown) this.toggleHidden(); this.pet.startFocus(min); }
  toggleHidden() { this.toggle('petShown', true); }

  // MARK: The pie menu

  /** The pie menu. It stays hidden until the pet is held, then sits round it. */
  makePanel() {
    this.panel = makeWindow({ name: 'menu', width: MENU_SIZE.width, height: MENU_SIZE.height, file: 'overlay.html' });
    this.panel.setAlwaysOnTop(true, 'pop-up-menu');
    this.panel.webContents.on('did-finish-load', () => {
      this.pageReady = true;
      this.overlayJS("document.documentElement.style.opacity = '0'");
      this.applyPrefs();
      // The last good numbers first, so a failed refresh since launch doesn't blank them.
      const good = this.prefs.get('lastLimits', null);
      if (good) this.overlayJS(`limits(${good})`);
      if (this.latestLimits) this.overlayJS(`limits(${this.latestLimits})`);
      if (this.latest) this.overlayJS(`update(${this.latest})`);
    });
  }

  overlayJS(code) {
    if (!this.pageReady || this.panel.isDestroyed()) return Promise.resolve(null);
    return this.panel.webContents.executeJavaScript(code).catch(() => null);
  }

  /**
   * Pops the pie menu up round the pet. Opened by holding the pet, it follows that same press: drag
   * toward a slice and let go to pick it. Let go on the pet, and it stays open to click for a while.
   */
  showPie(dragging) {
    const pet = this.pet;
    if (!pet.isShown) return;
    this.menuGen += 1;
    pet.menuOpen = true;
    pet.companion = this.panel;
    pet.placeMenu(this.panel);
    if (!this.panel.isVisible()) this.panel.showInactive();
    // Above the pet, and above the taskbar too: the pet often stands just over it, and the pie's
    // labels hang below its feet. Under the taskbar they'd be hidden.
    this.raisePanel();
    clearInterval(this.raiseTimer);
    this.raiseTimer = setInterval(() => { if (this.panel.isVisible()) this.raisePanel(); }, 1000);
    this.holdStats(dragging, 6);
    this.lastPointer = null;
    const m = geom().toScreenPoint(pet.mouse), b = this.panel.getBounds();
    // A menu has to be read: never see-through, whatever the pet's opacity.
    this.overlayJS(`document.documentElement.style.transition = 'opacity .12s'; document.documentElement.style.opacity = '1'; `
      + `modeState('${pet.petMode || ''}', ${JSON.stringify(pet.modeStatus)}); `
      + `pie.open(${dragging}, ${pet.menuFlipped}, ${Math.round(m.x - b.x)}, ${Math.round(m.y - b.y)})`);
    clearInterval(this.pointerTimer);
    this.pointerTimer = setInterval(() => this.trackPointer(), 1000 / 60);
  }

  raisePanel() {
    if (this.win32.available) { try { this.win32.raise(this.panel); return; } catch (_) { /* fall back */ } }
    this.panel.moveTop();
  }

  /** Tells the page where the pointer is (it hears little itself: this app is never the active one). */
  trackPointer() {
    if (!this.pageReady || !this.panel.isVisible()) return;
    const m = geom().toScreenPoint(this.pet.mouse), b = this.panel.getBounds();
    const p = { x: Math.round(m.x - b.x), y: Math.round(m.y - b.y) };
    const dragging = this.pet.isHoldingMenu;
    if (this.lastPointer && p.x === this.lastPointer.x && p.y === this.lastPointer.y && dragging === this.lastDragging) return;
    this.lastPointer = p;
    this.lastDragging = dragging;
    this.overlayJS(`pie.point(${p.x}, ${p.y}, ${dragging})`);
  }

  /** The press that opened the menu came up: whatever slice it was pointing at gets picked. */
  pieReleased(mCocoa) {
    if (!this.pageReady || !this.panel.isVisible()) return;
    const m = geom().toScreenPoint(mCocoa), b = this.panel.getBounds();
    this.holdStats(false, 6);
    this.overlayJS(`pie.release(${Math.round(m.x - b.x)}, ${Math.round(m.y - b.y)})`);
  }

  /** The menu stays while the pointer's on it, then fades a moment after it leaves. */
  holdStats(hold, after = 2.5) {
    clearTimeout(this.statsTimer);
    this.statsTimer = null;
    if (hold) return;
    this.statsTimer = setTimeout(() => this.hideStats(), after * 1000);
  }

  hideStats() {
    clearTimeout(this.statsTimer);
    this.statsTimer = null;
    clearInterval(this.pointerTimer);
    this.pointerTimer = null;
    clearInterval(this.raiseTimer);
    this.raiseTimer = null;
    this.pet.menuOpen = false;
    if (!this.panel.isVisible()) return;
    const gen = this.menuGen;
    this.overlayJS("document.documentElement.style.transition = 'opacity .2s'; document.documentElement.style.opacity = '0'");
    setTimeout(() => {
      if (this.menuGen !== gen) return;  // opened again while it faded
      this.panel.hide();
      this.pet.companion = null;
    }, 220);
  }

  /** What overlay.html posts. */
  message(sender, name, body) {
    if (sender === this.panel.webContents) {
      if (name !== 'app' || !body || typeof body.cmd !== 'string') return;
      switch (body.cmd) {
        case 'dismiss': this.hideStats(); break;
        case 'hold': if (this.panel.isVisible()) this.holdStats(true); break;
        case 'release': if (this.panel.isVisible()) this.holdStats(false); break;
        case 'mode': {
          const n = typeof body.name === 'string' ? body.name : '';
          if (!n || this.pet.petMode === n) this.pet.stopMode(); else this.pet.startMode(n);
          this.holdStats(false, 1.1);  // long enough to see the button light up
          break;
        }
        case 'size':
          if (typeof body.w === 'number' && typeof body.h === 'number') {
            const b = this.panel.getBounds();
            this.panel.setBounds({ x: b.x, y: b.y, width: Math.ceil(body.w), height: Math.ceil(body.h) });
          }
          break;
        default: break;
      }
      return;
    }
    if (sender === this.pet.petWin.webContents && name === 'pet') return this.pet.onMessage('pet', body);
    if (sender === this.pet.bedWin.webContents && name === 'bed') return this.pet.onMessage('bed', body);
  }

  // MARK: Usage numbers

  refresh() {
    if (this.scanning) return;
    this.scanning = true;
    this.store.snapshot().then((json) => this.deliver(json));
  }

  deliver(json) {
    this.scanning = false;
    if (!json) return;
    this.latest = json;
    this.overlayJS(`update(${json})`);
  }

  refreshLimits() {
    if (this.fetching) return;
    this.fetching = true;
    this.fetcher.fetch().then((json) => this.deliverLimits(json), () => this.deliverLimits(JSON.stringify({ error: "couldn't reach claude (0)" })));
  }

  deliverLimits(json, cached = false) {
    if (!cached) this.fetching = false;
    let obj = null;
    try { obj = JSON.parse(json); } catch (_) { return; }
    this.latestLimits = json;
    if (!obj.error && !cached) this.prefs.set('lastLimits', json);  // shown right away on the next launch
    this.overlayJS(`limits(${json})`);
    // The pet runs on whichever is lower: session or weekly allowance left.
    const used = (k) => (obj[k] && typeof obj[k].used === 'number' ? obj[k].used : null);
    const session = used('session');
    if (session != null) {
      this.pet.setEnergy((100 - Math.max(session, used('weekly') || 0)) / 100);
      this.leftPct = Math.max(0, Math.min(100, 100 - Math.round(session)));
      this.makeMenu();
    }
  }

  shutdown() {
    globalShortcut.unregisterAll();
    clearInterval(this.refreshTimer);
    clearInterval(this.stateTimer);
    clearInterval(this.limitsTimer);
    this.pet.destroy();
    this.store.stop();
    this.prefs.flush();
  }
}

function geom() { return require('./geom'); }

module.exports = { makeWindow, PAGES, ICONS };
