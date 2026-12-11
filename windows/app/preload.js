'use strict';
// The pages (src/pet.html, src/overlay.html) are the Mac app's own, unchanged. They talk to Swift with
// window.webkit.messageHandlers.<name>.postMessage(...); this shim gives them the same object and
// forwards each message to the main process. The main process answers the way Swift does, by
// calling the pages' functions with webContents.executeJavaScript.
const { contextBridge, ipcRenderer } = require('electron');

const handler = (name) => ({
  postMessage: (msg) => {
    let body = null;
    try { body = JSON.parse(JSON.stringify(msg === undefined ? null : msg)); } catch (_) { body = null; }
    ipcRenderer.send('webkit', name, body);
  },
});

contextBridge.exposeInMainWorld('webkit', {
  messageHandlers: { app: handler('app'), pet: handler('pet'), bed: handler('bed') },
});

// What a local event monitor gives the Swift: the left button going down and up on this window. A
// press that starts here keeps reporting to it while the button is held, even off the window.
// Capture phase, so these arrive before the page's own "down" message.
window.addEventListener('mousedown', (e) => { if (e.button === 0) ipcRenderer.send('press', 'down'); }, true);
window.addEventListener('mouseup', (e) => { if (e.button === 0) ipcRenderer.send('press', 'up'); }, true);
// Never a drop target: a file dropped on a page would open in place of it.
window.addEventListener('dragover', (e) => e.preventDefault(), true);
window.addEventListener('drop', (e) => e.preventDefault(), true);
