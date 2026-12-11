'use strict';
// koffi ships its native module per platform as an optional npm package (@koromix/koffi-<os>-<arch>),
// and npm only installs the one for the machine it runs on. A Windows build needs the win32 x64 and
// arm64 ones, so this puts them in gen/koffi/win32_<arch>/koffi.node, from node_modules when they're
// there, else with `npm pack` from the public registry. electron-builder copies them into the app's
// resources/koffi folder, which is one of the places koffi looks.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.join(__dirname, '..');
const version = require(path.join(root, 'node_modules', 'koffi', 'package.json')).version;
const archs = process.argv.slice(2).length ? process.argv.slice(2) : ['x64', 'arm64'];
const pkgDir = path.join(root, 'gen', 'koffi-pkgs');

for (const arch of archs) {
  const dest = path.join(root, 'gen', 'koffi', `win32_${arch}`, 'koffi.node');
  const pkg = `@koromix/koffi-win32-${arch}`;
  const installed = path.join(root, 'node_modules', pkg);
  const stamp = dest + '.version';
  if (fs.existsSync(dest) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === version) continue;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let from = path.join(installed, `win32_${arch}`, 'koffi.node');
  const ok = fs.existsSync(from) && require(path.join(installed, 'package.json')).version === version;
  if (!ok) {
    fs.mkdirSync(pkgDir, { recursive: true });
    const tgz = execSync(`npm pack ${pkg}@${version} --silent --pack-destination "${pkgDir}"`, { cwd: root, shell: true })
      .toString().trim().split(/\r?\n/).pop();
    const unpack = path.join(pkgDir, `${arch}`);
    fs.rmSync(unpack, { recursive: true, force: true });
    fs.mkdirSync(unpack, { recursive: true });
    execSync(`tar -xzf "${path.join(pkgDir, tgz)}" -C "${unpack}"`, { shell: true });
    from = path.join(unpack, 'package', `win32_${arch}`, 'koffi.node');
  }
  fs.copyFileSync(from, dest);
  fs.writeFileSync(stamp, version);
  console.log(`koffi: ${pkg}@${version} → gen/koffi/win32_${arch}/koffi.node`);
}
