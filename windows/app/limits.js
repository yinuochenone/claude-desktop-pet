'use strict';
// LimitsFetcher from main.swift: asks Anthropic for this account's plan limits (the numbers on Claude's
// usage page) with the login Claude Code keeps on disk. On Windows that's
// %USERPROFILE%\.claude\.credentials.json (the Mac reads the same JSON from the Keychain).
//
// The token is only ever sent to api.anthropic.com, and never printed or logged. Renewal goes through
// the `claude` CLI, the same way the Mac app does it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const NO_LOGIN = 'no claude login, run: claude auth login';
const EXPIRED = 'login expired, run: claude auth login';

const json = (obj) => JSON.stringify(obj);

class LimitsFetcher {
  constructor(logsDir) {
    this.logsDir = logsDir;
    this.logFile = path.join(logsDir, 'last-usage.json');
    this.renewLogFile = path.join(logsDir, 'renew.log');
    this.credentials = path.join(os.homedir(), '.claude', '.credentials.json');
    this.lastRenew = 0;
    this.pausedUntil = 0;
  }

  /** Resolves to the JSON the pie menu's limits() takes: {session, weekly} or {error}. */
  async fetch() {
    if (Date.now() < this.pausedUntil) return json({ error: 'rate limited, retrying soon' });
    const first = this.readLogin();
    if (first.error) return json({ error: first.error });
    let login = first.login;
    // The access token only lasts ~8h; renew it through the CLI shortly before it runs out.
    if (login.expiresAt - Date.now() < 15 * 60e3) {
      await this.renew(login);
      const fresh = this.readLogin();
      if (fresh.error || !(fresh.login.expiresAt > Date.now())) return json({ error: EXPIRED });
      login = fresh.login;
    }
    const { net } = require('electron');
    let status = 0, body = null;
    try {
      const res = await net.fetch(USAGE_URL, {
        headers: { Authorization: `Bearer ${login.token}`, 'anthropic-beta': 'oauth-2025-04-20', Accept: 'application/json' },
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      status = res.status;
      body = Buffer.from(await res.arrayBuffer());
    } catch (_) { /* status stays 0: couldn't reach it */ }
    if (body) this.log(status, body);
    if (status === 429) this.pausedUntil = Date.now() + 300e3;
    let obj = null;
    if (status === 200 && body) { try { obj = JSON.parse(body.toString('utf8')); } catch (_) { obj = null; } }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return json({ error: status === 401 ? EXPIRED : `couldn't reach claude (${status})` });
    }
    return json({ session: window(obj.five_hour), weekly: window(obj.seven_day) });
  }

  readLogin() {
    let creds;
    try { creds = JSON.parse(fs.readFileSync(this.credentials, 'utf8')); } catch (_) { return { error: NO_LOGIN }; }
    const o = creds && creds.claudeAiOauth;
    const token = o && o.accessToken;
    if (typeof token !== 'string' || !token) return { error: NO_LOGIN };
    return {
      login: {
        token,
        expiresAt: typeof o.expiresAt === 'number' ? o.expiresAt : Infinity,
        refreshToken: typeof o.refreshToken === 'string' ? o.refreshToken : null,
        scopes: Array.isArray(o.scopes) ? o.scopes.filter((s) => typeof s === 'string') : [],
      },
    };
  }

  /**
   * Runs `claude auth login` with the stored refresh token, the CLI's own non-interactive path, so it
   * rotates and saves the credentials itself. At most one try per 10 minutes. What the CLI prints
   * (never the tokens) goes to renew.log.
   */
  async renew(login) {
    // An empty token would make the CLI fall back to its interactive browser login.
    if (!login.refreshToken || !login.scopes.length || Date.now() - this.lastRenew <= 600e3) return;
    this.lastRenew = Date.now();
    const note = (line) => this.note(line);
    const claude = findClaude();
    if (!claude) return note('claude CLI not found');

    // Drop Claude session variables (when launched from inside one) so the CLI uses its normal config.
    const env = {};
    for (const [k, v] of Object.entries(process.env)) {
      const up = k.toUpperCase();
      if (!up.startsWith('CLAUDE') && !up.startsWith('ANTHROPIC')) env[k] = v;
    }
    env.CLAUDE_CODE_OAUTH_REFRESH_TOKEN = login.refreshToken;
    env.CLAUDE_CODE_OAUTH_SCOPES = login.scopes.join(' ');

    note(`renewing via ${claude}`);
    const started = Date.now();
    let fd = null;
    try { fs.mkdirSync(this.logsDir, { recursive: true }); fd = fs.openSync(this.renewLogFile, 'a'); } catch (_) { fd = null; }
    // npm installs a .cmd shim; Windows only runs those through cmd.exe.
    const script = /\.(cmd|bat)$/i.test(claude);
    let child;
    try {
      child = spawn(script ? `"${claude}"` : claude, ['auth', 'login'], {
        env, shell: script, windowsHide: true,
        stdio: ['ignore', fd == null ? 'ignore' : fd, fd == null ? 'ignore' : fd],
      });
    } catch (_) {
      if (fd != null) fs.closeSync(fd);
      return note("couldn't start the CLI");
    }
    const code = await new Promise((resolve) => {
      let settled = false;
      const finish = (v) => { if (!settled) { settled = true; clearTimeout(backstop); resolve(v); } };
      // Only a backstop for a hung CLI: stopping it between the refresh and the save loses the login.
      const backstop = setTimeout(() => { try { child.kill(); } catch (_) { /* gone */ } }, 300e3);
      child.on('error', () => finish(null));
      child.on('exit', (c, sig) => finish(c != null ? c : sig ? -1 : 0));
    });
    if (fd != null) { try { fs.closeSync(fd); } catch (_) { /* closed */ } }
    if (code === null) return note("couldn't start the CLI");
    const after = this.readLogin();
    const saved = !after.error && after.login.token !== login.token;
    note(`exit ${code} after ${((Date.now() - started) / 1000).toFixed(1)}s, new token in file: ${saved ? 'yes' : 'NO'}`);
  }

  note(line) {
    try {
      fs.mkdirSync(this.logsDir, { recursive: true });
      fs.appendFileSync(this.renewLogFile, `${new Date().toLocaleString()} ${line}\n`);
    } catch (_) { /* logging is best effort */ }
  }

  log(status, body) {
    try {
      fs.mkdirSync(this.logsDir, { recursive: true });
      fs.writeFileSync(this.logFile, Buffer.concat([Buffer.from(`HTTP ${status}\n`), body]));
    } catch (_) { /* best effort */ }
  }
}

/** e.g. {"utilization": 28.0, "resets_at": "2026-11-04T02:00:00.295123+00:00"} → {used, resetsAt (ms)} */
function window(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.utilization !== 'number') return null;
  const out = { used: raw.utilization };
  if (typeof raw.resets_at === 'string') {
    const ms = Date.parse(raw.resets_at.replace(/\.\d+/, ''));  // drop the fraction, as the Swift does
    if (Number.isFinite(ms)) out.resetsAt = ms;
  }
  return out;
}

const isExecutable = (p) => {
  try {
    if (!fs.statSync(p).isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch (_) { return false; }
};

/** Apps started from the Start menu or at login don't always get the shell's PATH, so look in the usual spots too. */
function findClaude() {
  const home = os.homedir();
  const candidates = [];
  // (Windows PATH entries may be wrapped in quotes.)
  const pathDirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).map((d) => d.replace(/^"(.*)"$/, '$1')).filter(Boolean);
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates.push(
      path.join(home, '.local', 'bin', 'claude.exe'),
      path.join(appData, 'npm', 'claude.cmd'),
      path.join(home, '.claude', 'local', 'claude.exe'),
      path.join(local, 'Programs', 'claude', 'claude.exe'),
    );
    for (const dir of pathDirs) candidates.push(path.join(dir, 'claude.exe'), path.join(dir, 'claude.cmd'));
  } else {
    candidates.push('/usr/local/bin/claude', '/opt/homebrew/bin/claude', path.join(home, '.local/bin/claude'),
      path.join(home, '.claude/local/claude'), path.join(home, '.npm-global/bin/claude'));
    for (const dir of pathDirs) candidates.push(path.join(dir, 'claude'));
  }
  return candidates.find(isExecutable) || null;
}

module.exports = { LimitsFetcher, findClaude };
