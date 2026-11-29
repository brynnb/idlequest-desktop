'use strict';

const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('idlequestDesktop', {
    isDesktop: true,
    shareWebIndex: (hash, version, bytes) => bytes instanceof Uint8Array && bytes.byteLength <= 32 * 1024 * 1024
      ? ipcRenderer.invoke('game:share-web-index', hash, version, bytes) : Promise.resolve(false),
    lookupAssets: (hash, version, paths) => ipcRenderer.invoke('game:lookup-assets', hash, version, paths),
    login: {
      remember: {
        available: () => ipcRenderer.invoke('game:remember-available'),
        restore: browserId => ipcRenderer.invoke('game:remember-restore', browserId),
        enroll: (browserId, ticket, restoring) => ipcRenderer.invoke('game:remember-enroll', browserId, ticket, restoring),
        forget: (expired = false) => ipcRenderer.invoke('game:remember-forget', expired),
      },
      takeTicket: () => ipcRenderer.invoke('game:take-login-ticket'),
      state: kind => ipcRenderer.send('game:login-state', kind),
      onIssueTicket(callback) {
        const listener = async (_event, id) => {
          let ticket = null;
          try { ticket = await callback(); } catch { /* The source may have disconnected. */ }
          ipcRenderer.send('game:issued-login-ticket', id, ticket);
        };
        ipcRenderer.on('game:issue-login-ticket', listener);
        return () => ipcRenderer.removeListener('game:issue-login-ticket', listener);
      },
    },
    getPresentation: () => ipcRenderer.invoke('game:presentation'),
    onPresentation(callback) {
      const listener = (_event, presentation) => callback(presentation);
      ipcRenderer.on('game:presentation-changed', listener);
      return () => ipcRenderer.removeListener('game:presentation-changed', listener);
    },
    setCharacterName(name) {
      if (typeof name === 'string') ipcRenderer.send('game:character-name', name.slice(0, 64));
    },
  });
}
