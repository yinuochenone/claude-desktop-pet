'use strict';
// Pet.swift thinks in Cocoa screen coordinates: the origin at the bottom-left of the primary display,
// y going up (a window's top edge is its maxY, falling makes y smaller). The port keeps that, so its
// logic reads line for line like the Swift. These helpers convert to and from Electron's coordinates
// (DIPs, origin at the top-left of the primary display, y going down).
const { screen } = require('electron');

class Rect {
  constructor(x, y, w, h) { this.x = x; this.y = y; this.w = w; this.h = h; }
  get minX() { return this.x; }
  get maxX() { return this.x + this.w; }
  get minY() { return this.y; }
  get maxY() { return this.y + this.h; }
  get midX() { return this.x + this.w / 2; }
  get midY() { return this.y + this.h / 2; }
  get width() { return this.w; }
  get height() { return this.h; }
  contains(p) { return p.x >= this.minX && p.x < this.maxX && p.y >= this.minY && p.y < this.maxY; }
  containsRect(r) { return r.minX >= this.minX && r.maxX <= this.maxX && r.minY >= this.minY && r.maxY <= this.maxY; }
  intersects(r) { return this.minX < r.maxX && r.minX < this.maxX && this.minY < r.maxY && r.minY < this.maxY; }
  insetBy(dx, dy) { return new Rect(this.x + dx, this.y + dy, this.w - 2 * dx, this.h - 2 * dy); }
  union(r) {
    const x = Math.min(this.minX, r.minX), y = Math.min(this.minY, r.minY);
    return new Rect(x, y, Math.max(this.maxX, r.maxX) - x, Math.max(this.maxY, r.maxY) - y);
  }
  equals(r) { return !!r && r.x === this.x && r.y === this.y && r.w === this.w && r.h === this.h; }
  toString() { return `{{${Math.round(this.x)}, ${Math.round(this.y)}}, {${Math.round(this.w)}, ${Math.round(this.h)}}}`; }
}

let cache = null;
let cacheAt = 0;

function refresh() {
  const primary = screen.getPrimaryDisplay();
  const flip = primary.bounds.y + primary.bounds.height;
  const toCocoa = (r) => new Rect(r.x, flip - (r.y + r.height), r.width, r.height);
  const all = screen.getAllDisplays().map((d) => ({
    id: d.id, scale: d.scaleFactor, frame: toCocoa(d.bounds), visibleFrame: toCocoa(d.workArea),
  }));
  // The primary display first, like NSScreen.screens.
  all.sort((a, b) => (a.id === primary.id ? -1 : b.id === primary.id ? 1 : 0));
  cache = { flip, all };
  cacheAt = Date.now();
  return cache;
}

function displays() {
  if (!cache || Date.now() - cacheAt > 1000) refresh();
  return cache;
}

/** Electron rect (top-left origin) → Cocoa rect. */
function fromScreenRect(r) {
  const { flip } = displays();
  return new Rect(r.x, flip - (r.y + r.height), r.width, r.height);
}

/** Cocoa rect → Electron rect, rounded to whole DIPs. */
function toScreenRect(r) {
  const { flip } = displays();
  return { x: Math.round(r.x), y: Math.round(flip - r.maxY), width: Math.round(r.w), height: Math.round(r.h) };
}

function fromScreenPoint(p) { return { x: p.x, y: displays().flip - p.y }; }
function toScreenPoint(p) { return { x: p.x, y: displays().flip - p.y }; }

/** The display a rect is on: the first whose frame it touches, else the primary one. */
function screenFor(rect) {
  const { all } = displays();
  return all.find((d) => d.frame.intersects(rect)) || all[0];
}

function primary() { return displays().all[0]; }

/** The cursor, in Cocoa coordinates. */
function cursor() { return fromScreenPoint(screen.getCursorScreenPoint()); }

module.exports = { Rect, refresh, displays, fromScreenRect, toScreenRect, fromScreenPoint, toScreenPoint, screenFor, primary, cursor };
