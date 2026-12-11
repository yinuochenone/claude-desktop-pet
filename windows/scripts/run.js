'use strict';
// `npm run demo`: starts the app in demo mode (CLAUDIA_DEMO=1), the same on Windows, macOS and Linux.
const { spawn } = require('child_process');
const path = require('path');
const electron = require('electron');

const env = { ...process.env };
if (process.argv[2] === 'demo') env.CLAUDIA_DEMO = '1';
const child = spawn(electron, [path.join(__dirname, '..')], { env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code == null ? 1 : code));
