'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('idlequestShell', {
  getState: () => ipcRenderer.invoke('shell:state'),
  onState(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('shell:state-changed', listener);
    return () => ipcRenderer.removeListener('shell:state-changed', listener);
  },
  newTab: () => ipcRenderer.send('shell:new'),
  closeTab: id => ipcRenderer.send('shell:close', id),
  selectTab: id => ipcRenderer.send('shell:select', id),
  toggleLayout: mode => ipcRenderer.send('shell:layout', mode),
});
