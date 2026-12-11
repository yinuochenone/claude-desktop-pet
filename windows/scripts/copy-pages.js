'use strict';
// The Windows app draws with the Mac app's own pages. They live in ../src and are copied (unchanged)
// into gen/pages before every start and build, so there is only ever one copy to edit.
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', '..', 'src');
const out = path.join(__dirname, '..', 'gen', 'pages');
fs.mkdirSync(out, { recursive: true });
for (const name of ['pet.html', 'overlay.html']) {
  fs.copyFileSync(path.join(src, name), path.join(out, name));
}
console.log(`pages: copied pet.html, overlay.html from ${path.relative(process.cwd(), src) || src}`);
