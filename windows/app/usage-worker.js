'use strict';
// UsageStore from main.swift, run on a worker thread (the Swift scans on its own queue): reads Claude
// Code's transcripts (~/.claude/projects/**/*.jsonl), only what was appended since the last pass, and
// sums up recent activity. Nothing here leaves the machine.
//
// Loaded with `eval: true` (see usage.js), so it only uses Node's built-in modules.
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');

const roots = workerData.roots;
const offsets = new Map();   // file → bytes already read
const byId = new Map();      // message id → { ts, tokens }
let sorted = [];
let dirty = false;
const CHUNK = 8 * 1024 * 1024;
const TOKEN_KEYS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];
let uid = 0;

async function walk(dir, out) {
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (_) { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
}

function ingestLine(line) {
  let obj;
  try { obj = JSON.parse(line); } catch (_) { return; }
  const msg = obj && obj.message;
  const usage = msg && msg.usage;
  if (!usage || typeof obj.timestamp !== 'string' || msg.model === '<synthetic>') return;
  const ts = Date.parse(obj.timestamp);
  if (!Number.isFinite(ts)) return;
  const tokens = TOKEN_KEYS.reduce((a, k) => a + (Number(usage[k]) || 0), 0);
  if (!(tokens > 0)) return;
  // Streaming writes the same message several times; keep one copy, the most complete.
  const id = [msg.id, obj.requestId].filter((v) => typeof v === 'string').join(':');
  const key = id || `#${++uid}`;
  const e = { ts, tokens };
  const old = byId.get(key);
  if (old) {
    if (!(e.tokens > old.tokens)) return;
    e.ts = old.ts;
  }
  byId.set(key, e);
  dirty = true;
}

async function ingestFile(file, size) {
  let start = offsets.get(file) || 0;
  if (size < start) start = 0;  // file was rewritten
  if (size <= start) return;
  let fh;
  try { fh = await fs.promises.open(file, 'r'); } catch (_) { return; }
  try {
    let pos = start, carry = Buffer.alloc(0), done = start;
    while (pos < size) {
      const len = Math.min(CHUNK, size - pos);
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh.read(buf, 0, len, pos);
      if (bytesRead <= 0) break;
      pos += bytesRead;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
      const nl = data.lastIndexOf(0x0a);
      if (nl < 0) { carry = data; continue; }
      // Leave a half-written last line for the next pass.
      for (const line of data.toString('utf8', 0, nl).split('\n')) {
        if (line.includes('"usage"')) ingestLine(line);
      }
      done = pos - (data.length - (nl + 1));  // the file offset just past that newline
      carry = data.subarray(nl + 1);
    }
    offsets.set(file, done);
  } finally {
    await fh.close();
  }
}

function floorToHour(ms) {
  const d = new Date(ms);
  d.setMinutes(0, 0, 0);
  return d.getTime();
}

/** Activity for the buddy's mood, plus a guess at the session reset in case plan limits can't be read. */
function summarize(now) {
  const windowMs = 5 * 3600e3;
  let blockStart = null, msgs5 = 0;
  // 5-hour windows start on the hour of the first message after the previous window ran out.
  for (const e of sorted) {
    if (blockStart == null || e.ts >= blockStart + windowMs) blockStart = floorToHour(e.ts);
    if (now - e.ts < 300e3) msgs5 += 1;
  }
  const blockEnd = blockStart != null && now < blockStart + windowMs ? blockStart + windowMs : null;
  return { blockEnd, msgs5, last: sorted.length ? sorted[sorted.length - 1].ts : 0 };
}

async function snapshot() {
  for (const root of roots) {
    const files = [];
    await walk(root, files);
    for (const f of files) {
      let st;
      try { st = await fs.promises.stat(f); } catch (_) { continue; }
      await ingestFile(f, st.size);
    }
  }
  if (dirty) {
    sorted = [...byId.values()].sort((a, b) => a.ts - b.ts);
    dirty = false;
  }
  return JSON.stringify(summarize(Date.now()));
}

parentPort.on('message', async (m) => {
  if (m !== 'scan') return;
  let json = '{}';
  try { json = await snapshot(); } catch (_) { /* keep going: next pass */ }
  parentPort.postMessage(json);
});
