'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  dialog,
  shell,
  protocol,
  net,
  safeStorage,
} = require('electron');
const { pathToFileURL } = require('node:url');

const { VaultManager, readJsonSafe, writeJsonAtomic } = require('./vaultManager');
const { JournalDatabase } = require('./database');
const { AuthService } = require('./authService');
const { AttachmentService } = require('./attachmentService');
const { ExportService } = require('./exportService');
const { LanReaderServer } = require('./lanServer');
const { registerIpcHandlers } = require('./ipcHandlers');

const APP_ROOT = path.resolve(__dirname, '..', '..');
const RENDERER_ROOT = path.resolve(__dirname, '..', 'renderer');
const IS_SMOKE_TEST = process.argv.includes('--smoke-test');

if (process.env.JOURNAL_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.JOURNAL_USER_DATA_DIR));
}

// Register custom schemes before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
  {
    scheme: 'vault-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
    },
  },
]);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    registerProtocols();
    await initializeServices();

    registerIpcHandlers({
      ipcMain,
      dialog,
      shell,
      app,
      safeStorage,
      getWindow: () => mainWindow,
      ctx,
    });

    buildApplicationMenu();
    createMainWindow();

    if (IS_SMOKE_TEST) {
      mainWindow.webContents.on('console-message', (event) => {
        if (event.level >= 2) console.error('RENDERER_LOG:', event.level, event.message);
      });
      runRendererSmokeTest(mainWindow).then(
        () => app.exit(0),
        (err) => {
          console.error('SMOKE_TEST_FAILED:', err);
          app.exit(1);
        }
      );
      return;
    }

    autoLockTimer = setInterval(() => {
      if (ctx.authService && ctx.authService.checkAutoLock()) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('app:vault-locked');
        }
      }
    }, 15000);
  });
}

let mainWindow = null;
let autoLockTimer = null;
const ctx = {
  db: null,
  authService: null,
  vaultManager: null,
  attachmentService: null,
  exportService: null,
  lanServer: null,
  layout: null,
  migrationNotice: null,
  switchVaultDirectory: null,
};

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function registerProtocols() {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (!rel) rel = 'index.html';

    const target = path.resolve(RENDERER_ROOT, rel);
    const rootWithSep = RENDERER_ROOT + path.sep;
    if (!target.startsWith(rootWithSep) && target !== RENDERER_ROOT) {
      return new Response('Forbidden', { status: 403 });
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return new Response('Not Found', { status: 404 });
    }

    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_MAP[ext] || 'application/octet-stream';
    const data = fs.readFileSync(target);
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  protocol.handle('vault-asset', (request) => {
    if (!ctx.attachmentService || !ctx.authService?.getAuthState().unlocked) {
      return new Response('Unauthorized', { status: 401 });
    }
    const url = new URL(request.url);
    const hostPart = url.host && url.host !== 'local' ? url.host : '';
    const pathPart = (url.pathname || '').replace(/^\/+|\/+$/g, '');
    const rel = decodeURIComponent(hostPart && pathPart ? `${hostPart}/${pathPart}` : hostPart || pathPart);
    const fullPath = ctx.attachmentService.resolveAttachmentPath(rel);
    if (!fullPath || !fs.existsSync(fullPath)) {
      return new Response('Not Found', { status: 404 });
    }
    return net.fetch(pathToFileURL(fullPath).toString());
  });
}

function getIconPath() {
  const candidates = [
    path.join(APP_ROOT, 'build', 'app.ico'),
    path.join(APP_ROOT, 'build', 'icon.png'),
    path.join(RENDERER_ROOT, 'assets', 'logo.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function loadWindowBounds(userDataDir) {
  const boundsPath = path.join(userDataDir, 'window-state.json');
  const saved = readJsonSafe(boundsPath, null);
  return {
    width: Math.max(920, Number(saved?.width) || 1280),
    height: Math.max(640, Number(saved?.height) || 820),
    x: typeof saved?.x === 'number' ? saved.x : undefined,
    y: typeof saved?.y === 'number' ? saved.y : undefined,
    isMaximized: Boolean(saved?.isMaximized),
  };
}

function saveWindowBounds(userDataDir, win) {
  if (!win || win.isDestroyed()) return;
  const boundsPath = path.join(userDataDir, 'window-state.json');
  const isMaximized = win.isMaximized();
  const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
  writeJsonAtomic(boundsPath, { ...bounds, isMaximized });
}

function buildApplicationMenu() {
  const sendCmd = (cmd) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('app:menu-command', cmd);
    }
  };

  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'New Entry', accelerator: 'CmdOrCtrl+N', click: () => sendCmd('new-entry') },
        { type: 'separator' },
        { label: 'Command Palette…', accelerator: 'CmdOrCtrl+K', click: () => sendCmd('command-palette') },
        { label: 'Create Backup Now', click: () => sendCmd('create-backup') },
        { type: 'separator' },
        { label: 'Lock Vault', accelerator: 'CmdOrCtrl+L', click: () => sendCmd('lock-vault') },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+\\', click: () => sendCmd('toggle-sidebar') },
        { label: 'Toggle Light / Dark Paper', accelerator: 'CmdOrCtrl+Shift+D', click: () => sendCmd('toggle-theme') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Vault',
      submenu: [
        { label: 'Vault & On-Prem Settings…', accelerator: 'CmdOrCtrl+,', click: () => sendCmd('open-settings') },
        { label: 'Open Vault Folder', click: () => ctx.layout && shell.openPath(ctx.layout.vaultDir) },
      ],
    },
  ];

  if (process.argv.includes('--dev') || !app.isPackaged) {
    template[2].submenu.push({ type: 'separator' }, { role: 'toggleDevTools' });
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function initializeServices() {
  const userDataDir = app.getPath('userData');
  const portableExeDir = process.env.PORTABLE_EXECUTABLE_DIR || null;
  const envVaultDir = process.env.JOURNAL_VAULT_DIR || null;

  ctx.vaultManager = new VaultManager({
    userDataDir,
    appRootDir: APP_ROOT,
    portableExeDir,
    envVaultDir,
  });

  const openVault = async (vaultDir, { copyExistingFrom = null } = {}) => {
    if (ctx.lanServer && ctx.lanServer.running) {
      await ctx.lanServer.stop();
    }
    if (ctx.db) {
      ctx.db.close();
    }

    const layout = ctx.vaultManager.ensureVaultLayout(vaultDir);

    if (copyExistingFrom && fs.existsSync(copyExistingFrom.dbPath) && !fs.existsSync(layout.dbPath)) {
      fs.copyFileSync(copyExistingFrom.dbPath, layout.dbPath);
      if (fs.existsSync(copyExistingFrom.attachmentsDir)) {
        for (const f of fs.readdirSync(copyExistingFrom.attachmentsDir)) {
          fs.copyFileSync(
            path.join(copyExistingFrom.attachmentsDir, f),
            path.join(layout.attachmentsDir, f)
          );
        }
      }
    }

    ctx.layout = layout;
    ctx.db = new JournalDatabase(layout.dbPath).open();
    ctx.migrationNotice =
      !IS_SMOKE_TEST && process.env.JOURNAL_SKIP_LEGACY_MIGRATION !== '1'
        ? ctx.vaultManager.migrateLegacyJsonIfNeeded(ctx.db)
        : { migrated: false, reason: 'skipped' };
    ctx.authService = new AuthService(ctx.db);
    ctx.attachmentService = new AttachmentService(ctx.db, layout.attachmentsDir);
    ctx.exportService = new ExportService(ctx.db, layout.attachmentsDir);
    ctx.lanServer = new LanReaderServer({
      db: ctx.db,
      attachmentService: ctx.attachmentService,
      rendererRootDir: RENDERER_ROOT,
    });

    // Create a clean rolling backup on startup if DB has entries
    try {
      if (ctx.db.getCounts().total > 0) {
        const existing = ctx.vaultManager.listBackups(layout.backupsDir);
        const latest = existing[0];
        const sixHoursMs = 6 * 60 * 60 * 1000;
        if (!latest || Date.now() - new Date(latest.createdAt).getTime() > sixHoursMs) {
          ctx.vaultManager.createRollingBackup(ctx.db, layout.backupsDir, 'startup');
        }
      }
    } catch {
      // Do not fail app boot if backup disk is temporarily read-only
    }

    // Resume On-Prem LAN Reader Server only if user previously enabled it
    if (ctx.db.getSetting('lan.enabled') === 'true') {
      try {
        await ctx.lanServer.start({
          port: Number(ctx.db.getSetting('lan.port', '3456')),
          bindHost: ctx.db.getSetting('lan.bindHost', '127.0.0.1'),
        });
      } catch {
        ctx.db.setSetting('lan.enabled', 'false');
      }
    }
  };

  const initialVaultDir = ctx.vaultManager.resolveVaultDir();
  await openVault(initialVaultDir);

  ctx.switchVaultDirectory = async (nextDir) => {
    const previousLayout = ctx.layout;
    ctx.vaultManager.setCustomVaultDir(nextDir);
    await openVault(nextDir, { copyExistingFrom: previousLayout });
    ctx.authService.unlocked = true;
  };
}

function createMainWindow() {
  const userDataDir = app.getPath('userData');
  const bounds = loadWindowBounds(userDataDir);

  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 880,
    minHeight: 600,
    title: 'Anil Mittal Journal',
    icon: getIconPath(),
    backgroundColor: '#faf8f5',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
    },
  });

  if (bounds.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => {
    if (!IS_SMOKE_TEST) {
      mainWindow.show();
    }
  });

  // Prevent navigation away from app://
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith('app://journal/')) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', () => {
    saveWindowBounds(userDataDir, mainWindow);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (IS_SMOKE_TEST) {
    mainWindow.webContents.on('console-message', (event) => {
      if (event.level >= 2) console.error('RENDERER_LOG:', event.level, event.message, event.sourceId, event.lineNumber);
    });
  }

  mainWindow.loadURL('app://journal/index.html');
}

async function runRendererSmokeTest(win) {
  const errors = [];
  win.webContents.on('console-message', (event) => {
    if (event.level >= 3) errors.push(`console.error: ${event.message}`);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    errors.push(`did-fail-load: ${code} ${desc} (${url})`);
  });

  await new Promise((resolve) => {
    if (!win.webContents.isLoading()) return resolve();
    win.webContents.once('did-finish-load', resolve);
  });

  await new Promise((r) => setTimeout(r, 400));

  const check = await win.webContents.executeJavaScript(`(async () => {
    if (!window.journalAPI) throw new Error('Missing journalAPI preload bridge');
    const lockEl = document.getElementById('lockScreen');
    if (!lockEl || lockEl.hidden) throw new Error('Lock screen should be visible on initial locked boot');

    // Setup passphrase through UI or API and render workspace
    const pwdInput = document.getElementById('lockPasswordInput');
    const form = document.getElementById('lockForm');
    if (!pwdInput || !form) throw new Error('Lock form missing');
    pwdInput.value = 'smoke-passphrase-123';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    for (let i = 0; i < 30; i += 1) {
      await new Promise(r => setTimeout(r, 100));
      const shell = document.getElementById('workspaceShell');
      if (shell && !shell.hidden) break;
    }
    const shell = document.getElementById('workspaceShell');
    const lockErr = document.getElementById('lockError')?.textContent || '';
    if (!shell || shell.hidden) throw new Error('Workspace did not unlock cleanly. lockError=' + lockErr);

    // Verify fonts loaded & icons hydrated
    const svgs = document.querySelectorAll('svg').length;
    if (svgs < 5) throw new Error('Lucide SVG icons did not hydrate: ' + svgs);

    // Click New Entry and write inside the unified live TipTap studio
    const newBtn = document.getElementById('newEntryBtn');
    if (!newBtn) throw new Error('New Entry button missing');
    newBtn.click();

    await new Promise(r => setTimeout(r, 200));
    const titleEl = document.getElementById('studioTitleInput');
    const pmEl = document.querySelector('.tiptap-surface');
    if (!titleEl || !pmEl) throw new Error('Unified TipTap studio canvas did not mount');

    titleEl.value = 'Minimalist Smoke Entry';
    titleEl.dispatchEvent(new Event('input', { bubbles: true }));

    // Trigger real input inside TipTap / ProseMirror
    pmEl.focus();
    document.execCommand('insertText', false, '# Live Heading\\n\\nBody with **bold** text.');
    await new Promise(r => setTimeout(r, 150));

    document.getElementById('studioSaveBtn')?.click();
    await new Promise(r => setTimeout(r, 400));

    const saveText = document.getElementById('studioSaveIndicator')?.textContent || '';
    if (saveText !== 'Saved') {
      throw new Error('Entry did not save cleanly: ' + saveText);
    }

    const listed = await window.journalAPI.listEntries({});
    if (!listed.entries.length || !listed.entries[0].content.includes('Live Heading')) {
      throw new Error('TipTap content did not persist to SQLite: ' + JSON.stringify(listed.entries[0]));
    }

    return { ok: true, svgs, title: document.title, saveText, content: listed.entries[0].content };
  })()`);

  if (errors.length > 0) {
    throw new Error(errors.join('; '));
  }
  console.log('SMOKE_TEST_PASSED:', JSON.stringify(check));
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', async () => {
  if (autoLockTimer) clearInterval(autoLockTimer);
  if (ctx.lanServer) {
    await ctx.lanServer.stop().catch(() => {});
  }
  if (ctx.db) {
    try {
      ctx.db.close();
    } catch {
      // ignore close error
    }
  }
});
