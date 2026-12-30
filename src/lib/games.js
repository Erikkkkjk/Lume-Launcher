const fs = require('fs');
const path = require('path');
const { parseKeyValues } = require('./keyvalues');

function steamCoverUrls(appid) {
  const base = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}`;
  return { cover: `${base}/library_600x900.jpg`, header: `${base}/header.jpg`, hero: `${base}/library_hero.jpg` };
}
function parseLibraryFolders(text) {
  const root = parseKeyValues(text);
  const folders = root.libraryfolders || root.LibraryFolders || {};
  const out = [];
  for (const v of Object.values(folders)) {
    if (typeof v === 'string') out.push(v);
    else if (v && typeof v.path === 'string') out.push(v.path);
  }
  return [...new Set(out)];
}
function parseAppManifest(text, libraryPath) {
  const root = parseKeyValues(text);
  const app = root.AppState || root.appstate || {};
  const appid = String(app.appid || '').trim();
  const name = String(app.name || '').trim();
  if (!appid || !name) return null;
  const installDirName = String(app.installdir || name);
  const installLocation = libraryPath ? path.win32.join(libraryPath, 'steamapps', 'common', installDirName) : '';
  return {
    id: `steam:${appid}`, source: 'steam', appid, name, installLocation,
    sizeBytes: Number(app.SizeOnDisk || 0) || null,
    lastPlayedUnix: Number(app.LastPlayed || 0) || null,
    launchUri: `steam://rungameid/${appid}`,
    ...steamCoverUrls(appid),
  };
}
function scanSteamLibrary(libraryPath, fsImpl = fs) {
  const steamapps = path.join(libraryPath, 'steamapps');
  let files = [];
  try { files = fsImpl.readdirSync(steamapps); } catch { return []; }
  const games = [];
  for (const f of files) {
    if (!/^appmanifest_\d+\.acf$/i.test(f)) continue;
    try {
      const g = parseAppManifest(fsImpl.readFileSync(path.join(steamapps, f), 'utf8'), libraryPath);
      if (g) games.push(g);
    } catch { /* manifesto ilegível: ignora */ }
  }
  return games;
}
function parseEpicManifest(jsonText) {
  let m; try { m = JSON.parse(jsonText); } catch { return null; }
  const name = String(m.DisplayName || '').trim();
  const appName = String(m.AppName || '').trim();
  if (!name || !appName || m.bIsIncomplete) return null;
  const installLocation = String(m.InstallLocation || '');
  const launchExecutable = m.LaunchExecutable ? path.win32.join(installLocation, String(m.LaunchExecutable)) : '';
  let launchUri = '';
  if (m.CatalogNamespace && m.CatalogItemId) {
    const target = [m.CatalogNamespace, m.CatalogItemId, appName].map(encodeURIComponent).join('%3A');
    launchUri = `com.epicgames.launcher://apps/${target}?action=launch&silent=true`;
  }
  return {
    id: `epic:${appName}`, source: 'epic', appid: appName, name, installLocation,
    executable: launchExecutable, launchUri, cover: '', header: '', hero: '',
    sizeBytes: Number(m.InstallSize || 0) || null,
  };
}
function scanEpicManifests(dir, fsImpl = fs) {
  let files = [];
  try { files = fsImpl.readdirSync(dir); } catch { return []; }
  const games = [];
  for (const f of files) {
    if (!f.toLowerCase().endsWith('.item')) continue;
    try {
      const g = parseEpicManifest(fsImpl.readFileSync(path.join(dir, f), 'utf8'));
      if (g) games.push(g);
    } catch { /* ignora */ }
  }
  return games;
}
module.exports = { steamCoverUrls, parseLibraryFolders, parseAppManifest, scanSteamLibrary, parseEpicManifest, scanEpicManifests };
