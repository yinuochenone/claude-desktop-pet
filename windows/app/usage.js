'use strict';
// Runs the transcript scan (usage-worker.js) off the main thread, so the pet's 60 fps loop never waits
// on a big first read. The worker is started from source text, which also works inside app.asar.
const { Worker } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const os = require('os');

class UsageStore {
  constructor() {
    const home = os.homedir();
    const roots = ['.claude/projects', '.config/claude/projects'].map((p) => path.join(home, p));
    const source = fs.readFileSync(path.join(__dirname, 'usage-worker.js'), 'utf8');
    this.worker = new Worker(source, { eval: true, workerData: { roots } });
    this.worker.unref();
    this.waiting = null;
    this.worker.on('message', (json) => {
      const done = this.waiting;
      this.waiting = null;
      if (done) done(json);
    });
    this.worker.on('error', () => {
      const done = this.waiting;
      this.waiting = null;
      if (done) done(null);
    });
  }

  /** Reads whatever was appended since the last call and resolves to the summary as JSON. */
  snapshot() {
    return new Promise((resolve) => {
      this.waiting = resolve;
      this.worker.postMessage('scan');
    });
  }

  stop() { this.worker.terminate().catch(() => {}); }
}

module.exports = { UsageStore };
