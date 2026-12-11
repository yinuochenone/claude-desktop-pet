'use strict';
// The desktop pet: a port of src/Pet.swift. The behaviour lives here; pet.html (the Mac app's own page,
// unchanged) only draws it. Coordinates are Cocoa-style, like the Swift (origin at the bottom-left of
// the primary display, y going up; see geom.js), so each function below reads like its Swift original.
//
// What the Windows version leaves out, and why, is in README.md ("Windows"). In short: no eating dragged
// files, no desktop-folder or Dock-icon hopping, no hiding behind windows or icons, and no app-aware
// moods (headphones, glasses, quiet during calls). It can't be cut away behind a window that comes in
// front of the one it stands on, so it hops down instead.
const geom = require('./geom');
const { Rect } = geom;

/** Wide enough for its speech bubbles; everything but the body lets clicks through. */
const SIZE = { w: 260, h: 130 };
/** Body centre relative to the window's bottom-left; the 34×34 body box matches #pet in pet.html. */
const ANCHOR = { x: 130, y: 23 };
const HALF = 17;
/** The bedroom window, and where in it the sleeper's head lies (matches the bed art in pet.html). */
const BED_SIZE = { w: 80, h: 66 };
const PILLOW = { x: 45, y: 21 };
/** The part of the bed window the bed is drawn in (pet.html: 60×44, 4 px in from the right): it takes the clicks. */
const BED_ART = { x: 16, y: 0, w: 60, h: 44 };
const AWAKE_FOR = 300;
/** No mouse or keys for this long counts as away; when you come back, it says hello. */
const AWAY_AFTER = 600;
/** Out and about with nobody touching anything for this long, it dozes off where it is. */
const NAP_AFTER = 120;
const HOLD_FOR = 0.45;
/** The menu window is 320×132; the ring's centre sits 100 px down from its top, 32 px when flipped. */
const MENU_ABOVE = 100;

const clock = () => Date.now() / 1000;
const random = (lo, hi) => lo + Math.random() * (hi - lo);
const randomElement = (a) => (a.length ? a[Math.floor(Math.random() * a.length)] : undefined);
const pt = (x, y) => ({ x, y });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const body = (c) => new Rect(c.x - HALF, c.y - HALF, 2 * HALF, 2 * HALF);
const isNormal = (w) => w.layer === 0 && w.alpha > 0.05;

// The steps of a plan (Pet.Step in the Swift).
const S = {
  walk: (to, speed, gait) => ({ k: 'walk', to, speed, gait }),   // straight line
  fly: (to) => ({ k: 'fly', to }),
  dart: (to) => ({ k: 'dart', to }),                              // quick hop, for the catch-me game
  flyOnto: (id, at) => ({ k: 'flyOnto', id, at }),                // above a spot on a window's top edge (0...1 across)
  flyHome: () => ({ k: 'flyHome' }),
  fall: () => ({ k: 'fall' }),
  jump: (to) => ({ k: 'jump', to }),                              // where its feet land on another surface
  stroll: (t) => ({ k: 'stroll', t }),                            // potter about on whatever it's standing on
  carried: () => ({ k: 'carried' }),
  focus: () => ({ k: 'focus' }),                                  // at its desk, working alongside you
  nap: () => ({ k: 'nap' }),                                      // dozing where it stands
  chase: () => ({ k: 'chase' }),
  wait: (t) => ({ k: 'wait', t }),
  react: (name, t) => ({ k: 'react', name, t }),
  layer: (l) => ({ k: 'layer', l }),
  settle: () => ({ k: 'settle' }),
};

class Pet {
  constructor({ makeWindow, petPage, prefs, win32, powerMonitor }) {
    this.prefs = prefs;
    this.win32 = win32;
    this.powerMonitor = powerMonitor;
    this.myPid = process.pid;
    this.petWin = makeWindow({ name: 'pet', width: SIZE.w, height: SIZE.h, file: petPage });
    this.bedWin = makeWindow({ name: 'bed', width: BED_SIZE.w, height: BED_SIZE.h, file: petPage, search: 'bed' });
    this.ready = false;
    this.bedReady = false;
    this.lastTick = clock();

    // What it's doing
    this.pos = pt(0, 0);
    this.plan = [];
    this.stepStart = null;
    this.reactDone = false;
    this.atHome = true;
    this.layer = 'top';
    this.standing = null;
    this.standingRect = new Rect(0, 0, 0, 0);
    this.vy = 0;
    this.jumpFrom = pt(0, 0);
    this.strollUntil = null;
    this.strollTarget = null;
    this.strollRest = 0;
    this.moved = false;
    // Asleep in bed, or up for a while after you woke it
    this.inBed = true;
    this.awakeSince = 0;
    this.awakeUntil = 0;
    this.shown = true;
    this.saidGoodnight = false;
    // A focus session: it sits at a little desk and works with you until the time's up
    this.focus = null;
    this.lastFocusSent = 0;
    // Whether you're at the computer, and the time of day
    this.lastActive = clock();
    this.lastPresence = 0;
    this.lastActiveSaved = 0;
    this.seenDay = prefs.get('lastSeenDay', '');
    this.lastNudge = 0;
    this.sky = '';
    const saved = Number(prefs.get('lastActive', 0));
    if (saved > 0) this.lastActive = saved;  // when you were last here, so a morning after a quit still gets a hello

    // The screen around it
    this.world = [];
    this.lastWorld = 0;
    this.fastWorldUntil = 0;
    this.explorerIDs = null;
    this.folderNames = new Map();  // File Explorer windows' titles, by window id
    this.lastNotice = 0;
    this.quiet = false;

    // The cursor
    this.hoverAboveSince = null;
    this.sentMode = 'sit';
    this.sentLook = [0, 0];
    this.rubXs = [];
    this.lastRub = 0;
    this.lastStartle = 0;
    this.lastCatch = 0;
    this.catchesForThisSpot = 0;
    this.stillMouse = { p: pt(0, 0), t: clock() };
    this.pressStart = null;
    this.pressActive = false;     // the Swift's pressMonitor
    this.pressOnBed = false;
    this.holdTimer = null;
    this.held = false;            // held still long enough: the menu opened, so letting go isn't a tap
    this.carrying = false;
    this.shakeSamples = [];
    this.shakeLevel = 0;
    this.shakenFor = 0;
    this.pageButton = false;      // the left button as the pages last saw it (used where Win32 isn't)
    this.lastButton = false;
    this.lastMouseSeen = pt(0, 0);
    this.stayInBedUntil = 0;

    this.energy = 0.7;
    this.theme = 'bubblegum';
    this.mood = 'bright';
    this.onTop = true;
    this.opacity = 1;
    this.roams = true;
    this.interactive = true;
    this.ghost = false;
    this.petIgnoring = null;
    this.bedIgnoring = null;

    // Modes from the pie menu: focus (60 + stretch break), play (catch me), co-work (body double)
    this.petMode = null;
    this.breakUntil = null;
    this.game = null;
    this.coworkRounds = 0;
    this.coworkNudged = false;
    /** Seconds instead of minutes, so the modes can be shown off in a demo. */
    this.demoTiming = false;

    /** Called when it (or its bed) is pressed and held, so the pie menu can pop up round it. */
    this.onLongPress = null;
    /** The press that opened the menu came up, here (Cocoa coordinates). */
    this.onPieRelease = null;
    this.onModeChange = null;
    /** A window that travels with it while it's showing (the pie menu). */
    this.companion = null;
    this._menuOpen = false;
    /** No room for the ring over its head: it opens underneath instead. */
    this.menuFlipped = false;

    // Test hooks (the demo, and the Swift's DEBUG build): a fake cursor, button, input time, windows.
    this.fakeMouse = null;
    this.fakeButton = null;
    this.fakeLastInput = null;
    this.fakeHour = null;
    this.homeOverride = null;
    this.extraWindows = [];
    this.history = [];

    this.petWin.webContents.on('did-finish-load', () => this.pageLoaded(false));
    this.bedWin.webContents.on('did-finish-load', () => this.pageLoaded(true));
    this.setPetIgnore(true);

    this.placeBed();
    this.bedWin.showInactive();
    // It starts asleep in bed: its own window stays hidden and the bed shows it tucked in.
    this.place(this.homeCenter);

    this.timer = setInterval(() => this.tick(), 1000 / 60);
  }

  // MARK: Outside controls

  apply({ theme, onTop, opacity, ghost, roams, shown }) {
    this.onTop = onTop;
    for (const w of [this.petWin, this.bedWin]) w.setAlwaysOnTop(onTop, 'floating');
    this.opacity = opacity;
    this.applyOpacity();
    this.interactive = !ghost;
    this.ghost = ghost;
    this.bedIgnoring = null;  // look again at whether the bed takes clicks
    if (this.roams && !roams && !this.inBed) this.comeHome();
    this.roams = roams;
    this.theme = theme;
    this.js(`P.theme('${theme}')`);
    this.bedJS(`B.theme('${theme}')`);
    this.shown = shown;
    if (shown) {
      if (!this.bedWin.isVisible()) this.bedWin.showInactive();
      this.raise(this.bedWin);
      if (!this.inBed) this.orderFront();
    } else {
      this.petWin.hide();
      this.bedWin.hide();
    }
  }

  get isShown() { return this.shown; }

  /** Session % left (or weekly, whichever is lower), 0...1. */
  setEnergy(e) {
    const old = this.energy;
    this.energy = Math.max(0, Math.min(1, e));
    this.js(`P.energy(${this.energy})`);
    // A fresh session while it's up: a big stretch.
    if (old < 0.5 && this.energy - old > 0.3 && !this.inBed && !this.plan.length) this.plan = [S.react('wake', 3)];
  }

  /** Flies to the cursor and says hi. From bed, that counts as waking it. */
  call() {
    if (!this.shown) return;
    if (this.inBed) this.wakeUp();
    this.leaveHome();
    this.strollUntil = null;
    this.plan = [S.layer('top'), S.react('called', 1), S.chase(), S.react('greet', 2.4), S.wait(1.5), S.flyHome(), S.settle()];
    this.stepStart = null;
  }

  // MARK: Windows

  /** The Swift's orderFrontRegardless: shows the pet's window and puts it in front (above the taskbar). */
  orderFront() {
    if (!this.shown || this.petWin.isDestroyed()) return;
    if (!this.petWin.isVisible()) this.petWin.showInactive();
    this.raise(this.petWin);
    if (this.companion && this.companion.isVisible()) this.raise(this.companion, true);
  }

  /** In front of everything (always on top), or under every window (on the desktop, like a widget). */
  raise(win, alwaysTop = false) {
    if (!win || win.isDestroyed()) return;
    if (this.onTop || alwaysTop) {
      if (this.win32.available) { try { this.win32.raise(win); } catch (_) { win.moveTop(); } } else win.moveTop();
    } else if (this.win32.available) {
      try { this.win32.sendToBottom(win); } catch (_) { /* leave it where it is */ }
    }
  }

  applyOpacity() {
    const css = `document.documentElement.style.opacity = '${this.opacity}'`;
    this.js(css);
    this.bedJS(css);
  }

  setPetIgnore(v) {
    if (this.petIgnoring === v) return;
    this.petIgnoring = v;
    this.petWin.setIgnoreMouseEvents(v);
  }

  /** Only the bed itself takes clicks, not the clear corners of its window. */
  updateBedHit(m) {
    let want = false;
    if (!this.ghost) {
      const f = this.bedFrame;
      const art = new Rect(f.x + BED_ART.x, f.y + BED_ART.y, BED_ART.w, BED_ART.h).insetBy(-2, -2);
      want = art.contains(m) || (this.pressActive && this.pressOnBed);
    }
    if (this.bedIgnoring === !want) return;
    this.bedIgnoring = !want;
    this.bedWin.setIgnoreMouseEvents(!want);
  }

  // MARK: Bed

  get awake() { return clock() < this.awakeUntil; }

  /** How interested it is in the desktop, from 0 (just dragged out of bed) to 1 (a few minutes in). */
  get curiosity() { return Math.min(1, Math.max(0, (clock() - this.awakeSince) / 200)); }

  /** The corner it calls home: bottom-right, just above the taskbar (on the Mac it's top-right, under the menu bar). */
  get corner() {
    if (this.homeOverride) return this.homeOverride;
    const v = geom.primary().visibleFrame;
    return pt(v.maxX, v.minY);
  }

  get bedOrigin() { const c = this.corner; return pt(c.x - BED_SIZE.w - 4, c.y); }

  placeBed() {
    const o = this.bedOrigin;
    this.bedFrame = new Rect(o.x, o.y, BED_SIZE.w, BED_SIZE.h);
    this.bedWin.setBounds(geom.toScreenRect(this.bedFrame));
  }

  bedJS(code) {
    if (this.bedReady && !this.bedWin.isDestroyed()) this.bedWin.webContents.executeJavaScript(code).catch(() => {});
  }

  bedClicked() {
    if (this.inBed) return this.wakeUp(true);
    if (this.inMode) return;  // busy at its desk
    if (!this.awake && this.atHome && !this.isCarried) {
      // Sitting up in bed to say something: a click gets it up properly, happily this time.
      return this.getUp();
    }
    // Clicking the empty bed while it's out: time to come back, and a couple of minutes' rest
    // before the mouse can get it up again.
    if (!this.awake || this.isCarried) return;
    this.awakeUntil = clock();
    this.stayInBedUntil = clock() + 120;
    const first = this.plan[0];
    this.plan = first && first.k === 'react' ? [first] : [];
    this.stepStart = null;
  }

  /** Up for a few minutes: it sits up on the bed, grumbles, and gets off. */
  wakeUp(grumbling = false) {
    this.inBed = false;
    this.atHome = false;
    this.saidGoodnight = false;
    this.awakeSince = clock();
    this.awakeUntil = clock() + AWAKE_FOR;
    this.bedJS('B.occupied(false)');
    this.place(this.homeCenter);
    this.setLayer('top');
    this.setMode('sit');
    this.js('P.home(false)');
    if (this.shown) {
      this.orderFront();
      for (const delay of [200, 600]) setTimeout(() => { if (!this.inBed && this.shown) this.orderFront(); }, delay);
    }
    if (!grumbling) return;
    // Out of bed the slow way: grumble, shuffle to the edge, drop off.
    const edge = pt(this.bedFrame.minX + 6, this.pos.y);
    this.plan = [S.react('grumpy', 3.2), S.walk(edge, 18, 'walk'), S.fall()];
    this.stepStart = null;
  }

  /** Climbs in: its own window goes away and the bed shows it asleep. */
  goToBed() {
    this.standing = null;
    this.setLayer('top');
    this.inBed = true;
    this.atHome = true;
    this.saidGoodnight = false;
    this.place(this.homeCenter);
    this.setMode('sit');
    this.petWin.hide();
    this.setPetIgnore(true);
    this.bedJS('B.occupied(true)');
  }

  // MARK: Modes from the pie menu

  /** One line for the pie menu: what it's doing and how long is left. */
  get modeStatus() {
    const left = (d) => {
      const s = Math.max(0, d - clock());
      return s < 90 ? `${Math.floor(s)}s left` : `${Math.ceil(s / 60)} min left`;
    };
    if (this.breakUntil != null) return 'stretch break · ' + left(this.breakUntil);
    if (this.game) return `catch it! score ${this.game.score}`;
    if (this.focus) return this.petMode === 'cowork' ? 'co-working · ' + left(this.focus.end) : 'focus · ' + left(this.focus.end) + ', then stretch';
    return '';
  }

  get inMode() { return this.focus != null || this.game != null || this.breakUntil != null; }

  startMode(name) {
    if (!this.shown || !['focus', 'play', 'cowork'].includes(name)) return;
    if (this.petMode != null) this.stopMode(true);
    this.petMode = name;
    if (name === 'focus') this.startFocus(60);
    else if (name === 'cowork') {
      this.coworkRounds = 0;
      this.coworkNudged = false;
      this.startFocus(25, 'coworkStart');
    } else this.startGame();
    if (this.onModeChange) this.onModeChange(name);
  }

  stopMode(quiet = false) {
    const was = this.petMode;
    this.petMode = null;
    this.breakUntil = null;
    this.game = null;
    if (this.focus) {
      if (quiet) { this.focus = null; this.js('P.focus(null)'); } else this.endFocus();
    } else if (!quiet && was != null) {
      this.plan = [S.react('focusStop:0', 2.2)];
      this.stepStart = null;
    }
    if (this.onModeChange) this.onModeChange('');
  }

  /** The hour's up: off the desk, and it stretches with you until the break is over. */
  startBreak() {
    this.focus = null;
    this.js('P.focus(null)');
    const length = this.demoTiming ? 12 : 300;
    this.breakUntil = clock() + length;
    this.awakeUntil = clock() + length + AWAKE_FOR;
    this.countFocusToday();
    this.plan = [S.react('breakStart', 3.2)];
    for (let i = 0; i < Math.floor(length / 4.2) + 2; i++) this.plan.push(S.react('stretch', 4.2));
    this.stepStart = null;
  }

  startGame() {
    if (this.inBed) this.wakeUp();
    const length = this.demoTiming ? 14 : 22;
    this.game = { end: clock() + length, score: 0 };
    this.awakeUntil = clock() + length + AWAKE_FOR;
    this.leaveHome();
    this.strollUntil = null;
    this.plan = [S.layer('top'), S.react('gameStart', 1.9), S.dart(this.gameSpot())];
    this.stepStart = null;
  }

  /** Somewhere a short hop away, kept well on screen. */
  gameSpot() {
    const area = this.homeArea;
    let a = area.insetBy(110, 110);
    if (this.demoTiming) a = new Rect(area.maxX - 420, area.minY + 50, 330, 280);  // stay near the corner a demo films
    const x = Math.min(Math.max(this.pos.x + random(-320, 320), a.minX), a.maxX);
    const y = Math.min(Math.max(this.pos.y + random(-220, 220), a.minY), a.maxY);
    return pt(x, y);
  }

  /** Runs every tick: break and game clocks, and co-work check-ins. */
  runModes(now) {
    if (this.breakUntil != null && now >= this.breakUntil) {
      this.breakUntil = null;
      if (this.petMode === 'focus') this.startFocus(60, 'breakOver:60');
      return;
    }
    const g = this.game;
    if (g) {
      if (now >= g.end) {
        this.game = null;
        this.petMode = null;
        if (this.onModeChange) this.onModeChange('');
        this.plan = [S.react(`gameOver:${g.score}`, 3), S.fall()];
        this.stepStart = null;
      } else if (!this.plan.length) {
        this.plan = [S.react('dare', 0.7), S.dart(this.gameSpot())];
        this.stepStart = null;
      }
      return;
    }
    if (this.petMode === 'cowork' && this.focus && this.plan[0] && this.plan[0].k === 'focus') {
      const idle = this.idleSeconds;
      if (idle > (this.demoTiming ? 6 : 120) && !this.coworkNudged) { this.coworkNudged = true; this.interject('checkin', 3); }
      else if (idle < 1.5 && this.coworkNudged) { this.coworkNudged = false; this.interject('welcomeBack', 1.6); }
    }
  }

  /** A tap mid-game is a catch; it says the score and darts off again. */
  caught() {
    const g = this.game;
    if (!g || clock() >= g.end) return false;
    g.score += 1;
    this.plan = [S.react(`caught:${g.score}`, 0.55), S.dart(this.gameSpot())];
    this.stepStart = null;
    return true;
  }

  // MARK: Focus sessions

  get isFocusing() { return this.focus != null; }

  /** Sits down at its desk (bottom-right, above the taskbar) and works alongside you. */
  startFocus(minutes, greet = null) {
    if (!this.shown) return;
    const now = clock();
    const length = this.demoTiming ? 12 : minutes * 60;
    this.focus = { start: now, end: now + length };
    if (this.inBed) this.wakeUp();
    this.awakeUntil = now + minutes * 60 + AWAKE_FOR;  // plus a play break after
    this.leaveHome();
    this.strollUntil = null;
    // Far enough from the edge that its speech bubbles stay on screen.
    const area = this.homeArea;
    const desk = pt(area.maxX - 100, area.minY + HALF);
    this.plan = [S.layer('top'), S.react(greet || `focusStart:${minutes}`, 1.9), S.fly(pt(desk.x, desk.y + 40)), S.fall(), S.focus()];
    this.stepStart = null;
    this.sendFocus();
  }

  /** Stopping early is fine: it says well done for what you did, then heads to bed soon. */
  endFocus() {
    if (this.petMode != null && this.focus == null) return this.stopMode();
    this.petMode = null;
    this.breakUntil = null;
    if (this.onModeChange) this.onModeChange('');
    const f = this.focus;
    if (!f) return;
    const minutes = Math.floor((clock() - f.start) / 60);
    this.focus = null;
    this.js('P.focus(null)');
    this.awakeUntil = clock() + 60;
    this.plan = [S.react(`focusStop:${minutes}`, 2.4)];
    this.stepStart = null;
  }

  /** The shortcut: start a 25-minute session, or, mid-session, say how long is left. */
  focusKey() {
    if (this.focus) this.interject(`focusLeft:${this.minutesLeft}`, 2.4); else this.startFocus(25);
  }

  /** Time's up: a big bloom, how many you've done today, then it plays while you take a break. */
  finishFocus() {
    if (this.petMode === 'focus') return this.startBreak();
    if (this.petMode === 'cowork') {
      this.coworkRounds += 1;
      return this.startFocus(25, `coworkBlock:${this.coworkRounds}`);
    }
    this.focus = null;
    this.js('P.focus(null)');
    this.awakeSince = clock() - 200;  // curious straight away
    this.awakeUntil = clock() + AWAKE_FOR;
    this.plan = [S.react(`focusDone:${this.countFocusToday()}`, 3.8)];
    this.stepStart = null;
  }

  sendFocus() {
    const f = this.focus;
    if (!f) return;
    this.lastFocusSent = clock();
    const progress = Math.min(1, Math.max(0, (clock() - f.start) / (f.end - f.start)));
    this.js(`P.focus(${progress})`);
  }

  get minutesLeft() { return this.focus ? Math.max(1, Math.ceil((this.focus.end - clock()) / 60)) : 0; }

  /** Sessions finished today, this one included. */
  countFocusToday() {
    const today = new Date().toLocaleDateString();
    const count = (this.prefs.get('focusDay', '') === today ? Number(this.prefs.get('focusCount', 0)) : 0) + 1;
    this.prefs.set('focusDay', today);
    this.prefs.set('focusCount', count);
    return count;
  }

  // MARK: Noticing you, and the time of day

  /** Seconds since your last mouse move, click or key press, in any app. Needs no permission. */
  get idleSeconds() {
    if (this.fakeLastInput != null) return clock() - this.fakeLastInput;
    if (this.win32.available) { try { return this.win32.idleSeconds(); } catch (_) { /* fall through */ } }
    try { return this.powerMonitor.getSystemIdleTime(); } catch (_) { return 0; }
  }

  get hour() { return this.fakeHour != null ? this.fakeHour : new Date().getHours(); }

  get isLate() { return this.hour >= 23 || this.hour < 4; }

  /** Once a second: did you just come back, have you gone quiet, is it late? */
  checkPresence(now) {
    // Not before both pages can show a hello, or it would be lost.
    if (!this.ready || !this.bedReady || now - this.lastPresence < 1) return;
    this.lastPresence = now;
    const idle = this.idleSeconds;
    const latest = now - idle;
    if (latest - this.lastActive > 0.5) {
      // You just did something. The gap since the last thing is how long you were gone
      // (the computer sleeping overnight counts too, since this timer stops while it sleeps).
      const gap = latest - this.lastActive;
      this.lastActive = latest;
      if (now - this.lastActiveSaved > 30) {
        this.lastActiveSaved = now;
        this.prefs.set('lastActive', this.lastActive);
      }
      const newDay = this.firstTimeToday(now);
      if (gap >= AWAY_AFTER) this.cameBack(gap, newDay);
    }
    this.updateSky();
    if (!this.shown) return;
    if (idle >= NAP_AFTER) this.maybeNap();
    if (idle < 3) this.maybeNudge(now);
  }

  /** True the first time you're here on a new day. Days turn over at 4am, so a late night still counts as the day before. */
  firstTimeToday(now) {
    const d = new Date((now - 4 * 3600) * 1000);
    const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    if (key === this.seenDay) return false;
    this.seenDay = key;
    this.prefs.set('lastSeenDay', key);
    return true;
  }

  /** You're back. A short break gets a little wave; hours away get a big hello; a new morning gets a good morning. */
  cameBack(gap, newDay) {
    this.lastNudge = Math.max(this.lastNudge, clock() - 40 * 60);  // no "it's late" straight after hello
    if (!this.shown) return;
    const h = this.hour;
    const kind = newDay && h >= 4 && h < 12 ? 'morning' : newDay || gap >= 3 * 3600 ? 'big' : gap >= 1800 ? 'mid' : 'small';
    const t = kind === 'small' ? 2.2 : kind === 'mid' ? 2.8 : 4.6;
    if (this.focus) return this.interject('welcome:focus', 2.4);
    if (this.inBed) {
      // From bed, a short break only makes it stir; a long one, it sits up to say hello.
      return kind === 'small' ? this.bedJS('B.stir()') : this.sitUp(`welcome:${kind}`, t);
    }
    if (this.plan[0] && this.plan[0].k === 'nap') this.plan.shift();
    this.interject(`welcome:${kind}`, t);
  }

  /** Sits up in bed for a moment without getting up, says its piece, and lies back down. */
  sitUp(name, t) {
    if (!this.inBed) return;
    this.inBed = false;
    this.atHome = true;
    this.saidGoodnight = true;  // straight back to sleep afterwards, without the bedtime yawn
    this.bedJS('B.occupied(false)');
    this.place(this.homeCenter);
    this.setLayer('top');
    this.setMode('sit');
    this.js('P.home(true)');
    this.plan = [S.react(name, t), S.settle()];
    this.stepStart = null;
    if (this.shown) this.orderFront();
  }

  /** Nobody's touched anything for a couple of minutes: it looks round for you, then dozes off where it is. */
  maybeNap() {
    if (this.inBed || !this.awake || this.inMode || !this.standing) return;
    const f = this.plan[0];
    if (f && f.k !== 'stroll' && f.k !== 'wait') return;
    this.strollUntil = null;
    this.strollTarget = null;
    this.plan = [S.react('nodoff', 2.6), S.nap()];
    this.stepStart = null;
  }

  /** Late at night, now and then, it yawns and suggests bed. Gently, and at most every 45 minutes. */
  maybeNudge(now) {
    if (!this.isLate || this.inMode || now - this.lastNudge <= 45 * 60) return;
    if (this.inBed) {
      this.lastNudge = now;
      return this.sitUp(`nightNudge:${this.hour}`, 3.4);
    }
    if (!this.awake || this.isCarried || this.isReacting) return;
    if (this.plan[0] && this.plan[0].k === 'nap') return;  // waking up first
    this.lastNudge = now;
    this.interject(`nightNudge:${this.hour}`, 3.4);
  }

  /** Sun over the bed by day, moon and stars by night. */
  updateSky() {
    const h = this.hour;
    const s = h >= 7 && h < 19 ? 'day' : 'night';
    if (s === this.sky) return;
    this.sky = s;
    this.bedJS(`B.sky('${s}')`);
  }

  /** What it gets up to next while it's awake: shy and sleepy at first, more adventurous later. */
  nextActivity() {
    const c = this.curiosity;
    const outing = this.outingPlan();
    if (!outing.length) return [S.wait(3)];
    const steps = [];
    if (c > 0.3 && Math.random() < 0.3) steps.push(S.react('wonder', 1));
    else if (c < 0.25 && Math.random() < 0.35) steps.push(S.react('yawn', 1.6));
    // Early on it potters about where it is; later it sets off for somewhere new.
    if (c < 0.2 && this.standing) return steps.concat([S.stroll(random(8, 15))]);
    return steps.concat(outing);
  }

  // MARK: Page bridge

  pageLoaded(isBed) {
    if (isBed) {
      this.bedReady = true;
      this.sky = '';  // resent on the next presence check
      this.bedJS(`B.theme('${this.theme}'); B.mood('${this.mood}'); B.occupied(${this.inBed})`);
      this.applyOpacity();
      return;
    }
    this.ready = true;
    this.js(`P.theme('${this.theme}'); P.mood('${this.mood}'); P.energy(${this.energy}); P.home(${this.atHome}); P.mode('${this.sentMode}'); P.gear('')`);
    this.applyOpacity();
  }

  /** A message from pet.html ("pet") or its bed page ("bed"). */
  onMessage(name, msg) {
    if (!msg || typeof msg.cmd !== 'string') return;
    if (name === 'bed') return this.pressed(true);
    if (msg.cmd === 'down') this.pressed();
    else if (msg.cmd === 'done') this.reactDone = true;
  }

  /** The left button went down or up on one of the pages (see preload.js). */
  onPagePress(type) { this.pageButton = type === 'down'; }

  js(code) {
    if (this.ready && !this.petWin.isDestroyed()) this.petWin.webContents.executeJavaScript(code).catch(() => {});
  }

  setMode(m) {
    if (m === this.sentMode) return;
    this.sentMode = m;
    this.js(`P.mode('${m}')`);
  }

  setLook(x, y) {
    if (x === this.sentLook[0] && y === this.sentLook[1]) return;
    this.sentLook = [x, y];
    this.js(`P.look(${x}, ${y})`);
  }

  // MARK: The mouse

  get mouse() { return this.fakeMouse || geom.cursor(); }

  /** Whether the left button is down now (the Swift's NSEvent.pressedMouseButtons). */
  buttonDown() {
    if (this.fakeButton != null) return this.fakeButton;
    if (this.win32.available) { try { return this.win32.leftButtonDown(); } catch (_) { /* fall through */ } }
    return this.pageButton;
  }

  // MARK: The loop

  tick() {
    if (this.petWin.isDestroyed()) return;
    const now = clock();
    const dt = Math.min(now - this.lastTick, 0.1);
    this.lastTick = now;
    // A click anywhere else on screen (the Mac's global click monitor), seen as the button going down.
    if (this.win32.available && this.fakeButton == null) {
      let down = false;
      try { down = this.win32.leftButtonDown(); } catch (_) { down = false; }
      if (down && !this.lastButton && !this.pressActive) this.clickedNearby();
      this.lastButton = down;
    }
    // The button came up somewhere we didn't hear about: finish the press anyway.
    if (this.pressActive) { if (!this.buttonDown()) this.released(); else this.pressDragged(); }
    this.checkPresence(now);
    const m = this.mouse;
    if (dist(m, this.lastMouseSeen) > 2) {
      this.lastMouseSeen = m;
      this.mouseMoved(now);
    }
    if (!this.shown) return;
    this.updateBedHit(m);
    if (this.inBed) {
      if (this.companion && this.companion.isVisible()) this.placeMenu(this.companion);  // the menu, opened from the tray
      return;
    }
    this.moved = false;
    this.scanWorld(now);
    if (this.menuOpen) {
      // Holding still inside its menu, eyes on whichever slice you point at.
      if (!this.pressActive) this.setPetIgnore(true);
      this.lookAtCursor();
      if (this.companion && this.companion.isVisible()) this.placeMenu(this.companion);
      return;
    }
    this.trackMouse(now);
    this.runModes(now);
    if (this.plan.length) this.run(this.plan[0], now, dt); else this.idle(now);
    if (!this.moved) this.lookAtCursor();
    if (this.companion && this.companion.isVisible()) this.placeMenu(this.companion);
  }

  /** Moving the mouse wakes it (out of bed, or from a doze) and keeps it up while you're around. */
  mouseMoved(now) {
    if (!this.shown || !this.roams || this.quiet || this.menuOpen || !this.ready || !this.bedReady || now < this.stayInBedUntil) return;
    this.awakeUntil = Math.max(this.awakeUntil, now + AWAKE_FOR);
    if (this.inBed) this.getUp();
  }

  /** Out of bed happily: a hello, a shuffle to the edge, and off it drops. */
  getUp() {
    this.wakeUp();
    const edge = pt(this.bedFrame.minX + 6, this.pos.y);
    this.plan = [S.react('greet', 2.4), S.walk(edge, 18, 'walk'), S.fall()];
    this.stepStart = null;
  }

  /** Lethargic when usage is low, and slow while it's still half asleep. */
  get pace() {
    const e = 0.45 + 0.85 * this.energy;
    return this.awake ? e * (0.55 + 0.6 * this.curiosity) : e;
  }

  run(step, now, dt) {
    if (this.stepStart == null) { this.stepStart = now; this.begin(step); }
    const elapsed = now - this.stepStart;
    let done = false;
    switch (step.k) {
      case 'walk':
        done = this.move(step.to, step.gait === 'sneak' ? step.speed : step.speed * this.pace, dt);
        break;
      case 'fly':
        done = this.glide(step.to, 280 * this.pace, dt, elapsed);
        break;
      case 'dart':
        done = this.glide(step.to, 520, dt, elapsed);
        break;
      case 'flyOnto': {
        const w = this.world.find((v) => v.id === step.id && isNormal(v));
        if (!w) { done = true; break; }  // gone: just drop
        const x = w.rect.minX + HALF + (w.rect.width - 2 * HALF) * step.at;
        done = this.glide(pt(x, Math.min(w.rect.maxY + HALF + 50, this.homeArea.maxY - HALF)), 280 * this.pace, dt, elapsed);
        break;
      }
      case 'flyHome':
        // While it's up, "home" can wait: it carries on exploring instead.
        done = this.awake || this.glide(this.homeCenter, 300 * this.pace, dt, elapsed);
        if (done && !this.awake) this.setMode('sit');  // landed on the bed
        break;
      case 'fall':
        done = this.fall(dt);
        break;
      case 'jump':
        done = this.jump(step.to, elapsed);
        break;
      case 'stroll':
        done = this.stroll(step.t, now, dt);
        break;
      case 'carried': {
        const m = this.mouse;
        this.place(pt(m.x, m.y - 20));  // dangling from the cursor by its sprout
        this.moved = true;
        this.shook(m, now, dt);
        break;
      }
      case 'focus': {
        const f = this.focus;
        if (!f) { done = true; break; }
        if (now - this.lastFocusSent >= 1) this.sendFocus();
        if (now >= f.end) return this.finishFocus();
        break;
      }
      case 'nap':
        this.moved = true;  // eyes shut: it isn't watching the cursor
        if (now - this.lastActive < 3) {
          // You're back (or never really left): it wakes with a start.
          this.plan[0] = S.react('stir', 1.7);
          this.stepStart = null;
          return;
        }
        done = !this.awake;  // bored of waiting: bedtime comes and it heads home
        break;
      case 'chase': {
        // Stop just under the cursor, where it's easy to pat.
        const m = this.mouse;
        done = this.glide(pt(m.x, m.y - 32), 440 * this.pace, dt, elapsed, 10) || elapsed > 12;
        break;
      }
      case 'wait':
        done = elapsed >= step.t;
        break;
      case 'react':
        done = this.reactDone || elapsed >= step.t;
        break;
      case 'layer':
        this.setLayer(step.l);
        done = true;
        break;
      case 'settle':
        // Back into bed (with a yawn first), unless it still has time to play.
        if (!this.awake && !this.saidGoodnight) {
          this.saidGoodnight = true;
          this.plan.unshift(S.react('bedtime', 1.8));
          this.stepStart = null;
          return;
        }
        if (!this.awake) this.settle();
        done = true;
        break;
      default:
        done = true;
    }
    if (!done) return;
    if (step.k === 'stroll') { this.strollUntil = null; this.strollTarget = null; }
    if (this.plan.length) this.plan.shift();
    this.stepStart = null;
  }

  begin(step) {
    const stamp = (Date.now() / 1000 % 1000).toFixed(1);
    const label = step.k === 'react' ? `react(${step.name})` : step.k;
    this.history = this.history.concat(`${stamp} ${label} at ${Math.round(this.pos.x)},${Math.round(this.pos.y)} on ${this.standing ? this.standing.id : -1}`).slice(-14);
    switch (step.k) {
      case 'walk': this.setMode(step.gait); break;
      case 'fly': case 'flyOnto': case 'chase': case 'dart': this.leaveSurface(); this.setMode('fly'); break;
      case 'flyHome': if (!this.awake) { this.leaveSurface(); this.setMode('fly'); } break;
      case 'fall': this.leaveSurface(); this.vy = 0; this.setMode('fall'); break;
      case 'jump': this.leaveSurface(); this.jumpFrom = this.pos; this.setMode('jump'); break;
      case 'carried': this.leaveSurface(); this.setMode('held'); break;
      case 'focus': this.setMode('work'); this.sendFocus(); break;
      case 'nap': this.setMode('nap'); this.setLook(0, 0); break;
      case 'stroll': this.setMode('sit'); break;
      case 'wait': if (this.sentMode !== 'fly') this.setMode('sit'); break;
      case 'react':
        this.reactDone = false;
        if (this.sentMode !== 'fly' && this.sentMode !== 'held') this.setMode('sit');
        this.js(`P.react(${JSON.stringify(this.reactArg(step.name))})`);
        break;
      default: break;
    }
  }

  /** "peek:<window id>" becomes "peek:<folder name>" for the page. */
  reactArg(name) {
    if (!name.startsWith('peek:')) return name;
    const id = Number(name.slice(5));
    return 'peek:' + (this.folderNames.get(id) || '');
  }

  /** Flying eases in and out: it drifts off, then slows to settle, rather than starting and stopping dead. */
  glide(target, speed, dt, elapsed, within = 1.5) {
    const d = dist(target, this.pos);
    const u = Math.min(1, elapsed / 0.5);
    const start = 0.2 + 0.8 * u * u * (3 - 2 * u), arrive = Math.max(0.22, Math.min(1, d / 90));
    return this.move(target, speed * start * arrive, dt, within);
  }

  /** Heads straight for a body-centre point; true once it's there. */
  move(target, speed, dt, within = 1.5) {
    const dx = target.x - this.pos.x, dy = target.y - this.pos.y, d = Math.hypot(dx, dy);
    if (d <= within) {
      if (within < 2) this.place(target);
      return true;
    }
    const s = Math.min(d, speed * dt);
    this.place(pt(this.pos.x + dx / d * s, this.pos.y + dy / d * s));
    this.moved = true;
    this.setLook(Math.abs(dx) > 2 ? (dx > 0 ? 1 : -1) : 0, 0);
    return false;
  }

  place(c) {
    this.pos = pt(c.x, c.y);
    const r = geom.toScreenRect(new Rect(c.x - ANCHOR.x, c.y - ANCHOR.y, SIZE.w, SIZE.h));
    const last = this.lastBounds;
    if (last && last.x === r.x && last.y === r.y) return;
    this.lastBounds = r;
    if (!this.petWin.isDestroyed()) this.petWin.setBounds(r);
  }

  /** Sitting up in bed, right where its head lies on the pillow. */
  get homeCenter() {
    const o = this.bedOrigin;
    return pt(o.x + PILLOW.x, o.y + PILLOW.y);
  }

  get homeArea() { return geom.screenFor(body(this.homeCenter)).visibleFrame; }

  get isCarried() { return !!this.plan[0] && this.plan[0].k === 'carried'; }
  get isReacting() { return !!this.plan[0] && this.plan[0].k === 'react'; }

  // MARK: Standing, walking, falling, jumping

  /** The floor above the taskbar, and the top edge of every window it fits on. */
  surfaces() {
    const area = this.homeArea;
    const out = [{ id: 0, minX: area.minX, maxX: area.maxX, y: area.minY, kind: 'floor' }];
    for (const w of this.world) {
      if (isNormal(w) && w.pid !== this.myPid && this.canStand(w.rect)) {
        out.push({ id: w.id, minX: Math.max(w.rect.minX, area.minX), maxX: Math.min(w.rect.maxX, area.maxX), y: w.rect.maxY, kind: 'window' });
      }
    }
    return out;
  }

  /** Wide enough, and with room above it under the top of the screen. */
  canStand(r) {
    const area = this.homeArea;
    return r.width >= 100 && r.maxY <= area.maxY - 44 && r.maxY >= area.minY + 30 && r.maxX > area.minX + 50 && r.minX < area.maxX - 50;
  }

  /** Stretches of a surface where it would be seen standing: not under a window in front of that one. */
  openSpans(s) {
    if (s.maxX - s.minX <= 2 * HALF) return [];
    let spans = [[s.minX + HALF, s.maxX - HALF]];
    if (s.id === 0) return spans;
    for (const w of this.world) {
      if (!isNormal(w) || w.pid === this.myPid) continue;
      if (w.id === s.id) break;
      if (!(w.rect.minY < s.y + 2 * HALF && w.rect.maxY > s.y)) continue;
      const cut = [w.rect.minX - HALF, w.rect.maxX + HALF];
      spans = spans.flatMap(([lo, hi]) => {
        if (!(lo <= cut[1] && cut[0] <= hi)) return [[lo, hi]];
        const parts = [];
        if (lo < cut[0]) parts.push([lo, cut[0]]);
        if (hi > cut[1]) parts.push([cut[1], hi]);
        return parts;
      });
    }
    return spans.filter(([lo, hi]) => hi - lo >= 16);
  }

  /** Whether it would be seen standing at x on this edge. A window edge behind the one you're working in is out of sight. */
  inView(s, x) {
    if (s.kind !== 'window') return true;  // the floor is never behind a window
    for (const w of this.world) {
      if (!isNormal(w) || w.pid === this.myPid) continue;
      if (w.id === s.id) return true;
      if (w.rect.minY < s.y + 2 * HALF && w.rect.maxY > s.y && w.rect.minX - HALF < x && x < w.rect.maxX + HALF) return false;
    }
    return true;
  }

  land(s, speed) {
    this.standing = s;
    const w = this.world.find((v) => v.id === s.id);
    this.standingRect = w ? w.rect : new Rect(0, 0, 0, 0);
    this.setLayer(s.kind === 'window' ? `on:${s.id}` : 'top');
    this.setMode('sit');
    this.plan.splice(Math.min(1, this.plan.length), 0, S.react(speed > 1100 ? 'land:big' : 'land', 1.2));
  }

  leaveSurface() {
    this.standing = null;
    if (this.layer !== 'top') this.setLayer('top');
  }

  /** Gravity, until it lands on the highest edge under it (the floor catches everything). */
  fall(dt) {
    this.vy = Math.max(this.vy - 2300 * dt, -2600);
    const area = this.homeArea;
    const x = Math.min(Math.max(this.pos.x, area.minX + HALF), area.maxX - HALF);
    const feet = this.pos.y - HALF, next = this.pos.y + this.vy * dt;
    this.moved = true;
    let landing = null;
    for (const s of this.surfaces()) {
      if (s.minX + 8 <= x && x <= s.maxX - 8 && s.y <= feet + 1 && s.y >= next - HALF - 1 && this.inView(s, x)) {
        if (!landing || s.y > landing.y) landing = s;
      }
    }
    if (landing) {
      this.place(pt(x, landing.y + HALF));
      this.land(landing, -this.vy);
      return true;
    }
    this.place(pt(x, Math.max(next, area.minY - 40)));
    return false;
  }

  /** A hop in an arc to another edge. */
  jump(feet, t) {
    const target = pt(feet.x, feet.y + HALF), from = this.jumpFrom;
    const duration = 0.4 + Math.hypot(target.x - from.x, target.y - from.y) / 1300;
    const k = Math.min(1, t / duration);
    const lift = Math.max(36, target.y - from.y + 36);
    this.place(pt(from.x + (target.x - from.x) * k, from.y + (target.y - from.y) * k + lift * 4 * k * (1 - k)));
    this.moved = true;
    if (Math.abs(target.x - from.x) > 2) this.setLook(target.x > from.x ? 1 : -1, 0);
    if (k < 1) return false;
    const s = this.surfaces().find((o) => Math.abs(o.y - feet.y) < 4 && o.minX + 6 <= feet.x && feet.x <= o.maxX - 6 && this.inView(o, feet.x));
    if (s) this.land(s, 400);
    else this.plan.splice(Math.min(1, this.plan.length), 0, S.fall());  // the edge moved away mid-jump
    return true;
  }

  stroll(duration, now, dt) {
    if (!this.awake) return true;  // bedtime
    if (this.strollUntil == null) this.strollUntil = now + duration;
    const s = this.standing;
    if (!s) {
      this.plan.unshift(S.fall());
      this.stepStart = null;
      return false;
    }
    if (this.strollTarget != null) {
      if (this.move(pt(this.strollTarget, s.y + HALF), 70 * this.pace, dt)) {
        this.strollTarget = null;
        this.strollRest = now + random(1.2, 3.5);
        this.setMode('sit');
      }
      return false;
    }
    if (now >= this.strollUntil) return true;
    if (now >= this.strollRest) this.nextStrollMove(s, now);
    return false;
  }

  nextStrollMove(s, now) {
    const r = Math.random();
    if (r < 0.15) {
      const feet = this.jumpTarget(s);
      if (feet) {
        this.plan.unshift(S.jump(feet));
        this.stepStart = null;
        return;
      }
    }
    if (r > 0.93 && this.folderNames.has(s.id)) {
      this.plan.unshift(S.react(`peek:${s.id}`, 2.2));
      this.stepStart = null;
      return;
    }
    const spans = this.openSpans(s);
    let target = null;
    const c = this.restingCursor(now);
    if (c && Math.abs(c.y - s.y) < 240 && spans.length) {
      const span = spans.reduce((a, b) => (this.distance(c.x, a) <= this.distance(c.x, b) ? a : b));
      target = Math.min(Math.max(c.x, span[0]), span[1]);  // go see what the cursor's up to
    } else if (spans.length) {
      const span = randomElement(spans);
      target = random(span[0], span[1]);
    }
    if (target != null && Math.abs(target - this.pos.x) > 8) {
      this.strollTarget = target;
      this.setMode('walk');
    } else {
      this.strollRest = now + random(1.5, 3);
    }
  }

  distance(x, [lo, hi]) { return x >= lo && x <= hi ? 0 : Math.min(Math.abs(x - lo), Math.abs(x - hi)); }

  /** A nearby edge it could hop to. */
  jumpTarget(s) {
    const options = [];
    for (const o of this.surfaces()) {
      if (o.id === s.id) continue;
      const dy = o.y - s.y;
      if (!(dy > -320 && dy < 170)) continue;
      for (const [lo, hi] of this.openSpans(o)) {
        const x = Math.min(Math.max(this.pos.x + random(-60, 60), lo), hi);
        if (Math.abs(x - this.pos.x) < 260 && (Math.abs(x - this.pos.x) > 4 || Math.abs(dy) > 20)) options.push(pt(x, o.y));
      }
    }
    return randomElement(options) || null;
  }

  // MARK: Home and outings

  /** Nothing planned: keep exploring while it's up, otherwise yawn and head back to bed. */
  idle() {
    if (this.focus) {
      this.plan = this.standing ? [S.focus()] : [S.fall(), S.focus()];  // back to work after a pat or a hop
    } else if (this.awake && this.roams && !this.quiet) {
      this.plan = this.nextActivity();
    } else {
      this.plan = [S.flyHome(), S.settle()];  // settling in plays the bedtime yawn
    }
    this.stepStart = null;
  }

  /** Fly to a window top (folders first) or the floor, drop onto it, potter about, fly home. */
  outingPlan() {
    const options = [];
    for (const s of this.surfaces()) {
      const weight = s.kind === 'floor' ? 1 : this.isExplorer(s.id) ? 3 : 1.6;
      for (const span of this.openSpans(s)) options.push([s, span, weight]);
    }
    let roll = Math.random() * Math.max(options.reduce((a, o) => a + o[2], 0), 0.001);
    const pick = options.find((o) => { roll -= o[2]; return roll < 0; }) || options[options.length - 1];
    if (!pick) return [];
    const x = random(pick[1][0], pick[1][1]);
    return [S.fly(pt(x, Math.min(pick[0].y + HALF + 60, this.homeArea.maxY - HALF))), S.fall(),
      S.stroll(random(25, 70)), S.flyHome(), S.settle()];
  }

  leaveHome() {
    if (!this.atHome) return;
    this.atHome = false;
    this.js('P.home(false)');
  }

  settle() {
    this.setLook(0, 0);
    this.goToBed();
  }

  /** Back to bed early (roaming switched off). */
  comeHome() {
    this.awakeUntil = clock();
    this.strollUntil = null;
    this.plan = [S.layer('top'), S.flyHome(), S.settle()];
    this.stepStart = null;
  }

  /** The screen changed under it: the bed moves with the corner, and so does the pet. */
  goHomeNow() {
    geom.refresh();
    this.placeBed();
    if (this.isCarried) return;  // you've got it in hand
    this.strollUntil = null;
    this.plan = [];
    this.stepStart = null;
    if (this.awake) {
      this.leaveSurface();
      this.place(this.homeCenter);
    } else {
      this.goToBed();
    }
  }

  // MARK: Being picked up, patted, rubbed

  /** Pauses whatever it's doing for a quick reaction; never cuts off a different reaction. */
  interject(name, t) {
    if (this.isCarried) return;
    const f = this.plan[0];
    if (f && f.k === 'react') {
      if (f.name !== name) return;
      this.plan.shift();
    }
    this.plan.unshift(S.react(name, t));
    this.stepStart = null;
  }

  /** The page saw a mouse-down on it (or on its bed): a tap if let go quickly, the menu if held still, a pick-up if dragged. */
  pressed(onBed = false) {
    this.endPress();  // an earlier press whose button-up never reached us
    // The page's message lands a moment after the click, so a quick tap can already be over.
    if (!this.buttonDown()) return onBed ? this.bedClicked() : this.tapped();
    this.pressStart = this.mouse;
    this.pressOnBed = onBed;
    this.carrying = false;
    this.held = false;
    this.pressActive = true;
    this.holdTimer = setTimeout(() => this.heldStill(), HOLD_FOR * 1000);
  }

  /** The press moved: dragged far enough, it picks the pet up (once the menu's up, the drag points at slices instead). */
  pressDragged() {
    const m = this.mouse, s = this.pressStart;
    if (!this.carrying && !this.held && !this.pressOnBed && s && dist(m, s) > 8) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
      this.carrying = true;
      this.pickUp();
    }
  }

  released() {
    const wasCarrying = this.carrying, wasHeld = this.held, onBed = this.pressOnBed;
    this.endPress();
    this.carrying = false;
    this.held = false;
    if (wasCarrying) this.drop();
    else if (wasHeld) { if (this.onPieRelease) this.onPieRelease(this.mouse); }
    else if (onBed) this.bedClicked();
    else this.tapped();
  }

  /** Still holding the press that opened the menu (so pointing picks by direction). */
  get isHoldingMenu() { return this.held && this.pressActive; }

  endPress() {
    this.pressActive = false;
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.pressStart = null;
  }

  /** Pressed and held without moving: the menu pops up. */
  heldStill() {
    this.holdTimer = null;
    if (!this.pressActive || this.carrying || !this.buttonDown()) return;
    this.held = true;
    if (this.onLongPress) this.onLongPress();
  }

  tapped() {
    if (this.caught()) return;
    // Sitting up in bed (saying hi, or that it's late): a tap gets it up, same as clicking the bed.
    if (this.atHome && !this.inBed && !this.awake) return this.bedClicked();
    this.interject('pat', 1.6);
  }

  pickUp() {
    this.shakeSamples = [];
    this.shakenFor = 0;
    this.leaveHome();
    this.strollUntil = null;
    this.strollTarget = null;
    this.plan = [S.carried()];
    this.stepStart = null;
  }

  /** Let go: it falls onto whatever's underneath, looks around there for a bit, then flies home. */
  drop() {
    this.leaveHome();
    const dizzy = this.shakenFor > 0.7;
    if (this.shakeLevel !== 0) { this.shakeLevel = 0; this.js('P.shake(0)'); }
    // Mid-focus, wherever you put it becomes its desk.
    const after = this.focus ? [S.focus()] : [S.stroll(random(20, 45)), S.flyHome(), S.settle()];
    this.plan = [S.fall()].concat(dizzy ? [S.react('dizzy', 2.8)] : [], after);
    this.stepStart = null;
  }

  /** Shaking it while you hold it: how often the cursor whips back the other way, at speed. */
  shook(m, now, dt) {
    this.shakeSamples = this.shakeSamples.filter((s) => now - s.t < 0.6).concat({ t: now, p: m });
    let turns = 0, lastX = 0, lastY = 0;
    for (let i = 1; i < this.shakeSamples.length; i++) {
      const a = this.shakeSamples[i - 1], b = this.shakeSamples[i];
      const t = Math.max(b.t - a.t, 0.001);
      const vx = (b.p.x - a.p.x) / t, vy = (b.p.y - a.p.y) / t;
      if (Math.abs(vx) > 450) { const d = vx > 0 ? 1 : -1; if (lastX !== 0 && d !== lastX) turns += 1; lastX = d; }
      if (Math.abs(vy) > 450) { const d = vy > 0 ? 1 : -1; if (lastY !== 0 && d !== lastY) turns += 1; lastY = d; }
    }
    const level = turns >= 5 ? 3 : turns >= 3 ? 2 : turns >= 1 ? 1 : 0;
    if (level >= 2) this.shakenFor += dt;
    if (level === this.shakeLevel) return;
    this.shakeLevel = level;
    this.js(`P.shake(${level})`);
  }

  /** A click close by in another app makes it jump. */
  clickedNearby() {
    const m = this.mouse, now = clock();
    const d = dist(m, this.pos);
    if (!this.petWin.isVisible() || this.inMode || d <= 30 || d >= 110 || this.atHome || now - this.lastStartle <= 3) return;
    this.lastStartle = now;
    this.interject('startle', 0.9);
  }

  trackMouse(now) {
    const m = this.mouse;
    if (dist(m, this.stillMouse.p) > 3) {
      this.stillMouse = { p: m, t: now };
      this.catchesForThisSpot = 0;
    }
    const over = body(this.pos).insetBy(-3, -3).contains(m);
    const reachable = this.interactive && over && !this.covered(m);
    const wantsEvents = reachable || this.pressActive;
    this.setPetIgnore(!wantsEvents);
    if (this.isCarried) return;
    if (reachable) this.rubbed(m, now); else if (this.rubXs.length) this.rubXs = [];

    // A cursor hovering just over its head is something to jump for, twice, until it moves. Not at home.
    const overhead = !this.atHome && !this.inMode && Math.abs(m.x - this.pos.x) < 26 && m.y > this.pos.y + 22 && m.y < this.pos.y + 100;
    if (overhead && this.energy >= 0.35 && !this.isReacting && this.interactive && this.catchesForThisSpot < 2) {
      if (this.hoverAboveSince == null) this.hoverAboveSince = now;
      if (now - this.hoverAboveSince > 0.6 && now - this.lastCatch > 4) {
        this.lastCatch = now;
        this.catchesForThisSpot += 1;
        this.hoverAboveSince = null;
        this.interject('catch', 1.2);
      }
    } else {
      this.hoverAboveSince = null;
    }
  }

  /** Where the cursor has been sitting still for a couple of seconds, if it has. */
  restingCursor(now) { return now - this.stillMouse.t > 2 ? this.stillMouse.p : null; }

  lookAtCursor() {
    const m = this.mouse, dx = m.x - this.pos.x, dy = m.y - this.pos.y;
    if (Math.hypot(dx, dy) >= 450) return this.setLook(0, 0);
    this.setLook(dx > 24 ? 1 : dx < -24 ? -1 : 0, dy > 40 ? 1 : 0);
  }

  /** Back-and-forth strokes over it, without clicking, count as petting. */
  rubbed(m, now) {
    this.rubXs = this.rubXs.filter((r) => now - r.t < 0.9).concat({ t: now, x: m.x });
    let turns = 0, last = 0;
    for (let i = 1; i < this.rubXs.length; i++) {
      const dx = this.rubXs[i].x - this.rubXs[i - 1].x;
      if (Math.abs(dx) <= 1.5) continue;
      const dir = dx > 0 ? 1 : -1;
      if (last !== 0 && dir !== last) turns += 1;
      last = dir;
    }
    if (turns < 3 || now - this.lastRub <= 1.3) return;
    this.lastRub = now;
    this.rubXs = [];
    this.interject('rub', 1.4);
  }

  /** Whether something is drawn over the pet at this point, so the cursor there isn't really on it. */
  covered(m) {
    if (this.onTop) return false;
    // Living on the desktop: every app window is in front of it.
    return this.world.some((w) => isNormal(w) && w.pid !== this.myPid && w.rect.contains(m));
  }

  // MARK: Watching the screen

  /** Re-reads the window list: fast while a window it's riding is moving, slow while it's home. */
  scanWorld(now) {
    const every = now < this.fastWorldUntil ? 0 : this.atHome && !this.plan.length ? 0.5 : 0.1;
    if (now - this.lastWorld < every) return;
    this.lastWorld = now;
    this.world = this.windows();
    this.ride(now);
    this.watchFolders(now);
  }

  /** On-screen windows, front to back, in Cocoa coordinates. */
  windows() {
    const out = this.extraWindows.map((w) => ({ ...w, rect: w.rect }));
    if (this.win32.available) {
      let list = [];
      try { list = this.win32.listWindows(); } catch (_) { list = []; }
      for (const w of list) {
        if (w.pid === process.pid) continue;  // its own windows (pet, bed, menu) are never somewhere to stand
        out.push({ id: w.id, rect: geom.fromScreenRect(w.rect), layer: w.topmost ? 3 : 0, alpha: w.alpha, pid: w.pid, cls: w.cls, title: w.title });
      }
    }
    return out;
  }

  /** Moves with the window under its feet, and drops off when that window goes away. */
  ride(now) {
    const s = this.standing;
    if (!s || s.id === 0 || this.isCarried) return;
    const w = this.world.find((v) => v.id === s.id && isNormal(v));
    if (!w || !this.canStand(w.rect)) return this.dropOff();
    const dx = w.rect.minX - this.standingRect.minX, dy = w.rect.maxY - this.standingRect.maxY;
    this.standingRect = w.rect;
    this.standing = { id: w.id, minX: w.rect.minX, maxX: w.rect.maxX, y: w.rect.maxY, kind: 'window' };
    if (dx !== 0 || dy !== 0) {
      this.place(pt(this.pos.x + dx, this.pos.y + dy));
      if (this.strollTarget != null) this.strollTarget += dx;
      this.fastWorldUntil = now + 1;
    }
    if (this.pos.x < w.rect.minX + 6 || this.pos.x > w.rect.maxX - 6) return this.dropOff();
    // The Mac cuts it away behind a window that comes in front of this one; here it hops down instead.
    if (!this.inView(this.standing, this.pos.x)) this.dropOff();
  }

  dropOff() {
    this.history.push(`dropOff at ${Math.round(this.pos.x)},${Math.round(this.pos.y)} from ${this.standing ? this.standing.id : -1}`);
    this.standing = null;
    const f = this.plan[0];
    if (f && f.k === 'fall') return;
    if (f && f.k === 'react' && f.name.startsWith('land')) this.plan.shift();  // it lands again below
    this.plan.unshift(S.fall());
    this.stepStart = null;
  }

  setLayer(l) {
    this.layer = l;
    if (this.petWin.isVisible()) this.orderFront();
  }

  // MARK: Folders (File Explorer windows)

  isExplorer(id) { return this.world.some((w) => w.id === id && w.cls === 'CabinetWClass'); }

  /** A folder window that wasn't there a moment ago: go sit on it and read its name. */
  watchFolders(now) {
    const folders = this.world.filter((w) => w.cls === 'CabinetWClass' && isNormal(w) && w.rect.width > 200 && w.rect.height > 150);
    for (const w of folders) if (w.title) this.folderNames.set(w.id, w.title);
    const ids = new Set(folders.map((w) => w.id));
    const known = this.explorerIDs;
    this.explorerIDs = ids;
    if (!known) return;
    const fresh = [...ids].find((id) => !known.has(id));
    if (fresh == null) return;
    if (!this.awake || this.inMode || !this.roams || this.quiet || this.isCarried || now - this.lastNotice <= 15) return;
    this.lastNotice = now;
    this.noticeFolder(fresh);
  }

  noticeFolder(id) {
    const w = this.world.find((v) => v.id === id);
    if (!w || !this.canStand(w.rect) || !this.openSpans({ id: w.id, minX: w.rect.minX, maxX: w.rect.maxX, y: w.rect.maxY, kind: 'window' }).length) {
      return this.interject('notice', 0.8);  // nowhere to sit on it, so just look
    }
    this.leaveHome();
    this.strollUntil = null;
    // The wait lets the window's opening animation finish before it picks a spot.
    this.plan = [S.react('notice', 0.8), S.wait(0.5), S.flyOnto(id, random(0.15, 0.85)), S.fall(),
      S.react(`peek:${id}`, 2.2), S.stroll(random(20, 50)), S.flyHome(), S.settle()];
    this.stepStart = null;
  }

  // MARK: The pie menu

  /** The pie menu is up: it holds still inside it, watching the cursor, until it closes. */
  get menuOpen() { return this._menuOpen; }
  set menuOpen(v) {
    if (v === this._menuOpen) return;
    this._menuOpen = v;
    if (v) {
      const centre = this.inBed ? pt(this.bedFrame.midX, this.bedFrame.midY) : this.pos;
      this.menuFlipped = centre.y + MENU_ABOVE > geom.screenFor(body(centre)).visibleFrame.maxY;
      const f = this.plan[0];
      if (f && (f.k === 'walk' || f.k === 'stroll')) this.setMode('sit');
    } else {
      this.stepStart = null;  // pick up where it was, from where it is now
    }
  }

  /** Round it: the ring's centre on its body (or on the bed), the window kept on screen. */
  placeMenu(c) {
    const centre = this.inBed ? pt(this.bedFrame.midX, this.bedFrame.midY) : this.pos;
    // Down over the taskbar is fine (it often stands on it); up past the top of the work area isn't.
    const s = geom.screenFor(body(centre));
    const b = c.getBounds();
    const f = geom.fromScreenRect(b), full = s.frame;
    const fromTop = this.menuFlipped ? 32 : MENU_ABOVE;
    const x = Math.min(Math.max(centre.x - f.w / 2, full.minX), full.maxX - f.w);
    const y = Math.min(Math.max(centre.y + fromTop - f.h, full.minY), s.visibleFrame.maxY - f.h);
    const o = geom.toScreenRect(new Rect(Math.round(x), Math.round(y), f.w, f.h));
    if (o.x !== b.x || o.y !== b.y) c.setBounds({ x: o.x, y: o.y, width: b.width, height: b.height });
  }

  // MARK: State, for the demo's log

  dump() {
    const f = this.plan[0];
    return {
      pos: [Math.round(this.pos.x), Math.round(this.pos.y)],
      step: f ? (f.k === 'react' ? `react(${f.name})` : f.k) : 'none',
      steps: this.plan.length,
      mode: this.sentMode,
      inBed: this.inBed,
      atHome: this.atHome,
      awakeFor: Math.max(0, Math.round(this.awakeUntil - clock())),
      standing: this.standing ? { id: this.standing.id, kind: this.standing.kind, y: Math.round(this.standing.y) } : null,
      petMode: this.petMode || '',
      status: this.modeStatus,
      focusLeft: this.focus ? Math.round(this.focus.end - clock()) : null,
      game: this.game ? this.game.score : null,
      menuOpen: this.menuOpen,
      held: this.held,
      energy: Math.round(this.energy * 100) / 100,
      petVisible: this.petWin.isVisible(),
      bedVisible: this.bedWin.isVisible(),
      clickThrough: this.petIgnoring,
      windows: this.world.filter(isNormal).length,
      bed: this.bedFrame.toString(),
    };
  }

  destroy() {
    clearInterval(this.timer);
  }
}

module.exports = { Pet, SIZE, ANCHOR, HALF, BED_SIZE, MENU_ABOVE };
