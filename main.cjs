'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BaseWindow, dialog, Menu, WebContentsView, ipcMain, session, protocol } = require('electron');
const { TOOLBAR_HEIGHT, gridLayout, focusLayout } = require('./layout.cjs');

const { SessionLogin } = require('./session-login.cjs');
const { RememberedLogin } = require('./remembered-login.cjs');

const { installLocalAssets, scheme } = require('./local-assets.cjs');
const { sharedWebIndex } = require('./web-index.cjs');
protocol.registerSchemesAsPrivileged([{ scheme, privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true,
} }]);

const MAX_SESSIONS = 12;
const shellURL = pathToFileURL(path.join(__dirname, 'shell.html')).href;

function gameURL() {
  if (!process.env.IDLEQUEST_DESKTOP_URL) return new URL('https://idlequest.net/play/');
  const url = new URL(process.env.IDLEQUEST_DESKTOP_URL);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!loopback || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('IDLEQUEST_DESKTOP_URL must be a loopback HTTP or HTTPS URL');
  }
  return url;
}

const game = gameURL();
// A development launcher should never forward its tabs to a running production client.
if (process.env.IDLEQUEST_DESKTOP_URL && !app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', app.getPath('userData') + '-dev');
}
const gameOrigin = url => URL.canParse(url) && new URL(url).origin === game.origin;
let openAnotherSession;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => openAnotherSession?.());
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(createWorkspace);
}

function createWorkspace() {
  Menu.setApplicationMenu(null);
  const win = new BaseWindow({
    icon: path.join(__dirname, 'icons', 'icon.png'),
    title: 'IdleQuest', width: 1280, height: 840,
    minWidth: 480, minHeight: 320, backgroundColor: '#16191c',
  });
  const sandbox = { sandbox: true, contextIsolation: true, nodeIntegration: false };
  const toolbar = new WebContentsView({
    webPreferences: { ...sandbox, preload: path.join(__dirname, 'shell-preload.cjs') },
  });
  const shell = toolbar.webContents;
  win.contentView.addChildView(toolbar);
  shell.setWindowOpenHandler(() => ({ action: 'deny' }));
  shell.on('will-navigate', event => event.preventDefault());

  const gameSession = session.fromPartition('persist:idlequest');
  const permissions = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write']);
  gameSession.setPermissionCheckHandler((_contents, permission, origin) =>
    permissions.has(permission) && gameOrigin(origin));
  gameSession.setPermissionRequestHandler((contents, permission, reply, details) => {
    reply(permissions.has(permission) && gameOrigin(contents.getURL()) &&
      (!details.requestingUrl || gameOrigin(details.requestingUrl)));
  });

  const tabs = new Map();
  // A tab owns its current release. Weak entries allow a newly opened tab to
  // join the same verified index and let abandoned releases be collected.
  const webIndexes = new Map();
  const localRoot = process.env.IDLEQUEST_EXTRACTED_ASSETS ||
    (app.isPackaged && path.join(process.resourcesPath, 'extracted-assets'));
  if (localRoot) {
    installLocalAssets(gameSession, localRoot, game.origin, id =>
      Array.from(tabs.values()).find(tab => tab.view.webContents.id === id)?.webIndex);
  }
  const login = new SessionLogin(tabs);
  const remembered = new RememberedLogin(require('electron').safeStorage, app.getPath('userData'), game.origin);
  let nextId = 1;
  let activeId;
  let layoutMode = 'single';
  let emptyPane = null;
  let closing = false;
  let confirmingTabClose = false;

  function state() {
    return { activeId, layoutMode, emptyPane, maxSessions: MAX_SESSIONS, tabs: Array.from(tabs.values(), ({ id, title }) => ({ id, title })) };
  }

  function notifyToolbar() {
    if (!closing && shell.getURL() === shellURL) shell.send('shell:state-changed', state());
  }

  function layout() {
    if (closing) return;
    const [width, height] = win.getContentSize();
    const available = Math.max(0, height - TOOLBAR_HEIGHT);
    // Keep an opaque surface behind the game views. Incomplete grids expose
    // part of a tile's previous bounds when the grid changes shape.
    toolbar.setBounds({ x: 0, y: 0, width, height });
    const full = { x: 0, y: TOOLBAR_HEIGHT, width, height: available };
    const gridGeometry = layoutMode === 'grid' ? gridLayout(width, available, tabs.size) : null;
    const tiles = layoutMode === 'focus'
      ? focusLayout(width, available, tabs.size, Array.from(tabs.keys()).indexOf(activeId))
      : gridGeometry?.tiles;
    emptyPane = gridGeometry?.emptyPane ?? null;
    const hidden = win.isMinimized() || !win.isVisible();
    const tiled = layoutMode !== 'single';
    let index = 0;
    for (const tab of tabs.values()) {
      const active = activeId === tab.id;
      const visible = tiled || active;
      if (visible) tab.view.setBounds(tiles?.[index] ?? full);
      tab.view.setVisible(visible);
      let presentation = 'hidden';
      if (visible && !hidden) {
        presentation = tiled ? (active && win.isFocused() ? 'active-tile' : 'tile') : 'active';
      }
      if (tab.presentation !== presentation) {
        tab.presentation = presentation;
        if (gameOrigin(tab.view.webContents.getURL())) {
          tab.view.webContents.send('game:presentation-changed', presentation);
        }
      }
      index++;
    }
  }

  function updateWorkspace() {
    layout();
    notifyToolbar();
  }

  function selectTab(id) {
    const tab = tabs.get(id);
    if (!tab) return;
    activeId = id;
    if (layoutMode === 'grid') layoutMode = 'single';
    updateWorkspace();
    tab.view.webContents.focus();
  }

  function toggleLayout(mode) {
    if (tabs.size < 2) return;
    layoutMode = layoutMode === mode ? 'single' : mode;
    updateWorkspace();
    tabs.get(activeId)?.view.webContents.focus();
  }

  async function closeTab(id) {
    const tab = tabs.get(id);
    if (!tab || closing || confirmingTabClose) return;
    confirmingTabClose = true;
    try {
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        message: `Close ${tab.title}?`,
        detail: tabs.size === 1 ? 'Closing the last tab quits IdleQuest.' : undefined,
        buttons: ['Cancel', 'Close Tab'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (response !== 1 || closing || tabs.get(id) !== tab) return;
    } catch (error) {
      console.error('IdleQuest could not confirm tab closure:', error.message);
      return;
    } finally {
      confirmingTabClose = false;
    }
    if (tabs.size === 1) {
      win.close();
      return;
    }
    const order = Array.from(tabs.keys());
    const index = order.indexOf(id);
    login.change(tab, 'logout');
    tabs.delete(id);
    win.contentView.removeChildView(tab.view);
    tab.view.webContents.close();
    if (id === activeId) activeId = order[index + 1] ?? order[index - 1];
    if (tabs.size === 1) layoutMode = 'single';
    updateWorkspace();
    tabs.get(activeId).view.webContents.focus();
  }

  function handleShortcut(event, input) {
    if (input.type !== 'keyDown' || input.alt || input.isAutoRepeat) return;
    const key = input.key.toLowerCase();
    const primary = process.platform === 'darwin' ? input.meta : input.control;
    const cycle = input.control && key === 'tab';
    if (!cycle && !primary) return;
    const ids = Array.from(tabs.keys());
    if (cycle) {
      const offset = input.shift ? -1 : 1;
      selectTab(ids[(ids.indexOf(activeId) + ids.length + offset) % ids.length]);
    } else if (!input.shift && key === 't') {
      newTab();
    } else if (!input.shift && key === 'w') {
      closeTab(activeId);
    } else if (!input.shift && key === 'r') {
      const contents = tabs.get(activeId)?.view.webContents;
      if (contents) contents.loadURL(game.href).catch(reportLoadFailure);
    } else if (!input.shift && /^[1-9]$/.test(key)) {
      const id = key === '9' ? ids.at(-1) : ids[Number(key) - 1];
      if (id !== undefined) selectTab(id);
    } else {
      return;
    }
    event.preventDefault();
  }

  function reportLoadFailure(error) {
    if (!closing && error.code !== 'ERR_ABORTED') console.error('IdleQuest page load failed:', error.code);
  }

  function newTab() {
    if (closing || tabs.size >= MAX_SESSIONS) return;
    const view = new WebContentsView({
      webPreferences: {
        ...sandbox, session: gameSession, backgroundThrottling: false,
        preload: path.join(__dirname, 'game-preload.cjs'),
      },
    });
    const id = nextId++;
    const tab = { id, title: 'Session ' + id, view, presentation: null };
    login.inherit(tab, tabs.get(activeId));
    tabs.set(id, tab);
    const contents = view.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => {
      if (!gameOrigin(event.url)) event.preventDefault();
    });
    contents.on('will-redirect', event => {
      if (event.isMainFrame && !gameOrigin(event.url)) event.preventDefault();
    });
    let loaded = false;
    contents.on('did-navigate', () => {
      tab.webIndex = undefined;
      if (loaded) login.change(tab, 'logout');
      loaded = true;
    });
    contents.on('render-process-gone', () => login.change(tab, 'logout'));
    contents.on('before-input-event', handleShortcut);
    contents.on('focus', () => {
      if (!closing && layoutMode !== 'single' && tabs.has(id) && activeId !== id) {
        activeId = id;
        updateWorkspace();
      }
    });
    win.contentView.addChildView(view);
    activeId = id;
    updateWorkspace();
    contents.focus();
    contents.loadURL(game.href).catch(reportLoadFailure);
  }

  const fromShell = event => event.sender === shell && event.senderFrame === shell.mainFrame &&
    event.senderFrame.url === shellURL;
  function fromGame(event) {
    if (event.senderFrame !== event.sender.mainFrame || !gameOrigin(event.senderFrame?.url)) return;
    return Array.from(tabs.values()).find(tab => tab.view.webContents === event.sender);
  }
  ipcMain.handle('game:lookup-assets', (event, hash, version, paths) => {
    const tab = fromGame(event);
    if (!tab) return null;
    const index = tab.webIndex?.hash === hash ? tab.webIndex : webIndexes.get(hash)?.deref();
    if (!index || index.version !== version) return null;
    tab.webIndex = index;
    return index.lookup(paths);
  });
  ipcMain.handle('game:share-web-index', (event, hash, version, bytes) => {
    const tab = fromGame(event);
    if (!tab) return false;
    const index = webIndexes.get(hash)?.deref() ?? sharedWebIndex(hash, version, bytes);
    if (!index || index.version !== version) return false;
    tab.webIndex = index;
    for (const [key, ref] of webIndexes) if (!ref.deref()) webIndexes.delete(key);
    webIndexes.set(hash, new WeakRef(index));
    if (webIndexes.size > MAX_SESSIONS) webIndexes.delete(webIndexes.keys().next().value);
    return true;
  });
  ipcMain.handle('shell:state', event => fromShell(event) ? state() : null);
  ipcMain.on('shell:new', event => { if (fromShell(event)) newTab(); });
  ipcMain.on('shell:select', (event, id) => { if (fromShell(event)) selectTab(id); });
  ipcMain.on('shell:close', (event, id) => { if (fromShell(event)) closeTab(id); });
  ipcMain.on('shell:layout', (event, mode) => {
    if (fromShell(event) && (mode === 'grid' || mode === 'focus')) toggleLayout(mode);
  });
  function fromPlay(event) {
    const tab = fromGame(event);
    if (tab && new URL(event.senderFrame.url).pathname.replace(/\/+$/, '') === '/play') return tab;
  }
  ipcMain.handle('game:remember-available', event => Boolean(fromPlay(event)) && remembered.available());
  ipcMain.handle('game:remember-restore', (event, browserId) => remembered.restore(fromPlay(event), browserId));
  ipcMain.handle('game:remember-enroll', (event, browserId, ticket, restoring) =>
    remembered.enroll(fromPlay(event), browserId, ticket, restoring === true));
  ipcMain.handle('game:remember-forget', (event, expired) => remembered.forget(fromPlay(event), expired === true));
  ipcMain.handle('game:take-login-ticket', event => {
    const tab = fromGame(event);
    return tab ? login.take(tab) : null;
  });
  ipcMain.on('game:login-state', (event, kind) => {
    const tab = fromGame(event);
    if (tab) login.change(tab, kind);
  });
  ipcMain.on('game:issued-login-ticket', (event, id, ticket) => {
    const tab = fromGame(event);
    if (tab) login.issued(tab, id, ticket);
  });
  ipcMain.handle('game:presentation', event => fromGame(event)?.presentation ?? 'hidden');
  ipcMain.on('game:character-name', (event, value) => {
    const tab = fromGame(event);
    if (!tab || typeof value !== 'string') return;
    const name = value.trim().replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 64);
    tab.title = name || 'Session ' + tab.id;
    notifyToolbar();
  });
  shell.on('before-input-event', handleShortcut);
  win.on('resize', updateWorkspace);
  for (const name of ['hide', 'show', 'minimize', 'restore', 'focus', 'blur']) win.on(name, layout);
  win.on('closed', () => {
    closing = true;
    openAnotherSession = undefined;
    for (const tab of tabs.values()) {
      login.change(tab, 'logout');
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
    tabs.clear();
    if (!shell.isDestroyed()) shell.close();
  });
  openAnotherSession = () => {
    if (win.isMinimized()) win.restore();
    win.show();
    newTab();
    win.focus();
  };
  shell.loadURL(shellURL).catch(reportLoadFailure);
  newTab();
}
