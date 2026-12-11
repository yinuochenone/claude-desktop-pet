'use strict';
// Settings in a small JSON file in userData (the Mac app keeps the same keys in UserDefaults).
const fs = require('fs');
const path = require('path');

class Prefs {
  constructor(dir) {
    this.file = path.join(dir, 'prefs.json');
    this.data = {};
    try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch (_) { this.data = {}; }
    this.timer = null;
  }

  get(key, fallback) { return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : fallback; }

  set(key, value) {
    this.data[key] = value;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (_) { /* a settings write failing must never take the pet down */ }
  }
}

module.exports = { Prefs };
