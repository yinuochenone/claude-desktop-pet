'use strict';
// electron-builder's afterPack hook. With signAndEditExecutable off (so a Mac or Linux build needs no
// Wine), electron-builder leaves Electron's own icon and version info in Claudia.exe. This sets them
// with resedit, a pure-JS resource editor, before the installer and zip are made.
const fs = require('fs');
const path = require('path');

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const { load } = require('resedit/cjs');
  const ResEdit = await load();
  const PE = ResEdit.NtExecutable ? ResEdit : await import('pe-library');
  const info = context.packager.appInfo;
  const exePath = path.join(context.appOutDir, `${info.productFilename}.exe`);
  const iconPath = path.join(__dirname, '..', 'gen', 'icons', 'icon.ico');

  const exe = PE.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = PE.NtExecutableResource.from(exe);

  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(iconPath));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const target = groups.length ? groups[0] : { id: 1, lang: 1033 };
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, target.id, target.lang, iconFile.icons.map((i) => i.data));

  // Version numbers are four plain integers: 1.4.1-beta.1 → 1.4.1.0
  const [major, minor, patch] = info.version.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const lang = 1033;
  let vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  if (!vi) vi = ResEdit.Resource.VersionInfo.createEmpty();
  vi.setFileVersion(major, minor, patch, 0, lang);
  vi.setProductVersion(major, minor, patch, 0, lang);
  vi.setStringValues({ lang, codepage: 1200 }, {
    ProductName: info.productName,
    FileDescription: info.productName,
    CompanyName: 'yinuochenone',
    LegalCopyright: 'A fan project. Not affiliated with Anthropic.',
    OriginalFilename: `${info.productFilename}.exe`,
    InternalName: info.productFilename,
    ProductVersion: info.version,
    FileVersion: info.version,
  });
  vi.outputToResourceEntries(res.entries);

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log(`  • after-pack: set icon and version ${info.version} on ${path.relative(process.cwd(), exePath)}`);
};
