const { contextBridge, ipcRenderer } = require('electron');
const library = require('./lib/library');
contextBridge.exposeInMainWorld('lumeLibrary', {
  availableSources: games => library.availableSources(games),
  visibleGames: (games, opts) => library.visibleGames(games, opts),
  sourceNames: library.SOURCE_NAMES,
});
contextBridge.exposeInMainWorld('launcher', {
  getState: () => ipcRenderer.invoke('state:get'),
  rescan: () => ipcRenderer.invoke('games:rescan'),
  launch: id => ipcRenderer.invoke('game:launch', id),
  addManual: () => ipcRenderer.invoke('game:add-manual'),
  removeManual: id => ipcRenderer.invoke('game:remove-manual', id),
  toggleFavorite: id => ipcRenderer.invoke('game:favorite', id),
  setTodos: (id, todos) => ipcRenderer.invoke('game:todos', id, todos),
  saveSettings: s => ipcRenderer.invoke('settings:save', s),
  fetchAchievements: id => ipcRenderer.invoke('game:achievements', id),
  toggleOverlay: () => ipcRenderer.invoke('overlay:toggle'),
  getUpdate: () => ipcRenderer.invoke('update:get'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateStatus: cb => ipcRenderer.on('update:status', (_e, data) => cb(data)),
  onUpdate: cb => ipcRenderer.on('state:updated', () => cb()),
  onOverlayData: cb => ipcRenderer.on('overlay:data', (_e, data) => cb(data)),
});
