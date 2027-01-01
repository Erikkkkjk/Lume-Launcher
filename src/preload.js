const { contextBridge, ipcRenderer } = require('electron');
// Ponte enxuta: método -> canal IPC. Sem acesso direto a Node/fs na tela.
const api = {};
for (const [name, channel] of Object.entries({
  getState: 'state:get', rescan: 'library:rescan',
  launch: 'game:launch', installGame: 'game:install',
  setCover: 'game:set-cover', removeGame: 'game:remove',
  addManual: 'game:add-manual', addGameFolder: 'game:add-folder',
  removeGameFolder: 'game:remove-folder', toggleFavorite: 'game:favorite',
  saveSettings: 'settings:save', requestFpsElevation: 'fps:request-elevation',
  fetchAchievements: 'game:achievements',
  fetchRequirements: 'game:requirements',
  connectSteam: 'account:steam-connect', disconnectSteam: 'account:steam-disconnect',
  connectEpic: 'account:epic-connect', disconnectEpic: 'account:epic-disconnect',
  syncAccounts: 'account:sync', getUpdate: 'update:get',
  checkUpdate: 'update:check', installUpdate: 'update:install',
})) api[name] = (...args) => ipcRenderer.invoke(channel, ...args);
for (const [name, channel] of Object.entries({
  onUpdateStatus: 'update:status', onUpdate: 'state:updated',
  onOverlayData: 'overlay:data', onAchievementUnlocked: 'achievement:unlocked',
})) api[name] = cb => ipcRenderer.on(channel, (_e, data) => cb(data));
contextBridge.exposeInMainWorld('launcher', api);
