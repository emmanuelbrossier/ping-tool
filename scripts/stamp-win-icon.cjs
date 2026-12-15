const fs = require("node:fs");
const path = require("node:path");
const PELibrary = require("pe-library");
const ResEdit = require("resedit");

/** electron-builder skips the exe icon on Linux (no Wine). Stamp it in pure JS. */
module.exports = async function stampWinIcon(context) {
  if (context.electronPlatformName !== "win32") return;
  const exe = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const iconPath = path.join(__dirname, "..", "build", "icon.ico");
  const data = fs.readFileSync(exe);
  const executable = PELibrary.NtExecutable.from(data, { ignoreCert: true });
  const res = PELibrary.NtExecutableResource.from(executable);
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(iconPath));
  const icons = iconFile.icons.map((item) => item.data);
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const targets = groups.length ? groups : [{ id: 1, lang: 1033 }];
  for (const group of targets) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icons);
  }
  res.outputResource(executable);
  fs.writeFileSync(exe, Buffer.from(executable.generate()));
};
