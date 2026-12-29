const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopSetup', {
  loadConfig: () => ipcRenderer.invoke('setup:load'),
  checkEnvironment: () => ipcRenderer.invoke('setup:env'),
  exportSettings: (config) => ipcRenderer.invoke('setup:export', config),
  importSettings: () => ipcRenderer.invoke('setup:import'),
  saveAndLaunch: (config) => ipcRenderer.invoke('setup:save-and-launch', config),
  openExternal: (url) => ipcRenderer.invoke('setup:open-external', url),
});
