'use strict';
// CLAUDIA_DEMO=1: a scripted smoke test. No network and no login: the limits are fake (28% used, so 72%
// left, resetting at 16:10). It wakes the pet, walks it, hops it onto a test window (Notepad on Windows,
// a window of its own elsewhere), rides and drops off that window, opens the pie by pressing and holding
// the pet (through the page's real mousedown, with a fake cursor and button), points at Focus, lets go,
// runs each mode for a moment, then puts the pet back to bed and quits.
//
// It writes, in CLAUDIA_DEMO_DIR (default: <logs>/demo):
//   state.log            one JSON line per second and per event, with the pet's state
//   moments/NN-label     an empty file at each labelled moment (for anything that wants to take screenshots)
//   app-NN-label.png     the app's own windows at that moment, composited where they sit on screen
//                        (never the rest of the screen)
// and prints the checks at the end. CLAUDIA_DEMO_STAY=1 keeps it running afterwards.
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, nativeImage, screen } = require('electron');
const geom = require('./geom');
const { Rect } = geom;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clock = () => Date.now() / 1000;

async function waitFor(fn, ms, every = 100) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (fn()) return true; } catch (_) { /* keep waiting */ }
    await sleep(every);
  }
  return false;
}

async function run(shell) {
  const pet = shell.pet;
  const dir = path.resolve(process.env.CLAUDIA_DEMO_DIR || path.join(app.getPath('logs'), 'demo'));
  const momentsDir = path.join(dir, 'moments');
  fs.mkdirSync(momentsDir, { recursive: true });
  for (const f of fs.readdirSync(momentsDir)) fs.rmSync(path.join(momentsDir, f), { force: true });
  const stateLog = path.join(dir, 'state.log');
  fs.writeFileSync(stateLog, '');
  const started = Date.now();
  const checks = {};
  let testWin = null, testId = null, momentN = 0;

  const write = (event, extra = {}) => {
    const line = JSON.stringify({ t: ((Date.now() - started) / 1000).toFixed(1), event, ...extra, pet: pet.dump(), menu: shell.panel.isVisible() });
    fs.appendFileSync(stateLog, line + '\n');
    if (event !== 'tick') console.log(line);
  };
  const check = (name, ok, detail) => { checks[name] = !!ok; write('check', { name, ok: !!ok, detail }); };
  const ticker = setInterval(() => write('tick'), 1000);
  const watchdog = setTimeout(() => finish('watchdog: the demo took too long'), 300e3);

  // Someone's at the computer (so it doesn't nap), unless a step lets it go quiet on purpose.
  let present = true;
  const presence = setInterval(() => { if (present) pet.fakeLastInput = clock(); }, 500);

  async function moment(label) {
    momentN += 1;
    const name = `${String(momentN).padStart(2, '0')}-${label}`;
    const tmp = path.join(momentsDir, `.${name}`);
    fs.writeFileSync(tmp, '');
    fs.renameSync(tmp, path.join(momentsDir, name));
    write('moment', { label: name });
    await composite(name);
    await sleep(1200);  // hold the scene a moment for any outside screenshot
  }

  async function composite(name) {
    const wins = [pet.bedWin, testWin, pet.petWin, shell.panel].filter((w) => w && !w.isDestroyed() && w.isVisible());
    const shots = [];
    for (const w of wins) {
      try {
        const img = await w.webContents.capturePage();
        if (!img.isEmpty()) shots.push({ b: w.getBounds(), img });
      } catch (_) { /* skip that one */ }
    }
    if (!shots.length) return;
    const d = screen.getPrimaryDisplay();
    let r = shots.map((s) => s.b).reduce((a, b) => {
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
    });
    const pad = 30, B = d.bounds;
    const x0 = Math.max(B.x, r.x - pad), y0 = Math.max(B.y, r.y - pad);
    const x1 = Math.min(B.x + B.width, r.x + r.width + pad), y1 = Math.min(B.y + B.height, r.y + r.height + pad);
    r = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    const scale = shots[0].img.getSize().width / shots[0].b.width || 1;
    const W = Math.round(r.width * scale), H = Math.round(r.height * scale);
    const buf = Buffer.alloc(W * H * 4);
    const floorY = Math.round((d.workArea.y + d.workArea.height - r.y) * scale);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, v = y >= floorY ? 60 : ((x >> 4) + (y >> 4)) % 2 ? 222 : 232;  // the taskbar dark, the screen a light check
      buf[i] = buf[i + 1] = buf[i + 2] = v; buf[i + 3] = 255;
    }
    for (const { b, img } of shots) {
      const { width: iw, height: ih } = img.getSize();
      const src = img.toBitmap();
      const ox = Math.round((b.x - r.x) * scale), oy = Math.round((b.y - r.y) * scale);
      for (let y = 0; y < ih; y++) {
        const ty = oy + y;
        if (ty < 0 || ty >= H) continue;
        for (let x = 0; x < iw; x++) {
          const tx = ox + x;
          if (tx < 0 || tx >= W) continue;
          const s = (y * iw + x) * 4, t = (ty * W + tx) * 4, a = src[s + 3] / 255;
          if (a === 0) continue;
          for (let c = 0; c < 3; c++) buf[t + c] = Math.min(255, src[s + c] + buf[t + c] * (1 - a));  // premultiplied
        }
      }
    }
    try { fs.writeFileSync(path.join(dir, `app-${name}.png`), nativeImage.createFromBitmap(buf, { width: W, height: H }).toPNG()); } catch (_) { /* best effort */ }
  }

  const area = () => geom.primary().visibleFrame;  // Cocoa coordinates
  const parkMouse = () => { const a = area(); pet.fakeMouse = { x: a.minX + 30, y: a.maxY - 30 }; };
  const steps = (...list) => { pet.plan = list; pet.stepStart = null; };

  /** Presses the pet through its page, like a real click: mousedown, then (later) mouseup. */
  const petPoint = () => ({ x: 130, y: 130 - 23 });
  const press = (win, p, type) => win.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), button: 'left', clickCount: 1 });

  async function finish(problem) {
    clearInterval(ticker);
    clearInterval(presence);
    clearTimeout(watchdog);
    if (testWin && !testWin.isDestroyed()) testWin.destroy();
    if (problem) write('problem', { problem });
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([n]) => n);
    write('done', { checks, failed });
    const flag = path.join(momentsDir, `${String(++momentN).padStart(2, '0')}-done`);
    fs.writeFileSync(flag, '');
    console.log(`demo: ${Object.keys(checks).length - failed.length}/${Object.keys(checks).length} checks passed${failed.length ? ' (failed: ' + failed.join(', ') + ')' : ''}`);
    console.log(`demo: state log ${stateLog}`);
    if (process.env.CLAUDIA_DEMO_STAY !== '1') setTimeout(() => app.exit(failed.length || problem ? 1 : 0), 500);
  }

  try {
    // Fake limits: 28% of the session used (72% left), resetting at 16:10 today; 41% of the week.
    const reset = new Date(); reset.setHours(16, 10, 0, 0);
    shell.deliverLimits(JSON.stringify({ session: { used: 28, resetsAt: reset.getTime() }, weekly: { used: 41, resetsAt: Date.now() + 3 * 86400e3 } }));
    parkMouse();
    check('pages loaded', await waitFor(() => pet.ready && pet.bedReady && shell.pageReady, 20000));
    await sleep(1500);
    check('asleep in bed', pet.inBed && pet.bedWin.isVisible() && !pet.petWin.isVisible());
    await moment('asleep-in-bed');

    // The mouse moves: it gets up, says hi, shuffles off the bed and drops to the floor.
    const home = pet.homeCenter;
    pet.fakeMouse = { x: home.x - 260, y: home.y + 160 };
    await sleep(200);
    pet.fakeMouse = { x: home.x - 200, y: home.y + 180 };
    check('woke on mouse move', await waitFor(() => !pet.inBed, 3000));
    parkMouse();
    check('down on the floor', await waitFor(() => pet.standing && pet.standing.id === 0, 15000));
    pet.awakeSince = clock() - 200;  // fully curious: its normal walking pace
    pet.awakeUntil = clock() + 600;

    // A walk along the top of the taskbar.
    const floorY = area().minY + 17;
    const startX = pet.pos.x;
    steps({ k: 'walk', to: { x: startX - 260, y: floorY }, speed: 70, gait: 'walk' }, { k: 'wait', t: 60 });
    await sleep(1800);
    await moment('walking');
    check('walked along the floor', await waitFor(() => pet.pos.x < startX - 250, 15000), `from ${Math.round(startX)} to ${Math.round(pet.pos.x)}`);

    // A test window to hop onto.
    const wa = screen.getPrimaryDisplay().workArea;
    const ww = Math.round(Math.min(560, wa.width * 0.45)), wh = 260;
    const rect = { x: wa.x + wa.width - ww - 150, y: wa.y + wa.height - wh - 230, width: ww, height: wh };
    const target = await openTestWindow(shell, rect);
    testWin = target.win;
    testId = target.id;
    write('test window', { kind: target.kind, id: testId, rect });
    check('test window open', testId != null);
    if (testId != null) {
      await sleep(600);
      pet.leaveHome();
      steps({ k: 'flyOnto', id: testId, at: 0.5 }, { k: 'fall' }, { k: 'wait', t: 60 });
      check('landed on the window', await waitFor(() => pet.standing && pet.standing.id === testId, 15000));
      await sleep(1400);
      await moment('on-a-window');

      // It rides the window while it moves...
      const before = pet.pos.x;
      for (let i = 1; i <= 16; i++) {
        await target.move({ ...rect, x: rect.x - i * 10 });
        await sleep(90);
      }
      await sleep(500);
      check('rode the moving window', Math.abs(pet.pos.x - (before - 160)) < 12 && pet.standing && pet.standing.id === testId, `moved ${Math.round(pet.pos.x - before)} px`);
      await moment('riding-the-window');

      // ...and falls when it closes.
      await target.close();
      testWin = null;
      check('fell when the window closed', await waitFor(() => pet.standing && pet.standing.id === 0, 8000));
      await sleep(1300);
      await moment('fell-to-the-floor');
    }

    // Press and hold: the pie menu opens round its head. Point up at Focus.
    steps({ k: 'wait', t: 120 });
    await sleep(400);
    pet.fakeMouse = { ...pet.pos };
    await sleep(100);
    pet.fakeButton = true;
    press(pet.petWin, petPoint(), 'mouseDown');
    check('pie opened on press and hold', await waitFor(() => shell.panel.isVisible() && pet.menuOpen, 2500));
    pet.fakeMouse = { x: pet.pos.x + 2, y: pet.pos.y + 55 };  // up, toward the middle slice
    await sleep(500);
    const pie = await shell.overlayJS('JSON.stringify({ hover, active, leftPct, flip, chipL: document.getElementById("chipL").textContent, chipR: document.getElementById("chipR").textContent })');
    const ps = pie ? JSON.parse(pie) : {};
    write('pie', ps);
    check('focus highlighted', ps.hover === 1, pie);
    check('usage rim shows 72% left', ps.leftPct === 72 && /72%/.test(ps.chipR || ''), ps.chipR);
    check('resets 16:10', /resets 4:10\s?pm|resets 16:10/i.test(ps.chipL || ''), ps.chipL);
    const b = shell.panel.getBounds(), taskbarTop = wa.y + wa.height;
    write('pie bounds', { bounds: b, taskbarTop });
    await moment('pie-focus-highlighted');

    // Let go on Focus: a focus session at its desk.
    pet.fakeButton = false;
    press(pet.petWin, petPoint(), 'mouseUp');
    check('focus started from the pie', await waitFor(() => pet.petMode === 'focus', 2500));
    parkMouse();
    check('pie closed after picking', await waitFor(() => !shell.panel.isVisible(), 3000));
    check('at its desk', await waitFor(() => pet.sentMode === 'work', 12000));
    await sleep(800);
    await moment('focus-at-the-desk');
    // Demo timing: 12 s of focus, then the stretch break.
    check('stretch break after focus', await waitFor(() => pet.breakUntil != null, 16000));
    await sleep(2500);
    await moment('stretch-break');

    // Play: catch me.
    pet.startMode('play');
    check('play started', pet.petMode === 'play' && !!pet.game);
    await waitFor(() => pet.plan[0] && pet.plan[0].k === 'dart', 4000);
    await waitFor(() => pet.plan[0] && pet.plan[0].k !== 'dart', 3000);
    pet.fakeButton = false;
    press(pet.petWin, petPoint(), 'mouseDown');
    await sleep(60);
    press(pet.petWin, petPoint(), 'mouseUp');
    check('caught it', await waitFor(() => pet.game && pet.game.score >= 1, 2000));
    await sleep(600);
    await moment('play-catch-me');
    check('game over', await waitFor(() => !pet.game && pet.petMode == null, 18000));
    await sleep(1500);

    // Co-work: a body double at its desk. Go quiet and it checks in; come back and it says welcome back.
    pet.startMode('cowork');
    check('co-work started', pet.petMode === 'cowork');
    check('co-working at its desk', await waitFor(() => pet.sentMode === 'work', 12000));
    await sleep(600);
    await moment('co-work');
    present = false;
    pet.fakeLastInput = clock() - 1;
    check('checks in when you go quiet', await waitFor(() => pet.plan[0] && pet.plan[0].k === 'react' && pet.plan[0].name === 'checkin', 12000));
    await sleep(900);
    await moment('co-work-check-in');
    present = true;
    pet.fakeLastInput = clock();
    check('welcomes you back', await waitFor(() => pet.plan[0] && pet.plan[0].k === 'react' && pet.plan[0].name === 'welcomeBack', 6000));
    await waitFor(() => pet.sentMode === 'work', 6000);

    // Let go first, then click a slice: hold, release on the pet, click "stop" on co-work.
    pet.fakeMouse = { ...pet.pos };
    await sleep(100);
    pet.fakeButton = true;
    press(pet.petWin, petPoint(), 'mouseDown');
    await waitFor(() => shell.panel.isVisible(), 2500);
    await sleep(300);
    pet.fakeButton = false;
    press(pet.petWin, petPoint(), 'mouseUp');
    await sleep(500);
    check('pie stays open after letting go on the pet', shell.panel.isVisible() && pet.petMode === 'cowork');
    await moment('pie-open-after-letting-go');
    const lab = await shell.overlayJS('(() => { const r = document.querySelector(".lab[data-m=cowork]").getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2, document.querySelector(".lab[data-m=cowork]").textContent]); })()');
    const [lx, ly, ltext] = lab ? JSON.parse(lab) : [0, 0, ''];
    write('stop label', { lx, ly, ltext });
    press(shell.panel, { x: lx, y: ly }, 'mouseDown');
    await sleep(60);
    press(shell.panel, { x: lx, y: ly }, 'mouseUp');
    check('clicking a slice stops co-work', await waitFor(() => pet.petMode == null, 2500), ltext);
    parkMouse();
    await sleep(2500);

    // Back to bed.
    pet.comeHome();
    check('back in bed', await waitFor(() => pet.inBed, 25000));
    await sleep(1200);
    await moment('back-in-bed');

    // The tray menu: each item's own click handler, as a click on it would run it.
    const find = (label, menu) => {
      for (const it of menu.items) {
        if (it.label === label) return it;
        if (it.submenu) { const found = find(label, it.submenu); if (found) return found; }
      }
      return null;
    };
    const item = (label) => {
      const it = find(label, shell.menu);
      if (!it) throw new Error(`no tray item "${label}"`);
      return it;
    };
    const click = (label) => { item(label).click({}, null, null); };
    const pageOpacity = (w) => w.webContents.executeJavaScript('document.documentElement.style.opacity');
    click('Aqua');
    check('tray: theme', shell.prefs.get('theme') === 'aqua' && shell.theme === 'aqua');
    click('85%');
    await sleep(300);
    check('tray: opacity', (await pageOpacity(pet.petWin)) === '0.85' && (await pageOpacity(pet.bedWin)) === '0.85');
    click('Hide Pet');
    check('tray: hide pet', !pet.petWin.isVisible() && !pet.bedWin.isVisible() && item('Show Pet') != null);
    click('Show Pet');
    check('tray: show pet', pet.bedWin.isVisible() && item('Hide Pet') != null);
    click('Ghost Mode (click-through)');
    check('tray: ghost on', shell.prefs.get('ghost') === true && pet.interactive === false);
    click('Ghost Mode (click-through)');
    check('tray: ghost off', shell.prefs.get('ghost') === false && pet.interactive === true);
    click('Always on Top');
    check('tray: always on top off', shell.prefs.get('onTop') === false && !pet.petWin.isAlwaysOnTop());
    click('Always on Top');
    check('tray: always on top on', shell.prefs.get('onTop') === true && pet.petWin.isAlwaysOnTop());
    click('Call Pet');
    check('tray: call pet', await waitFor(() => !pet.inBed && pet.petWin.isVisible(), 3000));
    click('Focus with Pet · 25 min');
    check('tray: focus 25', await waitFor(() => pet.focus != null && pet.focus.end - pet.focus.start === 12, 2000));  // demo timing: 12 s
    click('End Focus Session');
    check('tray: end focus', await waitFor(() => pet.focus == null && !pet.petMode, 2000));
    click('Play · catch me');
    check('tray: modes submenu', await waitFor(() => pet.petMode === 'play', 2000));
    click('Stop');
    check('tray: stop', await waitFor(() => !pet.petMode, 2000));
    click('Show Usage');
    check('tray: show usage', await waitFor(() => shell.panel.isVisible(), 2000));
    await sleep(800);
    await moment('show-usage-from-tray');
    click('Bubblegum');
    click('70%');
    await finish();
  } catch (err) {
    await finish(String((err && err.stack) || err));
  }
}

/**
 * A window to stand on: Notepad on Windows, found with the Win32 window list and moved with
 * SetWindowPos; else (or if that fails) a plain window of this app's own, passed to the pet as if it
 * were another app's. Returns { kind, id, win, move(rect), close() }.
 */
async function openTestWindow(shell, rect) {
  const pet = shell.pet, win32 = shell.win32;
  if (win32.available) {
    try {
      const { spawn } = require('child_process');
      const before = new Set(win32.listWindows().map((w) => w.id));
      const child = spawn('notepad.exe', [], { detached: true, stdio: 'ignore' });
      child.unref();
      let found = null;
      await waitFor(() => {
        const fresh = win32.listWindows().filter((w) => !before.has(w.id) && !w.topmost && w.pid !== process.pid);
        found = fresh.find((w) => w.pid === child.pid || w.cls === 'Notepad') || null;
        return !!found;
      }, 10000, 200);
      if (found) {
        const id = found.id;
        win32.moveWindow(id, rect);
        return { kind: `notepad (${found.cls})`, id, win: null,
          move: async (r) => { win32.moveWindow(id, r); },
          close: async () => { win32.closeWindow(id); } };
      }
    } catch (_) { /* fall back to our own window */ }
  }
  const win = new BrowserWindow({
    ...rect, show: false, frame: false, resizable: false, focusable: false, skipTaskbar: true, hasShadow: true,
    backgroundColor: '#f4f1fb', title: 'Claudia test window',
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  const html = '<body style="margin:0;font:13px system-ui;color:#2a2238;background:#f4f1fb">'
    + '<div style="height:30px;background:#e3dcf5;display:flex;align-items:center;padding-left:12px">Claudia test window</div>'
    + '<p style="padding:16px">A window for the pet to stand on.</p></body>';
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  win.showInactive();
  const id = 900001;
  const inject = () => {
    const b = win.getBounds();
    pet.extraWindows = [{ id, rect: geom.fromScreenRect(b), layer: 0, alpha: 1, pid: -1, cls: 'ClaudiaDemo', title: '' }];
  };
  inject();
  return { kind: 'own window', id, win,
    move: async (r) => { win.setBounds(r); inject(); },
    close: async () => { pet.extraWindows = []; win.destroy(); } };
}

module.exports = { run };
